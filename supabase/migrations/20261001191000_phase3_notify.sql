-- Migration 005: Phase 3, Step 3.7 - push notifications for collab events.
--
--   * device_tokens        (new - Expo push tokens, one row per device)
--   * collab_notify_config (new - single-row function URL holder, no secrets)
--   * notify_collab_event  (new - pg_net fan-out trigger to the notify-collab
--                           Edge Function; external side effect only, data
--                           consistency stays in Postgres triggers)
--
-- Fires on:
--   * collab_requests INSERT                     -> notify receiver (request_received)
--   * collab_requests UPDATE pending -> accepted -> notify sender   (request_accepted)
--   * tasks UPDATE pending -> completed          -> notify collaborators (task_completed)
--
-- Constraints:
--   * Fan-out failures NEVER roll back user writes (guarded perform + exception).
--   * No secrets in SQL - the anon key lives in the vault, referenced by id.
--   * Idempotent: safe to re-run.
--
-- Setup (after deploying the Edge Function, same SQL-editor flow as 001-004):
--   1. Enable pg_net (Dashboard -> Database -> Extensions) if the CREATE
--      EXTENSION below is not permitted.
--   2. Store the anon key in the vault (Dashboard -> SQL):
--        select vault.create_secret('<ANON-KEY>', 'supabase_anon_key');
--   3. Point the trigger at the deployed function (Dashboard -> SQL):
--        update public.collab_notify_config
--        set function_url = 'https://<PROJECT-REF>.supabase.co/functions/v1/notify-collab',
--            anon_key_secret_id = (
--              select id from vault.decrypted_secrets
--              where name = 'supabase_anon_key' limit 1
--            )
--        where id = 1;

begin;

-- pg_net may already be enabled (Dashboard -> Database -> Extensions) or the
-- SQL-editor role may lack CREATE EXTENSION. Either way this must not abort the
-- migration: the trigger's HTTP call is already exception-guarded, so a missing
-- extension degrades to "no push" instead of a broken schema.
do $$
begin
  create extension if not exists pg_net with schema extensions;
exception
  when others then
    raise notice 'pg_net not created (enable it in Dashboard -> Database -> Extensions for push fan-out): %', sqlerrm;
end $$;

create table if not exists public.device_tokens (
  user_id    uuid not null references auth.users on delete cascade,
  token      text not null,
  created_at timestamp with time zone default now(),
  primary key (user_id, token)
);

alter table public.device_tokens enable row level security;

drop policy if exists "device_tokens_self_all" on public.device_tokens;
create policy "device_tokens_self_all"
  on public.device_tokens for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.collab_notify_config (
  id                 smallint primary key default 1 check (id = 1),
  function_url       text default null,
  anon_key_secret_id uuid default null
);

alter table public.collab_notify_config enable row level security;

drop policy if exists "collab_notify_config_no_client_access" on public.collab_notify_config;
create policy "collab_notify_config_no_client_access"
  on public.collab_notify_config for all
  to authenticated
  using (false)
  with check (false);

insert into public.collab_notify_config (id)
  values (1)
  on conflict (id) do nothing;

alter table public.collab_notify_config add column if not exists function_url text;
alter table public.collab_notify_config add column if not exists anon_key_secret_id uuid;

create or replace function public.notify_collab_event()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, vault, net
as $$
declare
  v_url  text;
  v_key  text;
  v_body jsonb;
begin
  if tg_table_name = 'collab_requests' and tg_op = 'INSERT' then
    v_body := jsonb_build_object(
      'kind', 'request_received',
      'request_id', NEW.id, 'from_uid', NEW.from_uid,
      'to_uid', NEW.to_uid, 'task_id', NEW.task_id,
      'task_title', NEW.task_title
    );
  elsif tg_table_name = 'collab_requests' and tg_op = 'UPDATE'
    and OLD.status = 'pending' and NEW.status = 'accepted' then
    v_body := jsonb_build_object(
      'kind', 'request_accepted',
      'request_id', NEW.id, 'from_uid', NEW.from_uid,
      'to_uid', NEW.to_uid, 'task_id', NEW.task_id,
      'task_title', NEW.task_title
    );
  elsif tg_table_name = 'tasks' and tg_op = 'UPDATE'
    and OLD.status = 'pending' and NEW.status = 'completed'
    and coalesce(NEW.is_deleted, false) = false then
    v_body := jsonb_build_object(
      'kind', 'task_completed',
      'task_id', NEW.id, 'owner_id', NEW.owner_id,
      'task_title', NEW.title
    );
  else
    return NEW;
  end if;

  select function_url into v_url from public.collab_notify_config where id = 1;
  if v_url is null or v_url = '' or v_url like '%<PROJECT-REF>%' then
    return NEW;
  end if;

  select decrypted_secret into v_key
  from vault.decrypted_secrets
  where id = (select anon_key_secret_id from public.collab_notify_config where id = 1);
  if v_key is null or v_key = '' then
    return NEW;
  end if;

  begin
    perform net.http_post(
      url     := v_url,
      body    := v_body,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', v_key,
        'Authorization', 'Bearer ' || v_key
      ),
      timeout_milliseconds := 5000
    );
  exception
    when others then
      null;
  end;

  return NEW;
end;
$$;

drop trigger if exists on_collab_request_notify on public.collab_requests;
create trigger on_collab_request_notify
  after insert or update on public.collab_requests
  for each row
  execute procedure public.notify_collab_event();

drop trigger if exists on_task_completed_notify on public.tasks;
create trigger on_task_completed_notify
  after update on public.tasks
  for each row
  execute procedure public.notify_collab_event();

commit;
