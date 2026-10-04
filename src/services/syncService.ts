import { supabase } from '../lib/supabase'
import * as syncQueue from '../db/syncQueue'
import type { QueueEntry } from '../db/syncQueue'
import {
  upsertTask,
  getLastSync,
  setLastSync,
  getPendingOpsCount,
  getDb,
  getRawTaskById,
} from '../db/database'
import type { TaskRow } from '../db/types'
import { useSyncStore } from '../store/syncStore'
import { useAuthStore } from '../store/authStore'
import { useTaskRefreshStore } from '../store/taskRefreshStore'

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
    // Owner guard: never write to a task I don't own (collaborators are
    // read-only; RLS would reject it anyway — drop the op instead of retrying).
    const localRow = getRawTaskById(op.taskId)
    const payloadOwnerId = typeof op.payload.owner_id === 'string' ? op.payload.owner_id : undefined
    const taskOwnerId = localRow?.owner_id ?? payloadOwnerId
    if (taskOwnerId !== undefined && taskOwnerId !== user.id) {
      syncQueue.removeAllForTask(op.taskId)
      continue
    }

  try {
      await applyRemoteOp(op, user.id)
      syncQueue.removeAllForTask(op.taskId)
      pushed += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const code = (err as { code?: string })?.code

      if (/network|failed to fetch|unable to resolve/i.test(message)) {
        networkOk = false
        break
      }

      if (code === '23505' || /duplicate key/i.test(message)) {
        syncQueue.removeAllForTask(op.taskId)
        pushed += 1
        continue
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
    // MUST bump updated_at: collaborators receive changes via `updated_at >
    // p_since` (pull) and drop realtime events whose updated_at isn't newer
    // than the local row. Without the bump the soft-delete is invisible to
    // every other device (QA gap: test B2 "owner delete → collaborator").
    const updatedAt =
      typeof payload.updated_at === 'string' ? payload.updated_at : new Date().toISOString()
    const { error } = await supabase
      .from('tasks')
      .update({ is_deleted: true, updated_at: updatedAt })
      .eq('id', op.taskId)
      .eq('owner_id', ownerId)
    if (error) throw error
    return
  }

  const remoteRow = {
    id: op.taskId,
    owner_id: ownerId,
    title: payload.title as string,
    task_date: payload.task_date as string,
    task_time: (payload.task_time as string) || null,
    status: payload.status as 'pending' | 'completed',
    is_deleted: false,
    updated_at: payload.updated_at as string,
  }

   if (op.op === 'create') {
     const { error } = await supabase.from('tasks').upsert(remoteRow, { onConflict: 'id' })
     if (error) throw error
   } else if (op.op === 'update') {
     const { error } = await supabase
       .from('tasks')
       .update({
         title: payload.title,
         task_date: payload.task_date,
         task_time: (payload.task_time as string) || null,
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
    // Single round-trip: own tasks + tasks shared with me (Phase 3, Step 3.2).
    // The RPC is incremental via p_since, so this stays cheap on every sync.
    const { data, error } = await supabase.rpc('get_my_tasks', { p_since: lastSync })

    if (error) throw error

    if (!data || data.length === 0) {
      const now = new Date().toISOString()
      setLastSync(now)
      return { pulled: 0, success: true }
    }

    let pulled = 0
    const db = getDb()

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
        task_time: (remoteRow.task_time as string) ?? '',
        status: (remoteRow.status as 'pending' | 'completed') ?? 'pending',
        is_deleted: remoteRow.is_deleted ? 1 : 0,
        is_shared: remoteRow.is_shared ? 1 : 0,
        owner_name: (remoteRow.owner_name as string | null) ?? null,
        updated_at: updatedAt,
      }

      upsertTask(taskRow)
      pulled += 1
    }

    const now = new Date().toISOString()
    setLastSync(now)

    useSyncStore.getState().setLastSync(new Date().toISOString())
    // Pull writes (completions, soft-deletes, edits from other devices) land
    // without any realtime event — bump the refresh trigger so open screens
    // re-query the local DB instead of waiting for the next focus.
    if (pulled > 0) {
      useTaskRefreshStore.getState().refresh()
    }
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

export async function ensureTaskSynced(
  taskId: string,
): Promise<{ ok: boolean; error?: string }> {
  const user = useAuthStore.getState().user
  if (!user) {
    return { ok: false, error: 'No authenticated user' }
  }

  const localRow = getRawTaskById(taskId)
  if (!localRow) {
    return { ok: false, error: 'Task not found locally' }
  }

  if (localRow.owner_id !== user.id) {
    return { ok: false, error: 'Not the owner of this task' }
  }

  await push()

  const { error: selectError } = await supabase
    .from('tasks')
    .select('id')
    .eq('id', taskId)
    .eq('owner_id', user.id)
    .single()

  if (!selectError) {
    return { ok: true }
  }

  const payload = {
    id: taskId,
    owner_id: user.id,
    title: localRow.title,
    task_date: localRow.task_date,
    task_time: (localRow.task_time as string) || null,
    status: localRow.status,
    is_deleted: false,
    updated_at: localRow.updated_at,
  }

  syncQueue.enqueue(taskId, 'create', payload)
  const pushResult = await push()

  if (!pushResult.networkOk) {
    return { ok: false, error: 'Network error — check your connection and try again.' }
  }

  const { error: verifyError } = await supabase
    .from('tasks')
    .select('id')
    .eq('id', taskId)
    .eq('owner_id', user.id)
    .single()

  if (verifyError) {
    return { ok: false, error: 'Could not sync the task to the server. Try again.' }
  }

  return { ok: true }
}
