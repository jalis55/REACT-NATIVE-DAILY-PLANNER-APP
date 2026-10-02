import type { ComponentProps } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import TodayScreen from '../screens/TodayScreen'
import CalendarScreen from '../screens/CalendarScreen'
import InboxScreen from '../screens/InboxScreen'
import SettingsScreen from '../screens/SettingsScreen'
import TaskDetailScreen from '../screens/TaskDetailScreen'
import DailyDefaultsScreen from '../screens/DailyDefaultsScreen'
import SearchUsersScreen from '../screens/SearchUsersScreen'
import type {
  RootTabParamList,
  MainStackParamList,
  SettingsStackParamList,
} from './types'
import { useCollabStore } from '../store/collabStore'
import { colors } from '../theme'

type IconName = ComponentProps<typeof Ionicons>['name']

const TABS: Record<string, { label: string; icon: IconName; iconOutline: IconName }> = {
  Today: { label: 'Tasks', icon: 'document-text', iconOutline: 'document-text-outline' },
  Calendar: { label: 'Calendar', icon: 'calendar', iconOutline: 'calendar-outline' },
  Settings: { label: 'Settings', icon: 'settings', iconOutline: 'settings-outline' },
  Inbox: { label: 'Inbox', icon: 'mail', iconOutline: 'mail-outline' },
}

function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets()
  const pendingCount = useCollabStore((s) => s.pendingCount)

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {state.routes.map((route, index) => {
        const focused = state.index === index
        const meta = TABS[route.name]
        return (
          <Pressable
            key={route.key}
            style={styles.tab}
            onPress={() => navigation.navigate(route.name as never)}
            accessibilityRole="button"
            accessibilityState={focused ? { selected: true } : {}}
          >
            <View style={[styles.iconWrap, focused && styles.iconWrapOn]}>
              <Ionicons
                name={focused ? meta.icon : meta.iconOutline}
                size={20}
                color={focused ? colors.brandStrong : colors.muted}
              />
              {route.name === 'Inbox' && pendingCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>
                    {pendingCount > 99 ? '99+' : String(pendingCount)}
                  </Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, focused && styles.labelOn]}>{meta.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const Tab = createBottomTabNavigator<RootTabParamList>()
const Stack = createNativeStackNavigator<MainStackParamList>()
const SettingsStack = createNativeStackNavigator<SettingsStackParamList>()

/**
 * Nested stack inside the Settings tab. Pushing DailyDefaults here (instead of
 * onto the root stack) keeps the custom bottom TabBar visible above it, so it
 * behaves like every other tab-level screen.
 */
function SettingsStackScreen() {
  return (
    <SettingsStack.Navigator screenOptions={{ headerShown: false }}>
      <SettingsStack.Screen name="SettingsHome" component={SettingsScreen} />
      <SettingsStack.Screen name="DailyDefaults" component={DailyDefaultsScreen} />
    </SettingsStack.Navigator>
  )
}

function RootTabs() {
  return (
    <Tab.Navigator
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <TabBar {...props} />}
    >
      <Tab.Screen name="Today" component={TodayScreen} />
      <Tab.Screen name="Calendar" component={CalendarScreen} />
      <Tab.Screen name="Inbox" component={InboxScreen} />
      <Tab.Screen name="Settings" component={SettingsStackScreen} />
    </Tab.Navigator>
  )
}

export default function RootNavigator() {
  return (
    <NavigationContainer>
      {/* Root stack sits ABOVE the tabs. Only full-screen (modal-like) routes
          live here. Anything that should keep the tab bar goes inside a tab's
          own nested stack (see SettingsStackScreen). */}
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={RootTabs} />
        <Stack.Screen name="TaskDetail" component={TaskDetailScreen} />
        <Stack.Screen name="SearchUsers" component={SearchUsersScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 4,
    overflow: 'hidden',
  },
  tab: { flex: 1, alignItems: 'center', gap: 2 },
  iconWrap: {
    width: 56,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapOn: { backgroundColor: colors.brandSoft },
  label: { fontSize: 11, fontWeight: '600', color: colors.muted },
  labelOn: { color: colors.brandStrong },
  badge: {
    position: 'absolute',
    top: -4,
    right: 6,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { fontSize: 10, fontWeight: '800', color: colors.surface },
})