import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import * as BackgroundFetch from 'expo-background-fetch'
import * as Device from 'expo-device'
import { Platform } from 'react-native'
import notifee, { AlarmType, EventType, TriggerType } from '@notifee/react-native'
import type { Task } from '../types'
import { useNotificationSettings } from '../store/notificationSettings'
import { SOUND_OPTIONS, soundFileName, type SoundId } from './sounds'

// Notification categories
export const NOTIFICATION_CATEGORY_ALARM = 'task_alarm'
export const NOTIFICATION_CATEGORY_REMINDER = 'task_reminder'

// Background task names
const BACKGROUND_FETCH_TASK = 'background-fetch-reschedule-alarms'
const NOTIFICATION_TASK = 'expo-notification-task'

// Default reminder offset: at task time (0 minutes before)
export const DEFAULT_REMINDER_OFFSET = 0

// Android notification channels are IMMUTABLE once created (including their
// sound), so each sound gets its OWN channel id. The channels for the current
// selection are created in setupNotificationChannels() — and again from the
// Settings screen whenever the selection changes — so scheduling always has a
// live channel. Old channels are never deleted, so notifications already
// scheduled against a previously selected sound keep firing.
function alarmChannelId(sound: SoundId): string {
  return `alarms_${sound}`
}

function reminderChannelId(sound: SoundId): string {
  return `reminders_${sound}`
}

function soundLabel(id: SoundId): string {
  return SOUND_OPTIONS.find((option) => option.id === id)?.label ?? id
}

// ~30 s of pulsing vibration roughly matching the 30 s alarm sound. Android
// plays the channel's vibration pattern exactly once per notification, so it
// has to cover the whole ring when the app is backgrounded. (When the app is
// in the foreground the AlarmScreen keeps vibrating until dismissed.)
const ALARM_VIBRATION_PATTERN: number[] = (() => {
  const pattern = [0]
  for (let i = 0; i < 25; i++) pattern.push(800, 400)
  return pattern
})()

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
  handleNotification: async (notification) => {
    const data = notification.request.content.data as { isAlarm?: boolean } | undefined
    const isAlarm = data?.isAlarm === true
    // When an alarm arrives in the foreground, the full-screen AlarmScreen
    // mounts immediately and loops the selected alarm sound itself until
    // dismissed — don't ALSO let the system play on top of it. Exception:
    // sound 'default' has no bundled file to loop, so the system plays it.
    // (Background/killed apps bypass this handler entirely.)
    const alarmUsesSystemSound =
      isAlarm && useNotificationSettings.getState().alarmSound === 'default'
    return {
      shouldShowAlert: true,
      shouldPlaySound: !isAlarm || alarmUsesSystemSound,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }
  },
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

  // Android 13+: the OS permission prompt can only appear once at least one
  // notification channel exists (documented in the expo-notifications SDK 57
  // reference). Requesting BEFORE the channels existed silently returned
  // 'denied' with no dialog — which is exactly how every notification and
  // alarm ended up blocked while the screen was locked. Channels first, always.
  if (Platform.OS === 'android') {
    try {
      await setupNotificationChannels()
    } catch (err) {
      console.warn('Notifications: channel setup before permission request failed:', err)
    }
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
      channelId: alarmChannelId(useNotificationSettings.getState().alarmSound),
      channelName: 'Task Alarms',
      channelDescription: 'Alarms for scheduled tasks',
      importance: Notifications.AndroidImportance.MAX,
      enableVibrate: true,
      vibrationPattern: ALARM_VIBRATION_PATTERN,
      sound: soundFileName(useNotificationSettings.getState().alarmSound, 'alarm'),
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
 * Full permission state for the Settings screen: whether notifications are
 * allowed, and whether the system will still show the permission dialog
 * (false → the user must be sent to the system settings page instead).
 */
export async function getNotificationPermissionState(): Promise<{
  granted: boolean
  canAskAgain: boolean
}> {
  const { status, canAskAgain } = await Notifications.getPermissionsAsync()
  return { granted: status === 'granted', canAskAgain }
}

async function ensureAlarmChannel(sound: SoundId): Promise<void> {
  // High-importance channel: MAX importance gives a heads-up banner on the
  // lock screen that plays the full alarm sound; the pattern covers ~30s.
  await Notifications.setNotificationChannelAsync(alarmChannelId(sound), {
    name: 'Task Alarms',
    description: `Alarms for scheduled tasks (sound: ${soundLabel(sound)})`,
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: ALARM_VIBRATION_PATTERN,
    sound: soundFileName(sound, 'alarm'),
    enableLights: true,
    lightColor: '#FF6B35',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: true,
    showBadge: true,
  })
}

async function ensureReminderChannel(sound: SoundId): Promise<void> {
  // Lower importance channel for plain notifications.
  await Notifications.setNotificationChannelAsync(reminderChannelId(sound), {
    name: 'Task Reminders',
    description: `Notifications for tasks (sound: ${soundLabel(sound)})`,
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    sound: soundFileName(sound, 'notification'),
    enableLights: true,
    lightColor: '#1A73E8',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: false,
    showBadge: true,
  })
}

/**
 * Create the Android notification channels for the sounds the user currently
 * has selected (call on app start and again from Settings after a change —
 * channels must exist before anything can be scheduled against them).
 */
export async function setupNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return
  const { alarmSound, notificationSound } = useNotificationSettings.getState()
  await ensureAlarmChannel(alarmSound)
  await ensureReminderChannel(notificationSound)
}

