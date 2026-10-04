import { useEffect, useRef, useState, useCallback } from 'react'
import {
  BackHandler,
  StyleSheet,
  Text,
  View,
  Vibration,
  Platform,
  Pressable,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as Notifications from 'expo-notifications'
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio'
import { colors, radius, spacing } from '../theme'
import type { TaskNotificationContent } from '../services/notificationService'
import { useNotificationSettings } from '../store/notificationSettings'
import { alarmSoundAsset } from '../services/sounds'

type Props = {
  taskData: TaskNotificationContent
  onDismiss: (taskId: string, completed: boolean) => void
  onSnooze: (taskId: string, minutes: number) => void
}

export default function AlarmScreen({ taskData, onDismiss, onSnooze }: Props) {
  // useRef (not state) so the vibration effect never re-triggers on its own
  // output — using state in its own deps array causes an infinite
  // clear/recreate loop of the interval.
  const vibrationRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const playerRef = useRef<AudioPlayer | null>(null)
  const [snoozeVisible, setSnoozeVisible] = useState(false)

  // Handle hardware back button - prevent dismissing alarm
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => backHandler.remove()
  }, [])

  // Loop the selected alarm sound while this screen is mounted — a
  // traditional alarm keeps ringing until the user acts. Mounted only for an
  // active alarm, so the sound lives exactly as long as the alarm does.
  const alarmSound = useNotificationSettings((s) => s.alarmSound)
  const soundAsset = alarmSoundAsset(alarmSound)

  useEffect(() => {
    if (soundAsset == null) return // sound 'default' → the system plays it instead
    let cancelled = false
    const player = createAudioPlayer(soundAsset)
    player.loop = true
    playerRef.current = player

    const start = () => {
      if (!cancelled) player.play()
    }
    // An alarm must ring even on the iOS silent switch and keep ringing if
    // the app is backgrounded mid-alarm.
    void setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    }).then(start, start)

    return () => {
      cancelled = true
      player.pause()
      player.remove()
      playerRef.current = null
    }
  }, [soundAsset])

  // Pause the ring while the snooze menu is open (mirrors the vibration
  // behavior below) so the user can pick a snooze in peace.
  useEffect(() => {
    const player = playerRef.current
    if (!player) return
    if (snoozeVisible) player.pause()
    else player.play()
  }, [snoozeVisible])

  // Start/stop vibration while an alarm is mounted. The parent mounts this
  // component only when an alarm is active, so the effect runs only for an
  // active alarm. (State resets automatically when the component unmounts on
  // dismiss, so no separate "reset snooze on hide" effect is needed.)
  useEffect(() => {
    if (!snoozeVisible) {
      // Start continuous vibration pattern
      Vibration.vibrate([0, 1000, 500, 1000], true)

      // Also vibrate every few seconds as backup
      vibrationRef.current = setInterval(() => {
        Vibration.vibrate([0, 500, 250, 500])
      }, 5000)

      // Set badge count
      void Notifications.setBadgeCountAsync(1)
    }

    return () => {
      Vibration.cancel()
      if (vibrationRef.current) {
        clearInterval(vibrationRef.current)
        vibrationRef.current = null
      }
    }
  }, [snoozeVisible])

  // Shared teardown for every way the alarm can end: stop ringing/vibrating
  // and clear the delivered notification from the shade/lock screen.
  const stopAlarm = useCallback(() => {
    Vibration.cancel()
    if (vibrationRef.current) {
      clearInterval(vibrationRef.current)
      vibrationRef.current = null
    }
    playerRef.current?.pause()
    void Notifications.dismissAllNotificationsAsync()
  }, [])

  const handleDismiss = useCallback(() => {
    stopAlarm()
    onDismiss(taskData.taskId, false)
  }, [taskData.taskId, onDismiss, stopAlarm])

  const handleComplete = useCallback(() => {
    stopAlarm()
    onDismiss(taskData.taskId, true)
  }, [taskData.taskId, onDismiss, stopAlarm])

  const handleSnooze = useCallback(
    (minutes: number) => {
      stopAlarm()
      setSnoozeVisible(false)
      onSnooze(taskData.taskId, minutes)
    },
    [taskData.taskId, onSnooze, stopAlarm],
  )

  const showSnoozeOptions = useCallback(() => {
    setSnoozeVisible(true)
  }, [])

  const hideSnoozeOptions = useCallback(() => {
    setSnoozeVisible(false)
  }, [])

  return (
    // Absolute-fill so this overlays the navigator as a true full-screen
    // alarm. NO pointerEvents="box-only" here — box-only makes every child
    // (all the buttons!) untargetable and was why taps did nothing.
    <View style={styles.overlay}>
      <View style={styles.alarmContainer}>
        {/* Header */}
        <View style={styles.header}>
          <Ionicons name="alarm-outline" size={48} color={colors.brand} />
          <Text style={styles.alarmLabel}>TASK ALARM</Text>
        </View>

        {/* Task info */}
        <View style={styles.taskCard}>
          <Text style={styles.taskTitle} numberOfLines={2}>
            {taskData.taskTitle}
          </Text>
          <View style={styles.taskMeta}>
            <Text style={styles.taskTime}>
              <Ionicons name="time-outline" size={16} color={colors.inkSoft} style={{ marginRight: 4 }} />
              {formatTimeLabel(taskData.taskTime)}
            </Text>
            <Text style={styles.taskDate}>
              <Ionicons name="calendar-outline" size={16} color={colors.inkSoft} style={{ marginRight: 4 }} />
              {formatDateLabel(taskData.taskDate)}
            </Text>
          </View>
        </View>

        {/* Time display */}
        <Text style={styles.currentTime}>{getCurrentTime()}</Text>

        {/* Action buttons */}
        <View style={styles.buttonRow}>
          <Pressable
            style={({ pressed }) => [styles.snoozeBtn, pressed && styles.snoozeBtnPressed]}
            onPress={showSnoozeOptions}
            accessibilityRole="button"
            accessibilityLabel="Snooze"
          >
            <Ionicons name="moon-outline" size={24} color={colors.ink} />
            <Text style={styles.snoozeBtnText}>Snooze</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.dismissBtn, pressed && styles.dismissBtnPressed]}
            onPress={handleDismiss}
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
          >
            <Ionicons name="close-outline" size={24} color={colors.danger} />
            <Text style={styles.dismissBtnText}>Dismiss</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.completeBtn, pressed && styles.completeBtnPressed]}
            onPress={handleComplete}
            accessibilityRole="button"
            accessibilityLabel="Mark complete"
          >
            <Ionicons name="checkmark-outline" size={24} color={colors.success} />
            <Text style={styles.completeBtnText}>Complete</Text>
          </Pressable>
        </View>

        <Text style={styles.hint}>Swipe or press buttons to dismiss</Text>

        {/* Snooze options modal */}
        {snoozeVisible && (
          <View style={styles.snoozeOverlay}>
            <View style={styles.snoozeModal}>
              <Text style={styles.snoozeTitle}>Snooze for...</Text>
              {[
                { label: '5 minutes', minutes: 5 },
                { label: '10 minutes', minutes: 10 },
                { label: '15 minutes', minutes: 15 },
                { label: '30 minutes', minutes: 30 },
                { label: '1 hour', minutes: 60 },
              ].map((opt) => (
                <Pressable
                  key={opt.minutes}
                  style={({ pressed }) => [styles.snoozeOption, pressed && styles.snoozeOptionPressed]}
                  onPress={() => handleSnooze(opt.minutes)}
                >
                  <Text style={styles.snoozeOptionText}>{opt.label}</Text>
                </Pressable>
              ))}
              <Pressable
                style={styles.snoozeCancel}
                onPress={hideSnoozeOptions}
              >
                <Text style={styles.snoozeCancelText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
    </View>
  )
}

function formatTimeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 || 12
  return `${displayH}:${String(m).padStart(2, '0')} ${period}`
}

