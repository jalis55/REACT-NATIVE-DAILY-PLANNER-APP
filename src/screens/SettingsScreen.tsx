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
import { clearAllDefaults, resetAllTasks } from '../db/repository'
import { useTasks } from '../store/TasksContext'
import { colors, radius, spacing } from '../theme'

function initialsOf(name: string | null, email: string | null): string {
  const source = (name ?? email ?? '').trim()
  if (!source) return '?'
  const parts = source.split(/\s+/).filter(Boolean)
  if (name && parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

export default function SettingsScreen() {
  const profile = useAuthStore((s) => s.profile)
  const user = useAuthStore((s) => s.user)
  const signOut = useAuthStore((s) => s.signOut)
  const { refresh } = useTasks()
  const [loggingOut, setLoggingOut] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)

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
