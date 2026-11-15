import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { createAudioPlayer, type AudioPlayer } from 'expo-audio'
import Header from '../components/Header'
import { useAuthStore } from '../store/authStore'
import { useSyncStore } from '../store/syncStore'
import { clearAllDefaults, resetAllTasks, rescheduleAllTaskNotifications } from '../db/repository'
import {
  getNotificationPermissionState,
  requestNotificationPermissions,
  setupNotificationChannels,
} from '../services/notificationService'
import { useNotificationSettings } from '../store/notificationSettings'
import { SOUND_OPTIONS, previewAsset, type SoundId } from '../services/sounds'
import { useTasks } from '../store/TasksContext'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'

function initialsOf(name: string | null, email: string | null): string {
  const source = (name ?? email ?? '').trim()
  if (!source) return '?'
  const parts = source.split(/\s+/).filter(Boolean)
  if (name && parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

/** Epoch ms -> "HH:MM:SS" (locale-independent; Hermes-safe). */
function clockTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export default function SettingsScreen() {
  const profile = useAuthStore((s) => s.profile)
  const user = useAuthStore((s) => s.user)
  const signOut = useAuthStore((s) => s.signOut)
  // Health of the live-update subscription (realtime websocket).
  const realtime = useSyncStore((s) => s.realtime)
  const lastEventAt = useSyncStore((s) => s.lastEventAt)
  const { refresh } = useTasks()
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const [loggingOut, setLoggingOut] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)

  // Notification/alarm preferences (persisted device-locally).
  const alarmsEnabled = useNotificationSettings((s) => s.alarmsEnabled)
  const notificationsEnabled = useNotificationSettings((s) => s.notificationsEnabled)
  const alarmSound = useNotificationSettings((s) => s.alarmSound)
  const notificationSound = useNotificationSettings((s) => s.notificationSound)
  const setAlarmsEnabled = useNotificationSettings((s) => s.setAlarmsEnabled)
  const setNotificationsEnabled = useNotificationSettings((s) => s.setNotificationsEnabled)
  const setAlarmSound = useNotificationSettings((s) => s.setAlarmSound)
  const setNotificationSound = useNotificationSettings((s) => s.setNotificationSound)

  const previewRef = useRef<AudioPlayer | null>(null)

  // Whether the OS will actually show our notifications (and alarms) —
  // refreshed every time the screen gains focus so the row can't go stale
  // after the user toggles it in system settings.
  const [perm, setPerm] = useState<{ granted: boolean; canAskAgain: boolean } | null>(null)

  const refreshPermission = useCallback(() => {
    let active = true
    getNotificationPermissionState()
      .then((state) => {
        if (active) setPerm(state)
      })
      .catch((err) => console.warn('Settings: permission check failed:', err))
    return () => {
      active = false
    }
  }, [])

  useFocusEffect(refreshPermission)

  const allowNotifications = () => {
    void (async () => {
      // requestNotificationPermissions() creates the channels first, so the
      // Android 13+ prompt can actually appear.
      await requestNotificationPermissions()
      setPerm(await getNotificationPermissionState())
    })().catch((err) => console.warn('Settings: permission request failed:', err))
  }

  const openSystemSettings = () => {
    void Linking.openSettings().catch((err) =>
      console.warn('Settings: could not open system settings:', err),
    )
  }

  // Stop any sound preview when leaving the screen.
  useEffect(() => {
    return () => {
      previewRef.current?.pause()
      previewRef.current?.remove()
      previewRef.current = null
    }
  }, [])

  const stopPreview = () => {
    previewRef.current?.pause()
    previewRef.current?.remove()
    previewRef.current = null
  }

  // Play the chosen tone so the user can hear it before deciding.
  const playPreview = (id: SoundId) => {
    stopPreview()
    const asset = previewAsset(id) // 'default' has no file — nothing to preview
    if (asset == null) return
    const player = createAudioPlayer(asset)
    previewRef.current = player
    player.play()
  }

  // Persisted settings only take effect once the matching Android channels
  // exist and every timed task has been cancelled + re-scheduled under the
  // new rules (scheduleTaskNotification applies the settings itself).
  const applySettings = () => {
    void (async () => {
      try {
        await setupNotificationChannels()
      } catch (err) {
        console.warn('Settings: failed to set up notification channels', err)
      }
      rescheduleAllTaskNotifications()
    })()
  }

  const toggleAlarms = (value: boolean) => {
    setAlarmsEnabled(value)
    applySettings()
  }

  const toggleNotifications = (value: boolean) => {
    setNotificationsEnabled(value)
    applySettings()
  }

  const chooseAlarmSound = (id: SoundId) => {
    playPreview(id)
    if (id === alarmSound) return
    setAlarmSound(id)
    applySettings()
  }

  const chooseNotificationSound = (id: SoundId) => {
    playPreview(id)
    if (id === notificationSound) return
    setNotificationSound(id)
    applySettings()
  }

  const metaName = (user?.user_metadata?.name as string | undefined) ?? null
  const name = profile?.name ?? metaName
  const email = profile?.email ?? user?.email ?? null
  const displayName = name || email || 'Your account'
  const avatarUrl = profile?.avatar_url ?? null
  const showAvatarImage = !!avatarUrl && !avatarFailed

  const confirmLogOut = () => {
    if (loggingOut) return
    Alert.alert('Log out?', 'Your data will be removed from this device. You can sign back in at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: () => void logOut() },
    ])
  }

  const logOut = async () => {
    setLoggingOut(true)
    try {
      await signOut()
    } catch {
      const message = useAuthStore.getState().error ?? 'Something went wrong. Please try again.'
      Alert.alert('Could not log out', message)
    } finally {
      setLoggingOut(false)
    }
  }

  const confirmClearDefaults = () => {
    Alert.alert(
      'Clear all defaults?',
      'Removes your default task templates, every task generated from them, and the "Plan your day" placeholders. Tasks you created manually are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => {
            clearAllDefaults()
            refresh()
            Alert.alert('Done', 'Defaults cleared.')
          },
        },
      ],
    )
  }

  const confirmResetAll = () => {
    Alert.alert(
      'Delete ALL your tasks?',
      'This permanently removes every task you created — on this device AND on the server. This cannot be undone. Tasks shared with you are not affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete everything',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Are you sure?',
              'Last chance — all your tasks will be gone.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Yes, delete all',
                  style: 'destructive',
                  onPress: () => {
                    resetAllTasks()
                    refresh()
                    Alert.alert('Done', 'All your tasks have been deleted.')
                  },
                },
              ],
            )
          },
        },
      ],
    )
  }

  return (
    <View style={styles.screen}>
      <Header />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.section}>
          <Text style={styles.eyebrow}>SETTINGS</Text>
          <Text style={styles.h2}>Your account</Text>
        </View>

        <View style={styles.card}>
          {showAvatarImage ? (
            <Image
              source={{ uri: avatarUrl }}
              style={styles.avatar}
              onError={() => setAvatarFailed(true)}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initialsOf(name, email)}</Text>
            </View>
          )}

          <View style={styles.cardBody}>
            <Text style={styles.name} numberOfLines={1}>
              {displayName}
            </Text>
            {name && email ? (
              <Text style={styles.muted} numberOfLines={1}>
                {email}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.eyebrow}>INSIGHTS</Text>
          <Text style={styles.h2}>History</Text>
        </View>

        <View style={styles.group}>
          <Pressable
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            onPress={() => navigation.navigate('Reports')}
            accessibilityRole="button"
            accessibilityLabel="Open reports and task history"
          >
            <Ionicons name="stats-chart-outline" size={20} color={colors.brand} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Reports &amp; history</Text>
              <Text style={styles.rowSub}>
                Browse every task by date, status and owner.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        </View>

        <View style={styles.group}>
          <View style={styles.row}>
            <Ionicons
              name={
                realtime === 'live'
                  ? 'cloud-done-outline'
                  : realtime === 'connecting'
                    ? 'sync-outline'
                    : 'cloud-offline-outline'
              }
              size={20}
              color={
                realtime === 'live'
                  ? colors.success
                  : realtime === 'connecting'
                    ? colors.brand
                    : colors.danger
              }
            />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Live sync</Text>
              <Text style={styles.rowSub}>
                {realtime === 'live'
                  ? 'Connected — changes from your other devices appear right away.'
                  : realtime === 'connecting'
                    ? 'Connecting to the sync service…'
                    : 'Not connected right now — the app still checks for changes about once a minute while it is open.'}
                {lastEventAt
                  ? ` Last live update received at ${clockTime(lastEventAt)}.`
                  : ' No live update received yet.'}
              </Text>
            </View>
          </View>
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.logout,
            pressed && styles.pressed,
            loggingOut && styles.pressed,
            { opacity: loggingOut ? 0.7 : 1 },
          ]}
          onPress={confirmLogOut}
          disabled={loggingOut}
          accessibilityRole="button"
          accessibilityState={{ disabled: loggingOut, busy: loggingOut }}
          accessibilityLabel="Log out"
        >
          {loggingOut ? (
            <>
              <ActivityIndicator size="small" color={colors.danger} />
              <Text style={styles.logoutText}>Logging out…</Text>
            </>
          ) : (
            <>
              <Ionicons name="log-out-outline" size={18} color={colors.danger} />
              <Text style={styles.logoutText}>Log out</Text>
            </>
          )}
        </Pressable>

        <View style={styles.section}>
          <Text style={styles.eyebrow}>NOTIFICATIONS &amp; ALARMS</Text>
          <Text style={styles.h2}>Alerts</Text>
        </View>

        <View style={styles.group}>
          <View style={styles.row}>
            <Ionicons name="alarm-outline" size={20} color={colors.brand} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Task alarms</Text>
              <Text style={styles.rowSub}>
                Ring at the exact task time. When off, tasks fall back to a quiet notification.
              </Text>
            </View>
            <Switch
              value={alarmsEnabled}
              onValueChange={toggleAlarms}
              trackColor={{ false: colors.line, true: colors.brand }}
              accessibilityLabel="Enable task alarms"
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Ionicons name="notifications-outline" size={20} color={colors.brand} />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Notifications</Text>
              <Text style={styles.rowSub}>
                Show a notification banner for tasks. With both off, tasks stay completely silent.
              </Text>
            </View>
            <Switch
              value={notificationsEnabled}
              onValueChange={toggleNotifications}
              trackColor={{ false: colors.line, true: colors.brand }}
              accessibilityLabel="Enable notifications"
            />
          </View>
        </View>

        <View style={styles.group}>
          <View style={styles.row}>
            <Ionicons
              name={perm?.granted === false ? 'alert-circle-outline' : 'checkmark-circle-outline'}
              size={20}
              color={perm?.granted === false ? colors.danger : colors.success}
            />
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>Notification permission</Text>
              <Text style={styles.rowSub}>
                {perm == null
                  ? 'Checking permission…'
                  : perm.granted
                    ? 'Allowed — alerts can appear while the screen is locked.'
                    : 'Not allowed — nothing will appear while the screen is locked.'}
              </Text>
            </View>
            {perm != null && !perm.granted ? (
              <Pressable
                style={({ pressed }) => [styles.permBtn, pressed && styles.pressed]}
                onPress={perm.canAskAgain ? allowNotifications : openSystemSettings}
                accessibilityRole="button"
              >
                <Text style={styles.permBtnText}>{perm.canAskAgain ? 'Allow' : 'Settings'}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <Text style={styles.groupLabel}>Alarm sound</Text>
        <View style={styles.group}>
          {SOUND_OPTIONS.map((option, index) => (
            <Pressable
              key={option.id}
              style={({ pressed }) => [
                styles.soundRow,
                index > 0 && styles.soundRowBorder,
                pressed && styles.pressed,
              ]}
              onPress={() => chooseAlarmSound(option.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: alarmSound === option.id }}
            >
              <Text style={styles.soundRowText}>{option.label}</Text>
              {alarmSound === option.id ? (
                <Ionicons name="checkmark-circle" size={20} color={colors.brand} />
              ) : null}
            </Pressable>
          ))}
        </View>

        <Text style={styles.groupLabel}>Notification sound</Text>
        <View style={styles.group}>
          {SOUND_OPTIONS.map((option, index) => (
            <Pressable
              key={option.id}
              style={({ pressed }) => [
                styles.soundRow,
                index > 0 && styles.soundRowBorder,
                pressed && styles.pressed,
              ]}
              onPress={() => chooseNotificationSound(option.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected: notificationSound === option.id }}
            >
              <Text style={styles.soundRowText}>{option.label}</Text>
              {notificationSound === option.id ? (
                <Ionicons name="checkmark-circle" size={20} color={colors.brand} />
              ) : null}
            </Pressable>
          ))}
        </View>

        <Text style={styles.hint}>
          Tap a sound to preview it. Changes apply to your tasks right away.
        </Text>

        <View style={styles.section}>
          <Text style={styles.eyebrow}>DANGER ZONE</Text>
        </View>

        <Pressable
          style={({ pressed }) => [styles.dangerBtn, pressed && styles.pressed]}
          onPress={confirmClearDefaults}
          accessibilityRole="button"
          accessibilityLabel="Clear all defaults"
        >
          <Ionicons name="trash-outline" size={18} color={colors.danger} />
          <Text style={styles.dangerBtnText}>Clear all default tasks & templates</Text>
        </Pressable>

        <Text style={styles.hint}>
          Removes default templates, tasks generated from them, and &ldquo;Plan your day&rdquo; placeholders. Manually created tasks are kept.
        </Text>

        <Pressable
          style={({ pressed }) => [styles.dangerBtn, pressed && styles.pressed]}
          onPress={confirmResetAll}
          accessibilityRole="button"
          accessibilityLabel="Delete all tasks"
        >
          <Ionicons name="nuclear-outline" size={18} color={colors.danger} />
          <Text style={styles.dangerBtnText}>Delete ALL your tasks (full reset)</Text>
        </Pressable>

        <Text style={styles.hint}>
          Removes every task you created, everywhere — server included. Use this for a completely fresh start.
        </Text>

        <Text style={styles.hint}>
          Signing out signs you out of your Supabase account on this device.
        </Text>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  content: { padding: spacing.lg, paddingBottom: 60, gap: spacing.lg },
  section: { gap: 6 },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 1.6, color: colors.inkSoft },
  h2: { fontSize: 24, fontWeight: '800', letterSpacing: -0.4, color: colors.ink },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '800', color: colors.brandStrong },
  cardBody: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 15, fontWeight: '800', color: colors.ink },
  muted: { fontSize: 12, color: colors.inkSoft },
  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pressed: { opacity: 0.6 },
  logoutText: { fontSize: 14, fontWeight: '700', color: colors.danger },
  group: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.inkSoft, lineHeight: 16 },
  divider: { height: 1, backgroundColor: colors.line },
  permBtn: {
    marginLeft: spacing.sm,
    paddingHorizontal: spacing.md,
    height: 32,
    borderRadius: radius.md,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permBtnText: { fontSize: 13, fontWeight: '800', color: colors.brandStrong },
  groupLabel: { fontSize: 13, fontWeight: '700', color: colors.ink },
  soundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
  },
  soundRowBorder: { borderTopWidth: 1, borderTopColor: colors.line },
  soundRowText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  dangerBtnText: { fontSize: 14, fontWeight: '700', color: colors.danger },
  hint: { fontSize: 12, color: colors.inkSoft, textAlign: 'center', lineHeight: 17 },
})
