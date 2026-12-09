import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Platform, StatusBar, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import NetInfo from '@react-native-community/netinfo'
import { TasksProvider } from './src/store/TasksContext'
import RootNavigator from './src/navigation/RootNavigator'
import { useAuthStore } from './src/store/authStore'
import { useSyncStore } from './src/store/syncStore'
import { useCollabStore } from './src/store/collabStore'
import { useFriendsStore } from './src/store/friendsStore'
import { isReadOnly } from './src/lib/isReadOnly'
import { getDb, prepareBrowserDatabase } from './src/db/database'
import * as syncQueue from './src/db/syncQueue'
import { syncAll } from './src/services/syncService'
import * as realtimeService from './src/services/realtimeService'
import { setupNotificationChannels, setupNotificationListeners, setupNotifeeAlarmListeners, requestNotificationPermissions, registerBackgroundTasks, consumeColdStartAlarm } from './src/services/notificationService'
import { clearLocalSession } from './src/services/sessionService'
import { useNotificationSettings } from './src/store/notificationSettings'
import { updateTask, getTask, rescheduleAllTaskNotifications } from './src/db/repository'
import { rescheduleTaskNotification } from './src/services/notificationService'
import LoginScreen from './src/screens/auth/LoginScreen'
import AlarmScreen from './src/components/AlarmScreen'
import type { AuthStackParamList } from './src/navigation/types'
import { colors } from './src/theme'

const AuthStack = createNativeStackNavigator<AuthStackParamList>()

/** How often the app converges with the server while open (silent safety net). */
const SYNC_INTERVAL_MS = 60_000
/** Minimum gap between realtime re-subscribe attempts (AppState can flap). */
const REALTIME_RETRY_MS = 10_000

function Splash() {
  return (
    <View style={styles.splash}>
      <ActivityIndicator size="large" color={colors.brandStrong} />
    </View>
  )
}

function AuthStackScreen() {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false, animation: 'fade' }}>
      <AuthStack.Screen name="Login" component={LoginScreen} />
    </AuthStack.Navigator>
  )
}

export default function RootApp() {
  if (Platform.OS === 'web' && (!globalThis.crossOriginIsolated || !globalThis.navigator?.storage?.getDirectory)) {
    return (
      <View style={styles.splash}>
        <Text accessibilityRole="header" style={styles.browserTitle}>Daily Planner needs browser storage</Text>
        <Text style={styles.browserMessage}>Open the app in a supported browser from its secure address. A local preview must send the cross-origin isolation headers.</Text>
      </View>
    )
  }
  return Platform.OS === 'web' ? <BrowserStorageGate /> : <App />
}

function BrowserStorageGate() {
  const [status, setStatus] = useState<'opening' | 'ready' | 'unavailable'>('opening')
  useEffect(() => {
    let mounted = true
    void prepareBrowserDatabase().then(
      () => { if (mounted) setStatus('ready') },
      (error: unknown) => {
        console.error('Could not initialize browser storage:', error)
        if (mounted) setStatus('unavailable')
      },
    )
    return () => { mounted = false }
  }, [])
  if (status === 'ready') return <App />
  if (status === 'opening') return <Splash />
  return (
    <View style={styles.splash}>
      <Text accessibilityRole="header" style={styles.browserTitle}>Browser storage could not open</Text>
      <Text style={styles.browserMessage}>Close other Daily Planner tabs on this address, then reload.</Text>
    </View>
  )
}

