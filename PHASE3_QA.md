# Phase 3 QA — Collaboration (Steps 3.1–3.5, 3.6)

Owner-only tasks shared via `task_collaborators` (tasks are NEVER duplicated),
RLS-enforced read-only collaborator access, realtime sync, request inbox,
read-only UI.

## 0. Preconditions

1. Migrations **001 → 004** applied in order in the Supabase Dashboard SQL
   editor (same flow as 001/002; no CLI linked in this repo):
   - `001_init_schema.sql`
   - `002_add_is_deleted.sql`
   - `20261001190000_phase3_collab.sql` (003)
   - `20261001190500_phase3_get_my_tasks.sql` (004)
2. Probe before running tests:
   ```sql
   select * from public.get_my_tasks(null) limit 1;  -- must NOT raise PGRST202
   ```
3. Two test accounts (owner **A**, collaborator **B**) signed in on two
   devices. Grab ids:
   ```sql
   select id, email from auth.users;  -- A_ID, B_ID
   ```

## Offline migration validation (run this before touching the Dashboard)

The migrations are applied by hand, so they are validated against a real
Postgres first:

```bash
./supabase/qa/run.sh          # postgres:17-alpine, wal_level=logical
KEEP=1 ./supabase/qa/run.sh   # keep the container to poke at
```

It stubs the Supabase-only pieces (`auth.users`, `auth.uid()`, `vault`),
applies **001 → 004**, re-applies 003/004 to prove idempotency, then runs the
assertions in `supabase/qa/90_checks.sql`.

**Last run: 33 passed / 0 failed, zero ERROR lines.** Coverage:

| Group | What it proves |
|-------|----------------|
| A | `handle_new_user` creates profiles |
| B | profiles readable by any authenticated user; non-owner SELECT/UPDATE/DELETE denied; spoofed `owner_id` / `task_collaborators` inserts → 42501 |
| C | owner CAN add a collaborator; collaborator SELECTs the single (never duplicated) row but UPDATE/DELETE affect 0 rows; `get_my_tasks` returns own+shared with `is_shared`, `owner_name`, `HH:MM` time and an incremental `p_since` cursor |
| D | request lifecycle: sender insert (pending only), receiver accept (trigger auto-adds collaborator), sender UPDATE → 0 rows |
| E | REPLICA IDENTITY FULL; realtime publication; `get_my_tasks` is authenticated-only; RLS enabled on all four tables |
| F | regression: sharing a task that never reached the server raises **23503**; `''` `task_time` is rejected by the `time` column (**22007**) so it must be sent as `NULL`; once pushed the share insert succeeds; the `create` upsert is idempotent |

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

## Regression — `Key is not present in table "tasks"` (23503) on share

Reported when sending a share request for a task that had never reached the
server. Two independent causes, both fixed in `src/services/syncService.ts`:

1. **Op collapsing stranded the task.** A queued `create` was collapsed into the
   task's newest op, so a later `update`/`delete` was sent instead. PostgREST
   reports a 0-row `UPDATE` as success, so the op was dequeued and the row was
   never created server-side. Ops are now grouped per task and a pending
   `create` is always sent as a full-state `upsert` (never collapsed; idempotent).
2. **`task_time = ''` made the push fail.** Postgres rejects `''` for a `time`
   column with `22007`, and the failing op was dropped. `''` is now normalized
   to `NULL` before the write.

Recovery for tasks already stranded by an earlier build:
`ensureTaskSynced(taskId)` — called by `SearchUsersScreen` before inserting the
request — flushes the queue, verifies the row is readable server-side and, if it
is missing, re-enqueues a `create` from the local row (the authoritative state)
and flushes again. A genuine failure now surfaces a friendly message instead of
the raw FK error.

Harness group **F** covers the whole cycle: F1 reproduces the 23503, F2 proves the
`22007` rejection, F3–F5 prove the normalized create and the idempotent upsert.

---

## Sign-off

Notifications and alarms have been removed from the app. The following items
were deleted:

- `src/services/pushService.ts`
- `src/components/NotificationsSheet.tsx`
- `supabase/functions/notify-collab/index.ts`
- `supabase/migrations/20261001191000_phase3_notify.sql`

| Test | Result (pass/fail) | Notes |
|------|--------------------|-------|
| A — owner complete → collaborator ≤ 2 s | | |
| B1 — owner edit → collaborator ≤ 2 s | | |
| B2 — owner delete → collaborator ≤ 2 s | | |
| C — collaborator write denied (0 rows) | | |
| D — collaborator toggle denied (UI + SQL) | | |
| E — self-add to join table → 42501 | | |

> **Push fan-out tests are deferred to Phase 3.7.** The push code is removed
> from this branch but preserved in git history (`4278b30`, `53883bb`) and in
> the `.kilo/worktrees/flash-lead` worktree. Re-enable by restoring migration
> 005 (`20261001191000_phase3_notify.sql`), `supabase/functions/notify-collab/`,
> `src/services/pushService.ts` and `src/components/NotificationsSheet.tsx`,
> then configuring §0.4.
