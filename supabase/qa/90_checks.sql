-- Phase 3 QA harness: functional + RLS assertions against migrations 001-005.
-- Run as superuser (postgres) after the stub + migrations.

create schema if not exists qa;
drop table if exists qa.results;
create table qa.results (
  label  text primary key,
  ok     boolean,
  detail text
);

create or replace function qa.check(p_label text, p_ok boolean, p_detail text default '')
returns void
language plpgsql
security definer
as $f$
begin
  insert into qa.results (label, ok, detail) values (p_label, coalesce(p_ok, false), p_detail)
  on conflict (label) do update set ok = excluded.ok, detail = excluded.detail;
end
$f$;

grant execute on function qa.check(text, boolean, text) to authenticated;
grant usage on schema qa to authenticated;

-- ===================== seed (simulates Supabase Auth + owner writes) =========
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.com', '{"name": "Alice"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.com',   '{"name": "Bob"}')
on conflict (id) do nothing;

select qa.check(
  'A1 handle_new_user trigger creates profiles',
  (select count(*) from public.profiles
    where id in ('11111111-1111-1111-1111-111111111111',
                 '22222222-2222-2222-2222-222222222222')) = 2,
  (select string_agg(coalesce(name, '<null>'), ',' order by email) from public.profiles)
);

insert into public.tasks (id, owner_id, title, task_date, task_time, status) values
  ('aaaaaaaa-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111',
   'Alice today', '2026-10-02', '09:00', 'pending'),
  ('aaaaaaaa-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111',
   'Alice deleted', '2026-10-02', '10:00', 'pending'),
  ('bbbbbbbb-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
   'Bob today', '2026-10-02', '11:00', 'pending')
on conflict (id) do nothing;

update public.tasks set is_deleted = true
 where id = 'aaaaaaaa-2222-2222-2222-222222222222';

insert into public.device_tokens (user_id, token) values
  ('11111111-1111-1111-1111-111111111111', 'ExponentPushToken[alice-device]'),
  ('22222222-2222-2222-2222-222222222222', 'ExponentPushToken[bob-device]')
on conflict (user_id, token) do nothing;

-- Supabase grants these to authenticated by default.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select on all tables in schema auth to authenticated;

-- Notify fan-out configured (URL + vault-held anon key).
insert into vault.secrets (name, secret)
  values ('supabase_anon_key', 'test-anon-key');

update public.collab_notify_config
   set function_url = 'https://project-ref.supabase.co/functions/v1/notify-collab',
       anon_key_secret_id = (select id from vault.secrets where name = 'supabase_anon_key' limit 1)
 where id = 1;

select qa.check(
  'A2 collab_notify_config row exists and is configured',
  (select count(*) from public.collab_notify_config
    where id = 1 and function_url is not null and anon_key_secret_id is not null) = 1
);

-- ===================== RLS as Alice (non-owner of Bob's task) ================
set role authenticated;
set test.uid = '11111111-1111-1111-1111-111111111111';

select qa.check(
  'B1 profiles are readable by any authenticated user (collaborator search)',
  (select count(*) from public.profiles) = 2,
  'visible=' || (select count(*) from public.profiles)
);

select qa.check(
  'B2 owner sees own tasks incl. soft-deleted',
  (select count(*) from public.tasks
    where owner_id = '11111111-1111-1111-1111-111111111111') = 2,
  'visible=' || (select count(*) from public.tasks)
);

select qa.check(
  'B3 non-collaborator cannot SELECT another owner''s task',
  (select count(*) from public.tasks
    where id = 'bbbbbbbb-1111-1111-1111-111111111111') = 0
);

do $do$
declare v_rows int;
begin
  update public.tasks set title = 'HACKED'
   where id = 'bbbbbbbb-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'B4 non-owner UPDATE is a silent 0-row no-op (no error raised)',
    v_rows = 0, 'rows=' || v_rows
  );
end $do$;

do $do$
declare v_rows int;
begin
  update public.tasks set status = 'completed'
   where id = 'bbbbbbbb-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'B5 non-owner completion toggle is a silent 0-row no-op',
    v_rows = 0, 'rows=' || v_rows
  );
end $do$;

do $do$
declare v_rows int;
begin
  delete from public.tasks where id = 'bbbbbbbb-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'B6 non-owner DELETE is a silent 0-row no-op',
    v_rows = 0, 'rows=' || v_rows
  );
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.task_collaborators (task_id, user_id)
    values ('bbbbbbbb-1111-1111-1111-111111111111',
            '11111111-1111-1111-1111-111111111111');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'B7 self-insert into task_collaborators raises 42501',
    v_code = '42501', 'sqlstate=' || v_code
  );
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.tasks (id, owner_id, title, task_date, status)
    values ('cccccccc-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222',
            'spoofed owner', '2026-10-02', 'pending');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'B8 insert with spoofed owner_id raises 42501',
    v_code = '42501', 'sqlstate=' || v_code
  );
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.device_tokens (user_id, token)
    values ('22222222-2222-2222-2222-222222222222', 'ExponentPushToken[spoof]');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'B9 registering a push token for another user raises 42501',
    v_code = '42501', 'sqlstate=' || v_code
  );
