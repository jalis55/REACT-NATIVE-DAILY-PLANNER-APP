-- Migration 005: Field repairs for two sync bugs.
--
--   BUG 1 — Rejecting a share request fails while Accept works.
--   `collab_requests` may carry a `status` CHECK from an earlier/partial run
--   whose list omitted 'rejected'. `create table if not exists` in 003 never
--   rewrites CHECK constraints on an existing table, so re-running 003 could
--   not heal it: every reject since then fails with 23514 (CHECK) or 42501
--   (WITH CHECK) while accept still passes. Note QA gap: 90_checks.sql only
--   proves the SENDER cannot reject (D6) — it never proves the receiver CAN.
--   Rebuild both the constraint and the receiver policy, idempotently.
--
--   BUG 2 — Soft-deleted tasks never disappear from collaborators' devices.
--   The table has no ON UPDATE trigger for updated_at, and the app's delete
--   push (before the accompanying client fix) sent only `is_deleted = true`.
--   Collaborators sync incrementally via `updated_at > p_since` and realtime
--   drops events that are not newer than the local row — so those deletes
--   were permanently invisible everywhere except the deleting device.
--   The client now bumps `updated_at` on delete; statement 3 touches rows
--   deleted BEFORE the fix once, so every device receives them on next sync.
--
--   Run in Supabase SQL editor (same flow as 001-004). Safe to re-run.

begin;

-- 1. Receiver may move a request to accepted OR rejected. ----------------------
--    Recreated even if identical: guarantees the live policy matches this file.

drop policy if exists "collab_requests_update_receiver" on public.collab_requests;
create policy "collab_requests_update_receiver"
  on public.collab_requests for update
  to authenticated
  using (auth.uid() = to_uid)
  with check (auth.uid() = to_uid and status in ('accepted', 'rejected'));

-- 2. Rebuild the status CHECK with all four states. ----------------------------
--    Matched by constraint DEFINITION (not name) so any auto- or hand-assigned
--    name is covered. contype 'c' excludes FK/PK/unique constraints.

do $$
declare c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'public.collab_requests'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ~ 'status'
  loop
    execute format('alter table public.collab_requests drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.collab_requests
  add constraint collab_requests_status_check
  check (status in ('pending', 'accepted', 'rejected', 'cancelled'));

-- 3. One-time touch of already-soft-deleted rows so devices that missed the
--    pre-fix deletes receive them on their next pull. Harmless to rows that
--    already synced (they are simply re-upserted as deleted).

update public.tasks
   set updated_at = now()
 where is_deleted;

commit;
