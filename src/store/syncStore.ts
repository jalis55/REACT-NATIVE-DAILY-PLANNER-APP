import { create } from 'zustand'

/** Health of the realtime (live-update) subscription. */
export type RealtimeStatus = 'connecting' | 'live' | 'offline'

export type SyncState = {
  isOnline: boolean
  isSyncing: boolean
  lastSyncAt: string | null
  pendingOps: number
  realtime: RealtimeStatus
  /** Epoch ms of the last realtime payload this device received (diagnostic). */
  lastEventAt: number | null
}

export type SyncActions = {
  setOnline: (online: boolean) => void
  setSyncing: (syncing: boolean) => void
  setLastSync: (ts: string) => void
  setPendingCount: (count: number) => void
  setRealtime: (status: RealtimeStatus) => void
  setLastEventAt: (ts: number) => void
  reset: () => void
}

export const useSyncStore = create<SyncState & SyncActions>()((set) => ({
  isOnline: true,
  isSyncing: false,
  lastSyncAt: null,
  pendingOps: 0,
  realtime: 'offline',
  lastEventAt: null,

  setOnline: (online) => set({ isOnline: online }),
  setSyncing: (syncing) => set({ isSyncing: syncing }),
  setLastSync: (ts) => set({ lastSyncAt: ts }),
  setPendingCount: (count) => set({ pendingOps: count }),
  setRealtime: (status) => set({ realtime: status }),
  setLastEventAt: (ts) => set({ lastEventAt: ts }),
  reset: () =>
    set({
      isOnline: true,
      isSyncing: false,
      lastSyncAt: null,
      pendingOps: 0,
      realtime: 'offline',
      lastEventAt: null,
    }),
}))
