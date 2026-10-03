export type Task = {
  id: string
  title: string
  /** 24h "HH:MM" or '' when no time is set. */
  time: string
  isCompleted: boolean
  createdAt?: string
  /** Owning user's id — differs from the local user for shared tasks. */
  owner_id: string
  /** Scheduled day as "YYYY-MM-DD". */
  date: string
  /** True when the task belongs to someone else (read-only for me). */
  is_shared: boolean
  /** Owner display name for shared tasks (denormalized at pull). */
  owner_name?: string | null
  /** Notification/alarm settings */
  reminder_offset_minutes?: number // 0 = alarm at exact time, >0 = reminder before, undefined = no notification
  notification_id?: string // Expo notification identifier
  sound?: boolean
  vibration?: boolean
}
