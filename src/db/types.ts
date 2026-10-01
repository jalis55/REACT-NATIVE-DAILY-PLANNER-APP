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
  /**
   * Local-only bookkeeping. Optional: neither the local DDL nor the server
   * tasks table defines this column (rows coming from sync simply lack it).
   */
  created_at?: string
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
