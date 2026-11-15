import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Task } from '../types'
import { useAuthStore } from '../store/authStore'
import { useSyncStore } from '../store/syncStore'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { todayKey } from '../utils/date'
import * as repository from '../db/repository'

export type SortOption = 'Time' | 'Manual' | 'Created'

type TasksContextValue = {
  selectedDate: string
  setSelectedDate: (key: string) => void
  tasks: Task[]
  addTask: (title: string, time: string) => void
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'time'>>) => void
  toggleTask: (id: string) => void
  deleteTask: (id: string) => void
  reorder: (fromIndex: number, toIndex: number) => void
  refresh: () => void
  sortOption: SortOption
  setSortOption: (option: SortOption) => void
}

const TasksContext = createContext<TasksContextValue | null>(null)

export function TasksProvider({ children }: { children: ReactNode }) {
  const { user } = useAuthStore()
  const [selectedDate, setSelectedDate] = useState<string>(() => todayKey())
  const [byDate, setByDate] = useState<Record<string, Task[]>>({})
  const [sortOption, setSortOption] = useState<SortOption>('Time')

  const refreshTrigger = useTaskRefreshStore((s) => s.key)

   const tasks = useMemo(() => {
     if (!user) return []
     let raw = byDate[selectedDate] ?? []
     // Today: keep the local default task only while the day has no real tasks.
    if (selectedDate === todayKey() && raw.some((t) => !repository.isDefaultTaskId(t.id))) {
        raw = raw.filter((t) => !repository.isDefaultTaskId(t.id))
      }
      if (sortOption === 'Time') {
      return [...raw].sort((a, b) => {
        const ta = a.time || '99:99'
        const tb = b.time || '99:99'
        if (ta < tb) return -1
        if (ta > tb) return 1
        return 0
      })
    }
    if (sortOption === 'Created') {
      return [...raw].sort((a, b) => {
        const da = a.createdAt ?? ''
        const db = b.createdAt ?? ''
        if (da < db) return -1
        if (da > db) return 1
        return 0
      })
    }
    return raw
  }, [byDate, selectedDate, user, sortOption])

      const loadTasks = useCallback(
        (date: string) => {
          if (!user) return null
          try {
            let loaded = repository.getTasksForDate(date)

            // Pre-fill from default templates — create tasks for any template
            // that doesn't already exist for this date (deduplicated by title).
            const templates = repository.getDefaultTaskTemplates()
            if (templates.length > 0) {
              const existingTitles = new Set([...loaded.map((t) => t.title), ...repository.getTemplateTaskTitles(date)])
              for (const t of templates) {
                if (!existingTitles.has(t.title)) {
                  existingTitles.add(t.title)
                  loaded.push(
                    repository.createTask({
                      title: t.title,
                      taskDate: date,
                      taskTime: t.task_time,
                      isCompleted: false,
                      source: 'template',
                    }),
                  )
                }
              }
            }

            // Today gets a local-only default task when it is still empty.
            if (date === todayKey() && loaded.length === 0) {
              const def = repository.ensureDefaultDailyTask(date)
              if (def) loaded = [...loaded, def]
            }
            setByDate((prev) => ({ ...prev, [date]: loaded }))
            return loaded
          } catch (err) {
            console.warn('Failed to load tasks for date:', date, err)
            return null
          }
        },
        [user],
      )

  const refresh = useCallback(() => {
    loadTasks(selectedDate)
    useTaskRefreshStore.getState().refresh()
  }, [selectedDate, loadTasks])

   useEffect(() => {
     if (!user) return
     // eslint-disable-next-line react-hooks/set-state-in-effect
     void loadTasks(selectedDate)
   }, [user, selectedDate, refreshTrigger]) // eslint-disable-line react-hooks/exhaustive-deps

  const mutate = useCallback(
    (fn: (list: Task[]) => Task[]) => {
      if (!user) return
      setByDate((prev) => {
        const current = prev[selectedDate] ?? []
        const next = fn(current)
        return { ...prev, [selectedDate]: next }
      })
    },
    [selectedDate, user],
  )

  const addTask = useCallback(
    (title: string, time: string) => {
      if (!user) return
      const trimmed = title.trim()
      if (!trimmed && !time) return
      try {
        const created = repository.createTask({
          title: trimmed,
          taskDate: selectedDate,
          taskTime: time,
          isCompleted: false,
        })
        mutate((list) => [...list, created])
        useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
      } catch (err) {
        console.warn('Failed to add task:', err)
      }
    },
    [selectedDate, user, mutate],
  )

  const updateTask = useCallback(
    (id: string, patch: Partial<Pick<Task, 'title' | 'time'>>) => {
      if (!user) return
      try {
        const updated = repository.updateTask(id, {
          title: patch.title,
          taskTime: patch.time,
        })
        if (updated) {
          useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
          mutate((list) => list.map((t) => (t.id === id ? updated : t)))
        }
      } catch (err) {
        console.warn('Failed to update task:', err)
      }
    },
    [user, mutate],
  )

  const toggleTask = useCallback(
    (id: string) => {
      if (!user) return
      const task = tasks.find((t) => t.id === id)
      if (!task) return
      try {
        const updated = repository.updateTask(id, {
          status: task.isCompleted ? 'pending' : 'completed',
        })
        if (updated) {
          useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
          mutate((list) => list.map((t) => (t.id === id ? updated : t)))
        }
      } catch (err) {
        console.warn('Failed to toggle task:', err)
      }
    },
    [user, mutate, tasks],
  )

  const deleteTask = useCallback(
    (id: string) => {
      if (!user) return
      try {
        repository.deleteTask(id)
        mutate((list) => list.filter((t) => t.id !== id))
        useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
      } catch (err) {
        console.warn('Failed to delete task:', err)
      }
    },
    [user, mutate],
  )

  const reorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= tasks.length ||
        toIndex >= tasks.length
      ) {
        return
      }
      const next = [...tasks]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      setByDate((prev) => ({ ...prev, [selectedDate]: next }))
    },
    [selectedDate, tasks],
  )

  const value = useMemo(
    () => ({
      selectedDate,
      setSelectedDate,
      tasks,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      reorder,
      refresh,
      sortOption,
      setSortOption,
    }),
    [selectedDate, tasks, addTask, updateTask, toggleTask, deleteTask, reorder, refresh, sortOption, setSortOption],
  )

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>
}

export function useTasks(): TasksContextValue {
  const ctx = useContext(TasksContext)
  if (!ctx) throw new Error('useTasks must be used within a TasksProvider')
  return ctx
}
