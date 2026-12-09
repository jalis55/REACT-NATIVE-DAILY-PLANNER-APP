import type { Task } from '../types'
import type { TaskNotificationContent } from './notificationService'

export type { TaskNotificationContent } from './notificationService'

// Native scheduling stays on Android and iOS. The shared task repository
// still calls these adapters so creating and editing tasks works in browsers.
export async function scheduleTaskNotification(_task: Task, _options: object) {
  return null
}

export const rescheduleTaskNotification = scheduleTaskNotification

export async function cancelTaskNotifications(_taskId: string) {}
export async function cancelAllNotifications() {}
export async function setupNotificationChannels() {}
export async function registerBackgroundTasks() {}
export function defineBackgroundTasks() {}

export async function getNotificationPermissionState() {
  return { granted: false, canAskAgain: false }
}

export const requestNotificationPermissions = getNotificationPermissionState

export function consumeColdStartAlarm(): TaskNotificationContent | null {
  return null
}

export function setupNotificationListeners(
  _onAlarm: (data: TaskNotificationContent) => void,
  _onReminder: (data: TaskNotificationContent) => void,
) {
  return { remove: () => {} }
}

export function setupNotifeeAlarmListeners(_onAlarm: (data: TaskNotificationContent) => void) {
  return () => {}
}
