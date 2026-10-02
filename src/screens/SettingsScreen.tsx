import { useCallback, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native'
import { useNavigation, useFocusEffect } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import Header from '../components/Header'
import { useAuthStore } from '../store/authStore'
import { useSyncStore } from '../store/syncStore'
import * as repository from '../db/repository'
import type { TemplateRow } from '../db/types'
import type { SettingsStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import { isCrashReportsEnabled, setCrashReportsEnabled as toggleCrashReports } from '../lib/sentry'

function initialsOf(name: string | null, email: string | null): string {
  const source = (name ?? email ?? '').trim()
  if (!source) return '?'
  const parts = source.split(/\s+/).filter(Boolean)
  if (name && parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

export default function SettingsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<SettingsStackParamList>>()
  const profile = useAuthStore((s) => s.profile)
  const user = useAuthStore((s) => s.user)
  const signOut = useAuthStore((s) => s.signOut)
  const pendingOps = useSyncStore((s) => s.pendingOps)

  const [loggingOut, setLoggingOut] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [templates, setTemplates] = useState<TemplateRow[]>([])
  const [crashReportsEnabled, setCrashReportsEnabled] = useState<boolean>(() =>
    isCrashReportsEnabled(),
  )

  // `profile` is fetched after the session is restored, so fall back to the
  // JWT's user metadata for the first paint.
  const metaName = (user?.user_metadata?.name as string | undefined) ?? null
  const name = profile?.name ?? metaName
  const email = profile?.email ?? user?.email ?? null
  const displayName = name || email || 'Your account'
  const avatarUrl = profile?.avatar_url ?? null
  const showAvatarImage = !!avatarUrl && !avatarFailed

  const loadTemplates = useCallback(() => {
    if (!user?.id) return
    setTemplates(repository.getTemplates())
  }, [user?.id])

  useFocusEffect(
    useCallback(() => {
      loadTemplates()
    }, [loadTemplates]),
  )

  const confirmLogOut = () => {
    if (loggingOut) return
    const message =
      pendingOps > 0
        ? `You have ${pendingOps} unsynced change${pendingOps === 1 ? '' : 's'} on this ` +
          `device. Logging out will discard ${pendingOps === 1 ? 'it' : 'them'} and remove ` +
          `your data from this device.`
        : 'Your data will be removed from this device. You can sign back in at any time.'
    Alert.alert('Log out?', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: () => void logOut() },
    ])
  }

  const logOut = async () => {
    setLoggingOut(true)
    try {
      await signOut()
      // Success: the session is gone, so App swaps to the auth stack and this
      // screen unmounts. No navigation call is needed from here.
    } catch {
      const message = useAuthStore.getState().error ?? 'Something went wrong. Please try again.'
      Alert.alert('Could not log out', message)
    } finally {
      setLoggingOut(false)
    }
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

        <Pressable
          style={({ pressed }) => [
            styles.manageCard,
            pressed && styles.pressed,
            loggingOut && styles.pressed,
            { opacity: loggingOut ? 0.7 : 1 },
          ]}
          onPress={() => navigation.navigate('DailyDefaults')}
          accessibilityRole="button"
          accessibilityLabel="Daily default tasks"
        >
          <View style={styles.manageBody}>
            <Text style={styles.manageTitle}>Daily default tasks</Text>
            <Text style={styles.manageSubtitle}>
              {templates.length > 0
                ? `${templates.length} default${templates.length === 1 ? '' : 's'} set`
                : 'No defaults set'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.inkSoft} />
        </Pressable>

        <View style={styles.toggleRow}>
          <View style={styles.toggleBody}>
            <Text style={styles.manageTitle}>Send crash reports</Text>
            <Text style={styles.manageSubtitle}>
              Help improve TaskCollab by sending crash reports to Sentry. No task
              titles or personal data are included.
            </Text>
          </View>
          <Switch
            value={crashReportsEnabled}
            onValueChange={(val) => {
              setCrashReportsEnabled(val)
              toggleCrashReports(val)
            }}
            trackColor={{ false: colors.line, true: colors.brandSoft }}
            thumbColor={crashReportsEnabled ? colors.brandStrong : colors.muted}
            accessibilityRole="switch"
            accessibilityLabel="Send crash reports"
            accessibilityState={{ checked: crashReportsEnabled }}
            accessibilityHint="Toggle crash report submission to Sentry"
          />
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.logout,
            pressed && styles.pressed,
            loggingOut && styles.logoutBusy,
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

        <Text style={styles.hint}>
          Logging out removes your tasks and collaboration requests from this device.
          You&rsquo;ll need to sign in again to sync them back.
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
  manageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pressed: { opacity: 0.6 },
  manageBody: { flex: 1, minWidth: 0, gap: 2 },
  manageTitle: { fontSize: 15, fontWeight: '600', color: colors.ink },
  manageSubtitle: { fontSize: 12, color: colors.inkSoft },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  toggleBody: { flex: 1, minWidth: 0, gap: 2 },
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
  logoutBusy: { opacity: 0.7 },
  logoutText: { fontSize: 14, fontWeight: '700', color: colors.danger },
  hint: { fontSize: 12, color: colors.inkSoft, textAlign: 'center', lineHeight: 17 },
})