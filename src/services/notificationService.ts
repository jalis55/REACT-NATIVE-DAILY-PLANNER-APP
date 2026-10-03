import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import * as BackgroundFetch from 'expo-background-fetch'
import * as Device from 'expo-device'
import { Platform } from 'react-native'
import type { Task } from '../types'

// Notification categories
export const NOTIFICATION_CATEGORY_ALARM = 'task_alarm'
export const NOTIFICATION_CATEGORY_REMINDER = 'task_reminder'

// Background task names
const BACKGROUND_FETCH_TASK = 'background-fetch-reschedule-alarms'
const NOTIFICATION_TASK = 'expo-notification-task'

// Default reminder offset: at task time (0 minutes before)
export const DEFAULT_REMINDER_OFFSET = 0

// Alarm sound — use the system default so we don't depend on an asset that
// must be bundled into the native project. A custom sound file (e.g.
// 'alarm.caf' / 'alarm.mp3') would need to ship with the app via a config
// plugin; 'default' plays the user's chosen default/alert sound cross-platform.
const ALARM_SOUND = 'default'

export interface TaskNotificationContent {
  taskId: string
  taskTitle: string
  taskDate: string
  taskTime: string
  isAlarm: boolean // true = alarm at exact time, false = reminder before
  reminderOffsetMinutes?: number
  type: 'task_alarm'
}

// Configure notification behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

/**
 * Request notification permissions from the user
 */
export async function requestNotificationPermissions(): Promise<{
  granted: boolean
  canAskAgain: boolean
  status: Notifications.PermissionStatus
}> {
  if (!Device.isDevice) {
    console.warn('Notifications: Not a physical device, skipping permission request')
    return { granted: false, canAskAgain: false, status: 'undetermined' as Notifications.PermissionStatus }
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync()
  if (existingStatus === 'granted') {
    return { granted: true, canAskAgain: false, status: 'granted' as Notifications.PermissionStatus }
  }

  const { status, canAskAgain } = await Notifications.requestPermissionsAsync({
    ios: {
      allowAlert: true,
      allowBadge: true,
      allowSound: true,
      allowCriticalAlerts: true, // For alarm-style notifications
    },
    android: {
      allowAlert: true,
      allowBadge: true,
      allowSound: true,
      channelId: 'alarms',
      channelName: 'Task Alarms',
      channelDescription: 'Alarms for scheduled tasks',
      importance: Notifications.AndroidImportance.MAX,
      enableVibrate: true,
      vibrationPattern: [0, 500, 250, 500],
      sound: ALARM_SOUND,
    },
  })

  return { granted: status === 'granted', canAskAgain, status }
}

/**
 * Check current notification permission status
 */
export async function getNotificationPermissionStatus(): Promise<Notifications.PermissionStatus> {
  const { status } = await Notifications.getPermissionsAsync()
  return status
}

/**
 * Create notification channel for Android (call on app start)
 */
export async function setupNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return

  // High-importance alarm channel
  await Notifications.setNotificationChannelAsync('alarms', {
    name: 'Task Alarms',
    description: 'Full-screen alarms for scheduled tasks',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 1000, 500, 1000],
    sound: ALARM_SOUND,
    enableLights: true,
    lightColor: '#FF6B35',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: true,
    showBadge: true,
  })

  // Lower importance reminder channel
  await Notifications.setNotificationChannelAsync('reminders', {
    name: 'Task Reminders',
    description: 'Gentle reminders before tasks',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    sound: 'default',
    enableLights: true,
    lightColor: '#1A73E8',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: false,
    showBadge: true,
  })
}

/**
 * Schedule a notification for a task
 * Returns the notification identifier
 */
