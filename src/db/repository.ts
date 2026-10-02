import { useAuthStore } from '../store/authStore'
import {
  getAllTasks,
  getTaskById,
  upsertTask,
  softDeleteTask,
  enqueueOp,
  getLastSync,
  setLastSync,
  getPendingOpsCount,
  getSyncedTasksSince,
  getDb,
  getDailyTemplates,
  upsertDailyTemplate,
  deleteDailyTemplate as removeDailyTemplate,
  applyDailyTemplates as hydrateDailyTemplates,
} from '../db/database'
import type { TaskRow, TemplateRow } from '../db/types'
import type { Task } from '../types'
import { uuidv4 } from '../utils/uuid'

export type NewTaskInput = {
  title: string
  taskDate: string
  taskTime: string
  isCompleted: boolean
}

export type TaskUpdate = Partial<{
  title: string
  taskTime: string
  taskDate: string
  status: 'pending' | 'completed'
  isDeleted: boolean
}>

function nowISO(): string {
  return new Date().toISOString()
}

function getOwnerId(): string {
  const user = useAuthStore.getState().user
  if (!user) throw new Error('No authenticated user')
  return user.id
}

function taskRowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    time: row.task_time,
    isCompleted: row.status === 'completed',
    createdAt: row.created_at,
    owner_id: row.owner_id,
    date: row.task_date,
    is_shared: row.is_shared === 1,
    owner_name: row.owner_name ?? null,
  }
}

export function getTasksForDate(taskDate: string): Task[] {
  // Own tasks AND tasks shared with me live in the local DB (Step 3.2 pull).
  // No owner filter — shared rows have another user's owner_id.
  const rows = getAllTasks(taskDate)
  return rows.map(taskRowToTask)
}

export function getTask(taskId: string): Task | null {
  const row = getTaskById(taskId)
  return row ? taskRowToTask(row) : null
}

export function createTask(input: NewTaskInput): Task {
  const ownerId = getOwnerId()
  const now = nowISO()
  const id = uuidv4()
  const taskRow: TaskRow = {
    id,
    owner_id: ownerId,
    title: input.title,
    task_date: input.taskDate,
    task_time: input.taskTime,
    status: input.isCompleted ? 'completed' : 'pending',
    is_deleted: 0,
    is_shared: 0,
    owner_name: null,
    updated_at: now,
    created_at: now,
  }
  upsertTask(taskRow)

  enqueueOp(id, 'create', {
    id,
    owner_id: ownerId,
    title: input.title,
    task_date: input.taskDate,
    task_time: input.taskTime,
    status: input.isCompleted ? 'completed' : 'pending',
    updated_at: now,
  })

  return taskRowToTask(taskRow)
}

export function updateTask(taskId: string, patch: TaskUpdate): Task | null {
  const ownerId = getOwnerId()
  const existing = getTaskById(taskId)
  if (!existing) return null
  // Read-only guard: never mutate (or enqueue writes for) a task I don't own.
  // UI-only — RLS is the real enforcement at the server.
  if (existing.owner_id !== ownerId) return null

  const now = nowISO()
  const updatedRow: TaskRow = {
    ...existing,
    title: patch.title ?? existing.title,
    task_time: patch.taskTime ?? existing.task_time,
    task_date: patch.taskDate ?? existing.task_date,
    status: patch.status ?? existing.status,
    is_deleted: patch.isDeleted !== undefined ? (patch.isDeleted ? 1 : 0) : existing.is_deleted,
    updated_at: now,
  }
  upsertTask(updatedRow)

  enqueueOp(taskId, 'update', {
    id: taskId,
    owner_id: ownerId,
    title: updatedRow.title,
    task_date: updatedRow.task_date,
    task_time: updatedRow.task_time,
    status: updatedRow.status,
    is_deleted: updatedRow.is_deleted,
    updated_at: now,
  })

  return taskRowToTask(updatedRow)
}

export function deleteTask(taskId: string): void {
  const ownerId = getOwnerId()
  const existing = getTaskById(taskId)
  // Read-only guard: only the owner may delete (RLS enforces this server-side).
  if (!existing || existing.owner_id !== ownerId) return
  const now = nowISO()
  softDeleteTask(taskId, ownerId, now)

  enqueueOp(taskId, 'delete', {
    id: taskId,
    owner_id: ownerId,
    is_deleted: 1,
    updated_at: now,
  })
}

export function getPendingOpsCountLocal(): number {
  return getPendingOpsCount()
}

export function getLastSyncTime(): string {
  return getLastSync()
}

export function setLastSyncTime(ts: string): void {
  setLastSync(ts)
}

export function getLocalChangedSince(ts: string): TaskRow[] {
  return getSyncedTasksSince(ts)
}

export function clearQueueForTask(taskId: string): void {
  const db = getDb()
  db.runSync('DELETE FROM sync_queue WHERE task_id = ?', [taskId])
}

// ---------------------------------------------------------------------------
// Phase 4: daily default-task templates (local only — not synced to Supabase)
// ---------------------------------------------------------------------------

export type NewTemplateInput = {
  title: string
  taskTime: string
}

export type TemplateUpdate = Partial<NewTemplateInput & { sortOrder: number }>

/** Sort the template list. */
export function reorderTemplates(ownerId: string, nextOrder: string[]): void {
  const db = getDb()
  db.withTransactionSync(() => {
    nextOrder.forEach((id, i) => {
      db.runSync('UPDATE daily_templates SET sort_order = ? WHERE id = ? AND owner_id = ?', [
        i,
        id,
        ownerId,
      ])
    })
  })
}

export function getTemplates(): TemplateRow[] {
  return getDailyTemplates(getOwnerId())
}

export function createTemplate(input: NewTemplateInput): TemplateRow {
  const ownerId = getOwnerId()
  const now = nowISO()
  const id = uuidv4()

  // Next sort slot = append to end.
  const count = getDb().getFirstSync<{ n: number }>(
    'SELECT COUNT(*) as n FROM daily_templates WHERE owner_id = ?',
    [ownerId],
  )?.n ?? 0

  const template: TemplateRow = {
    id,
    owner_id: ownerId,
    title: input.title.trim(),
    task_time: input.taskTime,
    sort_order: count,
    updated_at: now,
  }
  upsertDailyTemplate(template)
  return template
}

export function updateTemplate(
  id: string,
  patch: TemplateUpdate,
): TemplateRow | null {
  const ownerId = getOwnerId()
  const db = getDb()
  const existing = db.getFirstSync<TemplateRow>(
    'SELECT * FROM daily_templates WHERE id = ? AND owner_id = ?',
    [id, ownerId],
  )
  if (!existing) return null

  const now = nowISO()
  const updated: TemplateRow = {
    ...existing,
    title: patch.title?.trim() ?? existing.title,
    task_time: patch.taskTime ?? existing.task_time,
    sort_order: patch.sortOrder ?? existing.sort_order,
    updated_at: now,
  }
  upsertDailyTemplate(updated)

  // Existing task rows created from this template are left as-is (they're
  // independent per-day); future un-hydrated dates pick up the new values.
  return updated
}

export function deleteTemplate(id: string): void {
  removeDailyTemplate(id)
  // Existing daily task rows created from this template remain as independent
  // per-day tasks; the template simply won't generate new ones going forward.
}

/**
 * Expand templates into real task rows for `date` (if not already applied).
 * Called during `loadTasks` so defaults appear when the user opens a day.
 */
export function applyDailyTemplates(date: string): Task[] {
  return hydrateDailyTemplates(date, getOwnerId()).map(taskRowToTask)
}
