import { wipeAllUserData } from '../db/database'
import { cancelAllNotifications } from './notificationService'
import { unsubscribe } from './realtimeService'
import { useSyncStore } from '../store/syncStore'
import { useCollabStore } from '../store/collabStore'
import { useFriendsStore } from '../store/friendsStore'

let cleanupInFlight: Promise<void> | null = null

/**
 * Tear down everything tied to the signed-in account:
 *
 *  - live realtime channels (they are authenticated as that user),
 *  - every scheduled notification/alarm (they must not ring for the next
 *    person who picks up the phone, or while nobody is signed in),
 *  - the local SQLite mirror (tasks, sync queue, friends, requests,
 *    templates, last-sync cursor),
 *  - the in-memory badges/sync state.
 *
 * Idempotent and safe to call on every logged-out launch: it also scrubs data
 * left behind by older builds that didn't clear on sign-out.
 */
export function clearLocalSession(): Promise<void> {
  if (cleanupInFlight) return cleanupInFlight

  cleanupInFlight = (async () => {
    try {
      unsubscribe()
    } catch (err) {
      console.warn('SessionCleanup: realtime unsubscribe failed:', err)
    }

    // Wipe the local mirror FIRST (synchronously): no UI can show the previous
    // account's tasks, and any in-flight network response is rejected by the
    // user guards in syncService/realtimeService. Notifications are cancelled
    // afterwards because those calls are async and can take a while.
    try {
      wipeAllUserData()
    } catch (err) {
      console.warn('SessionCleanup: wiping local data failed:', err)
    }

    try {
      await cancelAllNotifications()
    } catch (err) {
      console.warn('SessionCleanup: cancelling notifications failed:', err)
    }

    useSyncStore.getState().reset()
    useCollabStore.setState({ pendingCount: 0 })
    useFriendsStore.setState({ pendingCount: 0 })
  })().finally(() => {
    cleanupInFlight = null
  })

  return cleanupInFlight
}