// ---------------------------------------------------------------------------
// Android alarms — notifee (alarm-clock scheduling)
//
// expo-notifications (SDK 57) has no alarm-clock API, so Android alarms go
// through notifee:
//   * AlarmType.SET_ALARM_CLOCK — the exact, Doze-exempt alarm-clock API
//     (fires while locked; needs no exact-alarm permission grant).
//   * NO fullScreenAction on purpose: a full-screen intent makes Android
//     launch the app over the lock screen, so the app was already on screen
//     the next time the phone was unlocked. Alarms now ring as high-importance
//     notifications; the app opens only when the user taps one.
// Reminders on Android and everything on iOS keep using expo-notifications.
// ---------------------------------------------------------------------------

const NOTIFEE_ALARM_ID_PREFIX = 'alarm_'

/** onBackgroundEvent has no unsubscribe — install it only once per JS context. */
let notifeeBackgroundListenerInstalled = false
let activeNotifeeHandler: ((notification: { id?: string; data?: Record<string, string | number | object> } | undefined) => boolean) | null = null

/**
 * notifee's validator rejects booleans in `data` (string/number/object only),
 * so the alarm marker is sent as `1` and normalized back on the read side.
 */
function alarmNotificationData(
  task: Task,
  reminderOffsetMinutes: number,
): Record<string, string | number | object> {
  return {
    taskId: task.id,
    taskTitle: task.title,
    taskDate: task.date,
    taskTime: task.time,
    isAlarm: 1,
    reminderOffsetMinutes,
    type: 'task_alarm',
  }
}

/** Normalize a notification `data` payload into alarm content, or null. */
function toAlarmContent(data: unknown): TaskNotificationContent | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const isAlarm =
    d.isAlarm === true || d.isAlarm === 1 || d.isAlarm === '1' || d.isAlarm === 'true'
  if (!isAlarm || d.type !== 'task_alarm') return null
  if (
    typeof d.taskId !== 'string' ||
    typeof d.taskTitle !== 'string' ||
    typeof d.taskDate !== 'string' ||
    typeof d.taskTime !== 'string'
  ) {
    return null
  }
  return {
    taskId: d.taskId,
    taskTitle: d.taskTitle,
    taskDate: d.taskDate,
    taskTime: d.taskTime,
    isAlarm: true,
    reminderOffsetMinutes:
      typeof d.reminderOffsetMinutes === 'number' ? d.reminderOffsetMinutes : undefined,
    type: 'task_alarm',
  }
}

function notificationTaskId(
  notification: { data?: Record<string, string | number | object> } | undefined,
): string | null {
  const id = notification?.data?.taskId
  return typeof id === 'string' ? id : null
}

/**
 * Wire notifee's Android alarm events to the in-app AlarmScreen.
 *
 * While the app is backgrounded or killed the SYSTEM does the ringing: the
 * alarm channel plays the full 30 s sound + vibration. The app only takes
 * over with the looping AlarmScreen when it is already in the foreground, or
 * when the user taps the notification. (No full-screen intent: the app must
 * never launch itself over the lock screen.)
 */
