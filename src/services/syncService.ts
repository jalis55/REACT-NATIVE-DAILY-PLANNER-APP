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
  preserveLocalAlarmState,
} from '../db/database'
import type { TaskRow } from '../db/types'
import { useSyncStore } from '../store/syncStore'
import { useAuthStore } from '../store/authStore'
import { addSyncFailureBreadcrumb, clearRetryCount, Sentry } from '../lib/sentry'

/** A task's queued ops collapsed down to the single write we actually send. */
type ResolvedOp = {
  taskId: string
  /** 'create' is sent as an upsert — a task must never be lost to a collapsed op. */
  op: 'create' | 'update' | 'delete'
  payload: Record<string, unknown>
}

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

  const resolvedOps = resolveOps(ops)
  let pushed = 0
  let networkOk = true

  for (const resolved of resolvedOps) {
    // Owner guard: never write to a task I don't own (collaborators are
    // read-only; RLS would reject it anyway — drop the op instead of retrying).
    const localRow = getRawTaskById(resolved.taskId)
    const payloadOwnerId =
      typeof resolved.payload.owner_id === 'string' ? resolved.payload.owner_id : undefined
    const taskOwnerId = localRow?.owner_id ?? payloadOwnerId
    if (taskOwnerId !== undefined && taskOwnerId !== user.id) {
      syncQueue.removeAllForTask(resolved.taskId)
      continue
    }

    try {
      await applyRemoteOp(resolved, user.id)
      syncQueue.removeAllForTask(resolved.taskId)
      clearRetryCount(resolved.taskId)
      pushed += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)

      if (/network|failed to fetch|unable to resolve/i.test(message)) {
        addSyncFailureBreadcrumb(resolved.op, resolved.taskId)
        networkOk = false
        break
      }

      if (/401|403|RLS|policy/i.test(message)) {
        addSyncFailureBreadcrumb(resolved.op, resolved.taskId)
        syncQueue.removeAllForTask(resolved.taskId)
        pushed += 1
        continue
      }

      addSyncFailureBreadcrumb(resolved.op, resolved.taskId)
      console.warn(`SyncService: dropping failed op for task ${resolved.taskId}:`, err)
      syncQueue.removeAllForTask(resolved.taskId)
    }
  }

  useSyncStore.getState().setPendingCount(getPendingOpsCount())
  return { pushed, networkOk }
}

/**
 * Collapse a task's queued ops into the single write we actually send.
 *
 * A pending `create` is NEVER collapsed into a later `update`/`delete`: the
 * update would match 0 rows server-side (the row was never inserted) and
 * PostgREST reports that as success, silently stranding the task off-server —
 * which then breaks any dependent write, e.g. `collab_requests.task_id`, whose
 * FK to `tasks(id)` raises 23503. Ops are only removed after they succeed, so
 * a queued `create` always means "not on the server yet".
 *
 * Sending it as an upsert with the local row (the authoritative full state,
 * including a collapsed soft-delete) is idempotent and also repairs tasks
 * stranded by earlier builds.
 */
function resolveOps(ops: QueueEntry[]): ResolvedOp[] {
  const resolved: ResolvedOp[] = []

  for (const taskOps of syncQueue.groupByTaskId(ops).values()) {
    const latest = taskOps.reduce((max, cur) => (cur.createdAt >= max.createdAt ? cur : max))
    const hasPendingCreate = taskOps.some((o) => o.op === 'create')

    if (!hasPendingCreate) {
      resolved.push({ taskId: latest.taskId, op: latest.op, payload: latest.payload })
      continue
    }

    // The local row carries the full state; a collapsed `delete` payload is
    // partial (no title/task_date) and would fail NOT NULL on insert.
    const local = getRawTaskById(latest.taskId)
    resolved.push({
      taskId: latest.taskId,
      op: 'create',
      payload: local ? rowToPayload(local) : latest.payload,
    })
  }

  return resolved
}

/** Full-state payload from the local row (single source of truth for a create). */
function rowToPayload(row: TaskRow): Record<string, unknown> {
  return {
    id: row.id,
    owner_id: row.owner_id,
    title: row.title,
    task_date: row.task_date,
    task_time: row.task_time,
    status: row.status,
    alarm_enabled: row.alarm_enabled ? 1 : 0,
    is_deleted: row.is_deleted,
    updated_at: row.updated_at,
  }
}

/**
 * Postgres rejects '' for a `time` column (22007: invalid input syntax for
 * type time: ""). Tasks created without a time store '' locally, so pushing
 * them used to fail and the op was dropped — the task then never existed
 * server-side. '' must be sent as NULL.
 */
