import { keepTaskConflictCopy } from '../db/repository'
import { isPastDate } from '../utils/date'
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
  removeTaskCascade,
  upsertCollabRequest,
  upsertFriendship,
  pruneFriendships,
} from '../db/database'
import type { TaskRow, CollabRequestRow } from '../db/types'
import { useSyncStore } from '../store/syncStore'
import { useAuthStore } from '../store/authStore'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { useCollabStore } from '../store/collabStore'
import { useFriendsStore } from '../store/friendsStore'
import { fetchAllIncomingRequests } from '../lib/collab'
import { fetchMyFriendships, fetchFriendProfiles } from '../lib/friends'

type SyncResult = { pushed: number; pulled: number; success: boolean }
let syncInFlight: Promise<SyncResult> | null = null
const RECONCILE_INTERVAL_MS = 5 * 60_000
let lastReconcile: { userId: string; time: number } | undefined

export function syncAll(): Promise<SyncResult> {
  if (syncInFlight) return syncInFlight
  syncInFlight = runSyncAll().finally(() => { syncInFlight = null })
  return syncInFlight
}

async function runSyncAll(): Promise<SyncResult> {
  const userId = useAuthStore.getState().user?.id
  if (!userId || useSyncStore.getState().isOnline === false) {
    return { pushed: 0, pulled: 0, success: false }
  }
  const pushResult = await push()
  if (useAuthStore.getState().user?.id !== userId) {
    return { pushed: pushResult.pushed, pulled: 0, success: false }
  }
  const now = Date.now()
  const reconcile = lastReconcile?.userId !== userId || now - lastReconcile.time >= RECONCILE_INTERVAL_MS
  const pullResult = await pull(reconcile)
  if (reconcile && pullResult.success) lastReconcile = { userId, time: now }
  // Inbox convergence: reconcile collab requests + the badge on every sync so
  // something resolved on another device (accepted/rejected over there)
  // stops showing here without opening the Inbox. Best-effort: a failure
  // here must never fail the task sync itself.
  await pullCollabRequests()
  await pullFriendships()
  const success = pushResult.networkOk === false ? false : pullResult.success
  return { pushed: pushResult.pushed, pulled: pullResult.pulled, success }
}

/**
 * Mirror ALL incoming requests (every status) into the local DB so the Inbox
 * and the tab badge converge to server truth — same reconciliation the Inbox
 * screen does on focus, now on every background/resume/periodic sync.
 */
async function pullCollabRequests(): Promise<void> {
  const user = useAuthStore.getState().user
  if (!user) return
  try {
    const remote = await fetchAllIncomingRequests(user.id)
    if (useAuthStore.getState().user?.id !== user.id) return
    for (const r of remote) {
      upsertCollabRequest({
        id: r.id,
        from_uid: r.from_uid,
        to_uid: r.to_uid,
        to_email: r.to_email ?? '',
        task_id: r.task_id,
        task_title: r.task_title ?? '',
        task_date: r.task_date ?? null,
        status: r.status as CollabRequestRow['status'],
        created_at: r.created_at,
      })
    }
    useCollabStore.getState().refreshPendingCount()
  } catch (err) {
    console.warn('SyncService: collab request sync failed:', err)
  }
}

/**
 * Mirror every friendship I'm a party of, denormalizing the other party's
 * name/email for offline display, then prune rows the server no longer has
 * (friendships are never created locally, so absent = gone for real).
 */