end $do$;

select qa.check(
  'B10 device_tokens are self-only on SELECT',
  (select count(*) from public.device_tokens) = 1
    and (select count(*) from public.device_tokens
          where user_id = '11111111-1111-1111-1111-111111111111') = 1,
  'visible=' || (select count(*) from public.device_tokens)
);

select qa.check(
  'B11 collab_notify_config is not readable by clients',
  (select count(*) from public.collab_notify_config) = 0
);

do $do$
declare v_rows int;
begin
  insert into public.device_tokens (user_id, token)
  values ('11111111-1111-1111-1111-111111111111', 'ExponentPushToken[alice-device]')
  on conflict (user_id, token) do update set created_at = now();
  get diagnostics v_rows = row_count;
  perform qa.check(
    'B12 owner can upsert own device token (onConflict user_id,token)',
    v_rows = 1, 'rows=' || v_rows
  );
end $do$;

-- ===================== owner grants collaborator access ======================
reset role;
set test.uid = '22222222-2222-2222-2222-222222222222';
set role authenticated;

do $do$
declare v_rows int;
begin
  insert into public.task_collaborators (task_id, user_id)
  values ('bbbbbbbb-1111-1111-1111-111111111111',
          '11111111-1111-1111-1111-111111111111')
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  perform qa.check(
    'C1 task owner CAN add a collaborator',
    v_rows = 1, 'rows=' || v_rows
  );
end $do$;

-- ===================== collaborator read-only access =========================
reset role;
set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;

select qa.check(
  'C2 collaborator CAN SELECT the shared task (single row, never duplicated)',
  (select count(*) from public.tasks
    where id = 'bbbbbbbb-1111-1111-1111-111111111111') = 1
);

do $do$
declare v_rows int;
begin
  update public.tasks set title = 'HACKED2'
   where id = 'bbbbbbbb-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'C3 collaborator UPDATE still affects 0 rows (read-only, silent)',
    v_rows = 0, 'rows=' || v_rows
  );
end $do$;

do $do$
declare v_rows int;
begin
  delete from public.tasks where id = 'bbbbbbbb-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'C4 collaborator DELETE still affects 0 rows (read-only, silent)',
    v_rows = 0, 'rows=' || v_rows
  );
end $do$;

select qa.check(
  'C5 get_my_tasks returns own + shared rows (no duplication)',
  (select count(*) from public.get_my_tasks(null)) = 3,
  'rows=' || (select count(*) from public.get_my_tasks(null))
);

select qa.check(
  'C6 get_my_tasks flags is_shared + denormalizes owner_name',
  (select count(*) from public.get_my_tasks(null)
    where is_shared and owner_name = 'Bob') = 1
    and (select count(*) from public.get_my_tasks(null)
          where not is_shared and owner_name = 'Alice') = 2,
  'shared=' || (select count(*) from public.get_my_tasks(null) where is_shared)
);

select qa.check(
  'C7 get_my_tasks normalizes task_time to HH:MM text',
  (select task_time from public.get_my_tasks(null)
    where id = 'bbbbbbbb-1111-1111-1111-111111111111') = '11:00'
);

select qa.check(
  'C8 get_my_tasks p_since cursor is incremental',
  (select count(*) from public.get_my_tasks(now())) = 0
);

-- ===================== collab_requests lifecycle =============================
do $do$
declare v_rows int;
begin
  insert into public.collab_requests
    (from_uid, to_uid, to_email, task_id, task_title, task_date, status)
  values ('11111111-1111-1111-1111-111111111111',
          '22222222-2222-2222-2222-222222222222',
          'bob@example.com',
          'aaaaaaaa-1111-1111-1111-111111111111',
          'Alice today', '2026-10-02', 'pending');
  get diagnostics v_rows = row_count;
  perform qa.check('D1 sender CAN insert a pending request', v_rows = 1, 'rows=' || v_rows);
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.collab_requests
      (from_uid, to_uid, to_email, task_id, task_title, status)
    values ('11111111-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222',
            'bob@example.com',
            'aaaaaaaa-1111-1111-1111-111111111111',
            'Alice today', 'accepted');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'D2 insert with status <> pending raises 42501',
    v_code = '42501', 'sqlstate=' || v_code
  );
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.collab_requests
      (from_uid, to_uid, to_email, task_id, task_title, status)
    values ('22222222-2222-2222-2222-222222222222',
            '11111111-1111-1111-1111-111111111111',
            'alice@example.com',
            'aaaaaaaa-1111-1111-1111-111111111111',
            'Alice today', 'pending');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'D3 forging from_uid (sender != me) raises 42501',
    v_code = '42501', 'sqlstate=' || v_code
  );
end $do$;

reset role;
set test.uid = '22222222-2222-2222-2222-222222222222';
set role authenticated;

do $do$
declare v_rows int;
begin
  update public.collab_requests set status = 'accepted'
   where to_uid = '22222222-2222-2222-2222-222222222222';
  get diagnostics v_rows = row_count;
  perform qa.check('D4 receiver CAN accept the request', v_rows = 1, 'rows=' || v_rows);
