import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as repository from '../db/repository'
import { useSyncStore } from '../store/syncStore'
import { useTasks } from '../store/TasksContext'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { isReadOnly } from '../lib/isReadOnly'
import { useAuthStore } from '../store/authStore'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import {
  getTaskShareExclusions,
  isForeignKeyViolation,
  isRequestAlreadySent,
  searchProfileByEmail,
  sendCollabRequest,
  type ProfileSearchResult,
} from '../lib/collab'
import { ensureTaskSynced } from '../services/syncService'
import { getFriendships } from '../db/database'
import { useFriendsStore } from '../store/friendsStore'

type Flash = { kind: 'error' | 'info'; text: string } | null

/** One tappable person — used by both the friends list and email results. */
function ShareRow({
  profile,
  isSent,
  sending,
  onSend,
  disabled,
}: {
  profile: ProfileSearchResult
  isSent: boolean
  sending: boolean
  disabled: boolean
  onSend: (p: ProfileSearchResult) => void
}) {
  const initials = (profile.name ?? profile.email ?? '?').trim().slice(0, 2).toUpperCase()
  return (
    <View style={styles.row}>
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
        disabled={disabled || isSent || sending}
        accessibilityRole="button"
        accessibilityLabel={`Send request to ${profile.name ?? profile.email ?? 'user'}`}
      >
        <Text style={[styles.sendText, isSent && styles.sendTextDone]}>
          {isSent ? 'Sent ✓' : sending ? 'Sending…' : 'Send request'}
        </Text>
      </Pressable>
    </View>
  )
}

export default function SearchUsersScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const route = useRoute<RouteProp<MainStackParamList, 'SearchUsers'>>()
  const { taskId } = route.params
  const insets = useSafeAreaInsets()
  const user = useAuthStore((s) => s.user)

  const { today } = useTasks()
  const online = useSyncStore((s) => s.isOnline)
  const refreshKey = useTaskRefreshStore((s) => s.key)
  const task = useMemo<Task | null>(() => {
    void refreshKey
    return repository.getTask(taskId)
  }, [taskId, refreshKey])
  const canShare = !!task && task.date >= today && !isReadOnly(task, user?.id ?? '') && !repository.isDefaultTaskId(task.id)
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [sent, setSent] = useState<Set<string>>(new Set())
  const [email, setEmail] = useState('')
  const [results, setResults] = useState<ProfileSearchResult[]>([])
  const [flash, setFlash] = useState<Flash>(null)
  const [searching, setSearching] = useState(false)
  const [sendingId, setSendingId] = useState<string | null>(null)
  // Friends quick-pick (Phase 2): local mirror, derived during render and
  // re-read whenever sync/realtime bumps the key, so a just-accepted friend
  // shows up without leaving the screen.
  const friendsKey = useFriendsStore((s) => s.key)
  const friends = useMemo(() => {
    void friendsKey // cache-busting: re-derive after sync/realtime mutates the DB
    return user ? getFriendships(user.id) : []
  }, [user, friendsKey])

  // Load the local task + people to exclude (collaborators, pending requests).
  useEffect(() => {
    let cancelled = false
    async function init(): Promise<void> {
      const exclusions = online && canShare ? await getTaskShareExclusions(taskId).catch(() => null) : null
      if (cancelled) return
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
  }, [taskId, user, online, canShare])

  useFocusEffect(
    useCallback(() => {
      setFlash(null)
    }, []),
  )

  const canSearch = online && canShare && email.trim().length > 0 && !searching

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
    if (!user || !task || !canShare || !online || sendingId) return
    setSendingId(profile.id)
    setFlash(null)
    try {
      const syncResult = await ensureTaskSynced(task.id)
      if (!syncResult.ok) {
        setFlash({ kind: 'error', text: syncResult.error ?? 'Could not sync the task. Try again.' })
        return
      }

      await sendCollabRequest({
        fromUid: user.id,
        toUid: profile.id,
        toEmail: profile.email ?? '',
        taskId: task.id,
      })
      setSent((prev) => new Set(prev).add(profile.id))
      setFlash({ kind: 'info', text: `Request sent to ${profile.name ?? profile.email ?? 'user'}.` })
    } catch (err) {
      if (isRequestAlreadySent(err)) {
        // Postgres 23505 — unique (from_uid, to_uid, task_id) already exists.
        setSent((prev) => new Set(prev).add(profile.id))
        setFlash({ kind: 'info', text: 'Request already sent' })
      } else if (isForeignKeyViolation(err)) {
        setFlash({ kind: 'error', text: 'The task is not on the server. Check your connection and try again.' })
      } else {
        setFlash({ kind: 'error', text: 'Could not send the request. Try again.' })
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

        <Text style={styles.context}>
          {!canShare ? 'Only your current and future tasks can be shared.'
            : !online ? 'Connect to the internet to send a share request.'
            : 'Send an in-app request to a friend or find an account by email. They can view the task after accepting in Inbox.'}
        </Text>

        {(() => {
          // Friends first — one tap, no email typing. Friends already on the
          // task (or with a pending request) are in `excluded`, so skip them.
          const friendRows = canShare ? friends.filter((f) => !excluded.has(f.friend_uid)) : []
          if (friendRows.length === 0) return null
          return (
            <>
              <Text style={styles.sectionLabel}>FRIENDS</Text>
              <View style={styles.list}>
                {friendRows.map((f) => (
                  <ShareRow
                    key={`friend-${f.id}`}
                    profile={{ id: f.friend_uid, name: f.friend_name, email: f.friend_email }}
                    isSent={sent.has(f.friend_uid)}
                    sending={sendingId === f.friend_uid}
                    disabled={!online || !canShare || !!sendingId}
                    onSend={onSend}
                  />
                ))}
              </View>
            </>
          )
        })()}

        <View style={styles.searchRow}>
          <TextInput
            style={styles.input}
            placeholder="Find by email address"
            value={email}
            onChangeText={setEmail}
            editable={online && canShare}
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
          {canShare && results.map((profile) => (
            <ShareRow
              key={profile.id}
              profile={profile}
              isSent={sent.has(profile.id)}
              sending={sendingId === profile.id}
              disabled={!online || !canShare || !!sendingId}
              onSend={onSend}
            />
          ))}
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
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: colors.inkSoft,
  },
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
