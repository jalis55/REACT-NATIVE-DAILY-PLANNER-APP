import { useAuthStore } from '../store/authStore'
import {
  getAllTasks,
  getTaskById,
  getRawTaskById,
  upsertTask,
  softDeleteTask,
  enqueueOp,
  getLastSync,
  setLastSync,
  getPendingOpsCount,
  getSyncedTasksSince,
  getDb,
  getTaskHistoryPage,
  getTaskHistorySummary,
} from '../db/database'
import type { TaskRow, DefaultTaskTemplate, TaskHistoryQuery, TaskHistorySummary } from '../db/types'
import type { Task } from '../types'
import { uuidv4 } from '../utils/uuid'
import { isDateKey, isPastDate, todayKey } from '../utils/date'
import { scheduleTaskNotification, cancelTaskNotifications, rescheduleTaskNotification } from '../services/notificationService'

export type NewTaskInput = {
  title: string
  taskDate: string
  taskTime: string
  isCompleted: boolean
  reminderOffsetMinutes?: number
  sound?: boolean
  vibration?: boolean
  /** 'template' for default-task pre-fill (cleared with defaults), else unset. */
  source?: string
}

export type TaskUpdate = Partial<{
  title: string
  taskTime: string
  taskDate: string
  status: 'pending' | 'completed'
  isDeleted: boolean
  reminderOffsetMinutes: number | undefined
  sound: boolean
  vibration: boolean
}>

function nowISO(): string {
  return new Date().toISOString()
}

function getOwnerId(): string {
  const user = useAuthStore.getState().user
  if (!user) throw new Error('No authenticated user')
  return user.id
}

const DEFAULT_TASK_PREFIX = 'default:'

// Local, non-synced "Plan your day" placeholder (id starts with "default:").
export function isDefaultTaskId(id: string): boolean {
  return id.startsWith(DEFAULT_TASK_PREFIX)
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
    reminder_offset_minutes: row.reminder_offset_minutes ?? undefined,
    notification_id: row.notification_id ?? undefined,
    sound: row.sound === 1,
    vibration: row.vibration === 1,
  }
}

export function getTasksForDate(taskDate: string): Task[] {
  // Own tasks AND tasks shared with me live in the local DB (Step 3.2 pull).
  // No owner filter — shared rows have another user's owner_id.
  const rows = getAllTasks(taskDate)
  return rows.filter((row) => !isDefaultTaskId(row.id)).map(taskRowToTask)
}

export function getTask(taskId: string): Task | null {
  const row = getTaskById(taskId)
  return row ? taskRowToTask(row) : null
}

// ---------------------------------------------------------------------------
// Reports / task history
// ---------------------------------------------------------------------------

/** Filters chosen in the Reports screen (the current user is filled in here). */
export type ReportFilters = Omit<TaskHistoryQuery, 'meId'>

export type ReportTask = Task & {
  /** Soft-deleted rows are only present when "Show deleted" is enabled. */
  isDeleted: boolean
  updatedAt: string
}

export function getReportPage(
  filters: ReportFilters,
  limit = 100,
  offset = 0,
): { items: ReportTask[]; hasMore: boolean } {
  const { rows, hasMore } = getTaskHistoryPage({ ...filters, meId: getOwnerId() }, limit, offset)
  return {
    items: rows.map((row) => ({
      ...taskRowToTask(row),
      isDeleted: row.is_deleted === 1,
      updatedAt: row.updated_at,
    })),
    hasMore,
  }
}

export function getReportSummary(filters: ReportFilters): TaskHistorySummary {
  return getTaskHistorySummary({ ...filters, meId: getOwnerId() })
}

export function createTask(input: NewTaskInput): Task {
  return insertTask(input, uuidv4())
}

