import { supabase } from './supabase'

export type ProfileSearchResult = {
  id: string
  name: string | null
  email: string | null
}

export type SendRequestInput = {
  fromUid: string
  toUid: string
  toEmail: string
  taskId: string
  taskTitle: string
  taskDate: string | null
}

/**
 * Exact-match lookup by email (Step 3.4 spec: .select('id,name,email').eq('email', input)).
 * GoTrue stores emails lowercased, so normalize before comparing.
 */
export async function searchProfileByEmail(email: string): Promise<ProfileSearchResult[]> {
  const query = email.trim().toLowerCase()
  if (!query) return []
  const { data, error } = await supabase.from('profiles').select('id, name, email').eq('email', query)
  if (error) throw error
  return (data ?? []) as ProfileSearchResult[]
}

/**
 * User ids the SearchUsers list must skip: people already collaborating on the
 * task and people with a pending request (server uniqueness enforces it anyway —
 * this just keeps the UI honest).
 */
export async function getTaskShareExclusions(taskId: string): Promise<{
  collaboratorIds: string[]
  pendingRequestIds: string[]
}> {
  const [collabRes, requestRes] = await Promise.all([
    supabase.from('task_collaborators').select('user_id').eq('task_id', taskId),
    supabase.from('collab_requests').select('to_uid').eq('task_id', taskId).eq('status', 'pending'),
  ])
  if (collabRes.error) throw collabRes.error
  if (requestRes.error) throw requestRes.error
  return {
    collaboratorIds: (collabRes.data ?? []).map((r) => r.user_id as string),
    pendingRequestIds: (requestRes.data ?? []).map((r) => r.to_uid as string),
  }
}

/** SQLSTATE 23505 — unique (from_uid, to_uid, task_id) already exists. */
export function isRequestAlreadySent(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = (error as { code?: string }).code
  const message = (error as { message?: string }).message ?? ''
  return code === '23505' || /duplicate key value/i.test(message)
}

/**
 * SQLSTATE 23503 — the FK `collab_requests.task_id -> tasks(id)` failed.
 * The task isn't on the server yet (never pushed, or a push that silently
 * failed). Callers should flush the sync queue and retry rather than
 * surfacing the raw Postgres error.
 */
export function isTaskNotSynced(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = (error as { code?: string }).code
  const message = (error as { message?: string }).message ?? ''
  return (
    code === '23503' ||
    /violates foreign key constraint/i.test(message) ||
    /Key is not present in table/i.test(message)
  )
}

/** Spec query: incoming pending requests, newest first. */
export async function fetchIncomingRequests(toUid: string) {
  const { data, error } = await supabase
    .from('collab_requests')
    .select('id, from_uid, to_uid, to_email, task_id, task_title, task_date, status, created_at')
    .eq('to_uid', toUid)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as {
    id: string
    from_uid: string
    to_uid: string
    to_email: string
    task_id: string
    task_title: string | null
    task_date: string | null
    status: string
    created_at: string
  }[]
}

/** Accept → 'accepted' (server trigger inserts the collaborator row). */
export async function acceptCollabRequest(id: string): Promise<void> {
  const { error } = await supabase.from('collab_requests').update({ status: 'accepted' }).eq('id', id)
  if (error) throw error
}

/** Reject → 'rejected'. RLS only allows the receiver to set these two values. */
export async function rejectCollabRequest(id: string): Promise<void> {
  const { error } = await supabase.from('collab_requests').update({ status: 'rejected' }).eq('id', id)
  if (error) throw error
}

/** Resolve sender display names for the Inbox (rows denormalize only to_uid's email). */
export async function fetchSenderNames(fromUids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(fromUids)]
  if (unique.length === 0) return {}
  const { data, error } = await supabase.from('profiles').select('id, name, email').in('id', unique)
  if (error) throw error
  const names: Record<string, string> = {}
  for (const row of (data ?? []) as ProfileSearchResult[]) {
    names[row.id] = row.name || row.email || 'Someone'
  }
  return names
}
/** Insert a pending share request. RLS independently enforces sender + status. */
export async function sendCollabRequest(input: SendRequestInput): Promise<void> {
  const { error } = await supabase.from('collab_requests').insert({
    from_uid: input.fromUid,
    to_uid: input.toUid,
    to_email: input.toEmail,
    task_id: input.taskId,
    task_title: input.taskTitle,
    task_date: input.taskDate,
    status: 'pending',
  })
  if (error) throw error
}