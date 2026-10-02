import { supabase } from '../lib/supabase'
import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import {
  upsertTask,
  getRawTaskById,
  upsertTaskCollaborator,
  removeTaskCollaborator,
  upsertCollabRequest,
  removeCollabRequest,
  removeTaskCascade,
} from '../db/database'
import type { TaskRow, CollabRequestRow } from '../db/types'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { useCollabStore } from '../store/collabStore'

let channel: RealtimeChannel | null = null
let inboxChannel: RealtimeChannel | null = null

type TaskPayload = {
  id: string
  owner_id: string
  title: string
  task_date: string
  task_time: string | null
  status: string
  is_deleted: boolean
  updated_at: string
}

type CollabPayload = {
  task_id: string
  user_id: string
  added_at: string | null
}

type RequestPayload = CollabRequestRow

export function subscribe(userId: string): RealtimeChannel | null {
  unsubscribe()

  // Phase 3 (Step 3.3): single 'collab' channel for all collaboration events.
  // No client-side filter on tasks — shared tasks belong to another owner, so
  // `owner_id=eq.me` would miss them. Realtime authorizes every event against
  // each subscriber's RLS; the server decides what this device may see.
  channel = supabase
    .channel('collab')
    .on(
      'postgres_changes' as const,
      { event: '*' as const, schema: 'public', table: 'tasks' },
      (payload: RealtimePostgresChangesPayload<TaskPayload>) =>
        applyRemoteTask(payload, userId),
    )
    .on(
      'postgres_changes' as const,
      { event: '*' as const, schema: 'public', table: 'task_collaborators' },
      (payload: RealtimePostgresChangesPayload<CollabPayload>) =>
        void applyRemoteCollab(payload, userId),
    )
    .on(
      'postgres_changes' as const,
      { event: '*' as const, schema: 'public', table: 'collab_requests' },
      (payload: RealtimePostgresChangesPayload<RequestPayload>) =>
        applyRemoteRequest(payload),
    )
    .subscribe((status) => {
      console.log('[RealtimeService] Subscription status:', status)
    })

  // Step 3.5: spec-literal subscription filtered on to_uid=me. Idempotent
  // with the 'collab' channel above (applyRemoteRequest upserts, so a
  // duplicate delivery is harmless); kept so the Inbox intent is explicit
  // even if the global channel is ever narrowed.
  inboxChannel = supabase
    .channel('collab-inbox')
    .on(
      'postgres_changes' as const,
      {
        event: '*' as const,
        schema: 'public',
        table: 'collab_requests',
        filter: `to_uid=eq.${userId}`,
      },
      (payload: RealtimePostgresChangesPayload<RequestPayload>) => applyRemoteRequest(payload),
    )
    .subscribe((status) => {
      console.log('[RealtimeService] Inbox subscription status:', status)
    })

  return channel
}

export function unsubscribe(): void {
  if (channel) {
    supabase.removeChannel(channel)
    channel = null
  }
  if (inboxChannel) {
    supabase.removeChannel(inboxChannel)
    inboxChannel = null
  }
}

function applyRemoteTask(
  payload: RealtimePostgresChangesPayload<TaskPayload>,
  meId: string,
): void {
  if (payload.eventType === 'DELETE') {
    const old = payload.old
    if (!old || !old.id) return
    try {
      // Row is gone server-side — remove it locally (never leave a soft husk).
      // Collaborators may not receive this event at all (the cascade removes
      // their task_collaborators row before event authorization runs) — their
      // removal path is the task_collaborators DELETE handler below.
      removeTaskCascade(old.id)
      useTaskRefreshStore.getState().refresh()
    } catch (err) {
      console.warn('RealtimeService: failed to remove deleted task:', err)
    }
    return
  }

  if (!payload.new || !payload.new.id) return

  const remoteRow = payload.new
  const updatedAt = remoteRow.updated_at
  if (!updatedAt) return

  const existing = getRawTaskById(remoteRow.id)
  if (existing && existing.updated_at >= updatedAt) {
    return
  }

  const taskRow: TaskRow = {
    id: remoteRow.id,
    owner_id: remoteRow.owner_id,
    title: remoteRow.title,
    task_date: remoteRow.task_date,
    task_time: normalizeTime(remoteRow.task_time),
    status: (remoteRow.status as 'pending' | 'completed') ?? 'pending',
    is_deleted: remoteRow.is_deleted ? 1 : 0,
    is_shared: remoteRow.owner_id === meId ? 0 : 1,
    owner_name: existing?.owner_name ?? null,
    updated_at: updatedAt,
  }

  try {
    upsertTask(taskRow)
    useTaskRefreshStore.getState().refresh()
  } catch (err) {
    console.warn('RealtimeService: failed to upsert task:', err)
  }
}

