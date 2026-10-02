import { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import * as repository from '../db/repository'
import type { DefaultTaskTemplate } from '../db/types'
import { useAuthStore } from '../store/authStore'
import { colors, radius, spacing } from '../theme'
import type { MainStackParamList } from '../navigation/types'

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
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()

  const [loggingOut, setLoggingOut] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [templates, setTemplates] = useState<DefaultTaskTemplate[]>([])
  const [newDefaultTitle, setNewDefaultTitle] = useState('')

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

  const loadTemplates = useCallback(() => {
    setTemplates(repository.getDefaultTaskTemplates())
  }, [])

  const addDefaultTask = useCallback(() => {
    if (!newDefaultTitle.trim()) return
    const created = repository.addDefaultTaskTemplate(newDefaultTitle.trim(), '')
    setTemplates((prev) => [...prev, created])
    setNewDefaultTitle('')
  }, [newDefaultTitle])

  const deleteDefault = useCallback((id: string, title: string) => {
    Alert.alert('Remove default?', `Remove "${title}" as a daily default task?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          repository.deleteDefaultTaskTemplate(id)
          setTemplates((prev) => prev.filter((t) => t.id !== id))
        },
      },
    ])
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTemplates()
  }, [loadTemplates])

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
          style={({ pressed }) => [styles.settingItem, pressed && styles.settingItemPressed]}
          onPress={() => navigation.navigate('TaskManagement')}
          accessibilityRole="button"
          accessibilityLabel="Manage tasks"
        >
          <Ionicons name="list-outline" size={20} color={colors.inkSoft} />
          <Text style={styles.settingItemText}>Manage tasks</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.section}>
          <Text style={styles.eyebrow}>DEFAULT TASKS</Text>
          <Text style={styles.h2}>Daily defaults</Text>
        </View>

        <View style={styles.card}>
          <View style={styles.defaultInputRow}>
            <TextInput
              style={styles.defaultInput}
              placeholder="What needs doing every day?"
              placeholderTextColor={colors.muted}
              value={newDefaultTitle}
              onChangeText={setNewDefaultTitle}
              onSubmitEditing={addDefaultTask}
              returnKeyType="done"
            />
            <Pressable
              style={({ pressed }) => [styles.addDefaultBtn, pressed && styles.pressed]}
              onPress={addDefaultTask}
              disabled={!newDefaultTitle.trim()}
              accessibilityRole="button"
              accessibilityLabel="Add default task"
            >
              <Ionicons name="add" size={20} color={colors.brandStrong} />
            </Pressable>
          </View>
        </View>

        {templates.length > 0 ? (
          <View style={styles.templateList}>
            {templates.map((t) => (
              <View key={t.id} style={styles.templateRow}>
                <Text style={styles.templateTitle} numberOfLines={1}>
                  {t.title}
                </Text>
                <Pressable
                  onPress={() => deleteDefault(t.id, t.title)}
                  style={({ pressed }) => [styles.deleteBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${t.title}`}
                >
                  <Ionicons name="trash-outline" size={16} color={colors.danger} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.emptyDefault}>No default tasks. Add one above to pre-fill new days.</Text>
        )}

        <Text style={styles.hint}>
          Tasks added here appear as defaults whenever you open a day with no existing tasks.
        </Text>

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
  hint: { fontSize: 12, color: colors.inkSoft, textAlign: 'center', lineHeight: 17 },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  settingItemPressed: { opacity: 0.7 },
  settingItemText: { fontSize: 15, fontWeight: '600', color: colors.ink, flex: 1 },
  defaultInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  defaultInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.app,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.ink,
  },
  addDefaultBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  templateList: {
    gap: spacing.xs,
  },
  templateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  templateTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
    flex: 1,
    minWidth: 0,
  },
  deleteBtn: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: colors.app,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyDefault: {
    fontSize: 12,
    color: colors.inkSoft,
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
})
