export type TaskStatus = 'pending' | 'completed'

export type TaskRow = {
  id: string
  owner_id: string
  title: string
  task_date: string
  task_time: string
  status: TaskStatus
  is_deleted: number
  updated_at: string
  created_at: string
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