export function setupNotifeeAlarmListeners(
  onAlarm: (data: TaskNotificationContent) => void,
): () => void {
  if (Platform.OS !== 'android') return () => {}

  /** Take over ringing duties. Returns true when the notification was an alarm. */
  const takeOver = (
    notification: { id?: string; data?: Record<string, string | number | object> } | undefined,
  ): boolean => {
    const content = toAlarmContent(notification?.data)
    if (!content) return false
    // Stop the system copy (its sound + heads-up) — AlarmScreen loops instead.
    if (notification?.id) {
      notifee.cancelDisplayedNotification(notification.id).catch(() => {})
    }
    onAlarm(content)
    return true
  }

  activeNotifeeHandler = takeOver
  const removeForegroundListener = notifee.onForegroundEvent(({ type, detail }) => {
    if (type === EventType.DELIVERED || type === EventType.PRESS || type === EventType.ACTION_PRESS) {
      takeOver(detail.notification)
    }
  })

  if (!notifeeBackgroundListenerInstalled) {
    notifeeBackgroundListenerInstalled = true
    void notifee.onBackgroundEvent(async ({ type, detail }) => {
      // Only a press takes over — it launches the activity, so the AlarmScreen
      // must be mounted by the time the app appears. A background DELIVERED is
      // left entirely to the system (channel sound + vibration).
      if (type === EventType.PRESS || type === EventType.ACTION_PRESS) {
        activeNotifeeHandler?.(detail.notification)
      }
    })
  }

  // App opened by tapping the alarm notification (including a cold start).
  // getInitialNotification only reports an actual user interaction — unlike a
  // full-screen intent, it cannot fire just because the phone was unlocked.
  void (async () => {
    try {
      const initial = await notifee.getInitialNotification()
      takeOver(initial?.notification)
    } catch (err) {
      console.warn('Notifications: initial notifee notification check failed:', err)
    }
  })()

  return () => {
    removeForegroundListener()
    if (activeNotifeeHandler === takeOver) activeNotifeeHandler = null
  }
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

  // Completed tasks must never alert (also cancels via reschedule below).
  if (task.isCompleted) return null

  // --- User settings (Settings screen → notificationSettings store) -------
  const settings = useNotificationSettings.getState()
  // Alarm requests downgrade to a quiet plain notification when alarms are
  // off but notifications are on; with both off the task stays silent.
  let effectiveAlarm = isAlarm
  if (effectiveAlarm) {
    if (!settings.alarmsEnabled) {
      if (!settings.notificationsEnabled) return null
      effectiveAlarm = false
    }
  } else if (!settings.notificationsEnabled) {
    return null
  }
  const soundId = effectiveAlarm ? settings.alarmSound : settings.notificationSound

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
  if (!Number.isFinite(triggerDate.getTime()) || triggerDate <= now) {
    console.log('NotificationService: Trigger time is in the past, skipping')
    return null
  }

  const channelId = effectiveAlarm ? alarmChannelId(soundId) : reminderChannelId(soundId)
  // Guarantee the target channel exists (settings may have changed since the
  // last startup, or the store may have rehydrated after channel setup).
  if (Platform.OS === 'android') {
    await (effectiveAlarm ? ensureAlarmChannel(soundId) : ensureReminderChannel(soundId))
  }
  const category = effectiveAlarm ? NOTIFICATION_CATEGORY_ALARM : NOTIFICATION_CATEGORY_REMINDER

  const title = effectiveAlarm ? '⏰ Task Alarm' : '📋 Task Reminder'
  const body =
    reminderOffsetMinutes > 0
      ? `${task.title} in ${reminderOffsetMinutes} minutes`
      : `${task.title} - Time to start!`

  // Android alarms → notifee (alarm-clock scheduling, see the block comment
  // above setupNotificationChannels). No full-screen intent — the app must not
  // launch itself while the phone is locked.
  if (Platform.OS === 'android' && effectiveAlarm) {
    const alarmId = `${NOTIFEE_ALARM_ID_PREFIX}${task.id}`
    // Idempotent: replace any previously scheduled notifee alarm for this task.
    await notifee.cancelTriggerNotification(alarmId).catch(() => {})
    const scheduledId = await notifee.createTriggerNotification(
      {
        id: alarmId,
        title,
        body,
        data: alarmNotificationData(task, reminderOffsetMinutes),
        android: {
          channelId,
          // Required for the tap event: tapping opens the app + AlarmScreen.
          pressAction: { id: 'default' },
        },
      },
      {
        type: TriggerType.TIMESTAMP,
        timestamp: triggerDate.getTime(),
        // setAlarmClock(): exact and Doze-exempt — fires even when the phone
        // is locked and idle, with no exact-alarm permission grant required.
        alarmManager: { type: AlarmType.SET_ALARM_CLOCK },
      },
    )
    console.log(
      `NotificationService: Scheduled notifee alarm for "${task.title}" at ${triggerDate.toISOString()} (id: ${scheduledId})`,
    )
    return scheduledId
  }

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data: {
        taskId: task.id,
        taskTitle: task.title,
        taskDate: task.date,
        taskTime: task.time,
        isAlarm: effectiveAlarm,
        reminderOffsetMinutes,
        type: 'task_alarm',
      },
      categoryIdentifier: category,
      sound: sound ? soundFileName(soundId, effectiveAlarm ? 'alarm' : 'notification') : false,
      badge: 1,
      vibrate: vibration && effectiveAlarm ? ALARM_VIBRATION_PATTERN : undefined,
      // Standard scheduled notification (Android reminders, and everything on
      // iOS): a heads-up on the lock screen that plays the sound; the app
      // opens only when the user taps it.
      ...(Platform.OS === 'android' ? { channelId } : {}),
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: triggerDate,
      channelId,
    } as Notifications.NotificationTriggerInput,
  })

  console.log(
    `NotificationService: Scheduled ${effectiveAlarm ? 'alarm' : 'notification'} for "${task.title}" at ${triggerDate.toISOString()} (id: ${notificationId})`,
  )

  return notificationId
}

