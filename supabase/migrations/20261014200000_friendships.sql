-- Migration 007: friendships — the "friends" social layer (Phase 1).
--
-- A pending row IS the friend request; 'accepted' IS a friendship. The table
-- mirrors collab_requests structurally so the app can reuse the exact same
-- request/accept/badge/realtime machinery.
--
-- Privacy note: this adds NO new data visibility. Friends can only do what
-- any signed-in user could already do (search by email, share a task) —
-- this just removes the email-typing step. Reject/cancel = DELETE the row
-- (no 'rejected' status to audit); accept = the receiver flips status.
--
-- Safe to re-run. The final SELECT is the verification: one row with
-- in_realtime_publication = true and replica_identity = 'f'.

begin;

create table if not exists public.friendships (
  id         uuid primary key default gen_random_uuid(),
  from_uid   uuid not null references auth.users(id) on delete cascade,
  to_uid     uuid not null references auth.users(id) on delete cascade,
  status     text not null default 'pending'
             check (status in ('pending', 'accepted')),
  created_at timestamp with time zone not null default now(),
  constraint friendships_no_self check (from_uid <> to_uid),
  constraint friendships_unique_pair unique (from_uid, to_uid)
);

create index if not exists idx_friendships_to_uid   on public.friendships (to_uid);
create index if not exists idx_friendships_from_uid on public.friendships (from_uid);

alter table public.friendships enable row level security;

-- RLS: parties-only. Single-table policies, so unlike tasks/task_collaborators
-- there is no policy cycle to break — no security-definer helper needed.

drop policy if exists "friendships_select_parties" on public.friendships;
create policy "friendships_select_parties"
  on public.friendships for select
  to authenticated
  using (auth.uid() = from_uid or auth.uid() = to_uid);

-- Sender only, and only ever as 'pending': nobody can forge a friendship
-- (with check status = 'pending' = "you cannot accept your own request").
drop policy if exists "friendships_insert_sender" on public.friendships;
create policy "friendships_insert_sender"
  on public.friendships for insert
  to authenticated
  with check (auth.uid() = from_uid and status = 'pending');

-- Receiver accepts — and accepting is the only thing they may write.
drop policy if exists "friendships_update_receiver" on public.friendships;
create policy "friendships_update_receiver"
  on public.friendships for update
  to authenticated
  using (auth.uid() = to_uid)
  with check (auth.uid() = to_uid and status = 'accepted');

-- Either party may delete: sender cancels a pending request, receiver
-- rejects it, anyone unfriends after acceptance.
drop policy if exists "friendships_delete_parties" on public.friendships;
create policy "friendships_delete_parties"
  on public.friendships for delete
  to authenticated
  using (auth.uid() = from_uid or auth.uid() = to_uid);

-- Replica identity full: UPDATE/DELETE realtime events carry the old row, so
-- the other device can authorize and apply them (same as tasks/requests).
alter table public.friendships replica identity full;

-- Realtime publication (idempotent pattern from migrations 003/006).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships'
  ) then
    alter publication supabase_realtime add table public.friendships;
  end if;
end $$;

commit;

-- Verification — paste this back: one row, in_realtime_publication = true,
-- pub_insert/update/delete = true, replica_identity = 'f'.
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
  and c.relname = 'friendships';
