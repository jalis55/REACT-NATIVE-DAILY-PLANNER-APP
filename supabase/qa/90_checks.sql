-- Phase 3 QA harness: functional + RLS assertions for migrations 001-007.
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
as $$
begin
  insert into qa.results (label, ok, detail) values (p_label, coalesce(p_ok, false), p_detail)
  on conflict (label) do update set ok = excluded.ok, detail = excluded.detail;
end
$$;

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

-- Supabase grants these to authenticated by default.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select on all tables in schema auth to authenticated;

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

-- ===================== table properties =====================================
select qa.check(
  'E1 tasks + collab_requests use REPLICA IDENTITY FULL (realtime DELETE auth)',
  (select relreplident from pg_class where oid = 'public.tasks'::regclass) = 'f'
    and (select relreplident from pg_class
          where oid = 'public.collab_requests'::regclass) = 'f'
);

select qa.check(
  'E2 realtime publication covers tasks / task_collaborators / collab_requests',
  (select count(*) from pg_publication_tables
    where pubname = 'supabase_realtime'
      and tablename in ('tasks', 'task_collaborators', 'collab_requests')) = 3
);

select qa.check(
  'E3 get_my_tasks is authenticated-only',
  has_function_privilege('authenticated', 'public.get_my_tasks(timestamptz)', 'execute')
    and not has_function_privilege('anon', 'public.get_my_tasks(timestamptz)', 'execute')
);

select qa.check(
  'E4 RLS is enabled on every Phase 3 table',
  (select count(*) from pg_class
    where oid in ('public.profiles'::regclass, 'public.tasks'::regclass,
                  'public.task_collaborators'::regclass,
                  'public.collab_requests'::regclass)
      and relrowsecurity) = 4
);

-- ===================== regression: unsynced-task share (23503) ===============
-- collab_requests.task_id FKs to tasks(id). A task that was never pushed (e.g.
-- the create op was silently dropped) cannot be shared; this is the exact
-- failure the app reported before the sync fix.
set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;

do $do$
declare v_code text;
begin
  begin
    insert into public.collab_requests
      (from_uid, to_uid, to_email, task_id, task_title, status)
    values ('11111111-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222',
            'bob@example.com',
            'dddddddd-1111-1111-1111-111111111111',  -- never pushed
            'Ghost task', 'pending');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'F1 sharing a task that is not on the server raises 23503',
    v_code = '23503', 'sqlstate=' || v_code
  );
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.tasks (id, owner_id, title, task_date, task_time, status)
    values ('dddddddd-1111-1111-1111-111111111111',
            '11111111-1111-1111-1111-111111111111',
            'Ghost task', '2026-10-02', '', 'pending');  -- '' -> time column
    v_code := 'accepted-as-empty-string';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check(
    'F2 empty-string task_time is rejected by the time column (22007)',
    v_code = '22007', 'sqlstate=' || v_code
  );
end $do$;

-- The fix: push sends NULL (not '') and upserts, so the row lands and the share
-- then succeeds.
do $do$
declare v_rows int;
begin
  insert into public.tasks (id, owner_id, title, task_date, task_time, status)
  values ('dddddddd-1111-1111-1111-111111111111',
          '11111111-1111-1111-1111-111111111111',
          'Ghost task', '2026-10-02', null, 'pending')
  on conflict (id) do update set title = excluded.title;
  get diagnostics v_rows = row_count;
  perform qa.check(
    'F3 normalized (NULL) task_time lets the create succeed',
    v_rows = 1, 'rows=' || v_rows
  );
end $do$;

do $do$
declare v_rows int;
begin
  insert into public.collab_requests
    (from_uid, to_uid, to_email, task_id, task_title, status)
  values ('11111111-1111-1111-1111-111111111111',
          '22222222-2222-2222-2222-222222222222',
          'bob@example.com',
          'dddddddd-1111-1111-1111-111111111111',
          'Ghost task', 'pending');
  get diagnostics v_rows = row_count;
  perform qa.check(
    'F4 sharing succeeds once the task has been pushed',
    v_rows = 1, 'rows=' || v_rows
  );
end $do$;

-- The upsert used by the fix is idempotent (re-delivered create is harmless).
do $do$
declare v_rows int;
begin
  insert into public.tasks (id, owner_id, title, task_date, task_time, status,
                            is_deleted, updated_at)
  values ('dddddddd-1111-1111-1111-111111111111',
          '11111111-1111-1111-1111-111111111111',
          'Ghost task v2', '2026-10-02', null, 'completed', false, now())
  on conflict (id) do update set
    title = excluded.title,
    status = excluded.status,
    is_deleted = excluded.is_deleted,
    updated_at = excluded.updated_at;
  get diagnostics v_rows = row_count;
  perform qa.check(
    'F5 upsert (onConflict id) is idempotent and never duplicates the task',
    v_rows = 1
      and (select count(*) from public.tasks
            where id = 'dddddddd-1111-1111-1111-111111111111') = 1
      and (select status from public.tasks
            where id = 'dddddddd-1111-1111-1111-111111111111') = 'completed',
    'rows=' || v_rows
  );
end $do$;

reset role;

