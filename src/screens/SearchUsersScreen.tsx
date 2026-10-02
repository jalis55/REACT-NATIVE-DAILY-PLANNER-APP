import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as repository from '../db/repository'
import { useAuthStore } from '../store/authStore'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import {
  getTaskShareExclusions,
  isRequestAlreadySent,
  isTaskNotSynced,
  searchProfileByEmail,
  sendCollabRequest,
  type ProfileSearchResult,
} from '../lib/collab'
import { ensureTaskSynced } from '../services/syncService'

type Flash = { kind: 'error' | 'info'; text: string } | null

export default function SearchUsersScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const route = useRoute<RouteProp<MainStackParamList, 'SearchUsers'>>()
  const { taskId } = route.params
  const insets = useSafeAreaInsets()
  const user = useAuthStore((s) => s.user)

  const [task, setTask] = useState<Task | null>(null)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [sent, setSent] = useState<Set<string>>(new Set())
  const [email, setEmail] = useState('')
  const [results, setResults] = useState<ProfileSearchResult[]>([])
  const [flash, setFlash] = useState<Flash>(null)
  const [searching, setSearching] = useState(false)
  const [sendingId, setSendingId] = useState<string | null>(null)

  // Load the local task + people to exclude (collaborators, pending requests).
  useEffect(() => {
    let cancelled = false
    async function init(): Promise<void> {
      const localTask = repository.getTask(taskId)
      const exclusions = await getTaskShareExclusions(taskId).catch(() => null)
      if (cancelled) return
      setTask(localTask)
      const mine = user?.id ?? ''
      if (exclusions) {
        setExcluded(new Set([...exclusions.collaboratorIds, ...exclusions.pendingRequestIds, mine]))
      } else if (mine) {
        setExcluded(new Set([mine]))
      }
    }
    void init()
    return () => {
      cancelled = true
    }
  }, [taskId, user])

  useFocusEffect(
    useCallback(() => {
      setFlash(null)
    }, []),
  )

  const canSearch = email.trim().length > 0 && !searching

  const onSearch = async () => {
    if (!canSearch) return
    setSearching(true)
    setFlash(null)
    try {
      const found = await searchProfileByEmail(email)
      const visible = found.filter((p) => !excluded.has(p.id))
      setResults(visible)
      if (found.length === 0) {
        setFlash({ kind: 'info', text: 'No account matches that email.' })
      } else if (visible.length === 0) {
        setFlash({ kind: 'info', text: 'Already collaborating or a request is pending.' })
      }
    } catch {
      setFlash({ kind: 'error', text: 'Search failed. Check your connection and try again.' })
    } finally {
      setSearching(false)
    }
  }

  const onSend = async (profile: ProfileSearchResult) => {
    if (!user || !task || sendingId) return
    setSendingId(profile.id)
    setFlash(null)
    try {
      // collab_requests.task_id FKs to tasks(id): the task must exist
      // server-side first. Flush the queue and verify before inserting, so an
      // unsynced task produces a clear message instead of a raw 23503.
      const taskSync = await ensureTaskSynced(task.id)
      if (!taskSync.synced) {
        setFlash({
          kind: 'error',
          text:
            taskSync.reason === 'network'
              ? 'You appear to be offline. Connect to the internet, then try again.'
              : 'This task hasn’t finished syncing. Pull to refresh, then try again.',
        })
        return
      }

      await sendCollabRequest({
        fromUid: user.id,
        toUid: profile.id,
        toEmail: profile.email ?? email.trim().toLowerCase(),
        taskId: task.id,
        taskTitle: task.title,
        taskDate: task.date,
      })
      setSent((prev) => new Set(prev).add(profile.id))
      setFlash({ kind: 'info', text: `Request sent to ${profile.name ?? profile.email ?? 'user'}.` })
    } catch (err) {
      if (isRequestAlreadySent(err)) {
        // Postgres 23505 — unique (from_uid, to_uid, task_id) already exists.
        setSent((prev) => new Set(prev).add(profile.id))
        setFlash({ kind: 'info', text: 'Request already sent' })
      } else if (isTaskNotSynced(err)) {
        // Raced with the pre-check (e.g. the task was deleted server-side).
        setFlash({
          kind: 'error',
          text: 'This task hasn’t finished syncing. Pull to refresh, then try again.',
        })
        console.warn('sendCollabRequest: task missing server-side:', err)
      } else {
        const message = err instanceof Error ? err.message : String(err)
        setFlash({ kind: 'error', text: `Could not send the request: ${message}` })
        console.error('sendCollabRequest failed:', err)
      }
    } finally {
      setSendingId(null)
    }
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.md }]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>Share task</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.context}>
          {task
            ? `Sharing “${task.title || 'Untitled task'}”`
            : 'Task not found — it may have been deleted.'}
        </Text>

        <View style={styles.searchRow}>
          <TextInput
            style={styles.input}
            placeholder="Find by email address"
            value={email}
            onChangeText={setEmail}
            editable={!!task}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            returnKeyType="search"
            onSubmitEditing={onSearch}
          />
          <Pressable
            style={[styles.searchBtn, !canSearch && styles.searchBtnDisabled]}
            onPress={onSearch}
            disabled={!canSearch}
            accessibilityRole="button"
            accessibilityLabel="Search"
          >
            <Ionicons name="search" size={18} color={colors.surface} />
          </Pressable>
        </View>

        {flash && (
          <Text
            style={[styles.flash, flash.kind === 'error' ? styles.flashError : styles.flashInfo]}
          >
            {flash.text}
          </Text>
        )}

        <View style={styles.list}>
          {results.map((profile) => {
            const isSent = sent.has(profile.id)
            const initials = (profile.name ?? profile.email ?? '?').trim().slice(0, 2).toUpperCase()
            return (
              <View key={profile.id} style={styles.row}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initials}</Text>
                </View>
                <View style={styles.rowBody}>
                  <Text numberOfLines={1} style={styles.rowName}>
                    {profile.name || 'Unnamed user'}
                  </Text>
                  <Text numberOfLines={1} style={styles.rowEmail}>
                    {profile.email}
                  </Text>
                </View>
                <Pressable
                  style={[styles.sendBtn, isSent && styles.sendBtnDone]}
                  onPress={() => onSend(profile)}
                  disabled={isSent || sendingId !== null}
                  accessibilityRole="button"
                  accessibilityLabel={`Send request to ${profile.name ?? profile.email ?? 'user'}`}
                >
                  <Text style={[styles.sendText, isSent && styles.sendTextDone]}>
                    {isSent ? 'Sent ✓' : sendingId === profile.id ? 'Sending…' : 'Send request'}
                  </Text>
                </Pressable>
              </View>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  backBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  headerTitle: { fontSize: 16, fontWeight: 800, color: colors.ink },
  content: { padding: spacing.lg, paddingBottom: 60, gap: spacing.md },
  context: { fontSize: 13, fontWeight: 600, color: colors.inkSoft },
  searchRow: { flexDirection: 'row', gap: spacing.sm },
  input: {
    flex: 1,
    height: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    fontSize: 15,
    color: colors.ink,
  },
  searchBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.brandStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnDisabled: { opacity: 0.4 },
  flash: { fontSize: 13, fontWeight: 600 },
  flashError: { color: colors.danger },
  flashInfo: { color: colors.brandStrong },
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 13, fontWeight: 800, color: colors.brandStrong },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowName: { fontSize: 14, fontWeight: 700, color: colors.ink },
  rowEmail: { fontSize: 12, fontWeight: 500, color: colors.inkSoft },
  sendBtn: {
    paddingHorizontal: spacing.md,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.brandStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDone: { backgroundColor: colors.brandSoft },
  sendText: { fontSize: 12, fontWeight: 700, color: colors.surface },
  sendTextDone: { color: colors.brandStrong },
})