async function pullFriendships(): Promise<void> {
  const user = useAuthStore.getState().user
  if (!user) return
  try {
    const rows = await fetchMyFriendships(user.id)
    const otherUids = rows.map((r) => (r.from_uid === user.id ? r.to_uid : r.from_uid))
    const profiles = await fetchFriendProfiles(otherUids)

    // Signed out (and local data wiped) while this was in flight — drop it.
    if (useAuthStore.getState().user?.id !== user.id) return

    for (const r of rows) {
      const friendUid = r.from_uid === user.id ? r.to_uid : r.from_uid
      const profile = profiles[friendUid]
      upsertFriendship({
        id: r.id,
        from_uid: r.from_uid,
        to_uid: r.to_uid,
        status: r.status === 'accepted' ? 'accepted' : 'pending',
        created_at: r.created_at,
        friend_uid: friendUid,
        friend_name: profile?.name ?? null,
        friend_email: profile?.email ?? null,
      })
    }
    pruneFriendships(rows.map((r) => r.id))
    useFriendsStore.getState().refresh()
  } catch (err) {
    console.warn('SyncService: friendship sync failed:', err)
  }
}

let pushInFlight: Promise<{ pushed: number; networkOk: boolean }> | null = null

let resolvingConflict: Promise<unknown> | null = null

export function push(): Promise<{ pushed: number; networkOk: boolean }> {
  if (pushInFlight) return pushInFlight
  if (resolvingConflict) return resolvingConflict.catch(() => {}).then(() => push())
  pushInFlight = pushQueuedOps().finally(() => { pushInFlight = null })
  return pushInFlight
}

async function pushQueuedOps(): Promise<{ pushed: number; networkOk: boolean }> {
  const user = useAuthStore.getState().user
  if (!user) {
    return { pushed: 0, networkOk: true }
  }

  const ops = syncQueue.getAllQueuedOps()
  if (ops.length === 0) {
    useSyncStore.getState().setConflictIds([])
    useSyncStore.getState().setFailedCount(0)
    return { pushed: 0, networkOk: true }
  }

  let pushed = 0
  let networkOk = true
  let failedCount = 0
  const conflictIds: string[] = []

  // Snapshot which edits to send, then re-read each entry for the base
  // revision recorded when its predecessor was acknowledged.
  for (const [taskId, entries] of syncQueue.groupByTaskId(ops)) {
    for (const { id } of entries) {
      if (useAuthStore.getState().user?.id !== user.id) return { pushed, networkOk: false }
      const op = syncQueue.getQueuedOp(id)
      if (!op) continue
      if (op.payload.owner_id !== user.id || taskId.startsWith('default:')) {
        failedCount += 1
        break
      }
      try {
        const revision = await applyRemoteOp(op, user.id)
        if (useAuthStore.getState().user?.id !== user.id) return { pushed, networkOk: false }
        syncQueue.acknowledge(op, revision)
        pushed += 1
      } catch (err) {
        if (useAuthStore.getState().user?.id !== user.id) return { pushed, networkOk: false }
        // Keep this task's queue in order. Other tasks can still synchronize.
        console.warn(`SyncService: retaining unsent task ${taskId}:`, err)
        networkOk = false
        failedCount += 1
        if (err instanceof TaskSyncConflict) conflictIds.push(taskId)
        break
      }
    }
  }

  useSyncStore.getState().setConflictIds(conflictIds)
  useSyncStore.getState().setFailedCount(failedCount)
  useSyncStore.getState().setPendingCount(getPendingOpsCount())
  return { pushed, networkOk }
}

const taskFields = 'id, owner_id, title, task_date, task_time, status, is_deleted, updated_at'

class TaskSyncConflict extends Error {}

async function readRemoteTask(taskId: string, ownerId: string) {
  const { data, error } = await supabase.from('tasks').select(taskFields)
    .eq('id', taskId).eq('owner_id', ownerId).maybeSingle()
  if (error) throw error
  if (useAuthStore.getState().user?.id !== ownerId) throw new Error('Account changed during sync')
  return data
}

