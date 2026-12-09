import { enqueueOp, getQueuedOps, removeQueuedOps, getPendingOpsCount, clearAllQueueForTask, getDb } from '../db/database'
import type { SyncOp, SyncQueueRow } from '../db/types'

export type QueueEntry = {
  id: number
  taskId: string
  op: SyncOp
  payload: Record<string, unknown>
  createdAt: string
}

function toEntry(row: SyncQueueRow): QueueEntry {
  return {
    id: row.id,
    taskId: row.task_id,
    op: row.op,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    createdAt: row.created_at,
  }
}

export function getAllQueuedOps(): QueueEntry[] {
  return getQueuedOps().map(toEntry)
}

export function getQueuedOp(id: number): QueueEntry | null {
  const row = getDb().getFirstSync<SyncQueueRow>('SELECT * FROM sync_queue WHERE id = ?', [id])
  return row ? toEntry(row) : null
}

export function enqueue(taskId: string, op: SyncOp, payload: object): void {
  enqueueOp(taskId, op, payload)
}

export function remove(ids: number[]): void {
  removeQueuedOps(ids)
}

export function removeAllForTask(taskId: string): void {
  clearAllQueueForTask(taskId)
}

export function count(): number {
  return getPendingOpsCount()
}

export function groupByTaskId(ops: QueueEntry[]): Map<string, QueueEntry[]> {
  const map = new Map<string, QueueEntry[]>()
  for (const op of ops) {
    const existing = map.get(op.taskId)
    if (existing) {
      existing.push(op)
    } else {
      map.set(op.taskId, [op])
    }
  }
  return map
}

/** Save the exact revision before IO so a lost response can be retried safely. */
export function prepare(op: QueueEntry, revision: string): void {
  getDb().runSync('UPDATE sync_queue SET payload = ? WHERE id = ?', [
    JSON.stringify({ ...op.payload, sync_revision: revision }), op.id,
  ])
}

export function acknowledge(op: QueueEntry, revision: string): void {
  const db = getDb()
  db.withTransactionSync(() => {
    const next = db.getFirstSync<SyncQueueRow>(
      'SELECT * FROM sync_queue WHERE task_id = ? AND id > ? ORDER BY id LIMIT 1',
      [op.taskId, op.id],
    )
    if (next) {
      const payload = JSON.parse(next.payload) as Record<string, unknown>
      if (payload.base_updated_at === undefined || payload.base_updated_at === op.payload.updated_at) {
        db.runSync('UPDATE sync_queue SET payload = ? WHERE id = ?', [
          JSON.stringify({ ...payload, base_updated_at: revision }), next.id,
        ])
      }
    } else {
      db.runSync('UPDATE tasks SET updated_at = ? WHERE id = ?', [revision, op.taskId])
    }
    remove([op.id])
  })
}
