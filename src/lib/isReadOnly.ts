import { isPastDate } from '../utils/date'

export type ReadOnlyTask = {
  date: string
}

export const isReadOnly = (task: ReadOnlyTask): boolean => isPastDate(task.date)
