import type { ComponentProps } from 'react'
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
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
import TaskManagementScreen from '../screens/TaskManagementScreen'
import DefaultTasksScreen from '../screens/DefaultTasksScreen'
import TaskDetailScreen from '../screens/TaskDetailScreen'
import SearchUsersScreen from '../screens/SearchUsersScreen'
import FriendsScreen from '../screens/FriendsScreen'
import ReportsScreen from '../screens/ReportsScreen'
import type { RootTabParamList, MainStackParamList } from './types'
import { useCollabStore } from '../store/collabStore'
import { useFriendsStore } from '../store/friendsStore'
import { colors } from '../theme'

type IconName = ComponentProps<typeof Ionicons>['name']

const TABS: Record<string, { label: string; icon: IconName; iconOutline: IconName }> = {
  Today: { label: 'Tasks', icon: 'document-text', iconOutline: 'document-text-outline' },
  Calendar: { label: 'Calendar', icon: 'calendar', iconOutline: 'calendar-outline' },
  Settings: { label: 'Settings', icon: 'settings', iconOutline: 'settings-outline' },
  Inbox: { label: 'Inbox', icon: 'mail', iconOutline: 'mail-outline' },
  DefaultTasks: { label: 'Defaults', icon: 'star', iconOutline: 'star-outline' },
}

function TabBar({ state, navigation, wide }: BottomTabBarProps & { wide: boolean }) {
  const insets = useSafeAreaInsets()
  // One social badge: shared-task requests + incoming friend requests.
  const collabPending = useCollabStore((s) => s.pendingCount)
  const friendPending = useFriendsStore((s) => s.pendingCount)
  const pendingCount = collabPending + friendPending

  return (
    <View style={[styles.bar, wide && styles.sidebar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {wide && <Text style={styles.sidebarTitle}>Daily Plan</Text>}
      {state.routes.map((route, index) => {
        const focused = state.index === index
        const meta = TABS[route.name]
        return (
          <Pressable
            key={route.key}
            style={[styles.tab, wide && styles.sidebarTab, wide && focused && styles.sidebarTabOn]}
            onPress={() => navigation.navigate(route.name as never)}
            accessibilityRole="tab"
            accessibilityLabel={meta.label}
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
            <Text style={[styles.label, wide && styles.sidebarLabel, focused && styles.labelOn]}>{meta.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const Tab = createBottomTabNavigator<RootTabParamList>()
const Stack = createNativeStackNavigator<MainStackParamList>()

function RootTabs() {
  const { width } = useWindowDimensions()
  const wide = Platform.OS === 'web' && width >= 900
  return (
    <Tab.Navigator
      screenOptions={{ headerShown: false, tabBarPosition: wide ? 'left' : 'bottom' }}
      tabBar={(props) => <TabBar {...props} wide={wide} />}
    >
      <Tab.Screen name="Today" component={TodayScreen} />
      <Tab.Screen name="Calendar" component={CalendarScreen} />
      <Tab.Screen name="Inbox" component={InboxScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
      <Tab.Screen name="DefaultTasks" component={DefaultTasksScreen} />
    </Tab.Navigator>
  )
}

export default function RootNavigator() {
  return (
    <NavigationContainer>
      {/* Phase 3: stack wrapper so TaskDetail / SearchUsers can be pushed
          on top of the tabs (tabs themselves are unchanged). */}
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={RootTabs} />
        <Stack.Screen name="TaskManagement" component={TaskManagementScreen} />
        <Stack.Screen name="TaskDetail" component={TaskDetailScreen} />
        <Stack.Screen name="SearchUsers" component={SearchUsersScreen} />
        <Stack.Screen name="Friends" component={FriendsScreen} />
        <Stack.Screen name="Reports" component={ReportsScreen} />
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
  sidebar: {
    flexDirection: 'column',
    width: 220,
    borderRadius: 0,
    borderRightWidth: 1,
    borderRightColor: colors.line,
    padding: 14,
    gap: 6,
  },
  sidebarTitle: { color: colors.ink, fontSize: 24, fontWeight: 800, margin: 14 },
  sidebarTab: { flex: 0, flexDirection: 'row', minHeight: 46, borderRadius: 12, gap: 4 },
  sidebarTabOn: { backgroundColor: colors.brandSoft },
  sidebarLabel: { fontSize: 15 },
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
