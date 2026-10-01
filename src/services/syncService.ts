import { supabase } from '../lib/supabase'
import * as syncQueue from '../db/syncQueue'
import type { QueueEntry } from '../db/syncQueue'
import {
  upsertTask,
  getLastSync,
  setLastSync,
  getPendingOpsCount,
  getDb,
} from '../db/database'
import type { TaskRow } from '../db/types'
import { useSyncStore } from '../store/syncStore'
import { useAuthStore } from '../store/authStore'

export async function syncAll(): Promise<{ pushed: number; pulled: number; success: boolean }> {
  const pushResult = await push()
  const pullResult = await pull()
  const success = pushResult.networkOk === false ? false : pullResult.success
  return { pushed: pushResult.pushed, pulled: pullResult.pulled, success }
}

export async function push(): Promise<{ pushed: number; networkOk: boolean }> {
  const user = useAuthStore.getState().user
  if (!user) {
    return { pushed: 0, networkOk: true }
  }

  const ops = syncQueue.getAllQueuedOps()
  if (ops.length === 0) {
    return { pushed: 0, networkOk: true }
  }

  const latestOps = syncQueue.latestOpPerTask(ops)
  let pushed = 0
  let networkOk = true

  for (const op of latestOps) {
    try {
      await applyRemoteOp(op, user.id)
      syncQueue.removeAllForTask(op.taskId)
      pushed += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)

      if (/network|failed to fetch|unable to resolve/i.test(message)) {
        networkOk = false
        break
      }

      if (/401|403|RLS|policy/i.test(message)) {
        syncQueue.removeAllForTask(op.taskId)
        pushed += 1
        continue
      }

      console.warn(`SyncService: dropping failed op for task ${op.taskId}:`, err)
      syncQueue.removeAllForTask(op.taskId)
    }
  }

  useSyncStore.getState().setPendingCount(getPendingOpsCount())
  return { pushed, networkOk }
}

async function applyRemoteOp(op: QueueEntry, ownerId: string): Promise<void> {
  const payload = op.payload

  if (op.op === 'delete') {
    const { error } = await supabase.from('tasks').update({ is_deleted: true }).eq('id', op.taskId)
    if (error) throw error
    return
  }

  const remoteRow = {
    id: op.taskId,
    owner_id: ownerId,
    title: payload.title as string,
    task_date: payload.task_date as string,
    task_time: payload.task_time as string,
    status: payload.status as 'pending' | 'completed',
    is_deleted: false,
    updated_at: payload.updated_at as string,
  }

  if (op.op === 'create') {
    const { error } = await supabase.from('tasks').insert(remoteRow)
    if (error) throw error
  } else if (op.op === 'update') {
    const { error } = await supabase
      .from('tasks')
      .update({
        title: payload.title,
        task_date: payload.task_date,
        task_time: payload.task_time,
        status: payload.status,
        is_deleted: payload.is_deleted === 1,
        updated_at: payload.updated_at,
      })
      .eq('id', op.taskId)
      .eq('owner_id', ownerId)
    if (error) throw error
  }
}

export async function pull(): Promise<{ pulled: number; success: boolean }> {
  const user = useAuthStore.getState().user
  if (!user) {
    return { pulled: 0, success: true }
  }

  const lastSync = getLastSync()

  try {
    const { data, error } = await supabase
      .from('tasks')
      .select('*')
      .eq('owner_id', user.id)
      .gt('updated_at', lastSync)
      .order('updated_at', { ascending: true })

    if (error) throw error

    if (!data || data.length === 0) {
      const now = new Date().toISOString()
      setLastSync(now)
      useSyncStore.getState().setLastSync(now)
      return { pulled: 0, success: true }
    }

    let pulled = 0
    const db = getDb()

    await db.withTransactionAsync(async () => {
      for (const remoteRow of data as Record<string, unknown>[]) {
        const taskId = remoteRow.id as string
        const updatedAt = remoteRow.updated_at as string

        const existing = db.getFirstSync<TaskRow>('SELECT * FROM tasks WHERE id = ?', [
          taskId,
        ])

        if (existing && existing.updated_at >= updatedAt) {
          continue
        }

        const taskRow: TaskRow = {
          id: taskId,
          owner_id: remoteRow.owner_id as string,
          title: remoteRow.title as string,
          task_date: remoteRow.task_date as string,
          task_time: remoteRow.task_time as string,
          status: (remoteRow.status as 'pending' | 'completed') ?? 'pending',
          is_deleted: remoteRow.is_deleted ? 1 : 0,
          updated_at: updatedAt,
        }

        upsertTask(taskRow)
        pulled += 1
      }

      const now = new Date().toISOString()
      setLastSync(now)
    })

    useSyncStore.getState().setLastSync(new Date().toISOString())
    return { pulled, success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)

    if (/network|failed to fetch|unable to resolve/i.test(message)) {
      return { pulled: 0, success: false }
    }

    console.warn('SyncService: pull failed:', err)
    return { pulled: 0, success: false }
  }
}

export function getPendingOps(): number {
  return getPendingOpsCount()
}
