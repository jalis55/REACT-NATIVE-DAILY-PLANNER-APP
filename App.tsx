import { useEffect, useRef } from 'react'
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
import { registerPushToken } from './src/services/pushService'
import LoginScreen from './src/screens/auth/LoginScreen'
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

  return (
    <SafeAreaProvider>
      <TasksProvider>
        <StatusBar
          barStyle="dark-content"
          backgroundColor={Platform.OS === 'android' ? colors.surface : undefined}
        />
        <AppSync user={user} />
        <RootNavigator />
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
      // Step 3.7: best-effort push registration (physical device only, warns).
      void registerPushToken(user.id)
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
    if (result.success) {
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
