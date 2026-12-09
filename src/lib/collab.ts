import { isPastDate } from '../utils/date'
import { getTaskById } from '../db/database'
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

/** SQLSTATE 23503 — foreign key violation (task not on the server). */
export function isForeignKeyViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = (error as { code?: string }).code
  return code === '23503'
}

/** One incoming collab_requests row as returned by the REST API. */
export type IncomingRequest = {
  id: string
  from_uid: string
  to_uid: string
  to_email: string
  task_id: string
  task_title: string | null
  task_date: string | null
  status: string
  created_at: string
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
  return (data ?? []) as IncomingRequest[]
}

/**
 * ALL incoming requests regardless of status. The Inbox uses this to reconcile
 * its local cache with server truth after every fetch: a request resolved
 * elsewhere (accepted on another device, rejected while offline) must stop
 * showing as pending instead of being re-upserted as 'pending' forever.
 */
export async function fetchAllIncomingRequests(toUid: string) {
  const { data, error } = await supabase
    .from('collab_requests')
    .select('id, from_uid, to_uid, to_email, task_id, task_title, task_date, status, created_at')
    .eq('to_uid', toUid)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as IncomingRequest[]
}

/**
 * Single receiver transition ('accepted' | 'rejected').
 *
 * `.select('id')` is load-bearing: PostgREST updates that match zero rows
 * (wrong id, RLS filtered the row out, request already resolved elsewhere)
 * return NO error by default. Without the verification the Inbox would report
 * success while the server row stayed 'pending', and the request would
 * reappear on the next load — the exact "Reject doesn't work" symptom.
 */
async function setRequestStatus(id: string, status: 'accepted' | 'rejected'): Promise<void> {
  const { data, error } = await supabase
    .from('collab_requests')
    .update({ status })
    .eq('id', id)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) {
    throw new Error('the server did not apply the update (row missing or blocked by security rules)')
  }
}

/** Accept → 'accepted' (server trigger inserts the collaborator row). */
export async function acceptCollabRequest(id: string): Promise<void> {
  await setRequestStatus(id, 'accepted')
}

/** Reject → 'rejected'. RLS only allows the receiver to set these two values. */
export async function rejectCollabRequest(id: string): Promise<void> {
  await setRequestStatus(id, 'rejected')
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
  const task = getTaskById(input.taskId)
  if (!task || task.owner_id !== input.fromUid || isPastDate(task.task_date) || task.id.startsWith('default:')) {
    throw new Error('This task is unavailable to share.')
  }
  const { error } = await supabase.from('collab_requests').insert({
    from_uid: input.fromUid,
    to_uid: input.toUid,
    to_email: input.toEmail,
    task_id: input.taskId,
    task_title: task.title,
    task_date: task.task_date,
    status: 'pending',
  })
  if (error) throw error
}