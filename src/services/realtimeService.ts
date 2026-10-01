import { supabase } from '../lib/supabase'
import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { upsertTask, getTaskById, getDb } from '../db/database'
import type { TaskRow } from '../db/types'
import { useTaskRefreshStore } from '../store/taskRefreshStore'

let channel: RealtimeChannel | null = null

type TaskPayload = {
  id: string
  owner_id: string
  title: string
  task_date: string
  task_time: string
  status: string
  is_deleted: boolean
  updated_at: string
}

export function subscribe(userId: string): RealtimeChannel | null {
  unsubscribe()

  channel = supabase
    .channel(`tasks-changes:${userId}`)
    .on(
      'postgres_changes' as const,
      {
        event: '*' as const,
        schema: 'public',
        table: 'tasks',
        filter: `owner_id=eq.${userId}`,
      },
      (payload: RealtimePostgresChangesPayload<TaskPayload>) =>
        handleRemoteChange(payload),
    )
    .subscribe((status) => {
      console.log('[RealtimeService] Subscription status:', status)
    })

  return channel
}

export function unsubscribe(): void {
  if (channel) {
    supabase.removeChannel(channel)
    channel = null
  }
}

function handleRemoteChange(payload: RealtimePostgresChangesPayload<TaskPayload>): void {
  if (payload.eventType === 'DELETE') {
    const old = payload.old
    if (!old || !old.id) return
    try {
      const db = getDb()
      const now = new Date().toISOString()
      db.runSync(
        'UPDATE tasks SET is_deleted = 1, updated_at = ? WHERE id = ? AND owner_id = ?',
        [now, old.id, old.owner_id ?? ''],
      )
      useTaskRefreshStore.getState().refresh()
    } catch (err) {
      console.warn('RealtimeService: failed to apply DELETE:', err)
    }
    return
  }

  if (!payload.new || !payload.new.id) return

  const remoteRow = payload.new
  const taskId = remoteRow.id
  const ownerId = remoteRow.owner_id
  const updatedAt = remoteRow.updated_at

  const existing = getTaskById(taskId)
  if (existing && existing.updated_at >= updatedAt) {
    return
  }

  const taskRow: TaskRow = {
    id: taskId,
    owner_id: ownerId,
    title: remoteRow.title,
    task_date: remoteRow.task_date,
    task_time: remoteRow.task_time,
    status: (remoteRow.status as 'pending' | 'completed') ?? 'pending',
    is_deleted: remoteRow.is_deleted ? 1 : 0,
    updated_at: updatedAt,
  }

  try {
    upsertTask(taskRow)
    useTaskRefreshStore.getState().refresh()
  } catch (err) {
    console.warn('RealtimeService: failed to upsert task:', err)
  }
}

// supabase-js v2 automatically reconnects channels after network interruptions.
// On CHANNEL_ERROR the client retries with exponential backoff. This means
// realtime subscriptions will re-establish without manual intervention.
