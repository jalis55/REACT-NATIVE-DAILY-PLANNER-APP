export type Task = {
  id: string
  title: string
  /** 24h "HH:MM" or '' when no time is set. */
  time: string
  isCompleted: boolean
  createdAt?: string
  /** Scheduled day as "YYYY-MM-DD". */
  date: string
}
