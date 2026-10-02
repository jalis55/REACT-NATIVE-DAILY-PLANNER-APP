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
import { useAuthStore } from './authStore'
import { todayKey } from '../utils/date'
import * as tasksApi from '../lib/tasksApi'

export type SortOption = 'Time' | 'Manual' | 'Created'

type TasksContextValue = {
  selectedDate: string
  setSelectedDate: (key: string) => void
  tasks: Task[]
  loading: boolean
  error: string | null
  addTask: (title: string, time: string) => Promise<void>
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'time'>>) => Promise<void>
  toggleTask: (id: string) => Promise<void>
  deleteTask: (id: string) => Promise<void>
  reorder: (fromIndex: number, toIndex: number) => void
  refresh: () => void
  sortOption: SortOption
  setSortOption: (option: SortOption) => void
}

const TasksContext = createContext<TasksContextValue | null>(null)

export function TasksProvider({ children }: { children: ReactNode }) {
  const { user } = useAuthStore()
  const userId = user?.id ?? ''
  const [selectedDate, setSelectedDate] = useState<string>(() => todayKey())
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sortOption, setSortOption] = useState<SortOption>('Time')
  const [refreshKey, setRefreshKey] = useState(0)

  const refresh = useCallback(() => {
    setRefreshKey((k) => k + 1)
  }, [])

  const loadTasks = useCallback(
    async (date: string) => {
      if (!userId) {
        setTasks([])
        return
      }
      setLoading(true)
      setError(null)
      try {
        const result = await tasksApi.fetchTasks(date, userId)
        setTasks(result)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load tasks')
      } finally {
        setLoading(false)
      }
    },
    [userId],
  )

  useEffect(() => {
    if (!userId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTasks([])
      return
    }
    void loadTasks(selectedDate)
  }, [userId, selectedDate, refreshKey, loadTasks])

  const mutate = useCallback(
    (fn: (list: Task[]) => Task[]) => {
      setTasks((prev) => fn(prev))
    },
    [],
  )

  const addTask = useCallback(
    async (title: string, time: string) => {
      if (!userId) return
      const trimmed = title.trim()
      if (!trimmed && !time) return
      setError(null)
      try {
        const created = await tasksApi.createTask(
          { title: trimmed, taskDate: selectedDate, taskTime: time },
          userId,
        )
        mutate((list) => [...list, created])
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to add task')
      }
    },
    [userId, selectedDate, mutate],
  )

  const updateTask = useCallback(
    async (id: string, patch: Partial<Pick<Task, 'title' | 'time'>>) => {
      setError(null)
      try {
        const updated = await tasksApi.updateTask(id, {
          title: patch.title,
          taskTime: patch.time,
        })
        if (updated) {
          mutate((list) => list.map((t) => (t.id === id ? updated : t)))
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update task')
      }
    },
    [mutate],
  )

  const toggleTask = useCallback(
    async (id: string) => {
      const task = tasks.find((t) => t.id === id)
      if (!task) return
      setError(null)
      try {
        const updated = await tasksApi.toggleTask(id, task.isCompleted)
        if (updated) {
          mutate((list) => list.map((t) => (t.id === id ? updated : t)))
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to toggle task')
      }
    },
    [tasks, mutate],
  )

  const deleteTask = useCallback(
    async (id: string) => {
      setError(null)
      try {
        await tasksApi.deleteTask(id)
        mutate((list) => list.filter((t) => t.id !== id))
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete task')
      }
    },
    [mutate],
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
      setTasks(next)
    },
    [tasks],
  )

  const sortedTasks = useMemo(() => {
    if (sortOption === 'Time') {
      return [...tasks].sort((a, b) => {
        const ta = a.time ?? '99:99'
        const tb = b.time ?? '99:99'
        if (ta < tb) return -1
        if (ta > tb) return 1
        return 0
      })
    }
    if (sortOption === 'Created') {
      return [...tasks].sort((a, b) => {
        const da = a.createdAt ?? ''
        const db = b.createdAt ?? ''
        if (da < db) return -1
        if (da > db) return 1
        return 0
      })
    }
    return tasks
  }, [tasks, sortOption])

  const value = useMemo(
    () => ({
      selectedDate,
      setSelectedDate,
      tasks: sortedTasks,
      loading,
      error,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      reorder,
      refresh,
      sortOption,
      setSortOption,
    }),
    [
      selectedDate,
      sortedTasks,
      loading,
      error,
      addTask,
      updateTask,
      toggleTask,
      deleteTask,
      reorder,
      refresh,
      sortOption,
    ],
  )

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>
}

export function useTasks(): TasksContextValue {
  const ctx = useContext(TasksContext)
  if (!ctx) throw new Error('useTasks must be used within a TasksProvider')
  return ctx
}
