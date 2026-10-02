import { NavigationContainer } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import TodayScreen from '../screens/TodayScreen'
import CalendarScreen from '../screens/CalendarScreen'
import SettingsScreen from '../screens/SettingsScreen'
import TaskDetailScreen from '../screens/TaskDetailScreen'
import type { RootTabParamList, MainStackParamList, SettingsStackParamList } from './types'
import { colors } from '../theme'

type IconName = React.ComponentProps<typeof Ionicons>['name']

const TABS: Record<string, { label: string; icon: IconName; iconOutline: IconName }> = {
  Today: { label: 'Tasks', icon: 'document-text', iconOutline: 'document-text-outline' },
  Calendar: { label: 'Calendar', icon: 'calendar', iconOutline: 'calendar-outline' },
  Settings: { label: 'Settings', icon: 'settings', iconOutline: 'settings-outline' },
}

function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets()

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

function SettingsStackScreen() {
  return (
    <SettingsStack.Navigator screenOptions={{ headerShown: false }}>
      <SettingsStack.Screen name="SettingsHome" component={SettingsScreen} />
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
      <Tab.Screen name="Settings" component={SettingsStackScreen} />
    </Tab.Navigator>
  )
}

export default function RootNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={RootTabs} />
        <Stack.Screen name="TaskDetail" component={TaskDetailScreen} />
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
})