function insertTask(input: NewTaskInput, id: string, finishWrite?: () => void): Task {
  if (!isDateKey(input.taskDate)) throw new Error('Select a valid plan date.')
  if (isPastDate(input.taskDate)) throw new Error('Past plans are read-only.')
  const ownerId = getOwnerId()
  const now = nowISO()
  const reminderOffset = input.reminderOffsetMinutes ?? 0
  const sound = input.sound === undefined ? true : input.sound
  const vibration = input.vibration === undefined ? true : input.vibration
  const hasTime = input.taskTime !== undefined && input.taskTime.trim() !== ''
  const isAlarm: boolean = reminderOffset === 0 && hasTime
  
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
    reminder_offset_minutes: reminderOffset,
    sound: sound ? 1 : 0,
    vibration: vibration ? 1 : 0,
    source: input.source ?? null,
  }
  getDb().withTransactionSync(() => {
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
    finishWrite?.()
  })

  // Schedule notification if task has a time
  if (!input.isCompleted && input.taskTime && input.taskTime.trim() !== '') {
    const task = taskRowToTask(taskRow)
    scheduleTaskNotification(task, {
      reminderOffsetMinutes: reminderOffset,
      isAlarm,
      sound: sound as boolean,
      vibration: vibration as boolean,
    }).then((notificationId) => {
      if (useAuthStore.getState().user?.id !== ownerId) return
      getDb().runSync('UPDATE tasks SET notification_id = ? WHERE id = ?', [notificationId, id])
    }).catch((err) => {
      console.warn('Failed to schedule notification:', err)
    })
  }

  return taskRowToTask(taskRow)
}

export function updateTask(taskId: string, patch: TaskUpdate, original?: Pick<Task, 'title' | 'time'>): Task | null {
  const ownerId = getOwnerId()
  const existing = getTaskById(taskId)
  if (!existing) return null
  if (existing.owner_id !== ownerId || isPastDate(existing.task_date) ||
      (patch.taskDate !== undefined && (!isDateKey(patch.taskDate) || isPastDate(patch.taskDate)))) return null

  // Keep fields the user left unchanged and reject a stale form when
  // another update changed the same field while the sheet was open.
  if (original) {
    patch = { ...patch }
    if (patch.title === original.title) delete patch.title
    if (patch.taskTime === original.time) delete patch.taskTime
    if ((patch.title !== undefined && existing.title !== original.title && existing.title !== patch.title) ||
        (patch.taskTime !== undefined && existing.task_time !== original.time && existing.task_time !== patch.taskTime)) {
      throw new Error('This task changed while you were editing. Reopen it to review the latest version.')
    }
    if (Object.keys(patch).length === 0) return taskRowToTask(existing)
  }

  const now = nowISO()

  // Determine notification settings
  const reminderOffset = patch.reminderOffsetMinutes !== undefined 
    ? patch.reminderOffsetMinutes 
    : existing.reminder_offset_minutes ?? 0
  const sound = patch.sound !== undefined ? patch.sound : (existing.sound === 1)
  const vibration = patch.vibration !== undefined ? patch.vibration : (existing.vibration === 1)
  
  const updatedRow: TaskRow = {
    ...existing,
    title: patch.title ?? existing.title,
    task_time: patch.taskTime ?? existing.task_time,
    task_date: patch.taskDate ?? existing.task_date,
    status: patch.status ?? existing.status,
    is_deleted: patch.isDeleted !== undefined ? (patch.isDeleted ? 1 : 0) : existing.is_deleted,
    updated_at: now,
    reminder_offset_minutes: reminderOffset,
    sound: sound ? 1 : 0,
    vibration: vibration ? 1 : 0,
  }
  getDb().withTransactionSync(() => {
    upsertTask(updatedRow)
    // Local default task never leaves this device — skip the sync queue.
    if (!isDefaultTaskId(taskId)) {
      enqueueOp(taskId, 'update', {
        id: taskId,
        owner_id: ownerId,
        title: updatedRow.title,
        task_date: updatedRow.task_date,
        task_time: updatedRow.task_time,
        status: updatedRow.status,
        is_deleted: updatedRow.is_deleted,
        updated_at: now,
        base_updated_at: existing.updated_at,
      })
    }
  })

  // Handle notification rescheduling
  const newTaskTime = patch.taskTime ?? existing.task_time
  const hasTime = newTaskTime && newTaskTime.trim() !== ''
  
  if (hasTime && updatedRow.status !== 'completed' && !updatedRow.is_deleted) {
    const isAlarm = reminderOffset === 0
    // Reschedule notification
    rescheduleTaskNotification(taskRowToTask(updatedRow), {
      reminderOffsetMinutes: reminderOffset,
      isAlarm,
      sound,
      vibration,
    }).then((notificationId) => {
      if (useAuthStore.getState().user?.id !== ownerId) return
      getDb().runSync('UPDATE tasks SET notification_id = ? WHERE id = ?', [notificationId, taskId])
    }).catch((err) => {
      console.warn('Failed to reschedule notification:', err)
    })
  } else {
    // No time - cancel notification
    cancelTaskNotifications(taskId).catch((err) => {
      console.warn('Failed to cancel notification:', err)
    })
    // Clear notification_id
    const db = getDb()
    db.runSync('UPDATE tasks SET notification_id = NULL WHERE id = ?', [taskId])
  }


  return taskRowToTask(updatedRow)
}

