import { Alert } from '../utils/alert'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { AppState } from 'react-native'
import type { Task } from '../types'
import { useAuthStore } from '../store/authStore'
import { useSyncStore } from '../store/syncStore'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { isPastDate, todayKey } from '../utils/date'
import * as repository from '../db/repository'

export type SortOption = 'Time' | 'Manual' | 'Created'

type TasksContextValue = {
  today: string
  selectedDate: string
  setSelectedDate: (key: string) => void
  tasks: Task[]
  addTask: (title: string, time: string) => boolean
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'time'>>, original?: Task) => boolean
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
  const [today, setToday] = useState(todayKey)
  const [selectedDate, setSelectedDate] = useState<string>(() => todayKey())
  const [byDate, setByDate] = useState<Record<string, Task[]>>({})
  const [sortOption, setSortOption] = useState<SortOption>('Time')

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const checkDay = () => {
      clearTimeout(timer)
      const now = new Date()
      const current = todayKey(now)
      setToday(current)
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(checkDay, Math.min(60_000, midnight.getTime() - now.getTime()))
    }
    checkDay()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkDay()
    })
    return () => {
      clearTimeout(timer)
      subscription.remove()
    }
  }, [])

  const refreshTrigger = useTaskRefreshStore((s) => s.key)

  const tasks = useMemo(() => {
    if (!user) return []
    const raw = byDate[selectedDate] ?? []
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

  const loadTasks = useCallback((date: string) => {
    if (!user) return
    try {
      repository.ensureDailyTasks(today)
      if (date !== today) repository.ensureDailyTasks(date)
      const loaded = repository.getTasksForDate(date)
      setByDate((prev) => ({ ...prev, [date]: loaded }))
      useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
    } catch (err) {
      console.warn('Failed to load tasks for date:', date, err)
      Alert.alert('Could not load tasks', 'Refresh the planner to try again.')
    }
  }, [today, user])

  const refresh = useCallback(() => {
    loadTasks(selectedDate)
    useTaskRefreshStore.getState().refresh()
  }, [selectedDate, loadTasks])

  useEffect(() => {
    if (!user) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTasks(selectedDate)
  }, [user, selectedDate, refreshTrigger, loadTasks])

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
      if (!user) return false
      const trimmed = title.trim()
      if (!trimmed && !time) return false
      try {
        const created = repository.createTask({
          title: trimmed,
          taskDate: selectedDate,
          taskTime: time,
          isCompleted: false,
        })
        mutate((list) => [...list, created])
        useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
        return true
      } catch (err) {
        console.warn('Failed to add task:', err)
        Alert.alert('Could not add task', isPastDate(selectedDate) ? 'Past plans are read-only.' : 'Your changes could not be saved. Try again.')
        return false
      }
    },
    [selectedDate, user, mutate],
  )

  const updateTask = useCallback(
    (id: string, patch: Partial<Pick<Task, 'title' | 'time'>>, original?: Task) => {
      if (!user) return false
      try {
        const updated = repository.updateTask(id, {
          title: patch.title?.trim(),
          taskTime: patch.time,
        }, original)
        if (updated) {
          useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
          mutate((list) => list.map((t) => (t.id === id ? updated : t)))
          return true
        }
        Alert.alert('Task is read-only or unavailable')
      } catch (err) {
        console.warn('Failed to update task:', err)
        Alert.alert('Could not save task', err instanceof Error ? err.message : 'Try again.')
      }
      return false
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
        Alert.alert('Could not update task', 'Try again.')
      }
    },
    [user, mutate, tasks],
  )

  const deleteTask = useCallback(
    (id: string) => {
      if (!user) return
      try {
        if (!repository.deleteTask(id)) return
        mutate((list) => list.filter((t) => t.id !== id))
        useSyncStore.getState().setPendingCount(repository.getPendingOpsCountLocal())
      } catch (err) {
        console.warn('Failed to delete task:', err)
        Alert.alert('Could not delete task', 'Try again.')
      }
    },
    [user, mutate],
  )

  const reorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        isPastDate(selectedDate) ||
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
      today,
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
    [today, selectedDate, tasks, addTask, updateTask, toggleTask, deleteTask, reorder, refresh, sortOption, setSortOption],
  )

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>
}

export function useTasks(): TasksContextValue {
  const ctx = useContext(TasksContext)
  if (!ctx) throw new Error('useTasks must be used within a TasksProvider')
  return ctx
}
