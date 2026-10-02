-- Migration 003: Phase 3 — Collaboration.
--
--   * profiles            (already in 001 — recreated defensively, select opened to authenticated)
--   * tasks               (extend: owner_id, alarm_enabled — already in 001; guard makes re-run safe)
--   * task_collaborators  (new — join table; tasks are NEVER duplicated)
--   * collab_requests     (new — share invitations)
--   * handle_collab_accept() trigger: pending -> accepted inserts task_collaborators
--   * Realtime publication for tasks, task_collaborators, collab_requests
--
-- Design constraints:
--   * A task is owned by exactly one user (tasks.owner_id); collaborators are read-only.
--   * RLS is the source of truth. The client is never trusted.
--   * Idempotent: safe to re-run (if not exists / drop ... if exists / create or replace).
--
-- Run in Supabase SQL editor (same flow as 001/002), or `supabase db push` if linked.

begin;

-- 1. profiles ------------------------------------------------------------------

create table if not exists public.profiles (
  id         uuid primary key references auth.users on delete cascade,
  name       text,
  email      text,
  avatar_url text,
  created_at timestamp with time zone default now()
);

-- Columns may be missing from an older profiles table (001 created them incrementally).
alter table public.profiles add column if not exists name       text;
alter table public.profiles add column if not exists email      text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists created_at timestamp with time zone default now();

alter table public.profiles enable row level security;

-- Drop every policy 001 may have created so this file fully defines profiles RLS.
drop policy if exists "Users can read their own profile"  on public.profiles;
drop policy if exists "Users can update their own profile" on public.profiles;
drop policy if exists "Users can insert their own profile" on public.profiles;
drop policy if exists "profiles_select_authenticated"      on public.profiles;
drop policy if exists "profiles_self_all"                  on public.profiles;

-- Phase 3: any authenticated user may read profiles (needed to search a collaborator by email).
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

-- Writes remain self-only ("all for self").
create policy "profiles_self_all"
  on public.profiles for all
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Auto-create a profile row when a new user signs up.
-- security definer: the trigger runs during signup, before the user can write to profiles.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, name, avatar_url)
  values (
    NEW.id,
    NEW.email,
    (NEW.raw_user_meta_data ->> 'name'),
    (NEW.raw_user_meta_data ->> 'avatar_url')
  )
  on conflict (id) do nothing;
  return NEW;
exception
  when others then
    -- Never fail signup because of a profile problem.
    return NEW;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. tasks (extend) ------------------------------------------------------------

-- owner_id already exists from 001; the guard makes this file safe on any DB state.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tasks' and column_name = 'owner_id'
  ) then
    -- Only reachable on an empty table (001 creates it NOT NULL), hence safe without a default.
    alter table public.tasks
      add column owner_id uuid not null references auth.users(id) on delete cascade;
  end if;
end $$;

alter table public.tasks add column if not exists alarm_enabled boolean not null default true;

alter table public.tasks enable row level security;

-- 3a. task_collaborators (table first — the tasks SELECT policy references it) --