async function applyRemoteOp(op: QueueEntry, ownerId: string): Promise<string> {
  const { payload } = op
  const remote = await readRemoteTask(op.taskId, ownerId)

  const fields = op.op === 'delete' ? { is_deleted: true } : {
    title: payload.title,
    task_date: payload.task_date,
    task_time: payload.task_time || null,
    status: payload.status,
    is_deleted: payload.is_deleted === 1,
  }
  const matches = remote && Object.entries(fields).every(([key, value]) => {
    if (key === 'task_time' && typeof value === 'string' && value.length === 5) {
      return remote[key] === value || remote[key] === `${value}:00`
    }
    return (remote as Record<string, unknown>)[key] === value
  })
  // An identical row also covers retry after a successful write whose
  // response was lost. A different row must still match the exact edit base.
  if (matches && typeof remote.updated_at === 'string') return remote.updated_at
  if (op.op === 'create' ? !!remote : !remote || typeof payload.base_updated_at !== 'string') {
    throw new TaskSyncConflict('Task changed on another device or has no verified edit base.')
  }

  // A queued operation was authorized when the user made it. It can still
  // sync after midnight, provided its base remains current on the server.
  const revision = typeof payload.sync_revision === 'string'
    ? payload.sync_revision
    : new Date(Math.max(Date.now(), Date.parse(remote?.updated_at ?? '') + 1 || 0)).toISOString()
  if (!payload.sync_revision) syncQueue.prepare(op, revision)
  const changes = { ...fields, updated_at: revision }
  const { data, error } = op.op === 'create'
    ? await supabase.from('tasks').insert({ ...changes, id: op.taskId, owner_id: ownerId })
      .select('updated_at').single()
    : await supabase.from('tasks').update(changes).eq('id', op.taskId)
      .eq('owner_id', ownerId).eq('updated_at', String(payload.base_updated_at)).select('updated_at').maybeSingle()
  if (error) throw error
  if (!data) throw new TaskSyncConflict('Task revision changed.')
  return data.updated_at
}

export async function inspectTaskConflict(taskId: string) {
  const ownerId = useAuthStore.getState().user?.id
  if (!ownerId) throw new Error('Sign in to review the sync conflict.')
  const remote = await readRemoteTask(taskId, ownerId)
  const local = getRawTaskById(taskId)
  const entries = syncQueue.getAllQueuedOps().filter((entry) => entry.taskId === taskId)
  const latest = entries[entries.length - 1]
  if (!local || local.owner_id !== ownerId || !latest) throw new Error('This change is no longer pending.')
  return {
    local,
    remote: remote ? {
      ...remote,
      task_time: remote.task_time?.slice(0, 5) ?? '',
      is_deleted: remote.is_deleted ? 1 : 0,
    } as TaskRow : null,
    queueId: latest.id,
  }
}

export function resolveTaskConflict(review: Awaited<ReturnType<typeof inspectTaskConflict>>) {
  if (resolvingConflict) return Promise.reject(new Error('Another conflict is being saved.'))
  const save = (async () => {
    if (pushInFlight) await pushInFlight
    const current = await inspectTaskConflict(review.local.id)
    if (current.queueId !== review.queueId || current.remote?.updated_at !== review.remote?.updated_at) {
      throw new Error('The task changed during review. Open the conflict again.')
    }
    const copy = keepTaskConflictCopy(current.local, current.remote)
    return copy
  })().finally(() => { resolvingConflict = null })
  resolvingConflict = save
  return save.then((copy) => {
    const state = useSyncStore.getState()
    state.setConflictIds(state.conflictIds.filter((id) => id !== review.local.id))
    state.setPendingCount(getPendingOpsCount())
    useTaskRefreshStore.getState().refresh()
    void syncAll()
    return copy
  })
}

