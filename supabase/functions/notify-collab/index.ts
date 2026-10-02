// notify-collab: fan-out for Phase 3 collab events via Expo Push Service.
//
// Invoked by the notify_collab_event Postgres trigger (pg_net) with one of:
//   { kind: 'request_received', request_id, from_uid, to_uid, task_id, task_title }
//   { kind: 'request_accepted', request_id, from_uid, to_uid, task_id, task_title }
//   { kind: 'task_completed', task_id, owner_id, task_title }
//
// Recipients (service-role client, bypasses RLS by design):
//   request_received -> to_uid (the invited collaborator)
//   request_accepted -> from_uid (the task owner who sent the invite)
//   task_completed   -> task_collaborators of task_id (all collaborators)
//
// Secrets (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) live in the function
// environment, never in SQL, never in the client.

import { createClient } from 'npm:@supabase/supabase-js@2.117.2'

type NotifyEvent =
  | {
      kind: 'request_received'
      request_id: string
      from_uid: string
      to_uid: string
      task_id: string
      task_title: string | null
    }
  | {
      kind: 'request_accepted'
      request_id: string
      from_uid: string
      to_uid: string
      task_id: string
      task_title: string | null
    }
  | {
      kind: 'task_completed'
      task_id: string
      owner_id: string
      task_title: string | null
    }

type ExpoPushTicket = {
  status: 'ok' | 'error'
  message?: string
  details?: { error?: string }
}

async function resolveRecipients(
  supabase: ReturnType<typeof createClient>,
  event: NotifyEvent,
): Promise<string[]> {
  if (event.kind === 'request_received') return [event.to_uid]
  if (event.kind === 'request_accepted') return [event.from_uid]
  const { data, error } = await supabase
    .from('task_collaborators')
    .select('user_id')
    .eq('task_id', event.task_id)
  if (error) throw error
  return ((data ?? []) as { user_id: string }[]).map((r) => r.user_id)
}

function buildMessage(
  event: NotifyEvent,
  senderName: string | null,
): { title: string; body: string; data: Record<string, string> } {
  const title = event.task_title ?? 'A task'
  if (event.kind === 'request_received') {
    return {
      title: 'New share request',
      body: (senderName ?? 'Someone') + ' shared "' + title + '" with you.',
      data: { kind: event.kind, task_id: event.task_id, request_id: event.request_id },
    }
  }
  if (event.kind === 'request_accepted') {
    return {
      title: 'Share request accepted',
      body: (senderName ?? 'Someone') + ' accepted your share for "' + title + '".',
      data: { kind: event.kind, task_id: event.task_id, request_id: event.request_id },
    }
  }
  return {
    title: 'Shared task completed',
    body: '"' + title + '" was marked complete by its owner.',
    data: { kind: event.kind, task_id: event.task_id },
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response('Server misconfigured', { status: 500 })
  }

  let event: NotifyEvent
  try {
    event = (await req.json()) as NotifyEvent
  } catch {
    return new Response('Invalid JSON', { status: 400 })
  }
  if (!event || typeof event.kind !== 'string') {
    return new Response('Missing event kind', { status: 400 })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey)

  try {
    const recipientIds = await resolveRecipients(supabase, event)
    if (recipientIds.length === 0) {
      return Response.json({ ok: true, sent: 0, reason: 'no recipients' })
    }

    const { data: tokenRows, error: tokenError } = await supabase
      .from('device_tokens')
      .select('token')
      .in('user_id', recipientIds)
    if (tokenError) throw tokenError
    const tokens = ((tokenRows ?? []) as { token: string }[])
      .map((r) => r.token)
      .filter((t) => t.startsWith('ExponentPushToken['))
    if (tokens.length === 0) {
      return Response.json({ ok: true, sent: 0, reason: 'no push tokens' })
    }

    let senderName: string | null = null
    const nameId =
      event.kind === 'task_completed'
        ? event.owner_id
        : event.kind === 'request_received'
          ? event.from_uid
          : event.to_uid
    const { data: profile } = await supabase
      .from('profiles')
      .select('name')
      .eq('id', nameId)
      .maybeSingle()
    senderName = (profile as { name: string | null } | null)?.name ?? null

    const { title, body, data } = buildMessage(event, senderName)

    const pushRes = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        tokens.map((to) => ({ to, sound: 'default', title, body, data })),
      ),
    })
    if (!pushRes.ok) {
      const text = await pushRes.text()
      console.error('[notify-collab] Expo push error:', pushRes.status, text)
      return new Response('Push provider error', { status: 502 })
    }
    const tickets = (await pushRes.json()) as { data?: ExpoPushTicket[] }
    const receipts = tickets.data ?? []
    const invalid = receipts
      .map((t, i) => ({ t, i }))
      .filter(
        ({ t }) =>
          t.status === 'error' &&
          (t.details?.error === 'DeviceNotRegistered' || t.details?.error === 'InvalidCredentials'),
      )
      .map(({ i }) => tokens[i])
    if (invalid.length > 0) {
      const { error: delError } = await supabase.from('device_tokens').delete().in('token', invalid)
      if (delError) console.error('[notify-collab] token cleanup failed:', delError.message)
    }

    return Response.json({ ok: true, sent: tokens.length, cleaned: invalid.length })
  } catch (err) {
    console.error('[notify-collab] failed:', err)
    return new Response('Internal error', { status: 500 })
  }
})
