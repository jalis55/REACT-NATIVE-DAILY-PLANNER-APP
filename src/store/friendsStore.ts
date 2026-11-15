import { create } from 'zustand'
import { getPendingFriendCount } from '../db/database'
import { useAuthStore } from './authStore'

type FriendsState = {
  /** Incoming pending friend requests — feeds the Inbox tab badge. */
  pendingCount: number
  /** Bumped whenever friendships change → screens re-read the local DB. */
  key: number
  refreshPendingCount: () => void
  refresh: () => void
}

export const useFriendsStore = create<FriendsState>()((set, get) => ({
  pendingCount: 0,
  key: 0,

  refreshPendingCount: () => {
    const me = useAuthStore.getState().user
    if (!me) {
      set({ pendingCount: 0 })
      return
    }
    try {
      set({ pendingCount: getPendingFriendCount(me.id) })
    } catch (err) {
      console.warn('friendsStore: failed to count friend requests:', err)
    }
  },

  refresh: () => {
    set((prev) => ({ key: prev.key + 1 }))
    get().refreshPendingCount()
  },
}))
