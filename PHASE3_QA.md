# Phase 3 QA — Collaboration (Steps 3.1–3.7)

Owner-only tasks shared via `task_collaborators` (tasks are NEVER duplicated),
RLS-enforced read-only collaborator access, realtime sync, request inbox,
read-only UI, push fan-out.

## 0. Preconditions

1. Migrations **001 → 005** applied in order in the Supabase Dashboard SQL
   editor (same flow as 001/002; no CLI linked in this repo):
   - `001_init_schema.sql`
   - `002_add_is_deleted.sql`
   - `20261001190000_phase3_collab.sql` (003)
   - `20261001190500_phase3_get_my_tasks.sql` (004)
   - `20261001191000_phase3_notify.sql` (005)
2. Probe before running tests:
   ```sql
   select * from public.get_my_tasks(null) limit 1;  -- must NOT raise PGRST202
   select count(*) from public.device_tokens;        -- must NOT raise 42P01
   ```
3. Two test accounts (owner **A**, collaborator **B**) signed in on two
   physical devices (push tokens don't exist on simulators/emulators).
   Grab ids:
   ```sql
   select id, email from auth.users;  -- A_ID, B_ID
   ```
4. Push wiring (Step 3.7 only; skip for A–E if unconfigured — the trigger
   no-ops when `collab_notify_config.function_url` is NULL):
   - `notify-collab` deployed: `supabase functions deploy notify-collab`
   - anon key stored: `select vault.create_secret('<ANON-KEY>', 'supabase_anon_key');`
   - config pointed:
     ```sql
     update public.collab_notify_config
     set function_url = 'https://<PROJECT-REF>.supabase.co/functions/v1/notify-collab',
         anon_key_secret_id = (
           select id from vault.decrypted_secrets
           where name = 'supabase_anon_key' limit 1
         )
     where id = 1;
     ```
   - EAS projectId set (`Constants.expoConfig.extra.eas.projectId`), dev build
     installed, push permission granted on both devices.

## Offline migration validation (run this before touching the Dashboard)

The migrations are applied by hand, so they are validated against a real
Postgres first:

```bash
./supabase/qa/run.sh          # postgres:17-alpine, wal_level=logical
KEEP=1 ./supabase/qa/run.sh   # keep the container to poke at
```

It stubs the Supabase-only pieces (`auth.users`, `auth.uid()`, `vault`,
`pg_net` with a recording `net.http_post`), applies **001 → 005**, re-applies
003/004/005 to prove idempotency, then runs the assertions in
`supabase/qa/90_checks.sql`.

**Last run: 41 passed / 0 failed, zero ERROR lines.** Coverage:

| Group | What it proves |
|-------|----------------|
| A | `handle_new_user` creates profiles; notify config row exists |
| B | profiles readable by any authenticated user; non-owner SELECT/UPDATE/DELETE denied; spoofed `owner_id` / `task_collaborators` / `device_tokens` inserts → 42501 |
| C | owner CAN add a collaborator; collaborator SELECTs the single (never duplicated) row but UPDATE/DELETE affect 0 rows; `get_my_tasks` returns own+shared with `is_shared`, `owner_name`, `HH:MM` time and an incremental `p_since` cursor |
| D | request lifecycle: sender insert (pending only), receiver accept (trigger auto-adds collaborator), sender UPDATE → 0 rows |
| E | fan-out fires for all three events with the vault-held anon key; no-op when unconfigured; a failing provider is swallowed so the write still commits; REPLICA IDENTITY FULL; realtime publication; `get_my_tasks` is authenticated-only; RLS enabled on all six tables |

Migration 005 tolerates `pg_net` being unavailable (`create extension` is
wrapped in an exception-guarded `DO` block and logs a NOTICE), so a SQL-editor
run can never abort on it — enable the extension in
Dashboard → Database → Extensions for push to actually deliver.

## RLS denial semantics (read this first)

- **Denied `UPDATE`/`DELETE` on a non-owned row = silent 0 rows, NO error.**
  The row is invisible to the caller's `USING` predicate, so the statement
  matches nothing and `supabase-js` reports success. Tests C/D therefore
  assert *state is unchanged* (re-select as the owner), not an error code.
- **`42501` is raised only for `WITH CHECK` violations on `INSERT`.**
  A collaborator inserting into `task_collaborators` (or `tasks` with a
  foreign `owner_id`) violates the insert `WITH CHECK` → PostgREST returns
  `42501`. Test E asserts this code.
- Realtime `DELETE` auth needs the old row: `tasks` and `collab_requests`
  use `REPLICA IDENTITY FULL` (migration 003) so authorized subscribers
  still receive deletes.

---

## Test A — owner complete propagates to collaborator (≤ 2 s)

Covers: `tasks` RLS select, `get_my_tasks` RPC, `collab` realtime channel.

1. As **A**: create task "QA shared" for today, note `TASK_ID`.
2. As **A**: share with **B** (TaskDetail → share by email → B's email).
3. As **B**: accept in Inbox. Assert:
   ```sql
   select task_id, user_id from public.task_collaborators
   where task_id = '<TASK_ID>' and user_id = '<B_ID>';  -- 1 row (via trigger)
   ```
4. As **B**: wait for the task to appear (pull or realtime INSERT).
5. **Start timer.** As **A**: toggle the task to completed.
6. As **B**: observe the task flip to completed **within 2 s** (realtime
   `tasks` UPDATE → `applyRemoteTask` → refresh).
7. Assert final state:
   ```sql
   select status from public.tasks where id = '<TASK_ID>';  -- 'completed'
   ```
8. **Pass** if B sees completed ≤ 2 s with no manual refresh.

## Test B — owner edit / delete propagate to collaborator

Covers: realtime UPDATE/DELETE incl. `REPLICA IDENTITY FULL` path.

### B1 — edit

1. Setup as in A steps 1–4 (task shared + accepted, fresh pending task).
2. **Start timer.** As **A**: rename title to "QA shared v2".
3. As **B**: observe the new title **within 2 s**.
4. **Pass** if B sees v2 ≤ 2 s with no manual refresh.

### B2 — delete (soft)

1. **Start timer.** As **A**: delete the task (soft delete,
   `is_deleted = true`).
2. As **B**: observe the task disappear **within 2 s** (realtime UPDATE with
   `is_deleted=true` → local mirror marks deleted).
3. Assert:
   ```sql
   select is_deleted from public.tasks where id = '<TASK_ID>';  -- true
   ```
4. **Pass** if B's list drops the task ≤ 2 s; owner row retained server-side.

## Test C — collaborator write to shared task is denied (silent 0 rows)

Covers: `tasks_update_owner_only` / `tasks_delete_owner_only` USING predicates.
Run as **B** (authenticated as B, e.g. SQL editor "Run as" / B's device logs):

```sql
-- C1: UPDATE matches 0 rows, raises NO error
update public.tasks set title = 'HACKED' where id = '<TASK_ID>';
-- C2: soft-delete matches 0 rows, raises NO error
update public.tasks set is_deleted = true where id = '<TASK_ID>';
-- C3: hard DELETE matches 0 rows, raises NO error
delete from public.tasks where id = '<TASK_ID>';
```

Then verify as the owner (or service role) that **nothing changed**:

```sql
select title, status, is_deleted from public.tasks where id = '<TASK_ID>';
-- title unchanged, is_deleted = false, row still present
```

Client mirror: `updateTask`/`deleteTask` early-return on
`existing.owner_id !== meId` (UI-only); `syncService.push` drops queued ops
for non-owned tasks — so B's device never even sends these.

**Pass** if all three statements succeed with 0 affected rows and owner state
is byte-identical.

## Test D — collaborator completion toggle is denied

Same mechanism as C, through the UI path:

1. As **B**: open the shared task (read-only view: static check square,
   hidden edit/delete/alarm controls, owner badge).
2. Attempt to toggle completion (no control exists — assert the control is
   absent, not merely disabled).
3. Direct-path check as **B**:
   ```sql
   update public.tasks set status = 'completed' where id = '<TASK_ID>';
   -- succeeds, 0 rows affected
   ```
4. Verify as owner: `select status ...` unchanged (`pending`).
5. **Pass** if the UI offers no toggle AND the direct UPDATE changes nothing.

## Test E — collaborator cannot self-add to `task_collaborators` (42501)

Covers: `task_collaborators_write_owner_only` WITH CHECK. Unlike C/D, an
`INSERT` violating `WITH CHECK` **does raise** `42501`.

As **B** (non-owner of `TASK_ID`):

```sql
insert into public.task_collaborators (task_id, user_id)
values ('<TASK_ID>', '<B_ID>');
-- expected: ERROR 42501 (new row violates row-level security policy)
```

Also negative-check the reverse (owner **A** CAN add/remove):

```sql
-- as A: succeeds
insert into public.task_collaborators (task_id, user_id)
values ('<TASK_ID>', '<B_ID>') on conflict do nothing;
delete from public.task_collaborators
where task_id = '<TASK_ID>' and user_id = '<B_ID>';
-- re-add for subsequent tests
```

**Pass** if B's insert raises 42501 and A's insert/delete succeed.

---

## Test F — push fan-out (Step 3.7, requires §0.4 wiring)

Covers: `device_tokens` RLS, `notify_collab_event` trigger, `notify-collab`
function, Expo Push Service delivery.

### F0 — token registration

1. Sign in as **A** and **B** on physical devices; grant push permission.
2. Assert one row per device (self-only RLS — each user sees only theirs):
   ```sql
   select user_id, left(token, 24) from public.device_tokens;
   -- >= 1 row for A_ID, >= 1 row for B_ID; tokens start 'ExponentPushToken['
   ```
3. **Pass** if both users have a token row after sign-in.

### F1 — request_received (B gets push on A's share)

1. As **A**: create task "QA push" and share with **B**.
2. As **B** (app backgrounded): expect push **"New share request"**
   (`senderName shared "QA push" with you`).
3. **Pass** if B's device shows it (~seconds via pg_net → function → Expo).

### F2 — request_accepted (A gets push on B's accept)

1. As **B**: accept the request from F1 in the Inbox.
2. As **A** (app backgrounded): expect push **"Share request accepted"**.
3. Assert collaborator row exists (accept trigger, independent of push):
   ```sql
   select * from public.task_collaborators
   where task_id = '<TASK_ID>' and user_id = '<B_ID>';
   ```
4. **Pass** if A gets the push AND the join row exists.

### F3 — task_completed (B gets push on A's completion)

1. As **A**: mark "QA push" completed.
2. As **B** (app backgrounded): expect push **"Shared task completed"**.
3. **Pass** if B's device shows it.

### F4 — trigger never blocks writes (unconfigured / failing provider)

1. Point config at a dead URL:
   ```sql
   update public.collab_notify_config
   set function_url = 'https://127.0.0.1:9/nope' where id = 1;
   ```
2. As **A**: create + share + complete a task — all writes must **succeed
   normally** (exception-guarded `perform`; 5 s `net.http_post` timeout).
3. Restore `function_url` per §0.4.
4. **Pass** if no write ever fails because of push.

### F5 — stale token cleanup

1. Uninstall the app on B's device (token becomes invalid) without sign-out.
2. As **A**: share another task with **B** (fires `request_received`).
3. Check function logs: Expo ticket `DeviceNotRegistered` → token row deleted.
   ```sql
   select * from public.device_tokens where user_id = '<B_ID>';
   -- stale token row gone
   ```
4. **Pass** if the dead token is pruned after the next send.

---

## Sign-off

| Test | Result (pass/fail) | Notes |
|------|--------------------|-------|
| A — owner complete → collaborator ≤ 2 s | | |
| B1 — owner edit → collaborator ≤ 2 s | | |
| B2 — owner delete → collaborator ≤ 2 s | | |
| C — collaborator write denied (0 rows) | | |
| D — collaborator toggle denied (UI + SQL) | | |
| E — self-add to join table → 42501 | | |
| F0 — token registration | | |
| F1 — request_received push | | |
| F2 — request_accepted push | | |
| F3 — task_completed push | | |
| F4 — trigger never blocks writes | | |
| F5 — stale token cleanup | | |