export async function scheduleTaskNotification(
  task: Task,
  options: {
    reminderOffsetMinutes?: number
    isAlarm?: boolean
    sound?: boolean
    vibration?: boolean
    /** Absolute trigger time (e.g. for snooze). When present, the task's
     * own date/time and the relative offset are ignored. */
    snoozeUntil?: Date
  } = {},
): Promise<string | null> {
  const {
    reminderOffsetMinutes = DEFAULT_REMINDER_OFFSET,
    isAlarm = reminderOffsetMinutes === 0, // Default to alarm if at exact time
    sound = true,
    vibration = true,
    snoozeUntil,
  } = options

  if (!task.time || task.time.trim() === '') {
    console.log('NotificationService: Task has no time, skipping notification')
    return null
  }

  // Parse task date and time
  const [year, month, day] = task.date.split('-').map(Number)
  const [hours, minutes] = task.time.split(':').map(Number)

   // Create trigger date.
  // A snooze (or any absolute trigger) takes precedence over the task's
  // own date/time and the relative reminder offset.
  const triggerDate = snoozeUntil
    ? new Date(snoozeUntil)
    : new Date(year, month - 1, day, hours, minutes, 0, 0)

  // Apply reminder offset only for non-snoozed, relative reminders
  if (!snoozeUntil && reminderOffsetMinutes > 0) {
    triggerDate.setMinutes(triggerDate.getMinutes() - reminderOffsetMinutes)
  }

  // Check if trigger is in the past
  const now = new Date()
  if (triggerDate <= now) {
    console.log('NotificationService: Trigger time is in the past, skipping')
    return null
  }

  const channelId = isAlarm ? 'alarms' : 'reminders'
  const category = isAlarm ? NOTIFICATION_CATEGORY_ALARM : NOTIFICATION_CATEGORY_REMINDER

  const title = isAlarm ? '⏰ Task Alarm' : '📋 Task Reminder'
  const body = `${task.title}${isAlarm ? ' - Time to start!' : ` in ${reminderOffsetMinutes} minutes`}`

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data: {
        taskId: task.id,
        taskTitle: task.title,
        taskDate: task.date,
        taskTime: task.time,
        isAlarm,
        reminderOffsetMinutes,
        type: 'task_alarm',
      },
      categoryIdentifier: category,
      sound: sound ? (isAlarm ? ALARM_SOUND : 'default') : false,
      badge: 1,
      vibrate: vibration && isAlarm ? [0, 1000, 500, 1000] : undefined,
      // Android: full-screen intent for alarms
      ...(Platform.OS === 'android' && isAlarm
        ? {
            channelId,
            fullScreenIntent: true,
            ongoing: true,
            autoCancel: false,
          }
        : { channelId }),
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: triggerDate,
      channelId,
    } as Notifications.NotificationTriggerInput,
  })

  console.log(
    `NotificationService: Scheduled ${isAlarm ? 'alarm' : 'reminder'} for "${task.title}" at ${triggerDate.toISOString()} (id: ${notificationId})`,
  )

  return notificationId
}

/**
 * Cancel a scheduled notification by its ID
 */
export async function cancelNotification(notificationId: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(notificationId)
  console.log(`NotificationService: Cancelled notification ${notificationId}`)
}

/**
 * Cancel all notifications for a specific task
 */
export async function cancelTaskNotifications(taskId: string): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync()
  const taskNotifications = scheduled.filter(
    (n) => n.content.data?.taskId === taskId,
  )

  for (const n of taskNotifications) {
    await Notifications.cancelScheduledNotificationAsync(n.identifier)
  }

  if (taskNotifications.length > 0) {
    console.log(
      `NotificationService: Cancelled ${taskNotifications.length} notifications for task ${taskId}`,
    )
  }
}

/**
 * Cancel all scheduled notifications
 */
export async function cancelAllNotifications(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync()
  console.log('NotificationService: Cancelled all notifications')
}

/**
 * Reschedule notifications for a task (cancel old, schedule new)
 */
export async function rescheduleTaskNotification(
  task: Task,
  options: {
    reminderOffsetMinutes?: number
    isAlarm?: boolean
    sound?: boolean
    vibration?: boolean
    snoozeUntil?: Date
  } = {},
): Promise<string | null> {
  await cancelTaskNotifications(task.id)
  return scheduleTaskNotification(task, options)
}

