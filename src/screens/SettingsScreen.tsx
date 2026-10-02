import { useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import Header from '../components/Header'
import { useAuthStore } from '../store/authStore'
import { useSyncStore } from '../store/syncStore'
import { colors, radius, spacing } from '../theme'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

/** "JD" from "Jane Doe"; falls back to two letters (email) or "?". */
function initialsOf(name: string | null, email: string | null): string {
  const source = (name ?? email ?? '').trim()
  if (!source) return '?'
  const parts = source.split(/\s+/).filter(Boolean)
  if (name && parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

/** "June 2026" — no Intl dependency so it renders identically on both platforms. */
function formatMemberSince(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`
}

export default function SettingsScreen() {
  const profile = useAuthStore((s) => s.profile)
  const user = useAuthStore((s) => s.user)
  const signOut = useAuthStore((s) => s.signOut)
  const pendingOps = useSyncStore((s) => s.pendingOps)

  const [loggingOut, setLoggingOut] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)

  // `profile` is fetched after the session is restored, so fall back to the
  // JWT's user metadata for the first paint.
  const metaName = (user?.user_metadata?.name as string | undefined) ?? null
  const name = profile?.name ?? metaName
  const email = profile?.email ?? user?.email ?? null
  const displayName = name || email || 'Your account'
  const memberSince = formatMemberSince(profile?.created_at ?? user?.created_at)
  const avatarUrl = profile?.avatar_url ?? null
  const showAvatarImage = !!avatarUrl && !avatarFailed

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
      // Still signed in (the stored session couldn't be removed) — stay put
      // and surface the reason.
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

        <View style={styles.list}>
          <View style={[styles.row, styles.rowBorder]}>
            <Text style={styles.rowTitle}>Email</Text>
            <Text style={styles.rowValue} numberOfLines={1}>
              {email ?? 'Not available'}
            </Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.rowTitle}>Member since</Text>
            <Text style={styles.rowValue}>{memberSince ?? '—'}</Text>
          </View>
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
  list: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
  },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowTitle: { fontSize: 14, color: colors.inkSoft },
  rowValue: { flexShrink: 1, fontSize: 14, fontWeight: '600', color: colors.ink, textAlign: 'right' },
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
  pressed: { opacity: 0.6 },
  logoutText: { fontSize: 14, fontWeight: '700', color: colors.danger },
  hint: { fontSize: 12, color: colors.inkSoft, textAlign: 'center', lineHeight: 17 },
})
