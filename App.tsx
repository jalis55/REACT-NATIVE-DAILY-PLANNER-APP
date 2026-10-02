import { useEffect } from 'react'
import { ActivityIndicator, Platform, StatusBar, StyleSheet, View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { TasksProvider } from './src/store/TasksContext'
import RootNavigator from './src/navigation/RootNavigator'
import { useAuthStore } from './src/store/authStore'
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
  const { session, loading } = useAuthStore()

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
        <RootNavigator />
      </TasksProvider>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
})