/**
 * Handle notification response (user tapped notification)
 * Returns the task ID if it's a task notification
 */
export function handleNotificationResponse(
  response: Notifications.NotificationResponse,
): TaskNotificationContent | null {
  const data = response.notification.request.content.data as TaskNotificationContent | undefined
  if (data?.taskId && data?.type === 'task_alarm') {
    return data
  }
  return null
}

/**
 * Set up notification listeners
 * Returns cleanup functions
 */
export function setupNotificationListeners(
  onAlarm: (data: TaskNotificationContent) => void,
  onReminder: (data: TaskNotificationContent) => void,
): { remove: () => void } {
  const alarmListener = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = handleNotificationResponse(response)
    if (data?.isAlarm) {
      onAlarm(data)
    } else if (data) {
      onReminder(data)
    }
  })

  const foregroundListener = Notifications.addNotificationReceivedListener((notification) => {
    const data = notification.request.content.data as TaskNotificationContent | undefined
    if (data?.isAlarm) {
      onAlarm(data)
    }
  })

  return {
    remove: () => {
      alarmListener.remove()
      foregroundListener.remove()
    },
  }
}

/**
 * Define background/notification task handlers.
 *
 * IMPORTANT (Expo requirement): TaskManager.defineTask must execute at the
 * top level of the app entry point (global scope), NOT inside a component
 * or effect — otherwise the OS cannot find the handler when it relaunches
 * the app headlessly for a background fetch. Called from index.ts.
 */
export function defineBackgroundTasks(): void {
  // Background fetch task — reschedule alarms periodically
  TaskManager.defineTask(BACKGROUND_FETCH_TASK, async () => {
    console.log('BackgroundFetch: Rescheduling alarms...')
    try {
      // This would normally call a function to reschedule all pending tasks
      // For now, we just log
      return BackgroundFetch.BackgroundFetchResult.NewData
    } catch (error) {
      console.error('BackgroundFetch: Error rescheduling alarms', error)
      return BackgroundFetch.BackgroundFetchResult.Failed
    }
  })

  // Notification task for background handling
  TaskManager.defineTask(NOTIFICATION_TASK, async ({ data, error }) => {
    if (error) {
      console.error('NotificationTask: Error', error)
      return
    }
    if (data) {
      console.log('NotificationTask: Received', data)
    }
  })
}

/**
 * Register background fetch task to reschedule alarms on boot/timezone change.
 * Requires defineBackgroundTasks() to have run first (see index.ts).
 */
export async function registerBackgroundTasks(): Promise<void> {
  // Register background fetch
  await BackgroundFetch.registerTaskAsync(BACKGROUND_FETCH_TASK, {
    minimumInterval: 60 * 15, // 15 minutes
    stopOnTerminate: false,
    startOnBoot: true,
  })

  console.log('NotificationService: Background tasks registered')
}

/**
 * Unregister background tasks
 */
export async function unregisterBackgroundTasks(): Promise<void> {
  await BackgroundFetch.unregisterTaskAsync(BACKGROUND_FETCH_TASK)
  console.log('NotificationService: Background tasks unregistered')
}

/**
 * Get all scheduled notifications (for debugging)
 */
export async function getAllScheduledNotifications(): Promise<
  Notifications.NotificationRequest[]
> {
  return Notifications.getAllScheduledNotificationsAsync()
}

/**
 * Get badge count
 */
export async function getBadgeCount(): Promise<number> {
  return Notifications.getBadgeCountAsync()
}

/**
 * Set badge count
 */
export async function setBadgeCount(count: number): Promise<void> {
  await Notifications.setBadgeCountAsync(count)
}

/**
 * Clear badge
 */
export async function clearBadge(): Promise<void> {
  await Notifications.setBadgeCountAsync(0)
}