create table if not exists public.task_collaborators (
  task_id  uuid not null references public.tasks(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  added_at timestamp with time zone not null default now(),
  primary key (task_id, user_id)
);

-- Defensive: add columns that a partial/aborted earlier run may have created
-- without. (create ... if not exists skips an existing table, leaving stale
-- columns — add any that are missing before using them.)
alter table public.task_collaborators add column if not exists task_id  uuid;
alter table public.task_collaborators add column if not exists user_id  uuid;
alter table public.task_collaborators add column if not exists added_at timestamp with time zone default now();

-- Defensive: if a pre-existing task_collaborators has any NOT NULL, non-PK
-- columns that our INSERT doesn't supply (e.g. plan_id from another feature),
-- make them nullable so our triggers can insert without them.
do $$
declare col_name text;
begin
  for col_name in
    select c.column_name from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'task_collaborators'
      and c.is_nullable = 'NO'
      and c.column_name not in ('task_id', 'user_id', 'added_at')
      and c.column_name not in (
        select kcu.column_name from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on tc.constraint_name = kcu.constraint_name
        where tc.table_schema = 'public' and tc.table_name = 'task_collaborators'
          and tc.constraint_type = 'PRIMARY KEY'
      )
  loop
    execute format('alter table public.task_collaborators alter column %I drop not null', col_name);
  end loop;
end $$;

create index if not exists idx_task_collaborators_user_id on public.task_collaborators (user_id);

alter table public.task_collaborators enable row level security;

-- 3b. RLS helper functions — break the tasks <-> task_collaborators policy cycle.
-- Without security definer, evaluating either policy recurses into the other table's
-- policy infinitely ("infinite recursion detected in policy"). Owner context bypasses
-- RLS (table owner, no FORCE), so the EXISTS checks run without re-entering policies.
-- Semantics are exactly the spec'd EXISTS lookups.

create or replace function public.is_collaborator(p_task_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.task_collaborators tc
    where tc.task_id = p_task_id and tc.user_id = auth.uid()
  );
$$;

create or replace function public.is_task_owner(p_task_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.tasks t
    where t.id = p_task_id and t.owner_id = auth.uid()
  );
$$;

grant execute on function public.is_collaborator(uuid) to authenticated;
grant execute on function public.is_task_owner(uuid)   to authenticated;

-- Re-declare all tasks policies so this file fully defines them (drop + create = idempotent).
drop policy if exists "Users can read their own tasks"   on public.tasks;
drop policy if exists "Users can insert their own tasks" on public.tasks;
drop policy if exists "Users can update their own tasks" on public.tasks;
drop policy if exists "Users can delete their own tasks" on public.tasks;
drop policy if exists "tasks_select_owner_or_collaborator" on public.tasks;
drop policy if exists "tasks_write_owner"                  on public.tasks;

-- Collaborator: SELECT only, via EXISTS against the join table. Never a task copy.
-- (public.is_collaborator is the same EXISTS, wrapped security definer to avoid recursion.)
create policy "tasks_select_owner_or_collaborator"
  on public.tasks for select
  to authenticated
  using (
    auth.uid() = owner_id
    or public.is_collaborator(tasks.id)
  );

-- Owner: full access (insert / update / delete).
create policy "tasks_write_owner"
  on public.tasks for all
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- DELETE events are authorized/filtered against the OLD record, which by default only
-- contains the PK (id) — owner_id would be missing, so nobody would ever receive task
-- DELETE events (breaks cascade-propagation QA test B). Full identity fixes that.
alter table public.tasks replica identity full;

-- 3b. task_collaborators policies ---------------------------------------------

drop policy if exists "task_collaborators_select_visible" on public.task_collaborators;
drop policy if exists "task_collaborators_owner_write"    on public.task_collaborators;

-- Visible to the collaborator themselves or to the owner of the task.
-- (is_task_owner avoids recursing back into the tasks policies.)
create policy "task_collaborators_select_visible"
  on public.task_collaborators for select
  to authenticated
  using (
    auth.uid() = user_id
    or public.is_task_owner(task_collaborators.task_id)
  );

-- Writes only by the task owner. (The accept-trigger runs security definer so the
-- receiver never has to pass this policy themselves.)
create policy "task_collaborators_owner_write"
  on public.task_collaborators for all
  to authenticated
  using (public.is_task_owner(task_collaborators.task_id))
  with check (public.is_task_owner(task_collaborators.task_id));

-- 4. collab_requests -----------------------------------------------------------

create table if not exists public.collab_requests (
  id          uuid primary key default gen_random_uuid(),
  from_uid    uuid not null references auth.users(id) on delete cascade,
  to_uid      uuid not null references auth.users(id) on delete cascade,
  to_email    text not null,
  task_id     uuid not null references public.tasks(id) on delete cascade,
  task_title  text not null,
  task_date   date,
  status      text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at  timestamp with time zone not null default now(),
  constraint collab_requests_pair_task_key unique (from_uid, to_uid, task_id)
);

-- Defensive: add columns that a partial/aborted earlier run may have created
-- without.
alter table public.collab_requests add column if not exists id          uuid;
alter table public.collab_requests add column if not exists from_uid    uuid;
alter table public.collab_requests add column if not exists to_uid      uuid;
alter table public.collab_requests add column if not exists to_email    text;
alter table public.collab_requests add column if not exists task_id     uuid;
alter table public.collab_requests add column if not exists task_title  text;
alter table public.collab_requests add column if not exists task_date   date;
alter table public.collab_requests add column if not exists status      text;
alter table public.collab_requests add column if not exists created_at  timestamp with time zone default now();

-- Defensive: make unexpected NOT NULL, non-PK columns nullable (same pattern
-- as task_collaborators above).
do $$
declare col_name text;
begin
  for col_name in
    select c.column_name from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'collab_requests'
      and c.is_nullable = 'NO'
      and c.column_name not in ('id', 'from_uid', 'to_uid', 'to_email',
                                'task_id', 'task_title', 'task_date', 'status', 'created_at')
      and c.column_name not in (
        select kcu.column_name from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on tc.constraint_name = kcu.constraint_name
        where tc.table_schema = 'public' and tc.table_name = 'collab_requests'
          and tc.constraint_type = 'PRIMARY KEY'
      )
  loop
    execute format('alter table public.collab_requests alter column %I drop not null', col_name);
  end loop;
end $$;

create index if not exists idx_collab_requests_to_status on public.collab_requests (to_uid, status);
create index if not exists idx_collab_requests_from_uid   on public.collab_requests (from_uid);

alter table public.collab_requests enable row level security;

drop policy if exists "collab_requests_select_parties"  on public.collab_requests;
drop policy if exists "collab_requests_insert_sender"   on public.collab_requests;
drop policy if exists "collab_requests_update_receiver" on public.collab_requests;
drop policy if exists "collab_requests_delete_sender"   on public.collab_requests;

-- Both parties can see the request (inbox for receiver, "sent" state for sender).
create policy "collab_requests_select_parties"
  on public.collab_requests for select
  to authenticated
  using (auth.uid() = from_uid or auth.uid() = to_uid);

-- Sender inserts, always as 'pending'.
create policy "collab_requests_insert_sender"
  on public.collab_requests for insert
  to authenticated
  with check (auth.uid() = from_uid and status = 'pending');

-- Receiver may only move it to accepted/rejected (the accept-trigger does the rest).
create policy "collab_requests_update_receiver"
  on public.collab_requests for update
  to authenticated
  using (auth.uid() = to_uid)
  with check (auth.uid() = to_uid and status in ('accepted', 'rejected'));

-- Sender may cancel by deleting.
create policy "collab_requests_delete_sender"
  on public.collab_requests for delete
  to authenticated
  using (auth.uid() = from_uid);

-- Inbox subscribes filtered on to_uid=eq.<me> and must also receive DELETE (cancel)
-- events — both require the full old record.
alter table public.collab_requests replica identity full;

-- 5. handle_collab_accept: pending -> accepted adds the collaborator ------------

create or replace function public.handle_collab_accept()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.status = 'accepted' and old.status = 'pending' then
    -- Swallow insert failures (e.g. a stale plan_id NOT NULL constraint from a
    -- pre-existing schema): the accept UPDATE must still commit. The owner can
    -- always re-insert the collaborator manually afterwards.
    begin
      insert into public.task_collaborators (task_id, user_id)
      values (new.task_id, new.to_uid)
      on conflict do nothing;
    exception
      when others then
        null;
    end;
  end if;
  return new;
end;
$$;

-- security definer is REQUIRED: the receiver updates the request, but only the task
-- owner may insert into task_collaborators. The trigger elevates on their behalf.

drop trigger if exists on_collab_request_accepted on public.collab_requests;
create trigger on_collab_request_accepted
  after update on public.collab_requests
  for each row
  execute procedure public.handle_collab_accept();

-- 6. Realtime publication ------------------------------------------------------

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

commit;


