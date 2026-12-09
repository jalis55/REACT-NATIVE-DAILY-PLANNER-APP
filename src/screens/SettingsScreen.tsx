import { Alert } from '../utils/alert'
import SyncBanner from '../components/SyncBanner'
import { useCallback, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Platform,
  Image,
  Linking,
  Modal,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import appConfig from '../../app.json'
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

type SettingsRowProps = {
  icon: ComponentProps<typeof Ionicons>['name']
  title: string
  subtitle?: string
  value?: string
  trailing?: ReactNode
  danger?: boolean
  onPress?: () => void
}

function SettingsRow({ icon, title, subtitle, value, trailing, danger, onPress }: SettingsRowProps) {
  const content = (
    <>
      <View style={[styles.rowIcon, danger && styles.rowIconDanger]}>
        <Ionicons name={icon} size={19} color={danger ? colors.danger : colors.brandStrong} />
      </View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, danger && styles.dangerText]}>{title}</Text>
        {subtitle ? <Text style={styles.rowSub}>{subtitle}</Text> : null}
      </View>
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {trailing}
      {onPress ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
    </>
  )
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button">
      {content}
    </Pressable>
  ) : <View style={styles.row}>{content}</View>
}

export default function SettingsScreen() {
  const insets = useSafeAreaInsets()
  const [soundPicker, setSoundPicker] = useState<'alarm' | 'notification' | null>(null)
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

  useFocusEffect(useCallback(() => () => {
    previewRef.current?.pause()
    previewRef.current?.remove()
    previewRef.current = null
  }, []))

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
    } catch (error) {
      const message = (error instanceof Error ? error.message : null) ?? useAuthStore.getState().error ?? 'Something went wrong. Please try again.'
      Alert.alert('Could not log out', message)
    } finally {
      setLoggingOut(false)
    }
  }

  const confirmClearDefaults = () => {
    Alert.alert(
      'Clear all defaults?',
      'Removes your daily templates. Tasks already in your plans are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: () => {
            try {
              clearAllDefaults()
              refresh()
              Alert.alert('Done', 'Defaults cleared.')
            } catch {
              Alert.alert('Could not clear defaults', 'Try again.')
            }
          },
        },
      ],
    )
  }

  const confirmResetAll = () => {
    Alert.alert(
      'Delete current and future tasks?',
      'Removes your tasks for today and future days, and clears daily templates. Past and shared tasks are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            Alert.alert(
              'Are you sure?',
              'Delete your current and future plans?',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete plans',
                  style: 'destructive',
                  onPress: () => {
                    try {
                      resetAllTasks()
                      refresh()
                      Alert.alert('Done', 'Current and future plans were deleted.')
                    } catch {
                      refresh()
                      Alert.alert('Could not finish deleting plans', 'Refresh the planner to see what remains.')
                    }
                  },
                },
              ],
            )
          },
        },
      ],
    )
  }

  const closeSoundPicker = () => {
    stopPreview()
    setSoundPicker(null)
  }
  const soundName = (id: SoundId) => SOUND_OPTIONS.find((option) => option.id === id)?.label ?? 'System default'
  const syncLabel = realtime === 'live' ? 'Connected' : realtime === 'connecting' ? 'Connecting' : 'Offline'

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.pageTitle} accessibilityRole="header">Settings</Text>
        <Text style={styles.pageSubtitle}>Make your planner feel like yours.</Text>
      </View>

      <SyncBanner />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.profileCard}>
          {showAvatarImage ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatar} onError={() => setAvatarFailed(true)} accessibilityIgnoresInvertColors />
          ) : (
            <View style={styles.avatar}><Text style={styles.avatarText}>{initialsOf(name, email)}</Text></View>
          )}
          <View style={styles.rowBody}>
            <Text style={styles.profileLabel}>YOUR ACCOUNT</Text>
            <Text style={styles.name} numberOfLines={1}>{displayName}</Text>
            {name && email ? <Text style={styles.profileEmail} numberOfLines={1}>{email}</Text> : null}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">Account</Text>
          <View style={styles.group}>
            <SettingsRow icon="stats-chart-outline" title="Reports & history" subtitle="Look back on your progress" onPress={() => navigation.navigate('Reports')} />
            <View style={styles.divider} />
            <SettingsRow
              icon={realtime === 'live' ? 'cloud-done-outline' : 'cloud-outline'}
              title="Sync status"
              subtitle={realtime === 'live'
                ? lastEventAt ? `Last live update at ${clockTime(lastEventAt)}` : 'Your devices are connected'
                : realtime === 'connecting' ? 'Connecting your devices…' : 'Changes will sync when connected'}
              trailing={<View style={[styles.statusPill, realtime !== 'live' && styles.statusPillMuted]}><Text style={[styles.statusText, realtime !== 'live' && styles.statusTextMuted]}>{syncLabel}</Text></View>}
            />
          </View>
        </View>

        {Platform.OS === 'web' ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel} accessibilityRole="header">Notifications</Text>
            <Text style={styles.permissionText}>Task alarms and reminders are available in the mobile app.</Text>
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionLabel} accessibilityRole="header">Notifications</Text>
            <View style={styles.group}>
              <SettingsRow icon="alarm-outline" title="Task alarms" subtitle="Ring when it’s time to start" trailing={
                <Switch value={alarmsEnabled} onValueChange={toggleAlarms} trackColor={{ false: colors.line, true: colors.brandStrong }} accessibilityLabel="Enable task alarms" />
              } />
              <View style={styles.divider} />
              <SettingsRow icon="notifications-outline" title="Task notifications" subtitle="Keep reminders in your notification tray" trailing={
                <Switch value={notificationsEnabled} onValueChange={toggleNotifications} trackColor={{ false: colors.line, true: colors.brandStrong }} accessibilityLabel="Enable notifications" />
              } />
              <View style={styles.divider} />
              <SettingsRow icon="musical-note-outline" title="Alarm sound" value={soundName(alarmSound)} onPress={() => setSoundPicker('alarm')} />
              <View style={styles.divider} />
              <SettingsRow icon="volume-medium-outline" title="Notification sound" value={soundName(notificationSound)} onPress={() => setSoundPicker('notification')} />
            </View>
            <View style={styles.permissionNote}>
              <Ionicons name={perm?.granted ? 'checkmark-circle-outline' : 'information-circle-outline'} size={16} color={perm?.granted === false ? colors.danger : colors.inkSoft} />
              <Text style={styles.permissionText}>{perm == null ? 'Checking notification access…' : perm.granted ? 'Notifications are allowed on this device.' : 'Allow notifications to receive task alerts.'}</Text>
              {perm != null && !perm.granted ? (
                <Pressable onPress={perm.canAskAgain ? allowNotifications : openSystemSettings} style={styles.permissionAction} accessibilityRole="button" accessibilityLabel={perm.canAskAgain ? 'Allow notifications' : 'Open notification settings'}>
                  <Text style={styles.permissionActionText}>{perm.canAskAgain ? 'Allow' : 'Settings'}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">Data</Text>
          <View style={styles.group}>
            <SettingsRow icon="refresh-outline" title="Clear default tasks" subtitle="Keep tasks already in your plans" danger onPress={confirmClearDefaults} />
            <View style={styles.divider} />
            <SettingsRow icon="trash-outline" title="Delete current and future plans" subtitle="Past and shared tasks are kept" danger onPress={confirmResetAll} />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel} accessibilityRole="header">About</Text>
          <View style={styles.group}>
            <SettingsRow icon="leaf-outline" title="Daily Plan" subtitle="A little more focus, every day" value={`v${appConfig.expo.version}`} />
          </View>
        </View>

        <Pressable style={({ pressed }) => [styles.logout, pressed && styles.pressed]} onPress={confirmLogOut} disabled={loggingOut} accessibilityRole="button" accessibilityState={{ disabled: loggingOut, busy: loggingOut }}>
          {loggingOut ? <ActivityIndicator size="small" color={colors.danger} /> : <Ionicons name="log-out-outline" size={19} color={colors.danger} />}
          <Text style={styles.logoutText}>{loggingOut ? 'Logging out…' : 'Log out'}</Text>
        </Pressable>
      </ScrollView>

      <Modal visible={soundPicker !== null} transparent animationType="slide" onRequestClose={closeSoundPicker}>
        <View style={styles.modalContainer}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeSoundPicker} accessibilityRole="button" accessibilityLabel="Close sound selection" />
          <View style={[styles.soundSheet, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]} accessibilityViewIsModal>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={styles.rowBody}>
                <Text style={styles.sheetTitle} accessibilityRole="header">{soundPicker === 'alarm' ? 'Alarm sound' : 'Notification sound'}</Text>
                <Text style={styles.rowSub}>Tap a sound to preview and select it.</Text>
              </View>
              <Pressable onPress={closeSoundPicker} style={styles.doneButton} accessibilityRole="button"><Text style={styles.doneText}>Done</Text></Pressable>
            </View>
            <ScrollView style={styles.soundOptions} showsVerticalScrollIndicator={false}>
              {SOUND_OPTIONS.map((option) => {
                const selected = (soundPicker === 'alarm' ? alarmSound : notificationSound) === option.id
                return (
                  <Pressable key={option.id} onPress={() => soundPicker === 'alarm' ? chooseAlarmSound(option.id) : chooseNotificationSound(option.id)} style={({ pressed }) => [styles.soundRow, selected && styles.soundRowSelected, pressed && styles.pressed]} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={option.label}>
                    <Ionicons name={selected ? 'volume-high-outline' : 'musical-note-outline'} size={20} color={selected ? colors.brandStrong : colors.inkSoft} />
                    <Text style={[styles.soundText, selected && styles.soundTextSelected]}>{option.label}</Text>
                    {selected ? <Ionicons name="checkmark-circle" size={22} color={colors.brandStrong} /> : null}
                  </Pressable>
                )
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  header: { paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.xl, gap: 4 },
  pageTitle: { fontSize: 30, fontWeight: '800', letterSpacing: -0.8, color: colors.ink },
  pageSubtitle: { fontSize: 14, color: colors.inkSoft, lineHeight: 20 },
  content: { paddingHorizontal: spacing.xl, paddingBottom: spacing.xxl, gap: spacing.xxl },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, padding: spacing.xl, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '700', color: colors.brandStrong },
  profileLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1.3, color: colors.inkSoft },
  name: { fontSize: 19, fontWeight: '700', color: colors.ink, marginTop: 2 },
  profileEmail: { fontSize: 13, color: colors.inkSoft, marginTop: 3 },
  section: { gap: spacing.sm },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: colors.inkSoft, paddingHorizontal: spacing.xs },
  group: { borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 15, minHeight: 64 },
  rowIcon: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brandSoft },
  rowIconDanger: { backgroundColor: colors.dangerSoft },
  rowBody: { flex: 1, minWidth: 0, gap: 3 },
  rowTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSub: { fontSize: 12, color: colors.inkSoft, lineHeight: 17 },
  rowValue: { fontSize: 12, color: colors.inkSoft, flexShrink: 1, maxWidth: '34%', textAlign: 'right' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: 62 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.brandSoft },
  statusText: { fontSize: 11, fontWeight: '600', color: '#166534' },
  statusPillMuted: { backgroundColor: colors.app },
  statusTextMuted: { color: colors.inkSoft },
  permissionNote: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.xs, paddingTop: spacing.xs },
  permissionText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.inkSoft },
  permissionAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  permissionActionText: { fontSize: 13, fontWeight: '700', color: colors.brandStrong },
  dangerText: { color: '#B91C1C' },
  logout: { minHeight: 52, paddingVertical: spacing.md, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line },
  logoutText: { fontSize: 14, fontWeight: '600', color: '#B91C1C' },
  pressed: { opacity: 0.65 },
  modalContainer: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(16,25,15,0.35)' },
  soundSheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.xl, maxHeight: '80%' },
  sheetHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, marginTop: spacing.md, marginBottom: spacing.xl },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.lg },
  sheetTitle: { fontSize: 21, fontWeight: '700', color: colors.ink },
  doneButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  doneText: { fontSize: 15, fontWeight: '700', color: colors.brandStrong },
  soundOptions: { flexGrow: 0 },
  soundRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, padding: spacing.lg, borderRadius: radius.md, marginBottom: spacing.xs },
  soundRowSelected: { backgroundColor: colors.brandSoft },
  soundText: { flex: 1, fontSize: 15, color: colors.ink },
  soundTextSelected: { fontWeight: '600', color: '#166534' },
})
