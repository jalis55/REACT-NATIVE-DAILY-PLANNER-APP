import { supabase } from './supabase'
import type { Task } from '../types'

export type NewTaskInput = {
  title: string
  taskDate: string
  taskTime: string
}

export type TaskUpdate = Partial<{
  title: string
  taskTime: string
  taskDate: string
  status: 'pending' | 'completed'
}>

function dbRowToTask(row: Record<string, unknown>): Task {
  const taskTime = row.task_time as string | null
  return {
    id: row.id as string,
    title: (row.title as string) ?? '',
    time: taskTime && taskTime.trim() !== '' ? taskTime.trim() : '',
    isCompleted: row.status === 'completed',
    createdAt: (row.created_at as string) ?? undefined,
    date: row.task_date as string,
  }
}

export async function fetchTasks(date: string, userId: string): Promise<Task[]> {
  const { data, error } = await supabase
    .from('tasks')
    .select('id, title, task_date, task_time, status, owner_id, created_at, updated_at')
    .eq('owner_id', userId)
    .eq('task_date', date)
    .order('task_time', { ascending: true })

  if (error) throw error

  return (data ?? []).map(dbRowToTask)
}

export async function fetchTask(taskId: string): Promise<Task | null> {
  const { data, error } = await supabase
    .from('tasks')
    .select('id, title, task_date, task_time, status, owner_id, created_at, updated_at')
    .eq('id', taskId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  return dbRowToTask(data)
}

export async function createTask(input: NewTaskInput, userId: string): Promise<Task> {
  const now = new Date().toISOString()
  const taskTime = input.taskTime && input.taskTime.trim() !== '' ? input.taskTime : null

  const { data, error } = await supabase
    .from('tasks')
    .insert({
      owner_id: userId,
      title: input.title,
      task_date: input.taskDate,
      task_time: taskTime,
      status: 'pending',
      alarm_enabled: true,
      is_deleted: false,
      updated_at: now,
    })
    .select('id, title, task_date, task_time, status, owner_id, created_at, updated_at')
    .single()

  if (error) throw error
  return dbRowToTask(data)
}

export async function updateTask(taskId: string, patch: TaskUpdate): Promise<Task | null> {
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.title !== undefined) updates.title = patch.title
  if (patch.taskTime !== undefined) {
    updates.task_time = patch.taskTime && patch.taskTime.trim() !== '' ? patch.taskTime : null
  }
  if (patch.taskDate !== undefined) updates.task_date = patch.taskDate
  if (patch.status !== undefined) updates.status = patch.status

  const { data, error } = await supabase
    .from('tasks')
    .update(updates)
    .eq('id', taskId)
    .select('id, title, task_date, task_time, status, owner_id, created_at, updated_at')
    .single()

  if (error) throw error
  return data ? dbRowToTask(data) : null
}

export async function deleteTask(taskId: string): Promise<void> {
  const { error } = await supabase
    .from('tasks')
    .update({ is_deleted: true, updated_at: new Date().toISOString() })
    .eq('id', taskId)

  if (error) throw error
}

export async function toggleTask(taskId: string, isCompleted: boolean): Promise<Task | null> {
  return updateTask(taskId, { status: isCompleted ? 'pending' : 'completed' })
}
