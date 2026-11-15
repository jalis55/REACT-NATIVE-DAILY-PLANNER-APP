import { supabase } from './supabase'
import { isRequestAlreadySent } from './collab'

/** One friendships row as returned by the REST API. */
export type FriendshipDto = {
  id: string
  from_uid: string
  to_uid: string
  status: string
  created_at: string
}

/**
 * What happened after tapping "Add friend":
 *  - 'requested' — a pending row I sent now exists (or already did)
 *  - 'accepted'  — they had already sent ME a request: auto-accepted it
 *  - 'friends'   — an accepted friendship already exists either way
 */
export type SendFriendResult = 'requested' | 'accepted' | 'friends'

/** Every friendship I'm a party of — the local mirror converges from this. */
export async function fetchMyFriendships(meId: string): Promise<FriendshipDto[]> {
  const { data, error } = await supabase
    .from('friendships')
    .select('id, from_uid, to_uid, status, created_at')
    .or(`from_uid.eq.${meId},to_uid.eq.${meId}`)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as FriendshipDto[]
}

/**
 * Profile names/emails for the other parties — same two-step pattern as
 * InboxSenderNames (friendships don't embed profiles: no FK to join on).
 */
export async function fetchFriendProfiles(
  uids: string[],
): Promise<Record<string, { name: string | null; email: string | null }>> {
  const unique = [...new Set(uids)]
  if (unique.length === 0) return {}
  const { data, error } = await supabase.from('profiles').select('id, name, email').in('id', unique)
  if (error) throw error
  const out: Record<string, { name: string | null; email: string | null }> = {}
  for (const p of data ?? []) {
    out[p.id] = { name: (p.name as string | null) ?? null, email: (p.email as string | null) ?? null }
  }
  return out
}

/**
 * Send (or resolve) a friend request. Checks both directions first:
 *  - they're already a friend                -> 'friends'
 *  - THEY sent me a pending request          -> accept it as receiver (RLS
 *    allows to_uid=me to flip status) and return 'accepted'; if I also had
 *    a pending outgoing row, drop it (the pair is now one friendship)
 *  - I already sent one                      -> 'requested' (no duplicate)
 *  - otherwise                               -> insert pending, return 'requested'
 *
 * Returns the resulting server row so the caller can mirror it locally
 * without waiting for the next pull.
 */
export async function sendFriendRequest(
  meId: string,
  toUid: string,
): Promise<{ outcome: SendFriendResult; row: FriendshipDto | null }> {
  const { data, error } = await supabase
    .from('friendships')
    .select('id, from_uid, to_uid, status, created_at')
    .or(`and(from_uid.eq.${meId},to_uid.eq.${toUid}),and(from_uid.eq.${toUid},to_uid.eq.${meId})`)
  if (error) throw error

  const existing = (data ?? []) as FriendshipDto[]
  const mine = existing.find((r) => r.from_uid === meId && r.to_uid === toUid)
  const theirs = existing.find((r) => r.from_uid === toUid && r.to_uid === meId)

  if (mine?.status === 'accepted' || theirs?.status === 'accepted') {
    return { outcome: 'friends', row: existing.find((row) => row.status === 'accepted') ?? null }
  }

  if (theirs) {
    // They already asked me — accept as the receiver.
    const { data: updated, error: upErr } = await supabase
      .from('friendships')
      .update({ status: 'accepted' })
      .eq('id', theirs.id)
      .select('id, from_uid, to_uid, status, created_at')
      .maybeSingle()
    if (upErr) throw upErr
    if (!updated) throw new Error('The friend request is no longer available. Refresh and try again.')
    // A simultaneous pending request from me would leave a stale outgoing row.
    if (mine) {
      await supabase.from('friendships').delete().eq('id', mine.id)
    }
    return { outcome: 'accepted', row: updated ?? null }
  }

  if (mine) {
    return { outcome: 'requested', row: mine }
  }

  const { data: inserted, error: insErr } = await supabase
    .from('friendships')
    .insert({ from_uid: meId, to_uid: toUid, status: 'pending' })
    .select('id, from_uid, to_uid, status, created_at')
    .maybeSingle()
  if (insErr) {
    // 23505 — a concurrent duplicate request already created the row.
    if (isRequestAlreadySent(insErr)) return { outcome: 'requested', row: null }
    throw insErr
  }
  return { outcome: 'requested', row: inserted ?? null }
}

/**
 * Receiver accepts. `.select('id')` is load-bearing (same as
 * setRequestStatus): a 0-row update means the server did NOT apply it —
 * PostgREST reports that as success, which would leave a ghost request.
 */
export async function acceptFriendRequest(id: string): Promise<FriendshipDto> {
  const { data, error } = await supabase
    .from('friendships')
    .update({ status: 'accepted' })
    .eq('id', id)
    .select('id, from_uid, to_uid, status, created_at')
    .maybeSingle()
  if (error) throw error
  if (!data) {
    throw new Error('the server did not apply the update (row missing or already resolved)')
  }
  return data as FriendshipDto
}

/** Reject (incoming), cancel (outgoing), or unfriend — all DELETE, parties-only. */
export async function removeFriendshipRemote(id: string): Promise<void> {
  const { data, error } = await supabase.from('friendships').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data || data.length === 0) {
    throw new Error('the server did not apply the delete (row missing)')
  }
}
