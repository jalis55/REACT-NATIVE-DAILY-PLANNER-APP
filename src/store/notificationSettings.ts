import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { SoundId } from '../services/sounds'

/**
 * User-facing notification/alarm preferences (device-local, never synced).
 *
 * Semantics at scheduling time (applied in scheduleTaskNotification):
 * - alarmsEnabled:     timed tasks ring as full alarms at their exact time.
 * - notificationsEnabled: when alarms are off, timed tasks still show a quiet
 *   plain notification at their time; also gates reminder-type notifications.
 * - Both off → tasks stay completely silent.
 */
type NotificationSettingsState = {
  alarmsEnabled: boolean
  notificationsEnabled: boolean
  alarmSound: SoundId
  notificationSound: SoundId
  setAlarmsEnabled: (value: boolean) => void
  setNotificationsEnabled: (value: boolean) => void
  setAlarmSound: (value: SoundId) => void
  setNotificationSound: (value: SoundId) => void
}

export const useNotificationSettings = create<NotificationSettingsState>()(
  persist(
    (set) => ({
      alarmsEnabled: true,
      notificationsEnabled: true,
      // Matches the shipped behavior (traditional beep) until the user picks.
      alarmSound: 'beep',
      notificationSound: 'default',
      setAlarmsEnabled: (value) => set({ alarmsEnabled: value }),
      setNotificationsEnabled: (value) => set({ notificationsEnabled: value }),
      setAlarmSound: (value) => set({ alarmSound: value }),
      setNotificationSound: (value) => set({ notificationSound: value }),
    }),
    {
      name: 'notification-settings',
      storage: createJSONStorage(() => AsyncStorage),
    },
  ),
)
