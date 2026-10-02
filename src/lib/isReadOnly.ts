import { isPastDate } from '../utils/date'

/** Minimum a task must expose for the read-only decision. */
export type ReadOnlyTask = {
  owner_id: string
  /** Scheduled day as "YYYY-MM-DD". */
  date: string
}

/**
 * UI-only gate — RLS is the real enforcement; this just shapes the interface.
 * A task is read-only when I don't own it, or when its day is in the past
 * (matches the existing `editable = selectedDate >= todayKey()` behaviour).
 */
export const isReadOnly = (task: ReadOnlyTask, meId: string): boolean =>
  task.owner_id !== meId || isPastDate(task.date)

/**
 * Owner-only guard Phase 4 will rely on: alarms may only be scheduled on the
 * owning device for non-past tasks. Never schedule a collaborator's alarm on
 * the shared-with-me device — gate every scheduler with this.
 */
export const canScheduleAlarm = (task: ReadOnlyTask, meId: string): boolean =>
  !isReadOnly(task, meId)