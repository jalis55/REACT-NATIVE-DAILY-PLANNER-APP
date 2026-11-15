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
