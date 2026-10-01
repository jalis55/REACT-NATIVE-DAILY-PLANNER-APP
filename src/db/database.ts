import * as SQLite from 'expo-sqlite'
import type { TaskRow, SyncQueueRow, LastSyncRow, SyncOp } from './types'

const DB_NAME = 'taskcollab.db'
const SCHEMA_VERSION = 2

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
    INSERT OR IGNORE INTO last_sync (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}');
  `)
}

export function getAllTasks(ownerId: string, date: string): TaskRow[] {
  const db = getDb()
  return db.getAllSync<TaskRow>(
    'SELECT * FROM tasks WHERE owner_id = ? AND task_date = ? AND is_deleted = 0 ORDER BY task_time ASC, rowid ASC',
    [ownerId, date],
  )
}

export function getTaskById(id: string): TaskRow | null {
  const db = getDb()
  return db.getFirstSync<TaskRow>('SELECT * FROM tasks WHERE id = ? AND is_deleted = 0', [id])
}

export function upsertTask(task: Omit<TaskRow, 'is_deleted'>): void {
  const db = getDb()
  db.runSync(
    `INSERT INTO tasks (id, owner_id, title, task_date, task_time, status, is_deleted, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       owner_id = excluded.owner_id,
       title = excluded.title,
       task_date = excluded.task_date,
       task_time = excluded.task_time,
       status = excluded.status,
       is_deleted = 0,
       updated_at = excluded.updated_at`,
    [task.id, task.owner_id, task.title, task.task_date, task.task_time, task.status, task.updated_at],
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
