import * as SQLite from 'expo-sqlite'
import { todayKey } from '../utils/date'
import type {
  TaskRow,
  SyncQueueRow,
  LastSyncRow,
  SyncOp,
  CollabRequestRow,
  CollabRequestStatus,
  FriendshipRow,
  TaskHistoryQuery,
  TaskHistorySummary,
} from './types'

const DB_NAME = 'taskcollab.db'
const SCHEMA_VERSION = 9

let db: SQLite.SQLiteDatabase | null = null
let opening: Promise<void> | null = null

/** The web worker loads SQLite WASM asynchronously on first use. */
export function prepareBrowserDatabase(): Promise<void> {
  if (db) return Promise.resolve()
  opening ??= SQLite.openDatabaseAsync(DB_NAME).then((database) => {
    database.execSync('PRAGMA foreign_keys = ON;')
    initDb(database)
    db = database
  })
  return opening
}

export function getDb(): SQLite.SQLiteDatabase {
  if (!db) {
    const database = SQLite.openDatabaseSync(DB_NAME)
    database.execSync(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
    `)
    initDb(database)
    db = database
  }
  return db
}

type ColumnInfo = { name: string; type: string; notnull: number; dflt_value: unknown }

function getTableColumns(database: SQLite.SQLiteDatabase, tableName: string): ColumnInfo[] {
  return database.getAllSync<ColumnInfo>(`PRAGMA table_info(${tableName})`)
}

/** SQLite has no ADD COLUMN IF NOT EXISTS — check the pragma first. */
function ensureColumn(
  database: SQLite.SQLiteDatabase,
  tableName: string,
  columnName: string,
  ddl: string,
): void {
  const cols = getTableColumns(database, tableName)
  if (!cols.some((c) => c.name === columnName)) {
    console.log(`[database] Migration: adding ${tableName}.${columnName}`)
    database.execSync(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${ddl}`)
  }
}