function normalizeTaskTime(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function remoteRow(resolved: ResolvedOp, ownerId: string): Record<string, unknown> {
  const payload = resolved.payload
  return {
    id: resolved.taskId,
    owner_id: ownerId,
    title: payload.title as string,
    task_date: payload.task_date as string,
    task_time: normalizeTaskTime(payload.task_time),
    status: payload.status as 'pending' | 'completed',
    alarm_enabled: payload.alarm_enabled !== undefined ? payload.alarm_enabled : true,
    is_deleted: payload.is_deleted === 1 || payload.is_deleted === true,
    updated_at: payload.updated_at as string,
  }
}

async function applyRemoteOp(resolved: ResolvedOp, ownerId: string): Promise<void> {
  const { taskId, op } = resolved

  if (op === 'delete') {
    // Soft delete only; if the row isn't there, there's nothing to propagate.
    const { error } = await supabase
      .from('tasks')
      .update({ is_deleted: true })
      .eq('id', taskId)
      .eq('owner_id', ownerId)
      .select('id')
    if (error) throw error
    return
  }

  if (op === 'create') {
    // Upsert, not insert: a re-delivered create (e.g. after a crash between the
    // write and the queue clear) must not fail the whole batch.
    const { error } = await supabase
      .from('tasks')
      .upsert(remoteRow(resolved, ownerId), { onConflict: 'id' })
    if (error) throw error
    return
  }

  const row = remoteRow(resolved, ownerId)
  const { data, error } = await supabase
    .from('tasks')
    .update({
      title: row.title,
      task_date: row.task_date,
      task_time: row.task_time,
      status: row.status,
      is_deleted: row.is_deleted,
      updated_at: row.updated_at,
    })
    .eq('id', taskId)
    .eq('owner_id', ownerId)
    .select('id')
  if (error) throw error

  if (!data || data.length === 0) {
    // 0 rows = the task isn't on the server (never pushed, or stranded by the
    // collapse bug). PostgREST reports that as success, so self-heal with an
    // upsert rather than losing the write forever.
    const local = getRawTaskById(taskId)
    const healed = local ? rowToPayload(local) : resolved.payload
    const { error: healError } = await supabase
      .from('tasks')
      .upsert(remoteRow({ taskId, op: 'create', payload: healed }, ownerId), {
        onConflict: 'id',
      })
    if (healError) throw healError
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
           task_time: (remoteRow.task_time as string) ?? '',
           status: (remoteRow.status as 'pending' | 'completed') ?? 'pending',
           is_deleted: remoteRow.is_deleted ? 1 : 0,
           is_shared: remoteRow.is_shared ? 1 : 0,
           owner_name: (remoteRow.owner_name as string | null) ?? null,
           updated_at: updatedAt,
           alarm_enabled: remoteRow.alarm_enabled ? 1 : 0,
         }

         upsertTask(preserveLocalAlarmState(taskRow))
        pulled += 1
      }

      const now = new Date().toISOString()
      setLastSync(now)
    })

    useSyncStore.getState().setLastSync(new Date().toISOString())
    return { pulled, success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)

    Sentry.addBreadcrumb({
      category: 'sync.pull_failed',
      message: 'Pull failed',
      data: {
        op_type: 'pull',
      },
      level: 'warning',
    })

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

export type TaskSyncResult = {
  synced: boolean
  reason?: 'network' | 'missing' | 'unauthenticated'
}

function isNetworkError(message: string): boolean {
  return /network|failed to fetch|unable to resolve/i.test(message)
}

/**
 * Guarantee a task exists server-side before a write that depends on it.
 *
 * `collab_requests.task_id` has an FK to `tasks(id)`, so inserting a share
 * request for a task that hasn't been pushed yet fails with 23503. Flush the
 * queue first, then confirm the row is actually readable (i.e. it exists and is
 * owned by me) before the caller inserts the dependent row.
 */
export async function ensureTaskSynced(taskId: string): Promise<TaskSyncResult> {
  const user = useAuthStore.getState().user
  if (!user) return { synced: false, reason: 'unauthenticated' }

  try {
    const { networkOk } = await push()
    if (!networkOk) return { synced: false, reason: 'network' }

    if (await taskExistsRemote(taskId)) return { synced: true }

    // Self-heal: a task created by a build with the push bug has no queued ops
    // left, so it can never re-appear on its own. Re-enqueue the create from the
    // local row (the authoritative state) and flush once more.
    const local = getRawTaskById(taskId)
    if (!local || local.owner_id !== user.id || local.is_deleted === 1) {
      return { synced: false, reason: 'missing' }
    }

    syncQueue.enqueue(taskId, 'create', rowToPayload(local))
    const retry = await push()
    if (!retry.networkOk) return { synced: false, reason: 'network' }

    return (await taskExistsRemote(taskId))
      ? { synced: true }
      : { synced: false, reason: 'missing' }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { synced: false, reason: isNetworkError(message) ? 'network' : 'missing' }
  }
}

/** True when the task is readable server-side (exists and visible to me). */
async function taskExistsRemote(taskId: string): Promise<boolean> {
  const { data, error } = await supabase.from('tasks').select('id').eq('id', taskId).maybeSingle()
  if (error) {
    if (isNetworkError(error.message)) throw new Error(error.message)
    return false
  }
  return !!data
}