function App() {
  const { session, loading, user } = useAuthStore()
  const userId = user?.id ?? null
  const [alarmTask, setAlarmTask] = useState<import('./src/services/notificationService').TaskNotificationContent | null>(null)
  const [reminderTask, setReminderTask] = useState<import('./src/services/notificationService').TaskNotificationContent | null>(null)

  // Initialize notification listeners.
  // NOTE: this hook MUST run before any early return — React requires a stable
  // hook order across renders (early returns above it caused a launch crash).
  useEffect(() => {
    // Nothing to listen for (and no reason to ask for the notification
    // permission) while nobody is signed in. Signing in re-runs this effect.
    if (!userId || Platform.OS === 'web') return

    // Only surface notifications for a signed-in account. A tap can be
    // delivered while the login screen is showing (stale response from a
    // previous session) — without this guard it would pop an alarm overlay as
    // soon as somebody signed in.
    const handleAlarm = (data: import('./src/services/notificationService').TaskNotificationContent) => {
      // Accept while the session is still being restored (otherwise a
      // notification tap that cold-starts the app would be dropped before
      // getSession() resolves); the signed-out cleanup clears it afterwards.
      const auth = useAuthStore.getState()
      if (!auth.loading && !auth.user) return
      setAlarmTask(data)
    }
    const handleReminder = (data: import('./src/services/notificationService').TaskNotificationContent) => {
      const auth = useAuthStore.getState()
      if (!auth.loading && !auth.user) return
      setReminderTask(data)
    }

    const listeners = setupNotificationListeners(handleAlarm, handleReminder)

    // Android: notifee drives the AlarmScreen takeover for alarms it
    // schedules (foreground delivery and notification taps). It never launches
    // the app over the lock screen.
    const removeNotifeeListeners = setupNotifeeAlarmListeners(handleAlarm)

    // A tap on an alarm notification can be what cold-started the app — the
    // listener above misses taps made before it registered, so read (and
    // consume) the stored response. Consuming prevents a previously tapped
    // alarm from re-opening the AlarmScreen on later launches.
    const coldStartAlarm = consumeColdStartAlarm()
    if (coldStartAlarm) setAlarmTask(coldStartAlarm)
    // Request permissions and set up channels/background tasks on app start
    void (async () => {
      try {
        // Persisted notification settings must be loaded first — channels are
        // created for the user's selected sounds.
        await Promise.resolve(useNotificationSettings.persist.rehydrate())
        // Channels BEFORE the permission request: on Android 13+ the OS prompt
        // cannot appear until a channel exists — asking too early used to
        // fail silently with 'denied', which blocked every notification and
        // alarm while the screen was locked.
        await setupNotificationChannels()
        const { granted } = await requestNotificationPermissions()
        if (!granted) {
          console.warn(
            'App: notification permission not granted — nothing will ring while the screen is locked (see Settings → Notification permission)',
          )
        }
        // Re-apply schedules on every launch: converts any leftover
        // expo-scheduled alarms to notifee's alarm-clock notifications and
        // heals tasks whose notifications were lost while the app was closed.
        // (Done in the user-scoped effect below — the session isn't restored
        // yet at this point, so calling it here only ever threw.)
        if (useAuthStore.getState().user?.id !== userId) return
        rescheduleAllTaskNotifications()
        await registerBackgroundTasks()
      } catch (err) {
        console.warn('App: notification initialization failed:', err)
      }
    })()

    return () => {
      listeners.remove()
      removeNotifeeListeners()
    }
  }, [userId])

  // Session-scoped side effects.
  //  * Signed in: (re)apply notification schedules now that the user is known —
  //    the mount effect above runs before getSession() resolves, so it can't.
  //  * Signed out: scrub this device. Logging out must leave no tasks, friend
  //    data, pending sync ops, alarms, badges, or realtime channels behind,
  //    otherwise the next account inherits the previous one's data (and the
  //    phone keeps ringing for a user who is no longer signed in).
  useEffect(() => {
    if (loading) return
    if (userId) return
    setAlarmTask(null)
    setReminderTask(null)
    // A missing or expired session must never wipe unsent work. The same
    // account can sign back in and resume the queue.
    if (syncQueue.count() === 0) void clearLocalSession()
  }, [loading, userId])

  if (loading) {
    return <Splash />
  }

  if (!session) {
    return (
      <SafeAreaProvider>
        <NavigationContainer>
          <StatusBar
            barStyle="dark-content"
            backgroundColor={Platform.OS === 'android' ? colors.surface : undefined}
          />
          <AuthStackScreen />
        </NavigationContainer>
      </SafeAreaProvider>
    )
  }

  const handleAlarmDismiss = (taskId: string, completed: boolean) => {
    setAlarmTask(null)
    if (completed) {
      void updateTask(taskId, { status: 'completed' })
    }
  }

  const handleAlarmSnooze = (taskId: string, minutes: number) => {
    setAlarmTask(null)
    const task = getTask(taskId)
    if (!task || isReadOnly(task, userId ?? '')) return
    // Reschedule the alarm at an absolute time (now + snooze), firing a true
    // alarm rather than reusing the task's original clock time.
    const snoozeUntil = new Date(Date.now() + minutes * 60_000)
    void rescheduleTaskNotification(task, {
      isAlarm: true,
      sound: task.sound !== false,
      vibration: task.vibration !== false,
      snoozeUntil,
    })
  }

  return (
    <SafeAreaProvider>
      <TasksProvider key={userId}>
        <StatusBar
          barStyle="dark-content"
          backgroundColor={Platform.OS === 'android' ? colors.surface : undefined}
        />
        <AppSync user={user} />
        <RootNavigator />
        {/* Alarm screen overlay — mounted only when an alarm is active */}
        {alarmTask && (
          <AlarmScreen
            taskData={alarmTask}
            onDismiss={handleAlarmDismiss}
            onSnooze={handleAlarmSnooze}
          />
        )}
      </TasksProvider>
    </SafeAreaProvider>
  )
}

