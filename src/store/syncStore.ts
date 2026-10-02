import { create } from 'zustand'

export type SyncState = {
  isOnline: boolean
  isSyncing: boolean
  lastSyncAt: string | null
  pendingOps: number
}

export type SyncActions = {
  setOnline: (online: boolean) => void
  setSyncing: (syncing: boolean) => void
  setLastSync: (ts: string) => void
  setPendingCount: (count: number) => void
  reset: () => void
}

export const useSyncStore = create<SyncState & SyncActions>()((set) => ({
  isOnline: true,
  isSyncing: false,
  lastSyncAt: null,
  pendingOps: 0,

  setOnline: (online) => set({ isOnline: online }),
  setSyncing: (syncing) => set({ isSyncing: syncing }),
  setLastSync: (ts) => set({ lastSyncAt: ts }),
  setPendingCount: (count) => set({ pendingOps: count }),
  reset: () => set({ isOnline: true, isSyncing: false, lastSyncAt: null, pendingOps: 0 }),
}))
