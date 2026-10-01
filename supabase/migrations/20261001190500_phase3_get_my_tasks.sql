-- Migration 004: Phase 3, Step 3.2 — get_my_tasks() RPC.
--
-- Single-round-trip pull: my own tasks OR tasks shared with me through
-- task_collaborators. Tasks are never duplicated — this only *reads* rows.
--
--   * owner_name  — denormalized for the read-only owner badge (Step 3.6)
--   * is_shared   — computed here: owner_id <> auth.uid()
--   * p_since     — optional incremental-sync cursor (keeps pulls cheap)
--   * SECURITY DEFINER — required: Supabase intentionally blocks API roles from
--     schema auth ("you can bypass it using a security definer function",
--     docs/guides/troubleshooting/database-api-42501-errors), so an invoker
--     function calling auth.uid() would fail with 42501. The WHERE clause is an
--     exact transcription of the tasks RLS predicate (owner OR collaborator via
--     task_collaborators) evaluated against auth.uid() = caller's JWT, so the
--     caller only ever receives rows RLS would have given them anyway.
--     Set search_path pins resolution against search_path hijacking.
--
-- Idempotent: drop + create. Run in Supabase SQL editor (same flow as 001-003).

begin;

-- No argument list: drops the single existing overload whatever its signature.
drop function if exists public.get_my_tasks;

create function public.get_my_tasks(
  p_since timestamp with time zone default null
)
returns table (
  id            uuid,
  owner_id      uuid,
  owner_name    text,
  title         text,
  task_date     date,
  task_time     text,
  status        text,
  alarm_enabled boolean,
  is_deleted    boolean,
  updated_at    timestamp with time zone,
  is_shared     boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    t.id,
    t.owner_id,
    p.name                              as owner_name,
    t.title,
    t.task_date,
    coalesce(to_char(t.task_time, 'HH24:MI'), '') as task_time,  -- normalize to local "HH:MM"
    t.status,
    t.alarm_enabled,
    t.is_deleted,
    t.updated_at,
    (t.owner_id <> auth.uid())          as is_shared
  from public.tasks t
  left join public.profiles p on p.id = t.owner_id
  where (
      t.owner_id = auth.uid()
      or t.id in (
        select tc.task_id
        from public.task_collaborators tc
        where tc.user_id = auth.uid()
      )
    )
    and (p_since is null or t.updated_at > p_since)
  order by t.updated_at asc;
$$;

-- Callable by signed-in users only.
revoke execute on function public.get_my_tasks(timestamp with time zone) from public, anon;
grant  execute on function public.get_my_tasks(timestamp with time zone) to authenticated;

commit;
