export type RootTabParamList = {
  Today: undefined
  Calendar: undefined
  Inbox: undefined
  Settings: undefined
}

export type MainStackParamList = {
  Tabs: undefined
  TaskDetail: { taskId: string }
  SearchUsers: { taskId: string }
  TaskManagement: undefined
}

export type AuthStackParamList = {
  Login: undefined
}