-- ===================== G: friendships (friends feature) ====================
-- Seed a third account so "a stranger sees nothing" is testable.
insert into auth.users (id, email, raw_user_meta_data) values
  ('33333333-3333-3333-3333-333333333333', 'charlie@example.com', '{"name": "Charlie"}')
on conflict (id) do nothing;

set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;

do $do$
declare v_rows int;
begin
  insert into public.friendships (from_uid, to_uid)
  values ('11111111-1111-1111-1111-111111111111',
          '22222222-2222-2222-2222-222222222222');
  get diagnostics v_rows = row_count;
  perform qa.check('G1 sender CAN insert a pending friendship', v_rows = 1, 'rows=' || v_rows);
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.friendships (from_uid, to_uid, status)
    values ('11111111-1111-1111-1111-111111111111',
            '33333333-3333-3333-3333-333333333333', 'accepted');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check('G2 insert with status accepted raises 42501 (cannot self-accept)',
    v_code = '42501', 'sqlstate=' || v_code);
end $do$;

do $do$
declare v_code text;
begin
  begin
    insert into public.friendships (from_uid, to_uid)
    values ('22222222-2222-2222-2222-222222222222',
            '33333333-3333-3333-3333-333333333333');
    v_code := 'no-error';
  exception when others then
    v_code := sqlstate;
  end;
  perform qa.check('G3 forging from_uid (sender != me) raises 42501',
    v_code = '42501', 'sqlstate=' || v_code);
end $do$;

do $do$
declare v_rows int;
begin
  update public.friendships set status = 'accepted'
   where from_uid = '11111111-1111-1111-1111-111111111111';
  get diagnostics v_rows = row_count;
  perform qa.check('G4 sender CANNOT accept their own request (0 rows)',
    v_rows = 0, 'rows=' || v_rows);
end $do$;

reset role;
set test.uid = '33333333-3333-3333-3333-333333333333';
set role authenticated;

select qa.check(
  'G5 third party sees no friendships',
  (select count(*) from public.friendships) = 0
);

do $do$
declare v_rows int;
begin
  delete from public.friendships;
  get diagnostics v_rows = row_count;
  perform qa.check('G6 non-party DELETE affects 0 rows', v_rows = 0, 'rows=' || v_rows);
end $do$;

reset role;
set test.uid = '22222222-2222-2222-2222-222222222222';
set role authenticated;

select qa.check(
  'G7 receiver sees exactly the friendship',
  (select count(*) from public.friendships) = 1
);

do $do$
declare v_rows int;
begin
  update public.friendships set status = 'accepted'
   where to_uid = '22222222-2222-2222-2222-222222222222';
  get diagnostics v_rows = row_count;
  perform qa.check('G8 receiver CAN accept', v_rows = 1, 'rows=' || v_rows);
end $do$;

do $do$
declare v_rows int;
begin
  delete from public.friendships
   where to_uid = '22222222-2222-2222-2222-222222222222';
  get diagnostics v_rows = row_count;
  perform qa.check('G9 receiver CAN delete (reject or unfriend)', v_rows = 1, 'rows=' || v_rows);
end $do$;

reset role;

-- Identity mutation must not turn a legitimate request into a forged grant.
set test.uid = '11111111-1111-1111-1111-111111111111';
set role authenticated;
do $$
begin
  begin
    insert into public.collab_requests (from_uid, to_uid, to_email, task_id, task_title, status)
    values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
            'bob@example.com', 'bbbbbbbb-1111-1111-1111-111111111111', 'Forged', 'pending');
    perform qa.check('H1 non-owner cannot invite to another task', false);
  exception when insufficient_privilege then
    perform qa.check('H1 non-owner cannot invite to another task', true);
  end;
end $$;
reset role;

insert into public.tasks (id, owner_id, title, task_date)
values ('aaaaaaaa-9999-9999-9999-999999999999', '11111111-1111-1111-1111-111111111111', 'Identity test', '2026-11-10');
insert into public.collab_requests (id, from_uid, to_uid, to_email, task_id, task_title, status)
values ('cccccccc-9999-9999-9999-999999999999',
        '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'bob@example.com', 'aaaaaaaa-9999-9999-9999-999999999999', 'Identity test', 'pending');
insert into public.friendships (id, from_uid, to_uid)
values ('dddddddd-9999-9999-9999-999999999999',
        '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');

set test.uid = '22222222-2222-2222-2222-222222222222';
set role authenticated;
do $$
begin
  begin
    update public.collab_requests
       set task_id = 'bbbbbbbb-1111-1111-1111-111111111111', status = 'accepted'
     where id = 'cccccccc-9999-9999-9999-999999999999';
    perform qa.check('H2 receiver cannot retarget invitation', false);
  exception when insufficient_privilege then
    perform qa.check('H2 receiver cannot retarget invitation', true);
  end;
  begin
    update public.friendships set created_at = created_at + interval '1 day', status = 'accepted'
     where id = 'dddddddd-9999-9999-9999-999999999999';
    perform qa.check('H3 receiver cannot rewrite friendship identity', false);
  exception when insufficient_privilege then
    perform qa.check('H3 receiver cannot rewrite friendship identity', true);
  end;
end $$;
reset role;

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

-- Make assertion failures fail CI instead of merely printing FAIL rows.
do $$
begin
  if exists (select 1 from qa.results where not ok) then
    raise exception 'Migration QA assertions failed';
  end if;
end $$;
