import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, StatusBar, StyleSheet, View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import NetInfo from '@react-native-community/netinfo'
import { TasksProvider } from './src/store/TasksContext'
import RootNavigator from './src/navigation/RootNavigator'
import { useAuthStore } from './src/store/authStore'
import { useSyncStore } from './src/store/syncStore'
import { useCollabStore } from './src/store/collabStore'
import { getDb } from './src/db/database'
import * as syncQueue from './src/db/syncQueue'
import { syncAll } from './src/services/syncService'
import * as realtimeService from './src/services/realtimeService'
import { setupNotificationChannels, setupNotificationListeners, requestNotificationPermissions, registerBackgroundTasks, consumeColdStartAlarm } from './src/services/notificationService'
import { useNotificationSettings } from './src/store/notificationSettings'
import { updateTask, getTask } from './src/db/repository'
import { rescheduleTaskNotification } from './src/services/notificationService'
import LoginScreen from './src/screens/auth/LoginScreen'
import AlarmScreen from './src/components/AlarmScreen'
import type { AuthStackParamList } from './src/navigation/types'
import { colors } from './src/theme'

const AuthStack = createNativeStackNavigator<AuthStackParamList>()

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

export default function App() {
  const { session, loading, user } = useAuthStore()
  const [alarmTask, setAlarmTask] = useState<import('./src/services/notificationService').TaskNotificationContent | null>(null)
  const [reminderTask, setReminderTask] = useState<import('./src/services/notificationService').TaskNotificationContent | null>(null)

  // Initialize notification listeners.
  // NOTE: this hook MUST run before any early return — React requires a stable
  // hook order across renders (early returns above it caused a launch crash).
  useEffect(() => {
    const listeners = setupNotificationListeners(
      (data) => setAlarmTask(data),
      (data) => setReminderTask(data),
    )

    // A tap on an alarm notification can be what cold-started the app — the
    // listener above misses taps made before it registered, so read (and
    // consume) the stored response. Consuming prevents a previously tapped
    // alarm from re-opening the AlarmScreen on later launches.
    const coldStartAlarm = consumeColdStartAlarm()
    if (coldStartAlarm) setAlarmTask(coldStartAlarm)

    // Request permissions and set up channels/background tasks on app start
    void (async () => {
      // Persisted notification settings must be loaded first — channels are
      // created for the user's selected sounds.
      await Promise.resolve(useNotificationSettings.persist.rehydrate())
      const { granted } = await requestNotificationPermissions()
      if (granted) {
        await setupNotificationChannels()
      }
      await registerBackgroundTasks()
    })()

    return () => {
      listeners.remove()
    }
  }, [])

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
    if (!task) return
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
      <TasksProvider>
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

  useEffect(() => {
    getDb()

    let unsub: (() => void) | null = null

    const setupNetInfo = async () => {
      const initial = await NetInfo.fetch()
      setOnline(initial.isConnected ?? false)
      netInfoUnsub.current = NetInfo.addEventListener((state) => {
        setOnline(state.isConnected ?? false)
        if (state.isConnected && user) {
          void runSync()
        }
      })
    }

    setupNetInfo()

    if (user) {
      realtimeService.subscribe(user.id)
      realtimeSubscribed.current = true
      useCollabStore.getState().refreshPendingCount()
      void runSync()
    }

    return () => {
      netInfoUnsub.current?.()
      if (realtimeSubscribed.current) {
        realtimeService.unsubscribe()
        realtimeSubscribed.current = false
      }
    }
  }, [user, setOnline, setSyncing, setLastSync, setPendingCount])

  return null
}

async function runSync(): Promise<void> {
  const user = useAuthStore.getState().user
  if (!user) return

  const { setSyncing, setLastSync, setPendingCount } = useSyncStore.getState()

  setSyncing(true)
  try {
    const result = await syncAll()
    if (result.success && (result.pushed > 0 || result.pulled > 0)) {
      setLastSync(new Date().toISOString())
    }
    setPendingCount(syncQueue.count())
  } catch (err) {
    console.warn('App: sync failed:', err)
  } finally {
    setSyncing(false)
  }
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
})