export function initDb(database: SQLite.SQLiteDatabase): void {
  const cols = getTableColumns(database, 'tasks')
  const colNames = new Set(cols.map((c) => c.name))

  // If the tasks table exists without the required sync columns,
  // it's a stale schema from a previous version. Drop and recreate.
  if (colNames.size > 0 && !colNames.has('owner_id')) {
    console.log('[database] Dropping stale tasks table, recreating with sync schema')
    database.execSync(`
      DROP TABLE IF EXISTS tasks;
      DROP TABLE IF EXISTS sync_queue;
      DROP TABLE IF EXISTS last_sync;
      DROP INDEX IF EXISTS idx_tasks_owner_date;
      DROP INDEX IF EXISTS idx_tasks_updated_at;
      DROP INDEX IF EXISTS idx_sync_queue_task;
    `)
  }

  database.execSync(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      task_date TEXT NOT NULL,
      task_time TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
      is_deleted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      op TEXT NOT NULL CHECK (op IN ('create', 'update', 'delete')),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_owner_date ON tasks(owner_id, task_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_updated_at ON tasks(updated_at);
    CREATE INDEX IF NOT EXISTS idx_sync_queue_task ON sync_queue(task_id);

    CREATE TABLE IF NOT EXISTS last_sync (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS default_task_templates (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      task_time TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS default_task_occurrences (
      occurrence_id TEXT PRIMARY KEY NOT NULL,
      task_id TEXT NOT NULL UNIQUE
    );

    INSERT OR IGNORE INTO last_sync (key, value) VALUES ('last_sync_at', '1970-01-01T00:00:00.000Z');
    INSERT INTO last_sync (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value;
  `)

  migrateV3(database)
  migrateV4(database)
  migrateV5(database)
  migrateV6(database)
  migrateV7(database)
  ensureColumn(database, 'tasks', 'created_at', 'TEXT')
  database.execSync('UPDATE tasks SET created_at = updated_at WHERE created_at IS NULL')
}

/**
 * Phase 3 (schema version 3): collaboration tables + shared-task columns.
 * Additive migration only — NEVER reset/drop user data.
 */
function migrateV3(database: SQLite.SQLiteDatabase): void {
  ensureColumn(database, 'tasks', 'is_shared', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(database, 'tasks', 'owner_name', 'TEXT')

  database.execSync(`
    CREATE TABLE IF NOT EXISTS task_collaborators (
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (task_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS collab_requests (
      id TEXT PRIMARY KEY NOT NULL,
      from_uid TEXT NOT NULL,
      to_uid TEXT NOT NULL,
      to_email TEXT NOT NULL,
      task_id TEXT NOT NULL,
      task_title TEXT NOT NULL,
      task_date TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_task_collaborators_user_id ON task_collaborators(user_id);
    CREATE INDEX IF NOT EXISTS idx_collab_requests_to_status ON collab_requests(to_uid, status);
    CREATE INDEX IF NOT EXISTS idx_collab_requests_from_uid ON collab_requests(from_uid);
    CREATE INDEX IF NOT EXISTS idx_tasks_is_shared ON tasks(is_shared);
  `)
}

/**
 * Phase 4 (schema version 4): Notification/alarm columns.
 * Additive migration only — NEVER reset/drop user data.
 */
function migrateV4(database: SQLite.SQLiteDatabase): void {
  ensureColumn(database, 'tasks', 'reminder_offset_minutes', 'INTEGER')
  ensureColumn(database, 'tasks', 'notification_id', 'TEXT')
  ensureColumn(database, 'tasks', 'sound', 'INTEGER NOT NULL DEFAULT 1')
  ensureColumn(database, 'tasks', 'vibration', 'INTEGER NOT NULL DEFAULT 1')
}

/**
 * Phase 5 (schema version 5): task origin marker.
 * 'template' = created by default-task pre-fill (clearable with defaults),
 * NULL = created manually or unknown (older rows). Local-only — never synced.
 */
function migrateV5(database: SQLite.SQLiteDatabase): void {
  ensureColumn(database, 'tasks', 'source', 'TEXT')
}

/**
 * Phase 6 (schema version 6): friendships (the friends feature).
 * Additive migration only — NEVER reset/drop user data.
 */
function migrateV6(database: SQLite.SQLiteDatabase): void {
  database.execSync(`
    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY NOT NULL,
      from_uid TEXT NOT NULL,
      to_uid TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
      created_at TEXT NOT NULL,
      friend_uid TEXT NOT NULL,
      friend_name TEXT,
      friend_email TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_friendships_to_uid ON friendships(to_uid);
    CREATE INDEX IF NOT EXISTS idx_friendships_from_uid ON friendships(from_uid);
    CREATE INDEX IF NOT EXISTS idx_friendships_status ON friendships(status);
  `)
}

/**
 * Phase 7 (schema version 7): reports/history.
 * Additive index only — the history queries filter by date + status.
 */
function migrateV7(database: SQLite.SQLiteDatabase): void {
  database.execSync(`
    CREATE INDEX IF NOT EXISTS idx_tasks_date_status ON tasks(task_date, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_owner_date_status ON tasks(owner_id, task_date, status);
  `)
}

/**
 * Remove every trace of the signed-in user's data from this device.
 *
 * Called on sign-out (and on a logged-out cold start) so the login screen and
 * the *next* account can never see the previous user's tasks, friends,
 * requests, templates, or pending sync operations. Device-level preferences
 * (notification sounds, permission state) are intentionally kept.
 */
export function wipeAllUserData(): void {
  const db = getDb()
  db.execSync(`
    DELETE FROM tasks;
    DELETE FROM sync_queue;
    DELETE FROM task_collaborators;
    DELETE FROM collab_requests;
    DELETE FROM friendships;
    DELETE FROM default_task_templates;
    DELETE FROM default_task_occurrences;
    DELETE FROM last_sync;
    INSERT INTO last_sync (key, value) VALUES ('last_sync_at', '1970-01-01T00:00:00.000Z');
    INSERT INTO last_sync (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value;
  `)
  console.log('[database] Cleared all local user data')
}

export function getAllTasks(date: string): TaskRow[] {
  const db = getDb()
  return db.getAllSync<TaskRow>(
    'SELECT * FROM tasks WHERE task_date = ? AND is_deleted = 0 ORDER BY task_time ASC, rowid ASC',
    [date],
  )
}

export function getTaskById(id: string): TaskRow | null {
  const db = getDb()
  return db.getFirstSync<TaskRow>('SELECT * FROM tasks WHERE id = ? AND is_deleted = 0', [id])
}

// ---------------------------------------------------------------------------
// Reports / task history
// ---------------------------------------------------------------------------

/**
 * Shared WHERE builder so the page query and the summary always agree.
 * `id NOT LIKE 'default:%'` drops the local-only "Plan your day" placeholder —
 * it is not a real task and must never appear in a report.
 */
function buildHistoryWhere(query: TaskHistoryQuery): {
  where: string
  params: (string | number)[]
} {
  const clauses: string[] = ["id NOT LIKE 'default:%'"]
  const params: (string | number)[] = []

  if (!query.includeDeleted) clauses.push('is_deleted = 0')
  if (query.from) {
    clauses.push('task_date >= ?')
    params.push(query.from)
  }
  if (query.to) {
    clauses.push('task_date <= ?')
    params.push(query.to)
  }

  switch (query.status) {
    case 'completed':
      clauses.push("status = 'completed'")
      break
    case 'incomplete':
      clauses.push("status = 'pending'")
      break
    case 'overdue':
      clauses.push("status = 'pending'")
      clauses.push('task_date < ?')
      params.push(todayKey())
      break
  }

  if (query.scope === 'mine') {
    clauses.push('owner_id = ?')
    params.push(query.meId)
  } else if (query.scope === 'shared') {
    clauses.push('owner_id <> ?')
    params.push(query.meId)
  }

  const term = query.search?.trim()
  if (term) {
    // Escape LIKE wildcards so searching for "50%" matches literally.
    const escaped = term.replace(/[\\%_]/g, (ch) => `\\${ch}`)
    clauses.push("title LIKE ? ESCAPE '\\'")
    params.push(`%${escaped}%`)
  }

  return { where: `WHERE ${clauses.join(' AND ')}`, params }
}

/**
 * One page of history, newest planned date first (then earliest time of day).
 * Returns `hasMore` so the screen can paginate without a second COUNT query.
 */
export function getTaskHistoryPage(
  query: TaskHistoryQuery,
  limit = 100,
  offset = 0,
): { rows: TaskRow[]; hasMore: boolean } {
  const db = getDb()
  const { where, params } = buildHistoryWhere(query)
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500)
  const safeOffset = Math.max(Math.trunc(offset) || 0, 0)

  const rows = db.getAllSync<TaskRow>(
    `SELECT * FROM tasks ${where}
      ORDER BY task_date DESC,
               CASE WHEN task_time = '' THEN 1 ELSE 0 END ASC,
               task_time ASC,
               rowid ASC
      LIMIT ? OFFSET ?`,
    [...params, safeLimit + 1, safeOffset],
  )

  return { rows: rows.slice(0, safeLimit), hasMore: rows.length > safeLimit }
}

/** Counts for the summary cards — computed in SQLite, not by loading rows. */
export function getTaskHistorySummary(query: TaskHistoryQuery): TaskHistorySummary {
  const db = getDb()
  const { where, params } = buildHistoryWhere(query)
  const row = db.getFirstSync<{ total: number; completed: number | null }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
       FROM tasks ${where}`,
    params,
  )
  const total = row?.total ?? 0
  const completed = row?.completed ?? 0
  return { total, completed, incomplete: total - completed }
}

/** Includes soft-deleted rows — needed by the push owner-guard. */
export function getRawTaskById(id: string): TaskRow | null {
  const db = getDb()
  return db.getFirstSync<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])
}

export function upsertTask(task: TaskRow): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO tasks (id, owner_id, title, task_date, task_time, status, is_deleted, is_shared, owner_name, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       owner_id = excluded.owner_id,
       title = excluded.title,
       task_date = excluded.task_date,
       task_time = excluded.task_time,
       status = excluded.status,
       is_deleted = excluded.is_deleted,
       is_shared = excluded.is_shared,
       owner_name = excluded.owner_name,
       updated_at = excluded.updated_at`,
    [
      task.id,
      task.owner_id,
      task.title,
      task.task_date,
      task.task_time,
      task.status,
      task.is_deleted,
      task.is_shared ?? 0,
      task.owner_name ?? null,
      task.updated_at,
      task.created_at ?? task.updated_at,
    ],
  )
  // Local-only columns: written only when provided (non-null). Sync pulls
  // rebuild rows without them, so a plain assignment would wipe alarm
  // settings and the 'template' source marker on every pull. Omitting them
  // from the INSERT above also lets fresh rows fall back to column defaults.
  db.runSync(
    `UPDATE tasks SET
       reminder_offset_minutes = COALESCE(?, reminder_offset_minutes),
       notification_id = COALESCE(?, notification_id),
       sound = COALESCE(?, sound),
       vibration = COALESCE(?, vibration),
       source = COALESCE(?, source)
     WHERE id = ?`,
    [
      task.reminder_offset_minutes ?? null,
      task.notification_id ?? null,
      task.sound ?? null,
      task.vibration ?? null,
      task.source ?? null,
      task.id,
    ],
  )
}

export function softDeleteTask(id: string, ownerId: string, updatedAt: string): void {
  const db = getDb()
  db.runSync(
    'UPDATE tasks SET is_deleted = 1, updated_at = ? WHERE id = ? AND owner_id = ?',
    [updatedAt, id, ownerId],
  )
}

export function getSyncedTasksSince(since: string): TaskRow[] {
  const db = getDb()
  return db.getAllSync<TaskRow>(
    'SELECT * FROM tasks WHERE updated_at > ? ORDER BY updated_at ASC',
    [since],
  )
}

export function getAllPendingSyncTasks(): TaskRow[] {
  const db = getDb()
  return db.getAllSync<TaskRow>('SELECT * FROM tasks WHERE is_deleted = 0')
}

export function getLastSync(): string {
  const db = getDb()
  const row = db.getFirstSync<LastSyncRow>('SELECT value FROM last_sync WHERE key = ?', ['last_sync_at'])
  return row?.value ?? '1970-01-01T00:00:00.000Z'
}

export function setLastSync(timestamp: string): void {
  const db = getDb()
  db.runSync(
    'INSERT INTO last_sync (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ['last_sync_at', timestamp],
  )
}

export function enqueueOp(taskId: string, op: SyncOp, payload: object): void {
  const db = getDb()
  const now = new Date().toISOString()
  db.runSync(
    'INSERT INTO sync_queue (task_id, op, payload, created_at) VALUES (?, ?, ?, ?)',
    [taskId, op, JSON.stringify(payload), now],
  )
}

export function getQueuedOps(): SyncQueueRow[] {
  const db = getDb()
  return db.getAllSync<SyncQueueRow>(
    'SELECT * FROM sync_queue ORDER BY id ASC',
  )
}

export function removeQueuedOps(ids: number[]): void {
  if (ids.length === 0) return
  const db = getDb()
  const placeholders = ids.map(() => '?').join(',')
  db.runSync(`DELETE FROM sync_queue WHERE id IN (${placeholders})`, ids)
}

export function getPendingOpsCount(): number {
  const db = getDb()
  const row = db.getFirstSync<{ count: number }>('SELECT COUNT(*) as count FROM sync_queue')
  return row?.count ?? 0
}

export function clearAllQueueForTask(taskId: string): void {
  const db = getDb()
  db.runSync('DELETE FROM sync_queue WHERE task_id = ?', [taskId])
}

// ---------------------------------------------------------------------------
// Phase 3: collaboration rows (local mirrors, kept fresh via realtime)
// ---------------------------------------------------------------------------

export function upsertTaskCollaborator(taskId: string, userId: string, addedAt: string): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO task_collaborators (task_id, user_id, added_at) VALUES (?, ?, ?)
     ON CONFLICT(task_id, user_id) DO UPDATE SET added_at = excluded.added_at`,
    [taskId, userId, addedAt],
  )
}

export function removeTaskCollaborator(taskId: string, userId: string): void {
  const db = getDb()
  db.runSync('DELETE FROM task_collaborators WHERE task_id = ? AND user_id = ?', [taskId, userId])
}

export function upsertCollabRequest(row: CollabRequestRow): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO collab_requests (id, from_uid, to_uid, to_email, task_id, task_title, task_date, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       from_uid = excluded.from_uid,
       to_uid = excluded.to_uid,
       to_email = excluded.to_email,
       task_id = excluded.task_id,
       task_title = excluded.task_title,
       task_date = excluded.task_date,
       status = excluded.status,
       created_at = excluded.created_at`,
    [
      row.id,
      row.from_uid,
      row.to_uid,
      row.to_email,
      row.task_id,
      row.task_title,
      row.task_date,
      row.status,
      row.created_at,
    ],
  )
}

export function removeCollabRequest(id: string): void {
  const db = getDb()
  db.runSync('DELETE FROM collab_requests WHERE id = ?', [id])
}

/**
 * Hard-remove a task that no longer exists server-side, plus its local
 * relations. Used for realtime DELETE events (owner hard-delete cascades).
 */
export function removeTaskCascade(id: string): void {
  const db = getDb()
  db.runSync('DELETE FROM tasks WHERE id = ?', [id])
  db.runSync('DELETE FROM task_collaborators WHERE task_id = ?', [id])
  db.runSync('DELETE FROM collab_requests WHERE task_id = ?', [id])
}

/** Incoming requests for the Inbox — newest first (matches the server query). */
export function getIncomingCollabRequests(
  toUid: string,
  status: CollabRequestStatus,
): CollabRequestRow[] {
  const db = getDb()
  return db.getAllSync<CollabRequestRow>(
    'SELECT * FROM collab_requests WHERE to_uid = ? AND status = ? ORDER BY created_at DESC, rowid DESC',
    [toUid, status],
  )
}

/** Badge count — incoming pending requests only. */
export function getPendingIncomingCount(toUid: string): number {
  const db = getDb()
  const row = db.getFirstSync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM collab_requests WHERE to_uid = ? AND status = 'pending'",
    [toUid],
  )
  return row?.count ?? 0
}

export function updateCollabRequestStatus(id: string, status: CollabRequestStatus): void {
  const db = getDb()
  db.runSync('UPDATE collab_requests SET status = ? WHERE id = ?', [status, id])
}

// ---------------------------------------------------------------------------
// Phase 6: friendships (local mirrors, kept fresh via sync + realtime)
// ---------------------------------------------------------------------------

/**
 * friend_name / friend_email are local-only: realtime events don't carry
 * them, so COALESCE keeps whatever we already know instead of blanking it.
 */
export function upsertFriendship(row: FriendshipRow): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO friendships (id, from_uid, to_uid, status, created_at, friend_uid, friend_name, friend_email)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       from_uid = excluded.from_uid,
       to_uid = excluded.to_uid,
       status = excluded.status,
       created_at = excluded.created_at,
       friend_uid = excluded.friend_uid,
       friend_name = COALESCE(excluded.friend_name, friendships.friend_name),
       friend_email = COALESCE(excluded.friend_email, friendships.friend_email)`,
    [
      row.id,
      row.from_uid,
      row.to_uid,
      row.status,
      row.created_at,
      row.friend_uid,
      row.friend_name,
      row.friend_email,
    ],
  )
}

export function removeFriendship(id: string): void {
  const db = getDb()
  db.runSync('DELETE FROM friendships WHERE id = ?', [id])
}

export function getFriendshipById(id: string): FriendshipRow | null {
  const db = getDb()
  return db.getFirstSync<FriendshipRow>('SELECT * FROM friendships WHERE id = ?', [id])
}

/** Backfill names after a realtime INSERT (payload has no profile fields). */
export function updateFriendshipProfile(
  id: string,
  name: string | null,
  email: string | null,
): void {
  const db = getDb()
  db.runSync('UPDATE friendships SET friend_name = ?, friend_email = ? WHERE id = ?', [
    name,
    email,
    id,
  ])
}

/** Accepted friendships — friend_uid/friend_name/friend_email already denormalized. */
export function getFriendships(meId: string): FriendshipRow[] {
  const db = getDb()
  return db.getAllSync<FriendshipRow>(
    `SELECT * FROM friendships
      WHERE status = 'accepted' AND (from_uid = ? OR to_uid = ?)
      ORDER BY created_at DESC, rowid DESC`,
    [meId, meId],
  )
}

/** Incoming pending requests (the "wants to be friends" list). */
export function getIncomingFriendRequests(meId: string): FriendshipRow[] {
  const db = getDb()
  return db.getAllSync<FriendshipRow>(
    `SELECT * FROM friendships
      WHERE to_uid = ? AND status = 'pending'
      ORDER BY created_at DESC, rowid DESC`,
    [meId],
  )
}

/** Outgoing pending requests (the "request sent, awaiting" list). */
export function getOutgoingFriendRequests(meId: string): FriendshipRow[] {
  const db = getDb()
  return db.getAllSync<FriendshipRow>(
    `SELECT * FROM friendships
      WHERE from_uid = ? AND status = 'pending'
      ORDER BY created_at DESC, rowid DESC`,
    [meId],
  )
}

/** Badge count — incoming pending requests only (mirrors collab requests). */
export function getPendingFriendCount(meId: string): number {
  const db = getDb()
  const row = db.getFirstSync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM friendships WHERE to_uid = ? AND status = 'pending'",
    [meId],
  )
  return row?.count ?? 0
}

/**
 * Server truth: friendships are never created locally, so anything the pull
 * did NOT return no longer exists server-side (rejected/cancelled/unfriended
 * while this device was away) — drop it instead of showing a ghost friend.
 */
export function pruneFriendships(keepIds: string[]): void {
  const db = getDb()
  if (keepIds.length === 0) {
    db.runSync('DELETE FROM friendships')
    return
  }
  const placeholders = keepIds.map(() => '?').join(',')
  db.runSync(`DELETE FROM friendships WHERE id NOT IN (${placeholders})`, keepIds)
}
