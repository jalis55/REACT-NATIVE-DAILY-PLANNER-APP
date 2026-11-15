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

export function syncAll(): Promise<SyncResult> {
  if (syncInFlight) return syncInFlight
  syncInFlight = runSyncAll().finally(() => { syncInFlight = null })
  return syncInFlight
}

async function runSyncAll(): Promise<SyncResult> {
  const userId = useAuthStore.getState().user?.id
  const pushResult = await push()
  if (useAuthStore.getState().user?.id !== userId) {
    return { pushed: pushResult.pushed, pulled: 0, success: false }
  }
  const pullResult = await pull()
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

export function push(): Promise<{ pushed: number; networkOk: boolean }> {
  if (pushInFlight) return pushInFlight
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
    return { pushed: 0, networkOk: true }
  }

  const latestOps = syncQueue.latestOpPerTask(ops)
  let pushed = 0
  let networkOk = true

  for (const op of latestOps) {
    // Stop immediately if the user signed out mid-push: the queue was wiped.
    if (useAuthStore.getState().user?.id !== user.id) {
      return { pushed, networkOk }
    }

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
      if (useAuthStore.getState().user?.id !== user.id) return { pushed, networkOk: false }
      // Acknowledge only the snapshot sent. Edits made during the request
      // have newer queue IDs and must survive for the next push.
      syncQueue.remove(ops.filter((entry) => entry.taskId === op.taskId && entry.id <= op.id).map((entry) => entry.id))
      pushed += 1
    } catch (err) {
      // Keep failed writes, including auth/server errors. Dropping an op here
      // silently loses offline work and lets a subsequent pull overwrite it.
      console.warn(`SyncService: retaining failed op for task ${op.taskId}:`, err)
      networkOk = false
      break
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
      .select('id').single()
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
       .select('id').single()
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
    // Fetch every page before advancing the cursor. A server row cap can
    // otherwise strand tasks that share the boundary timestamp forever.
    const data: Record<string, unknown>[] = []
    const pageSize = 500
    for (let offset = 0; ; offset += pageSize) {
      const { data: page, error } = await supabase
        .rpc('get_my_tasks', { p_since: lastSync })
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

    if (!data || data.length === 0) return { pulled: 0, success: true }

    let pulled = 0
    const db = getDb()
    const pendingIds = new Set(syncQueue.getAllQueuedOps().map((op) => op.taskId))
    let newestTimestamp = lastSync

    for (const remoteRow of data as Record<string, unknown>[]) {
      const taskId = remoteRow.id as string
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

    // Use a server-returned timestamp, never the device clock or response
    // completion time. Overlap the boundary so equal timestamps are replayed.
    setLastSync(new Date(Date.parse(newestTimestamp) - 1).toISOString())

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
