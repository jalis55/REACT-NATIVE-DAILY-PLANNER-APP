import { create } from 'zustand'

type TaskRefreshState = {
  key: number
  date: string | null
  refresh: (date?: string) => void
}

export const useTaskRefreshStore = create<TaskRefreshState>((set) => ({
  key: 0,
  date: null,
  refresh: (date) =>
    set((prev) => ({ key: prev.key + 1, date: date ?? null })),
}))