end $do$;

select qa.check(
  'D5 accept trigger auto-inserts the collaborator (receiver never passes RLS)',
  (select count(*) from public.task_collaborators
    where task_id = 'aaaaaaaa-1111-1111-1111-111111111111'
      and user_id = '22222222-2222-2222-2222-222222222222') = 1
);

reset role;
set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;

do $do$
declare v_rows int;
begin
  update public.collab_requests set status = 'rejected'
   where from_uid = '11111111-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'D6 sender (non-receiver) UPDATE affects 0 rows',
    v_rows = 0, 'rows=' || v_rows
  );
end $do$;

do $do$
declare v_rows int;
begin
  update public.tasks set status = 'completed'
   where id = 'aaaaaaaa-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check('D7 owner CAN complete own task', v_rows = 1, 'rows=' || v_rows);
end $do$;

-- ===================== notify fan-out (pg_net) ===============================
reset role;

select qa.check(
  'E1 request INSERT fires request_received fan-out',
  (select count(*) from net.calls where body->>'kind' = 'request_received') = 1,
  'calls=' || (select count(*) from net.calls)
);

select qa.check(
  'E2 pending->accepted fires request_accepted fan-out',
  (select count(*) from net.calls where body->>'kind' = 'request_accepted') = 1
);

select qa.check(
  'E3 pending->completed fires task_completed fan-out',
  (select count(*) from net.calls where body->>'kind' = 'task_completed') = 1
);

select qa.check(
  'E4 fan-out posts to the configured URL with the vault-held anon key',
  (select count(*) from net.calls
    where url = 'https://project-ref.supabase.co/functions/v1/notify-collab'
      and headers->>'apikey' = 'test-anon-key'
      and headers->>'Authorization' = 'Bearer test-anon-key') = 3
);

-- E5: unconfigured -> no-op, writes unaffected.
update public.collab_notify_config set function_url = null where id = 1;

set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;

do $do$
declare v_rows int;
begin
  update public.tasks set status = 'pending'
   where id = 'aaaaaaaa-1111-1111-1111-111111111111';
  update public.tasks set status = 'completed'
   where id = 'aaaaaaaa-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check('E5 writes succeed while fan-out is unconfigured', v_rows = 1, 'rows=' || v_rows);
end $do$;

reset role;

select qa.check(
  'E6 unconfigured fan-out makes no HTTP calls',
  (select count(*) from net.calls) = 3,
  'calls=' || (select count(*) from net.calls)
);

-- E7: provider failure must never roll back the user write.
update public.collab_notify_config
   set function_url = 'https://boom.invalid/functions/v1/notify-collab'
 where id = 1;

set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;

do $do$
declare v_rows int;
begin
  update public.tasks set status = 'pending'
   where id = 'aaaaaaaa-1111-1111-1111-111111111111';
  update public.tasks set status = 'completed'
   where id = 'aaaaaaaa-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check(
    'E7 fan-out exception is swallowed (write still committed)',
    v_rows = 1, 'rows=' || v_rows
  );
end $do$;

reset role;

select qa.check(
  'E8 a failing fan-out records no call and leaves status committed',
  (select count(*) from net.calls) = 3
    and (select status from public.tasks
          where id = 'aaaaaaaa-1111-1111-1111-111111111111') = 'completed'
);

update public.collab_notify_config
   set function_url = 'https://project-ref.supabase.co/functions/v1/notify-collab'
 where id = 1;

-- ===================== realtime + grants =====================================
select qa.check(
  'E9 tasks + collab_requests use REPLICA IDENTITY FULL (realtime DELETE auth)',
  (select relreplident from pg_class where oid = 'public.tasks'::regclass) = 'f'
    and (select relreplident from pg_class
          where oid = 'public.collab_requests'::regclass) = 'f'
);

select qa.check(
  'E10 realtime publication covers tasks / task_collaborators / collab_requests',
  (select count(*) from pg_publication_tables
    where pubname = 'supabase_realtime'
      and tablename in ('tasks', 'task_collaborators', 'collab_requests')) = 3
);

select qa.check(
  'E11 get_my_tasks is authenticated-only',
  has_function_privilege('authenticated', 'public.get_my_tasks(timestamptz)', 'execute')
    and not has_function_privilege('anon', 'public.get_my_tasks(timestamptz)', 'execute')
);

select qa.check(
  'E12 RLS is enabled on every Phase 3 table',
  (select count(*) from pg_class
    where oid in ('public.profiles'::regclass, 'public.tasks'::regclass,
                  'public.task_collaborators'::regclass,
                  'public.collab_requests'::regclass,
                  'public.device_tokens'::regclass,
                  'public.collab_notify_config'::regclass)
      and relrowsecurity) = 6
);

-- ===================== results ==============================================
\echo ''
\echo '================ PHASE 3 MIGRATION QA RESULTS ================'
select label, case when ok then 'PASS' else 'FAIL' end as result, detail
  from qa.results order by label;
select count(*) filter (where ok) as passed,
       count(*) filter (where not ok) as failed,
       count(*) as total
  from qa.results;
select label as failing_checks from qa.results where not ok;


