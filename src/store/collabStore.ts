import { create } from 'zustand'
import { getPendingIncomingCount } from '../db/database'
import { useAuthStore } from './authStore'

type CollabState = {
  /** Incoming pending collaboration requests — drives the tab badge. */
  pendingCount: number
  /** Recompute from the local DB (offline-first; safe to call anytime). */
  refreshPendingCount: () => void
}

export const useCollabStore = create<CollabState>()((set) => ({
  pendingCount: 0,

  refreshPendingCount: () => {
    const me = useAuthStore.getState().user
    if (!me) {
      set({ pendingCount: 0 })
      return
    }
    try {
      set({ pendingCount: getPendingIncomingCount(me.id) })
    } catch (err) {
      console.warn('collabStore: failed to count pending requests:', err)
    }
  },
}))