/** Postgres `time` serializes as "HH:MM:SS"; local code expects "HH:MM". */
function normalizeTime(value: unknown): string {
  if (typeof value !== 'string' || !value) return ''
  return value.length >= 5 ? value.slice(0, 5) : value
}

async function applyRemoteCollab(
  payload: RealtimePostgresChangesPayload<CollabPayload>,
  meId: string,
): Promise<void> {
  if (payload.eventType === 'DELETE') {
    const old = payload.old
    if (!old || !old.task_id || !old.user_id) return
    try {
      removeTaskCollaborator(old.task_id, old.user_id)
      if (old.user_id === meId) {
        // My membership is gone: access revoked (or the task itself was
        // deleted and the join row cascaded) — stop showing the task.
        removeTaskCascade(old.task_id)
      }
      useTaskRefreshStore.getState().refresh()
    } catch (err) {
      console.warn('RealtimeService: failed to apply collaborator DELETE:', err)
    }
    return
  }

  const row = payload.new
  if (!row || !row.task_id || !row.user_id) return

  try {
    upsertTaskCollaborator(row.task_id, row.user_id, row.added_at ?? new Date().toISOString())
    if (row.user_id === meId) {
      // Step 3.3: I was added as a collaborator — fetch that task once
      // (RLS now allows it) and insert it locally.
      await fetchSharedTaskOnce(row.task_id, meId)
    }
    useTaskRefreshStore.getState().refresh()
  } catch (err) {
    console.warn('RealtimeService: failed to apply collaborator INSERT:', err)
  }
}

async function fetchSharedTaskOnce(taskId: string, meId: string): Promise<void> {
  const { data, error } = await supabase.from('tasks').select('*').eq('id', taskId).maybeSingle()
  if (error) throw error
  if (!data) return // already gone (deleted between event and fetch)

  const ownerId = data.owner_id as string
  let ownerName: string | null = null
  if (ownerId !== meId) {
    const profile = await supabase.from('profiles').select('name').eq('id', ownerId).maybeSingle()
    ownerName = profile.data?.name ?? null
  }

  upsertTask({
    id: data.id as string,
    owner_id: ownerId,
    title: data.title as string,
    task_date: data.task_date as string,
    task_time: normalizeTime(data.task_time),
    status: (data.status as 'pending' | 'completed') ?? 'pending',
    is_deleted: data.is_deleted ? 1 : 0,
    is_shared: ownerId === meId ? 0 : 1,
    owner_name: ownerName,
    updated_at: data.updated_at as string,
  })
}

function applyRemoteRequest(payload: RealtimePostgresChangesPayload<RequestPayload>): void {
  if (payload.eventType === 'DELETE') {
    const old = payload.old
    if (!old || !old.id) return
    try {
      removeCollabRequest(old.id)
      useCollabStore.getState().refreshPendingCount()
    } catch (err) {
      console.warn('RealtimeService: failed to remove collab request:', err)
    }
    return
  }

  const row = payload.new
  if (!row || !row.id) return

  try {
    // RLS only lets me see requests I'm a party of — mirror them locally so
    // the Inbox (Step 3.5) reads offline-first.
    upsertCollabRequest({
      id: row.id,
      from_uid: row.from_uid,
      to_uid: row.to_uid,
      to_email: row.to_email ?? '',
      task_id: row.task_id,
      task_title: row.task_title ?? '',
      task_date: row.task_date ?? null,
      status: row.status ?? 'pending',
      created_at: row.created_at ?? new Date().toISOString(),
    })
    useCollabStore.getState().refreshPendingCount()
  } catch (err) {
    console.warn('RealtimeService: failed to upsert collab request:', err)
  }
}

// supabase-js v2 automatically reconnects channels after network interruptions.
// On CHANNEL_ERROR the client retries with exponential backoff. This means
// realtime subscriptions will re-establish without manual intervention.