export async function pull(reconcile = false): Promise<{ pulled: number; success: boolean }> {
  const user = useAuthStore.getState().user
  if (!user) {
    return { pulled: 0, success: true }
  }

  const lastSync = getLastSync()

  try {
    // Membership changes need a full read periodically because accepting or
    // revoking a share does not bump the task's updated_at timestamp.
    const sharedAtStart = reconcile
      ? getDb().getAllSync<{ id: string; updated_at: string }>(
        'SELECT id, updated_at FROM tasks WHERE owner_id <> ?', [user.id],
      )
      : []
    // The usual RPC read remains incremental.
    // Fetch every page before advancing the cursor. A server row cap can
    // otherwise strand tasks that share the boundary timestamp forever.
    const data: Record<string, unknown>[] = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const { data: page, error } = await supabase
        .rpc('get_my_tasks', { p_since: reconcile ? null : lastSync })
        .order('updated_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1)
      if (error) throw error
      if (useAuthStore.getState().user?.id !== user.id) return { pulled: 0, success: false }
      data.push(...(page ?? []))
      if (!page || page.length < pageSize) break
    }

    // Signed out (and local data wiped) while the RPC was in flight — do NOT
    // re-populate the database with the previous account's tasks.
    if (useAuthStore.getState().user?.id !== user.id) {
      return { pulled: 0, success: true }
    }

    if (data.length === 0 && !reconcile) return { pulled: 0, success: true }

    let pulled = 0
    const db = getDb()
    const visibleIds = new Set<string>()
    const pendingIds = new Set(syncQueue.getAllQueuedOps().map((op) => op.taskId))
    let newestTimestamp = lastSync

    for (const remoteRow of data as Record<string, unknown>[]) {
      const taskId = remoteRow.id as string
      visibleIds.add(taskId)
      const updatedAt = remoteRow.updated_at as string
      if (Date.parse(updatedAt) > Date.parse(newestTimestamp)) newestTimestamp = updatedAt
      if (pendingIds.has(taskId)) continue

      const existing = db.getFirstSync<TaskRow>('SELECT * FROM tasks WHERE id = ?', [
        taskId,
      ])

      if (existing && Date.parse(existing.updated_at) >= Date.parse(updatedAt)) {
        continue
      }

      const taskRow: TaskRow = {
        id: taskId,
        owner_id: remoteRow.owner_id as string,
        title: remoteRow.title as string,
        task_date: remoteRow.task_date as string,
        task_time: typeof remoteRow.task_time === 'string' ? remoteRow.task_time.slice(0, 5) : '',
        status: (remoteRow.status as 'pending' | 'completed') ?? 'pending',
        is_deleted: remoteRow.is_deleted ? 1 : 0,
        is_shared: remoteRow.is_shared ? 1 : 0,
        owner_name: (remoteRow.owner_name as string | null) ?? null,
        updated_at: updatedAt,
      }

      upsertTask(taskRow)
      pulled += 1
    }

    // Use a server-returned timestamp, never the device clock or response
    // completion time. Overlap the boundary so equal timestamps are replayed.
    if (Date.parse(newestTimestamp) > Date.parse(lastSync)) setLastSync(new Date(Date.parse(newestTimestamp) - 1).toISOString())

    for (const shared of sharedAtStart) {
      if (visibleIds.has(shared.id) || pendingIds.has(shared.id)) continue
      const current = getRawTaskById(shared.id)
      if (!current || current.updated_at !== shared.updated_at || current.owner_id === user.id) continue
      removeTaskCascade(shared.id)
      pulled += 1
    }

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

  const available = () => {
    const row = getRawTaskById(taskId)
    return useAuthStore.getState().user?.id === user.id && row?.owner_id === user.id &&
      !row.is_deleted && !taskId.startsWith('default:') && !isPastDate(row.task_date)
  }
  if (!available()) return { ok: false, error: 'Only your current and future tasks can be shared.' }
  await push()
  if (!available()) return { ok: false, error: 'This task is no longer available to share.' }
  if (syncQueue.getAllQueuedOps().some((op) => op.taskId === taskId)) {
    return { ok: false, error: 'This task has unsynced changes. Connect and try again after it syncs.' }
  }
  const { data, error } = await supabase.from('tasks').select('id')
    .eq('id', taskId).eq('owner_id', user.id).eq('is_deleted', false).maybeSingle()
  return !error && data
    ? { ok: true }
    : { ok: false, error: 'Could not verify the task online. Try again when connected.' }
}
