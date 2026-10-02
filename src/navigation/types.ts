import type { NavigatorScreenParams } from '@react-navigation/native'

export type RootTabParamList = {
  Today: undefined
  Calendar: undefined
  Settings: undefined
}

export type SettingsStackParamList = {
  SettingsHome: undefined
}

export type MainStackParamList = {
  Tabs: NavigatorScreenParams<RootTabParamList> | undefined
  TaskDetail: { taskId: string }
}

export type AuthStackParamList = {
  Login: undefined
}