/**
 * Cancel a scheduled notification by its ID
 */
export async function cancelNotification(notificationId: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId)
  } catch (err) {
    console.warn(`NotificationService: expo cancel failed for ${notificationId}:`, err)
  }
  if (Platform.OS === 'android') {
    // The id may belong to a notifee-scheduled alarm (and/or still be ringing).
    await notifee.cancelTriggerNotification(notificationId).catch(() => {})
    await notifee.cancelDisplayedNotification(notificationId).catch(() => {})
  }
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

  // notifee-scheduled Android alarms, plus any alarm still on screen/ringing.
  if (Platform.OS === 'android') {
    try {
      const triggers = await notifee.getTriggerNotifications()
      for (const t of triggers) {
        const id = t.notification.id
        if (id && notificationTaskId(t.notification) === taskId) {
          await notifee.cancelTriggerNotification(id)
        }
      }
      const displayed = await notifee.getDisplayedNotifications()
      for (const d of displayed) {
        if (d.id && notificationTaskId(d.notification) === taskId) {
          await notifee.cancelDisplayedNotification(d.id)
        }
      }
    } catch (err) {
      console.warn('NotificationService: notifee cancel failed:', err)
    }
  }
}

/**
 * Cancel all scheduled notifications
 */
export async function cancelAllNotifications(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync()
  if (Platform.OS === 'android') {
    // notifee alarms are separate from expo's schedule — also cancel the ones
    // already showing (e.g. a ringing alarm when the user logs out).
    await notifee.cancelTriggerNotifications().catch((err: unknown) => {
      console.warn('NotificationService: notifee trigger cancel failed:', err)
    })
    await notifee.cancelDisplayedNotifications().catch((err: unknown) => {
      console.warn('NotificationService: notifee displayed cancel failed:', err)
    })
  }
  await Notifications.setBadgeCountAsync(0).catch((err: unknown) => {
    console.warn('NotificationService: badge reset failed:', err)
  })
  // Remove anything already in the tray, and forget a tapped notification
  // response so it can't re-open an alarm after the account changes.
  await Notifications.dismissAllNotificationsAsync().catch((err: unknown) => {
    console.warn('NotificationService: dismiss all failed:', err)
  })
  try {
    Notifications.clearLastNotificationResponse()
  } catch (err) {
    console.warn('NotificationService: clear last response failed:', err)
  }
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
 * Called once on app start for taps that LAUNCHED a killed/backgrounded app.
 * The live response listener only sees taps that happen after it registers,
 * so a tap that cold-starts the app must be read from the stored response.
 * The stored response is consumed here so the same alarm cannot re-open the
 * AlarmScreen on every later launch. Returns the alarm to show, if any.
 */
export function consumeColdStartAlarm(): TaskNotificationContent | null {
  try {
    const last = Notifications.getLastNotificationResponse()
    const data = last ? handleNotificationResponse(last) : null
    // Always consume a task response we looked at — reminder taps have no
    // cold-start UI and must not linger either.
    if (data) Notifications.clearLastNotificationResponse()
    return data?.isAlarm ? data : null
  } catch (error) {
    console.warn('Notifications: Failed to read cold-start response', error)
    return null
  }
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
    if (data) {
      // Consume the stored response now that it is being handled — otherwise
      // getLastNotificationResponse() would replay this same tap on the NEXT
      // app launch and pop a stale AlarmScreen.
      Notifications.clearLastNotificationResponse()
    }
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