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
import { formatDateLabel } from '../utils/date'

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
      // Surface the real reason (server error or "update not applied") so a
      // failing accept/reject is diagnosable instead of a generic dead button.
      console.warn(`[Inbox] ${kind} failed for ${id}:`, err)
      const label = kind === 'accepted' ? 'Accept' : 'Reject'
      const msg = err instanceof Error ? err.message : String(err)
      setError(`${label} failed — ${msg.slice(0, 140)}`)
    }
    finally { setActingId(null) }
  }, [actingId, refreshPendingCount, user])

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.md }]}>
      <View style={styles.header}>
        <View style={styles.headerTitles}>
          <Text style={styles.headerTitle}>Inbox</Text>
          <Text style={styles.headerSub}>{requests.length === 0 ? 'No pending requests' : `${requests.length} pending`}</Text>
        </View>
        <Pressable
          style={styles.friendsBtn}
          onPress={() => navigation.navigate('Friends')}
          accessibilityRole="button"
          accessibilityLabel={
            friendPending > 0 ? `Friends, ${friendPending} pending friend requests` : 'Friends'
          }
        >
          <Ionicons name="person-add-outline" size={20} color={colors.brandStrong} />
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
        <View style={styles.center}><ActivityIndicator size="large" color={colors.brandStrong} /></View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {requests.length === 0 ? (
            <View style={styles.empty}>
              <Ionicons name="mail-open-outline" size={40} color={colors.muted} />
              <Text style={styles.emptyTitle}>You are all caught up</Text>
              <Text style={styles.emptyText}>Shared-task requests appear here.</Text>
            </View>
          ) : (
            <View style={styles.list}>
              {requests.map((req) => (
                <RequestCard key={req.id} req={req} sender={senderNames[req.from_uid] ?? 'Someone'} acting={actingId === req.id} onAccept={() => act(req.id, 'accepted')} onReject={() => act(req.id, 'rejected')} />
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  )
}

function RequestCard({ req, sender, acting, onAccept, onReject }: { req: CollabRequestRow; sender: string; acting: boolean; onAccept: () => void; onReject: () => void }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <View style={styles.avatar}><Text style={styles.avatarText}>{(sender.trim().charAt(0) || 'S').toUpperCase()}</Text></View>
        <View style={styles.cardBody}>
          <Text style={styles.cardText} numberOfLines={3}>
            <Text style={styles.sender}>{sender}</Text>
            {' wants to share '}
            <Text style={styles.taskTitle}>{req.task_title || 'a task'}</Text>
            {' with you'}
          </Text>
          {req.task_date ? <Text style={styles.meta}>{formatDateLabel(req.task_date)}</Text> : null}
        </View>
      </View>
      <View style={styles.actions}>
        <Pressable style={[styles.acceptBtn, acting && styles.btnDisabled]} onPress={onAccept} disabled={acting} accessibilityRole="button" accessibilityLabel={`Accept share of ${req.task_title || 'task'}`}>
          <Text style={styles.acceptText}>{acting ? 'Working...' : 'Accept'}</Text>
        </Pressable>
        <Pressable style={[styles.rejectBtn, acting && styles.btnDisabled]} onPress={onReject} disabled={acting} accessibilityRole="button" accessibilityLabel={`Reject share of ${req.task_title || 'task'}`}>
          <Text style={styles.rejectText}>Reject</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  header: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  headerTitles: { flex: 1 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: colors.ink },
  headerSub: { marginTop: 2, fontSize: 12, fontWeight: '600', color: colors.inkSoft },
  friendsBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  friendsBadge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  friendsBadgeText: { fontSize: 10, fontWeight: '800', color: colors.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: spacing.lg, paddingBottom: 120, gap: spacing.md },
  error: { fontSize: 13, fontWeight: '600', color: colors.danger },
  empty: { alignItems: 'center', gap: spacing.sm, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.surface, paddingVertical: 48, paddingHorizontal: spacing.lg },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  emptyText: { textAlign: 'center', fontSize: 13, color: colors.inkSoft },
  list: { gap: spacing.md },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: spacing.md },
  cardTop: { flexDirection: 'row', gap: spacing.md },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 15, fontWeight: '800', color: colors.brandStrong },
  cardBody: { flex: 1, minWidth: 0, gap: 4 },
  cardText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  sender: { fontWeight: '800' },
  taskTitle: { fontWeight: '700', color: colors.brandStrong },
  meta: { fontSize: 12, fontWeight: '600', color: colors.inkSoft },
  actions: { flexDirection: 'row', gap: spacing.sm },
  acceptBtn: { flex: 1, height: 44, borderRadius: radius.md, backgroundColor: colors.brandStrong, alignItems: 'center', justifyContent: 'center' },
  acceptText: { fontSize: 14, fontWeight: '800', color: colors.surface },
  rejectBtn: { flex: 1, height: 44, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  rejectText: { fontSize: 14, fontWeight: '800', color: colors.inkSoft },
  btnDisabled: { opacity: 0.6 },
})
