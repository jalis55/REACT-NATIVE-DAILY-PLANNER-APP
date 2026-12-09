# Codebase review — 10 November 2026

Reviewed application startup, navigation structure, screens and components,
Zustand/context state, local persistence, sync/realtime, notifications, Expo
configuration, SQL policies/migrations, and the database QA harness. Existing
uncommitted work was retained. This is a source review and automated validation;
it does not establish that every device-specific behavior is correct.

## Fixed

- Failed uploads retain queued work rather than silently discarding it.
- Upload acknowledgements only remove the sent queue snapshot. Edits made during
  a request remain queued, concurrent uploads are deduplicated, and an offline
  create plus edits uploads the latest values together.
- Zero-row task updates/deletes are treated as failed writes. Pull and realtime
  updates preserve pending local edits.
- Pull cursors use returned server timestamps with an overlapping boundary,
  compare timestamps chronologically, and fetch all pages before advancing.
- Local schema version 8 persists creation timestamps, preserving Created sorting
  after reloads. Existing rows receive their earliest available update timestamp
  as a fallback. Untimed tasks sort after timed tasks.
- Deleted template-generated tasks are not immediately recreated by refresh;
  duplicate template titles do not generate duplicate tasks in the same load.
- Pending-operation badges use the actual queue count after task mutations.
- Profile, inbox, friendship, notification-ID, and sync callbacks have additional
  account checks to reject delayed results from a previous account.
- Authentication restoration failures release the loading screen. Sign-out also
  attempts the SDK's local sign-out fallback after a server failure.
- Notification setup restores preferences before reapplying schedules; completing
  or deleting a task cancels its schedule and clears its saved notification ID.
  Invalid trigger dates are rejected. The Notifee background listener forwards to
  the currently mounted handler instead of retaining the first session's closure.
- Connectivity listener setup cannot attach a listener after its effect has been
  disposed. Task details refresh after sync changes the underlying task.
- Social-request migration verifies invitation ownership, makes request and
  friendship identity fields immutable, and rolls back acceptance if granting
  membership fails. Missing task IDs retain the client's expected FK error.
- SQL QA now fails on migration errors and failed assertions, and uses a unique
  disposable container name instead of removing a fixed-name container.

## Verification

- `npm test`: 12 passing regression checks, including actual in-memory SQLite
  migrations/persistence and mocked transport tests of the real sync service.
- `npm run lint`: passed.
- `npm run typecheck`: passed.
- `bash supabase/qa/run.sh`: 45 passed, 0 failed on disposable PostgreSQL 17;
  includes migration reruns and authorization checks.
- `git diff --check`: passed.
- `npx expo install --check`: local SDK dependency map passes; networking was
  disabled, so this was not a fresh registry compatibility check.

## Deployment and remaining gaps

Apply `supabase/migrations/20261110000000_guard_social_requests.sql` through the
normal Supabase deployment process. It was tested locally, not applied to the
hosted database.

- Navigation still uses React Navigation directly, rather than the Expo Router
  structure required by AGENTS.md. Moving the existing routes and authenticated
  layouts is a separate architecture change; no new navigation was introduced.
- The background-fetch handler is a logging placeholder, and its Expo package is
  deprecated. It does not implement the boot/timezone recovery described by its
  registration comment.
- Incremental task pulls do not fully reconcile revoked sharing access when its
  realtime event was missed, or newly granted access to tasks older than the
  cursor. A server-side membership-aware sync protocol/full reconciliation is
  still needed for those cases.
- Notification scheduling/cancellation needs real Android/iOS testing, including
  rapid edits, account changes, denied permissions, lock-screen delivery, and
  process termination. No device or simulator end-to-end run was performed.

## Planning and offline audit — 9 December 2026

The app uses Expo SDK 57, React Native, React Navigation, a task context,
and Zustand stores. Daily plans are sets of dated, owner-scoped task rows
rather than a separate plan entity. SQLite stores the local task mirror,
soft deletions, queued writes, default definitions, friendships, and
share requests. Supabase Auth, Postgres, and Realtime provide sign-in,
cross-device sync, and in-app sharing.

### Planning rules

- Today and Calendar use the device's local calendar date. Calendar and
  Reports remain available for history. Repository guards reject
  creation, edits, completion, deletion, and moves involving a past
  date. Bulk deletion preserves past and shared tasks.
- SQLite schema 9 adds the local occurrence mapping. One default
  definition produces one stable task ID per eligible date. A date is
  eligible when it is today or later and is on or after the definition's
  creation day. Opening the planner fills today's plan and the selected
  future plan, even when manual tasks already exist. It does not
  retroactively create tasks for days the planner missed.
- Editing or deleting a default changes future materialization. Existing
  occurrences, including date-specific edits and tombstones, are kept.
  The upgrade links legacy generated rows when the original title and
  time still match. Older rows that lost this identity are kept as-is.
  Templates remain device-local. Materialized tasks use normal task sync.

### Offline, conflicts, and sharing

- The task row and its queued operation commit in one SQLite transaction.
  Queued operations replay in order per task. Connectivity restoration,
  app resume, and the foreground retry interval trigger synchronization.
  Changes recorded when a plan was editable can upload after midnight.
- Creates use the original task ID. An identical server record can
  acknowledge a lost response without repeating the write. Updates and
  deletes are conditional on the last known server revision, including
  when a second device changes the row between read and write.
- A divergent remote revision or a legacy queued edit with no recorded
  base stays pending. Other tasks still sync. Review compares the current
  device and server versions. **Save both** restores the server record
  locally and queues the local details as a separate task, using today
  when the original date has become read-only. It does not apply a
  conflicting deletion to the server record.
- A retryable auth-refresh error can fall back to the SDK-retained local
  session. Signing out is blocked while writes remain pending, because
  sign-out clears the local mirror.
- Sharing requires a live connection and a synced task. Friends and
  email lookup target existing app accounts. An accepted Inbox request
  grants read-only access. The first and periodic full task reads
  reconcile membership changes that do not modify the task's timestamp.
  No external email delivery or hosted integration was added.

No Supabase contract or dependency changes are needed for this update.
The SQLite migration runs automatically. Existing Supabase task,
collaboration, and friendship migrations remain prerequisites for sharing.
