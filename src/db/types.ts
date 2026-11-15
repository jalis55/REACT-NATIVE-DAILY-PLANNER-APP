export type TaskStatus = 'pending' | 'completed'

export type TaskRow = {
  id: string
  owner_id: string
  title: string
  task_date: string
  task_time: string
  status: TaskStatus
  is_deleted: number
  /** 1 when the task belongs to another user (shared with me). Computed at pull. */
  is_shared?: number
  /** Owner display name for shared tasks (denormalized by get_my_tasks). */
  owner_name?: string | null
  updated_at: string
  /** Persisted creation time; older rows fall back to their first known update. */
  created_at?: string
  /** Notification/alarm settings (local-only columns) */
  reminder_offset_minutes?: number // 0 = alarm at exact time, >0 = reminder before, null = no notification
  notification_id?: string // Expo notification identifier
  sound?: number // 0/1
  vibration?: number // 0/1
  /** Local-only: 'template' when created by default-task pre-fill, null otherwise. */
  source?: string | null
}

export type SyncOp = 'create' | 'update' | 'delete'

export type SyncQueueRow = {
  id: number
  task_id: string
  op: SyncOp
  payload: string
  created_at: string
}

export type LastSyncRow = {
  key: string
  value: string
}

export type TaskCollaboratorRow = {
  task_id: string
  user_id: string
  added_at: string
}

export type CollabRequestStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled'

export type FriendshipStatus = 'pending' | 'accepted'

export type FriendshipRow = {
  id: string
  from_uid: string
  to_uid: string
  status: FriendshipStatus
  created_at: string
  /**
   * The OTHER party, denormalized for offline display — same trick as
   * collab_requests.task_title. friend_name/friend_email are local-only
   * (filled at pull/realtime-fill time; never sent back to the server).
   */
  friend_uid: string
  friend_name: string | null
  friend_email: string | null
}

export type CollabRequestRow = {
  id: string
  from_uid: string
  to_uid: string
  to_email: string
  task_id: string
  task_title: string
  task_date: string | null
  status: CollabRequestStatus
  created_at: string
}

export type DefaultTaskTemplate = {
  id: string
  title: string
  task_time: string
  sort_order: number
  created_at: string
}

// ---------------------------------------------------------------------------
// Reports / task history
// ---------------------------------------------------------------------------

export type TaskHistoryStatus = 'all' | 'completed' | 'incomplete' | 'overdue'
export type TaskHistoryScope = 'mine' | 'shared' | 'all'

export type TaskHistoryQuery = {
  /** Signed-in user — required for the 'mine' / 'shared' scopes. */
  meId: string
  /** Inclusive "YYYY-MM-DD" bounds. Omit for all time. */
  from?: string
  to?: string
  status: TaskHistoryStatus
  scope: TaskHistoryScope
  search?: string
  /** Soft-deleted tasks are excluded by default. */
  includeDeleted?: boolean
}

export type TaskHistorySummary = {
  total: number
  completed: number
  incomplete: number
}
