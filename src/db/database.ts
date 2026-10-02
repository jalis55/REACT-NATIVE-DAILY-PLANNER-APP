import * as SQLite from 'expo-sqlite'
import { uuidv4 } from '../utils/uuid'
import type {
  TaskRow,
  SyncQueueRow,
  LastSyncRow,
  SyncOp,
  CollabRequestRow,
  CollabRequestStatus,
  TemplateRow,
} from './types'

const DB_NAME = 'taskcollab.db'
const SCHEMA_VERSION = 4

let db: SQLite.SQLiteDatabase | null = null

export function getDb(): SQLite.SQLiteDatabase {
  if (!db) {
    db = SQLite.openDatabaseSync(DB_NAME)
    db.execSync(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
    `)
    initDb(db)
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

    INSERT OR IGNORE INTO last_sync (key, value) VALUES ('last_sync_at', '1970-01-01T00:00:00.000Z');
    INSERT INTO last_sync (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value;
  `)

  migrateV3(database)
  migrateV4(database)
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
 * Phase 4: daily default-task templates (local only — not synced to Supabase).
 *
 * `daily_templates`        — user-authored list of default tasks (title + optional time).
 * `daily_template_applied` — idempotency log: "template X was expanded into a real
 *   task row for date Y already." Task ids are real UUIDs (the server `tasks.id`
 *   column is UUID), so idempotency can't use a deterministic key — it relies on
 *   this tracking table instead.
 *
 *   - Title edits to a default task on a given day don't trigger re-creation.
 *   - Deleting a default task hides it for that day (soft-delete survives reload);
 *     the applied row prevents the template from regenerating it. Other dates are
 *     unaffected and still get a fresh pending row each day.
 *   - Each day gets its own row, so completion status naturally resets per day.
 */
function migrateV4(database: SQLite.SQLiteDatabase): void {
  database.execSync(`
    CREATE TABLE IF NOT EXISTS daily_templates (
      id TEXT PRIMARY KEY NOT NULL,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL,
      task_time TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_template_applied (
      task_date TEXT NOT NULL,
      template_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      PRIMARY KEY (task_date, template_id)
    );

    CREATE INDEX IF NOT EXISTS idx_daily_templates_owner ON daily_templates(owner_id);
  `)
}

// ---------------------------------------------------------------------------
// Phase 4: daily default-task templates
// ---------------------------------------------------------------------------

export function getDailyTemplates(ownerId: string): TemplateRow[] {
  const db = getDb()
  return db.getAllSync<TemplateRow>(
    'SELECT * FROM daily_templates WHERE owner_id = ? ORDER BY sort_order ASC, id ASC',
    [ownerId],
  )
}

export function upsertDailyTemplate(template: TemplateRow): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO daily_templates (id, owner_id, title, task_time, sort_order, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       task_time = excluded.task_time,
       sort_order = excluded.sort_order,
       updated_at = excluded.updated_at`,
    [
      template.id,
      template.owner_id,
      template.title,
      template.task_time,
      template.sort_order,
      template.updated_at,
    ],
  )
}

export function deleteDailyTemplate(id: string): void {
  const db = getDb()
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM daily_templates WHERE id = ?', [id])
    db.runSync('DELETE FROM daily_template_applied WHERE template_id = ?', [id])
  })
}

/**
 * Expand every template for `ownerId` into a real task row for `taskDate`.
 * A template is only expanded when it hasn't already been applied to that date
 * (tracked in `daily_template_applied`), making this safe to call on every
 * day-view load. Each created row gets a fresh UUID id and is enqueued for sync
 * so the default appears in the cloud and on other devices as a normal owned task.
 *
 * Returns the list of task rows actually created this call (may be empty).
 */
export function applyDailyTemplates(
  taskDate: string,
  ownerId: string,
): TaskRow[] {
  const db = getDb()
  const templates = getDailyTemplates(ownerId)
  if (templates.length === 0) return []

  const now = new Date().toISOString()
  const created: TaskRow[] = []

  db.withTransactionSync(() => {
    for (const tpl of templates) {
      // Idempotency: skip when this template was already expanded for this date.
      const applied = db.getFirstSync<{ task_id: string }>(
        'SELECT task_id FROM daily_template_applied WHERE task_date = ? AND template_id = ?',
        [taskDate, tpl.id],
      )
      if (applied) continue

      const taskId = uuidv4()
      const taskRow: TaskRow = {
        id: taskId,
        owner_id: ownerId,
        title: tpl.title,
        task_date: taskDate,
        task_time: tpl.task_time,
        status: 'pending',
        is_deleted: 0,
        is_shared: 0,
        owner_name: null,
        updated_at: now,
        created_at: now,
      }
      upsertTask(taskRow)
      enqueueOp(taskId, 'create', {
        id: taskId,
        owner_id: ownerId,
        title: tpl.title,
        task_date: taskDate,
        task_time: tpl.task_time,
        status: 'pending',
        updated_at: now,
      })

      db.runSync(
        `INSERT OR REPLACE INTO daily_template_applied (task_date, template_id, task_id)
         VALUES (?, ?, ?)`,
        [taskDate, tpl.id, taskId],
      )

      created.push(taskRow)
    }
  })

  return created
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

/** Includes soft-deleted rows — needed by the push owner-guard. */
export function getRawTaskById(id: string): TaskRow | null {
  const db = getDb()
  return db.getFirstSync<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])
}

export function upsertTask(task: TaskRow): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO tasks (id, owner_id, title, task_date, task_time, status, is_deleted, is_shared, owner_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    'SELECT * FROM sync_queue ORDER BY created_at ASC, id ASC',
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
// Account scoping
// ---------------------------------------------------------------------------

/**
 * Drop every local mirror. Called when the device has no authenticated user so
 * the next account never inherits the previous one's data.
 *
 * The cache is device-wide, and `getTasksForDate` deliberately does NOT filter
 * by owner — shared tasks carry another user's `owner_id` — so leaving rows in
 * place would show user A's tasks, collaborators and inbox to user B after a
 * swap on the same device.
 *
 * Tables are kept (only rows go) and the sync cursor is reset to epoch so the
 * next sign-in does a full pull. Note this also discards queued writes, which
 * is why callers warn about pending changes before logging out.
 */
export function clearLocalData(): void {
  const db = getDb()
  db.execSync(`
    DELETE FROM tasks;
    DELETE FROM sync_queue;
    DELETE FROM task_collaborators;
    DELETE FROM collab_requests;
    DELETE FROM daily_templates;
    DELETE FROM daily_template_applied;
    UPDATE last_sync SET value = '1970-01-01T00:00:00.000Z' WHERE key = 'last_sync_at';
  `)
}