function AppSync({ user }: { user: import('@supabase/supabase-js').User | null }) {
  const { setOnline, setSyncing, setLastSync, setPendingCount } = useSyncStore()
  const realtimeSubscribed = useRef(false)
  const netInfoUnsub = useRef<(() => void) | null>(null)
  const lastRealtimeAttempt = useRef(0)

  useEffect(() => {
    getDb()

    let disposed = false

    setPendingCount(syncQueue.count())
    netInfoUnsub.current = NetInfo.addEventListener((state) => {
      if (disposed) return
      const online = state.isConnected === true && state.isInternetReachable !== false
      setOnline(online)
      if (online && user) void runSync()
    })

    if (user) {
      realtimeService.subscribe(user.id)
      realtimeSubscribed.current = true
      useCollabStore.getState().refreshPendingCount()
      useFriendsStore.getState().refreshPendingCount()
    }

    let pushTimer: ReturnType<typeof setTimeout> | undefined
    const removeQueueListener = useSyncStore.subscribe((state, previous) => {
      if (!user || !state.isOnline || state.pendingOps <= previous.pendingOps) return
      clearTimeout(pushTimer)
      pushTimer = setTimeout(() => { void runSync() }, 400)
    })

    // Sync safety net — fixes "changes only show up after a manual
    // pull-to-refresh":
    //  * On resume: catch up the moment the app returns to the foreground, and
    //    re-establish the realtime channel if it dropped while backgrounded.
    //  * While open: converge about once a minute, so another device's changes
    //    appear unaided even if the realtime stream is silent.
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !user) return
      if (
        !realtimeService.isLive() &&
        Date.now() - lastRealtimeAttempt.current > REALTIME_RETRY_MS
      ) {
        lastRealtimeAttempt.current = Date.now()
        realtimeService.subscribe(user.id)
        realtimeSubscribed.current = true
      }
      void runSync({ silent: true })
    })

    const syncInterval = user
      ? setInterval(() => {
          if (useSyncStore.getState().isOnline) void runSync({ silent: true })
        }, SYNC_INTERVAL_MS)
      : null

    return () => {
      disposed = true
      clearTimeout(pushTimer)
      removeQueueListener()
      appStateSub.remove()
      if (syncInterval) clearInterval(syncInterval)
      netInfoUnsub.current?.()
      netInfoUnsub.current = null
      if (realtimeSubscribed.current) {
        realtimeService.unsubscribe()
        realtimeSubscribed.current = false
      }
    }
  }, [user, setOnline, setSyncing, setLastSync, setPendingCount])

  return null
}

/**
 * One shared sync round-trip. Concurrent callers (launch, connectivity
 * restore, resume, periodic tick) dedupe onto the same promise so network
 * calls can't stack. `silent` runs skip the "Syncing…" banner — they happen
 * constantly — but still report last-sync/pending state.
 */
let syncInFlight: Promise<void> | null = null

async function runSync(options: { silent?: boolean } = {}): Promise<void> {
  if (syncInFlight) return syncInFlight
  const user = useAuthStore.getState().user
  if (!user) return

  const silent = options.silent ?? false
  const { setSyncing, setLastSync, setPendingCount } = useSyncStore.getState()

  syncInFlight = (async () => {
    if (!silent) setSyncing(true)
    try {
      const result = await syncAll()
      if (useAuthStore.getState().user?.id !== user.id) return
      if (result.success && (result.pushed > 0 || result.pulled > 0)) {
        setLastSync(new Date().toISOString())
      }
      setPendingCount(syncQueue.count())
    } catch (err) {
      console.warn('App: sync failed:', err)
    } finally {
      if (!silent) setSyncing(false)
      syncInFlight = null
    }
  })()

  return syncInFlight
}

const styles = StyleSheet.create({
  browserTitle: { fontSize: 24, fontWeight: 800, color: colors.ink, marginBottom: 12 },
  browserMessage: { fontSize: 16, color: colors.ink, maxWidth: 400, textAlign: 'center', paddingHorizontal: 16 },
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
})