function formatDateLabel(date: string): string {
  const d = new Date(date + 'T00:00:00')
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
}

function getCurrentTime(): string {
  const now = new Date()
  const h = now.getHours()
  const m = now.getMinutes()
  const period = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 || 12
  return `${displayH}:${String(m).padStart(2, '0')} ${period}`
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  alarmContainer: {
    width: '90%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.lg,
    borderWidth: 2,
    borderColor: colors.brand,
    shadowColor: colors.brand,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  alarmLabel: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 2,
    color: colors.brand,
    textTransform: 'uppercase',
  },
  taskCard: {
    width: '100%',
    backgroundColor: colors.app,
    borderRadius: radius.lg,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.line,
  },
  taskTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.ink,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  taskMeta: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.lg,
    flexWrap: 'wrap',
  },
  taskTime: {
    flexDirection: 'row',
    alignItems: 'center',
    fontSize: 13,
    fontWeight: '600',
    color: colors.brand,
  },
  taskDate: {
    flexDirection: 'row',
    alignItems: 'center',
    fontSize: 13,
    fontWeight: '500',
    color: colors.inkSoft,
  },
  currentTime: {
    fontSize: 48,
    fontWeight: '300',
    color: colors.ink,
    letterSpacing: -2,
    fontFamily: Platform.OS === 'ios' ? 'SF Pro' : 'Roboto',
  },
  buttonRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.md,
    flexWrap: 'wrap',
  },
  snoozeBtn: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.brand,
    minWidth: 80,
  },
  snoozeBtnPressed: { opacity: 0.7 },
  snoozeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brand,
    letterSpacing: 0.5,
  },
  dismissBtn: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: '#FEF2F2',
    borderWidth: 2,
    borderColor: colors.danger,
    minWidth: 80,
  },
  dismissBtnPressed: { opacity: 0.7 },
  dismissBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
    letterSpacing: 0.5,
  },
  completeBtn: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: '#F0FDF4',
    borderWidth: 2,
    borderColor: colors.success,
    minWidth: 80,
  },
  completeBtnPressed: { opacity: 0.7 },
  completeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.success,
    letterSpacing: 0.5,
  },
  hint: {
    fontSize: 11,
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  // Snooze modal styles
  snoozeOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'flex-end',
  },
  snoozeModal: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    width: '100%',
  },
  snoozeTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  snoozeOption: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.app,
    borderWidth: 1,
    borderColor: colors.line,
  },
  snoozeOptionPressed: { opacity: 0.7 },
  snoozeOptionText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'center',
  },
  snoozeCancel: {
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  snoozeCancelText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.danger,
    textAlign: 'center',
  },
})