export function deleteTask(taskId: string): boolean {
  const ownerId = getOwnerId()
  const existing = getTaskById(taskId)
  if (!existing || existing.owner_id !== ownerId || isPastDate(existing.task_date)) return false
  const now = nowISO()
  getDb().withTransactionSync(() => {
    softDeleteTask(taskId, ownerId, now)
    if (!isDefaultTaskId(taskId)) {
      enqueueOp(taskId, 'delete', {
        id: taskId,
        owner_id: ownerId,
        is_deleted: 1,
        updated_at: now,
        base_updated_at: existing.updated_at,
      })
    }
  })
  void cancelTaskNotifications(taskId).catch((err) => console.warn('Failed to cancel notification:', err))
  return true
}

/** Keep the local plan as a separate task and restore the synced record atomically. */
export function keepTaskConflictCopy(local: TaskRow, remote: TaskRow | null): Task {
  const ownerId = getOwnerId()
  if (local.owner_id !== ownerId || (remote && remote.owner_id !== ownerId)) {
    throw new Error('Account changed during review.')
  }
  const copy = insertTask({
    title: local.title,
    taskTime: local.task_time,
    taskDate: isPastDate(local.task_date) ? todayKey() : local.task_date,
    isCompleted: local.status === 'completed',
    reminderOffsetMinutes: local.reminder_offset_minutes,
    sound: local.sound === 1,
    vibration: local.vibration === 1,
  }, uuidv4(), () => {
    upsertTask(remote ?? { ...local, is_deleted: 1 })
    clearQueueForTask(local.id)
  })
  void cancelTaskNotifications(local.id).catch((err) => console.warn('Failed to cancel notification:', err))
  return copy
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

/** Stable UUID per template and local calendar day, including after a deletion. */
export function recurrenceId(templateId: string, date: string): string {
  const tail = Number.parseInt(templateId.slice(-8), 16)
  const day = Number(date.replace(/-/g, ''))
  return templateId.slice(0, -8) + ((tail ^ day) >>> 0).toString(16).padStart(8, '0')
}

export function ensureDailyTasks(date: string): void {
  if (!isDateKey(date) || isPastDate(date)) return
  const db = getDb()
  const ownerId = getOwnerId()
  for (const template of getDefaultTaskTemplates()) {
    if (date < todayKey(new Date(template.created_at))) continue
    const id = recurrenceId(template.id, date)
    const occurrence = db.getFirstSync(
      'SELECT task_id FROM default_task_occurrences WHERE occurrence_id = ?', [id],
    )
    if (occurrence) continue
    if (getRawTaskById(id)) {
      db.runSync('INSERT INTO default_task_occurrences VALUES (?, ?)', [id, id])
      continue
    }

    // Adopt recognizable legacy instances (including tombstones). Their
    // original template ID was never stored, so match each at most once.
    const legacy = db.getFirstSync<{ id: string }>(
      `SELECT id FROM tasks WHERE owner_id = ? AND task_date = ?
       AND source = 'template' AND title = ? AND task_time = ?
       AND NOT EXISTS (SELECT 1 FROM default_task_occurrences WHERE task_id = tasks.id)
       ORDER BY rowid LIMIT 1`,
      [ownerId, date, template.title, template.task_time],
    )
    if (legacy) {
      db.runSync('INSERT INTO default_task_occurrences VALUES (?, ?)', [id, legacy.id])
      continue
    }
    insertTask({
      title: template.title, taskDate: date, taskTime: template.task_time,
      isCompleted: false, source: 'template',
    }, id, () => {
      // Remember which task belongs to this date even if it is later moved.
      db.runSync('INSERT INTO default_task_occurrences VALUES (?, ?)', [id, id])
    })
  }
}

export function getDefaultTaskTemplates(): DefaultTaskTemplate[] {
  const db = getDb()
  return db.getAllSync<DefaultTaskTemplate>(
    'SELECT * FROM default_task_templates ORDER BY sort_order ASC, created_at ASC',
  )
}

export function addDefaultTaskTemplate(title: string, taskTime: string): DefaultTaskTemplate {
  const db = getDb()
  const now = nowISO()
  const id = uuidv4()
  const maxOrderRow = db.getFirstSync<{ max_order: number }>(
    'SELECT MAX(sort_order) AS max_order FROM default_task_templates',
  )
  const sortOrder = (maxOrderRow?.max_order ?? -1) + 1
  db.runSync(
    'INSERT INTO default_task_templates (id, title, task_time, sort_order, created_at) VALUES (?, ?, ?, ?, ?)',
    [id, title, taskTime || '', sortOrder, now],
  )
  return { id, title, task_time: taskTime || '', sort_order: sortOrder, created_at: now }
}

export function deleteDefaultTaskTemplate(id: string): void {
  const db = getDb()
  db.runSync('DELETE FROM default_task_templates WHERE id = ?', [id])
}

export function updateDefaultTaskTemplate(id: string, title: string, taskTime: string): void {
  const db = getDb()
  db.runSync(
    'UPDATE default_task_templates SET title = ?, task_time = ? WHERE id = ?',
    [title, taskTime || '', id],
  )
}

export function clearAllDefaults(): void {
  getDb().runSync('DELETE FROM default_task_templates')
}

export function resetAllTasks(): void {
  const db = getDb()
  const myRows = db.getAllSync<{ id: string }>(
    'SELECT id FROM tasks WHERE is_deleted = 0 AND owner_id = ? AND task_date >= ?',
    [getOwnerId(), todayKey()],
  )
  for (const row of myRows) deleteTask(row.id)
  clearAllDefaults()
}

/**
 * Re-apply the user's notification/alarm settings to every timed task of mine
 * (called from Settings after a toggle/sound change). Each task is cancelled
 * and re-scheduled — scheduleTaskNotification applies the settings itself, so
 * kinds that are now disabled simply end up cancelled.
 */
export function rescheduleAllTaskNotifications(): void {
  const ownerId = getOwnerId()
  const db = getDb()

  const rows = db.getAllSync<TaskRow>(
    `SELECT * FROM tasks
     WHERE is_deleted = 0
       AND owner_id = ?
       AND task_time IS NOT NULL
       AND TRIM(task_time) <> ''
       AND task_date >= ?`,
    [ownerId, todayKey()],
  )

  for (const row of rows) {
    const reminderOffset = row.reminder_offset_minutes ?? 0
    rescheduleTaskNotification(taskRowToTask(row), {
      reminderOffsetMinutes: reminderOffset,
      isAlarm: reminderOffset === 0,
      sound: row.sound === 1,
      vibration: row.vibration === 1,
    })
      .then((notificationId) => {
        db.runSync('UPDATE tasks SET notification_id = ? WHERE id = ?', [
          notificationId,
          row.id,
        ])
      })
      .catch((err) => {
        console.warn('Failed to reschedule notification:', err)
      })
  }

  console.log(`Notifications: Re-applied settings to ${rows.length} timed task(s)`)
}
