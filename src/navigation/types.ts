import type { NavigatorScreenParams } from '@react-navigation/native'

export type RootTabParamList = {
  Today: undefined
  Calendar: undefined
  Inbox: undefined
  Settings: undefined
}

export type SettingsStackParamList = {
  SettingsHome: undefined
  DailyDefaults: undefined
}

export type MainStackParamList = {
  Tabs: NavigatorScreenParams<RootTabParamList> | undefined
  TaskDetail: { taskId: string }
  SearchUsers: { taskId: string }
}