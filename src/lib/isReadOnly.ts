import { isPastDate } from '../utils/date'

/** Minimum a task must expose for the read-only decision. */
export type ReadOnlyTask = {
  owner_id: string
  /** Scheduled day as "YYYY-MM-DD". */
  date: string
}

/** Shared tasks and past plans are read-only. */
export const isReadOnly = (task: ReadOnlyTask, meId: string): boolean =>
  task.owner_id !== meId || isPastDate(task.date)
