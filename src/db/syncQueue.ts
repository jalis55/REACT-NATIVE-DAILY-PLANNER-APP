import { enqueueOp, getQueuedOps, removeQueuedOps, getPendingOpsCount, clearAllQueueForTask } from '../db/database'
import type { SyncOp, SyncQueueRow } from '../db/types'

export type QueueEntry = {
  id: number
  taskId: string
  op: SyncOp
  payload: Record<string, unknown>
  createdAt: string
}

export function getAllQueuedOps(): QueueEntry[] {
  const rows = getQueuedOps()
  return rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    op: r.op,
    payload: JSON.parse(r.payload) as Record<string, unknown>,
    createdAt: r.created_at,
  }))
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

export function latestOpPerTask(ops: QueueEntry[]): QueueEntry[] {
  const grouped = groupByTaskId(ops)
  const result: QueueEntry[] = []
  for (const entries of grouped.values()) {
    const createOp = entries.find((e) => e.op === 'create')
    const latest = entries.reduce((max, curr) => (curr.id > max.id ? curr : max))
    if (createOp) {
      if (latest.op === 'delete') {
        result.push(createOp, latest)
      } else {
        result.push({ ...latest, op: 'create', payload: { ...createOp.payload, ...latest.payload } })
      }
    } else {
      result.push(latest)
    }
  }
  return result
}

// Legacy alias for direct SyncQueueRow access
export function getAll(): SyncQueueRow[] {
  return getQueuedOps()
}
