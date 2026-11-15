-- Migration 006: repair + verify realtime wiring for cross-device live sync.
--
-- Symptom this addresses: a change made on one device never appears on the
-- other device until a manual pull-to-refresh (or an app restart). The app's
-- client pipeline (subscribe -> local write -> UI refresh) is wired; the most
-- common silent server-side cause is that a table is not a member of the
-- `supabase_realtime` publication — Postgres only streams tables that are in
-- it, and a missing member is NOT an error anywhere the app can see.
--
-- Safe to run repeatedly (idempotent). The final SELECT is the verification:
-- every row must show in_realtime_publication = true, pub_insert/update/delete
-- = true, and replica_identity = 'f'.

-- 1. Add tables to the publication (no-op when already present).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tasks'
  ) then
    alter publication supabase_realtime add table public.tasks;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'task_collaborators'
  ) then
    alter publication supabase_realtime add table public.task_collaborators;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'collab_requests'
  ) then
    alter publication supabase_realtime add table public.collab_requests;
  end if;
end $$;

-- 2. Replica identity full: UPDATE/DELETE events must carry the old row so the
--    receiving device can authorize and apply them (delete propagation).
alter table public.tasks              replica identity full;
alter table public.task_collaborators replica identity full;
alter table public.collab_requests    replica identity full;

-- 3. Verification — paste this result back. All three rows must be
--    in_realtime_publication = true, all pub_* = true, replica_identity = 'f'.
select
  c.relname                       as table_name,
  p.pubname is not null           as in_realtime_publication,
  coalesce(pub.pubinsert, false)  as pub_insert,
  coalesce(pub.pubupdate, false)  as pub_update,
  coalesce(pub.pubdelete, false)  as pub_delete,
  c.relreplident                  as replica_identity  -- 'f' = full
from pg_class c
join pg_namespace n
  on n.oid = c.relnamespace
left join pg_publication_tables p
  on p.pubname     = 'supabase_realtime'
 and p.schemaname  = n.nspname
 and p.tablename   = c.relname
left join pg_publication pub
  on pub.pubname = 'supabase_realtime'
where n.nspname = 'public'
  and c.relname in ('tasks', 'task_collaborators', 'collab_requests')
order by c.relname;
