-- Migration 001: Initial schema for TaskCollab.
-- Creates profiles and tasks tables with RLS + auto-profile trigger.
-- Idempotent: safe to re-run on projects with partial setup.
-- Run in Supabase SQL editor.

begin;

-- 1. profiles ------------------------------------------------------------------

create table if not exists public.profiles (
  id         uuid primary key references auth.users on delete cascade,
  email      text,
  created_at timestamp with time zone default now()
);

-- Add columns that may be missing from an older profiles table.
alter table public.profiles add column if not exists name       text;
alter table public.profiles add column if not exists avatar_url text;

alter table public.profiles enable row level security;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  using (auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

-- Auto-create a profile row when a new user signs up.
-- Uses an exception handler so auth never fails even if the table is mis-configured.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, name)
  values (NEW.id, NEW.email, (NEW.raw_user_meta_data ->> 'name'))
  on conflict (id) do nothing;
  return NEW;
exception
  when others then
    return NEW;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. tasks ---------------------------------------------------------------------

create table if not exists public.tasks (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users on delete cascade,
  title       text not null,
  task_date   date not null,
  task_time   time,
  status      text not null default 'pending'
    check (status in ('pending', 'completed')),
  alarm_enabled boolean not null default true,
  is_deleted  boolean not null default false,
  updated_at  timestamp with time zone default now()
);

alter table public.tasks enable row level security;

create index if not exists idx_tasks_owner_date on public.tasks(owner_id, task_date);
create index if not exists idx_tasks_owner_updated_at on public.tasks(owner_id, updated_at);

drop policy if exists "Users can read their own tasks" on public.tasks;
create policy "Users can read their own tasks"
  on public.tasks for select
  using (auth.uid() = owner_id);

drop policy if exists "Users can insert their own tasks" on public.tasks;
create policy "Users can insert their own tasks"
  on public.tasks for insert
  with check (auth.uid() = owner_id);

drop policy if exists "Users can update their own tasks" on public.tasks;
create policy "Users can update their own tasks"
  on public.tasks for update
  using (auth.uid() = owner_id);

drop policy if exists "Users can delete their own tasks" on public.tasks;
create policy "Users can delete their own tasks"
  on public.tasks for delete
  using (auth.uid() = owner_id);

commit;
