import { useCallback, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { getIncomingCollabRequests, updateCollabRequestStatus, upsertCollabRequest } from '../db/database'
import type { CollabRequestRow } from '../db/types'
import { useAuthStore } from '../store/authStore'
import { useCollabStore } from '../store/collabStore'
import { useFriendsStore } from '../store/friendsStore'
import { acceptCollabRequest, fetchAllIncomingRequests, fetchSenderNames, rejectCollabRequest } from '../lib/collab'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import { formatDateLabel, todayKey } from '../utils/date'

export default function InboxScreen() {
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const user = useAuthStore((s) => s.user)
  const refreshPendingCount = useCollabStore((s) => s.refreshPendingCount)
  const friendPending = useFriendsStore((s) => s.pendingCount)
  const [requests, setRequests] = useState<CollabRequestRow[]>([])
  const [senderNames, setSenderNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [actingId, setActingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (background: boolean) => {
    if (!user) { setRequests([]); setLoading(false); return }
    if (!background) setLoading(true)
    setError(null)
    try {
      setRequests(getIncomingCollabRequests(user.id, 'pending'))
      refreshPendingCount()
      // Fetch ALL statuses (not just pending) so the local mirror converges to
      // server truth: anything resolved remotely (accepted on another device,
      // rejected while this one was offline) stops showing as pending instead
      // of being re-upserted as pending forever.
      const remote = await fetchAllIncomingRequests(user.id)
      const names = await fetchSenderNames(remote.map((r) => r.from_uid)).catch(() => ({}))
      if (useAuthStore.getState().user?.id !== user.id) return
      setSenderNames((prev) => ({ ...prev, ...names }))
      for (const r of remote) {
        upsertCollabRequest({ id: r.id, from_uid: r.from_uid, to_uid: r.to_uid, to_email: r.to_email, task_id: r.task_id, task_title: r.task_title ?? '', task_date: r.task_date, status: r.status as CollabRequestRow['status'], created_at: r.created_at })
      }
      setRequests(getIncomingCollabRequests(user.id, 'pending'))
      refreshPendingCount()
    } catch (err) {
      console.warn('[Inbox] load failed:', err)
      setError('Could not load requests. Showing saved items.')
    }
    finally { setLoading(false); setRefreshing(false) }
  }, [user, refreshPendingCount])

  useFocusEffect(useCallback(() => { void load(false) }, [load]))
  const onRefresh = useCallback(() => { setRefreshing(true); void load(true) }, [load])

  const act = useCallback(async (id: string, kind: 'accepted' | 'rejected') => {
    if (actingId) return
    setActingId(id); setError(null)
    try {
      if (kind === 'accepted') await acceptCollabRequest(id)
      else await rejectCollabRequest(id)
      if (useAuthStore.getState().user?.id !== user?.id) return
      updateCollabRequestStatus(id, kind)
      setRequests((prev) => prev.filter((r) => r.id !== id))
      refreshPendingCount()
    } catch (err) {
      // Keep diagnostics in the log and show a short, actionable message.
      console.warn(`[Inbox] ${kind} failed for ${id}:`, err)
      setError(kind === 'accepted' ? 'Could not accept this invitation. Please try again.' : 'Could not decline this invitation. Please try again.')
    }
    finally { setActingId(null) }
  }, [actingId, refreshPendingCount, user])

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerTitles}>
          <Text style={styles.headerTitle} accessibilityRole="header">Inbox</Text>
          <Text style={styles.headerSub}>Shared plans, all in one place.</Text>
        </View>
        <Pressable
          style={styles.friendsBtn}
          onPress={() => navigation.navigate('Friends')}
          accessibilityRole="button"
          accessibilityLabel={
            friendPending > 0 ? `Friends, ${friendPending} pending friend requests` : 'Friends'
          }
        >
          <Ionicons name="people-outline" size={18} color={colors.brandStrong} />
          <Text style={styles.friendsLabel}>Friends</Text>
          {friendPending > 0 ? (
            <View style={styles.friendsBadge}>
              <Text style={styles.friendsBadgeText}>
                {friendPending > 99 ? '99+' : String(friendPending)}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>
      {loading ? (
        <View style={styles.center}><ActivityIndicator size="large" color={colors.brandStrong} /><Text style={styles.loadingText}>Loading your inbox…</Text></View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
          {error ? <View style={styles.errorBanner} accessibilityRole="alert"><Ionicons name="information-circle-outline" size={19} color="#B91C1C" /><Text style={styles.error}>{error}</Text></View> : null}
          {requests.length === 0 ? (
            <View style={styles.empty}>
              <View style={[styles.emptyIcon, error && styles.emptyIconMuted]}>
                <Ionicons name={error ? 'cloud-offline-outline' : 'mail-open-outline'} size={32} color={error ? colors.inkSoft : colors.brandStrong} />
              </View>
              <Text style={styles.emptyTitle}>{error ? 'Let’s try that again' : 'You’re all caught up'}</Text>
              <Text style={styles.emptyText}>{error ? 'Pull down to refresh your invitations.' : 'New task invitations will appear here.\nA little teamwork goes a long way.'}</Text>
            </View>
          ) : (
            <View style={styles.list}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle} accessibilityRole="header">Task invitations</Text>
                <View style={styles.countPill}><Text style={styles.countText}>{requests.length}</Text></View>
              </View>
              {requests.map((req) => (
                <RequestCard key={req.id} req={req} sender={senderNames[req.from_uid] ?? 'Someone'} acting={actingId === req.id} disabled={actingId !== null} onAccept={() => act(req.id, 'accepted')} onReject={() => act(req.id, 'rejected')} />
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  )
}

function requestTimestamp(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const day = todayKey(date) === todayKey() ? 'Today' : date.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  })
  return `${day} · ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
}

function RequestCard({ req, sender, acting, disabled, onAccept, onReject }: {
  req: CollabRequestRow
  sender: string
  acting: boolean
  disabled: boolean
  onAccept: () => void
  onReject: () => void
}) {
  const timestamp = requestTimestamp(req.created_at)
  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <View style={styles.avatar}><Text style={styles.avatarText}>{(sender.trim().charAt(0) || 'S').toUpperCase()}</Text></View>
        <View style={styles.cardBody}>
          <Text style={styles.sender} numberOfLines={1}>{sender}</Text>
          <Text style={styles.cardText}>Shared a task with you</Text>
          {timestamp ? <Text style={styles.timestamp}>{timestamp}</Text> : null}
        </View>
      </View>
      <View style={styles.taskPreview}>
        <View style={styles.taskIcon}><Ionicons name="document-text-outline" size={19} color={colors.brandStrong} /></View>
        <View style={styles.cardBody}>
          <Text style={styles.taskTitle} numberOfLines={3}>{req.task_title || 'Untitled task'}</Text>
          {req.task_date ? (
            <View style={styles.dateLine}><Ionicons name="calendar-outline" size={13} color={colors.inkSoft} /><Text style={styles.meta}>{formatDateLabel(req.task_date)}</Text></View>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        <Pressable style={({ pressed }) => [styles.rejectBtn, disabled && styles.btnDisabled, pressed && styles.pressed]} onPress={onReject} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, busy: acting }} accessibilityLabel={`Decline share of ${req.task_title || 'task'}`}>
          <Text style={styles.rejectText}>Decline</Text>
        </Pressable>
        <Pressable style={({ pressed }) => [styles.acceptBtn, disabled && styles.btnDisabled, pressed && styles.pressed]} onPress={onAccept} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, busy: acting }} accessibilityLabel={`Accept share of ${req.task_title || 'task'}`}>
          {acting ? <ActivityIndicator size="small" color={colors.surface} /> : <Ionicons name="checkmark" size={17} color={colors.surface} />}
          <Text style={styles.acceptText}>{acting ? 'Working…' : 'Accept'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.xl },
  headerTitles: { flex: 1, gap: 4 },
  headerTitle: { fontSize: 30, fontWeight: '800', letterSpacing: -0.8, color: colors.ink },
  headerSub: { fontSize: 14, lineHeight: 20, color: colors.inkSoft },
  friendsBtn: { minHeight: 44, flexDirection: 'row', gap: 6, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  friendsLabel: { fontSize: 12, fontWeight: '600', color: '#166534' },
  friendsBadge: { minWidth: 20, minHeight: 20, borderRadius: 10, backgroundColor: '#15803D', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  friendsBadgeText: { fontSize: 10, fontWeight: '700', color: colors.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  loadingText: { fontSize: 13, color: colors.inkSoft },
  content: { flexGrow: 1, paddingHorizontal: spacing.xl, paddingTop: spacing.xs, paddingBottom: spacing.xxl, gap: spacing.lg },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
  error: { flex: 1, fontSize: 13, lineHeight: 19, color: '#B91C1C' },
  empty: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, paddingVertical: 56, paddingHorizontal: spacing.xl, marginTop: spacing.lg },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.brandSoft, marginBottom: spacing.sm },
  emptyIconMuted: { backgroundColor: colors.app },
  emptyTitle: { fontSize: 21, fontWeight: '700', letterSpacing: -0.4, color: colors.ink },
  emptyText: { textAlign: 'center', fontSize: 14, lineHeight: 22, color: colors.inkSoft },
  list: { gap: spacing.md },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.inkSoft },
  countPill: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.surface },
  countText: { fontSize: 11, fontWeight: '700', color: colors.inkSoft },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, gap: spacing.lg },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 17, fontWeight: '700', color: '#166534' },
  cardBody: { flex: 1, minWidth: 0, gap: 4 },
  sender: { fontSize: 15, fontWeight: '700', color: colors.ink },
  cardText: { fontSize: 13, color: colors.inkSoft },
  timestamp: { fontSize: 11, color: colors.inkSoft },
  taskPreview: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: 12, backgroundColor: '#F6F8F5' },
  taskIcon: { paddingTop: 2 },
  taskTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: colors.ink },
  dateLine: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  meta: { fontSize: 12, lineHeight: 18, color: colors.inkSoft, flexShrink: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  acceptBtn: { flex: 1, flexDirection: 'row', gap: 6, minHeight: 44, paddingVertical: spacing.sm, borderRadius: 12, backgroundColor: '#15803D', alignItems: 'center', justifyContent: 'center' },
  acceptText: { fontSize: 14, fontWeight: '600', color: colors.surface },
  rejectBtn: { flex: 1, minHeight: 44, paddingVertical: spacing.sm, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  rejectText: { fontSize: 14, fontWeight: '600', color: colors.inkSoft },
  btnDisabled: { opacity: 0.6 },
  pressed: { opacity: 0.75 },
})
