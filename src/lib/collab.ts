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