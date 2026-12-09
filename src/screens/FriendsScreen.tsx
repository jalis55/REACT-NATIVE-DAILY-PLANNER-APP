import { Alert } from '../utils/alert'
import { useCallback, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAuthStore } from '../store/authStore'
import { useFriendsStore } from '../store/friendsStore'
import {
  getFriendships,
  getIncomingFriendRequests,
  getOutgoingFriendRequests,
  upsertFriendship,
  removeFriendship,
} from '../db/database'
import type { FriendshipRow } from '../db/types'
import {
  acceptFriendRequest,
  removeFriendshipRemote,
  sendFriendRequest,
} from '../lib/friends'
import { searchProfileByEmail, type ProfileSearchResult } from '../lib/collab'
import { syncAll } from '../services/syncService'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'

type Flash = { kind: 'error' | 'info'; text: string } | null
type Relation = 'none' | 'friends' | 'sent' | 'incoming'

export default function FriendsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const insets = useSafeAreaInsets()
  const user = useAuthStore((s) => s.user)
  // Bumped by sync/realtime whenever friendships change locally.
  const friendsKey = useFriendsStore((s) => s.key)
  const pendingCount = useFriendsStore((s) => s.pendingCount)

  const [segment, setSegment] = useState<'friends' | 'requests'>('friends')
  const [email, setEmail] = useState('')
  const [results, setResults] = useState<ProfileSearchResult[] | null>(null)
  const [flash, setFlash] = useState<Flash>(null)
  const [searching, setSearching] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  // The local mirror, derived during render: every mutation path (send /
  // accept / remove, sync pull, realtime event) goes through
  // friendsStore.refresh() which bumps the key — so re-deriving here is
  // enough, no effect needed. SQLite reads this small are effectively free.
  const { friends, incoming, outgoing } = useMemo(() => {
    void friendsKey // cache-busting: re-derive after sync/realtime mutates the DB
    if (!user) {
      return { friends: [], incoming: [], outgoing: [] } as const
    }
    return {
      friends: getFriendships(user.id),
      incoming: getIncomingFriendRequests(user.id),
      outgoing: getOutgoingFriendRequests(user.id),
    }
  }, [user, friendsKey])

  // Focus: pull server truth (fills names, prunes rows resolved elsewhere) —
  // local data is already visible above. Same pattern as InboxScreen.
  useFocusEffect(
    useCallback(() => {
      void syncAll()
    }, []),
  )

  const relationOf = (uid: string): Relation => {
    if (friends.some((f) => f.friend_uid === uid)) return 'friends'
    if (outgoing.some((f) => f.friend_uid === uid)) return 'sent'
    if (incoming.some((f) => f.friend_uid === uid)) return 'incoming'
    return 'none'
  }

  const displayName = (row: FriendshipRow) => row.friend_name || row.friend_email || 'Someone'
  const initialsOf = (row: FriendshipRow) => {
    const source = (row.friend_name ?? row.friend_email ?? '?').trim()
    return (source.slice(0, 2) || '?').toUpperCase()
  }

  const canSearch = email.trim().length > 0 && !searching

  const onSearch = async () => {
    if (!canSearch) return
    setSearching(true)
    setFlash(null)
    try {
      const found = await searchProfileByEmail(email)
      const visible = found.filter((p) => p.id !== user?.id)
      setResults(visible)
      if (visible.length === 0) {
        setFlash({ kind: 'info', text: 'No account matches that email.' })
      }
    } catch {
      setFlash({ kind: 'error', text: 'Search failed. Check your connection and try again.' })
    } finally {
      setSearching(false)
    }
  }

  const onAdd = async (profile: ProfileSearchResult) => {
    if (!user || busyId) return
    setBusyId(profile.id)
    setFlash(null)
    try {
      const { outcome, row } = await sendFriendRequest(user.id, profile.id)
      if (useAuthStore.getState().user?.id !== user.id) return
      if (row) {
        // Mirror immediately — no waiting for the next pull.
        upsertFriendship({
          id: row.id,
          from_uid: row.from_uid,
          to_uid: row.to_uid,
          status: row.status === 'accepted' ? 'accepted' : 'pending',
          created_at: row.created_at,
          friend_uid: profile.id,
          friend_name: profile.name,
          friend_email: profile.email,
        })
        useFriendsStore.getState().refresh()
      } else {
        void syncAll() // concurrent duplicate — let the pull reconcile
      }
      const who = profile.name ?? profile.email ?? 'them'
      setFlash({
        kind: 'info',
        text:
          outcome === 'accepted'
            ? `You are now friends with ${who}.`
            : outcome === 'friends'
              ? 'You are already friends.'
              : `Request sent to ${who}.`,
      })
    } catch (err) {
      console.warn('[Friends] add failed:', err)
      setFlash({ kind: 'error', text: 'Could not send the request. Try again.' })
    } finally {
      setBusyId(null)
    }
  }

  const onAccept = async (row: FriendshipRow) => {
    if (busyId) return
    setBusyId(row.id)
    setFlash(null)
    try {
      const updated = await acceptFriendRequest(row.id)
      if (useAuthStore.getState().user?.id !== user?.id) return
      upsertFriendship({ ...row, status: 'accepted', created_at: updated.created_at })
      useFriendsStore.getState().refresh()
      setFlash({ kind: 'info', text: `You are now friends with ${displayName(row)}.` })
    } catch (err) {
      console.warn('[Friends] accept failed:', err)
      const msg = err instanceof Error ? err.message : String(err)
      setFlash({ kind: 'error', text: `Accept failed — ${msg.slice(0, 140)}` })
    } finally {
      setBusyId(null)
    }
  }

  /** Reject (incoming), cancel (outgoing), unfriend (accepted). */
  const onRemove = async (row: FriendshipRow) => {
    if (busyId) return
    setBusyId(row.id)
    setFlash(null)
    try {
      await removeFriendshipRemote(row.id)
      if (useAuthStore.getState().user?.id !== user?.id) return
      removeFriendship(row.id)
      useFriendsStore.getState().refresh()
    } catch (err) {
      console.warn('[Friends] remove failed:', err)
      setFlash({ kind: 'error', text: 'Could not update the request. Try again.' })
    } finally {
      setBusyId(null)
    }
  }

  const confirmUnfriend = (row: FriendshipRow) => {
    Alert.alert(
      'Remove friend?',
      `You and ${displayName(row)} will no longer be friends. You can add each other again later.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => void onRemove(row) },
      ],
    )
  }

  const requestCount = incoming.length + outgoing.length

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
        <View style={styles.headerTitles}>
          <Text style={styles.headerTitle}>Friends</Text>
          <Text style={styles.headerSub}>
            {friends.length} friend{friends.length === 1 ? '' : 's'}
            {pendingCount > 0
              ? ` · ${pendingCount} request${pendingCount === 1 ? '' : 's'} waiting`
              : ''}
          </Text>
        </View>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {flash ? (
          <Text style={[styles.flash, flash.kind === 'error' ? styles.flashError : styles.flashInfo]}>
            {flash.text}
          </Text>
        ) : null}

        {/* Find a friend by email — same exact-match search as task sharing. */}
        <View style={styles.searchRow}>
          <TextInput
            style={styles.input}
            placeholder="Find a friend by email"
            value={email}
            onChangeText={setEmail}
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

        {results?.map((profile) => {
          const relation = relationOf(profile.id)
          const incomingRow = incoming.find((f) => f.friend_uid === profile.id)
          const initials = (profile.name ?? profile.email ?? '?').trim().slice(0, 2).toUpperCase()
          const label =
            relation === 'friends'
              ? 'Friends ✓'
              : relation === 'sent'
                ? 'Requested'
                : relation === 'incoming'
                  ? 'Accept'
                  : 'Add friend'
          const disabled = relation === 'friends' || relation === 'sent' || busyId !== null
          const onPress =
            relation === 'incoming' && incomingRow
              ? () => void onAccept(incomingRow)
              : () => void onAdd(profile)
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
                style={[styles.actionBtn, disabled && styles.actionBtnDone]}
                onPress={onPress}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={`${label}: ${profile.name ?? profile.email ?? 'user'}`}
              >
                <Text style={[styles.actionText, disabled && styles.actionTextDone]}>
                  {busyId === profile.id ? 'Working…' : label}
                </Text>
              </Pressable>
            </View>
          )
        })}

        <View style={styles.segment}>
          <Pressable
            style={[styles.segmentBtn, segment === 'friends' && styles.segmentBtnOn]}
            onPress={() => setSegment('friends')}
            accessibilityRole="tab"
            accessibilityState={{ selected: segment === 'friends' }}
          >
            <Text style={[styles.segmentText, segment === 'friends' && styles.segmentTextOn]}>
              Friends ({friends.length})
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segmentBtn, segment === 'requests' && styles.segmentBtnOn]}
            onPress={() => setSegment('requests')}
            accessibilityRole="tab"
            accessibilityState={{ selected: segment === 'requests' }}
          >
            <Text style={[styles.segmentText, segment === 'requests' && styles.segmentTextOn]}>
              Requests ({requestCount})
            </Text>
          </Pressable>
        </View>

        {segment === 'friends' ? (
          friends.length === 0 ? (
            <View style={styles.empty}>
              <Ionicons name="person-outline" size={40} color={colors.muted} />
              <Text style={styles.emptyTitle}>No friends yet</Text>
              <Text style={styles.emptyText}>Find people by email above — or accept a request.</Text>
            </View>
          ) : (
            <View style={styles.list}>
              {friends.map((row) => (
                <View key={row.id} style={styles.row}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{initialsOf(row)}</Text>
                  </View>
                  <View style={styles.rowBody}>
                    <Text numberOfLines={1} style={styles.rowName}>
                      {displayName(row)}
                    </Text>
                    <Text numberOfLines={1} style={styles.rowEmail}>
                      {row.friend_email || 'Friend'}
                    </Text>
                  </View>
                  <Pressable
                    style={styles.removeBtn}
                    onPress={() => confirmUnfriend(row)}
                    disabled={busyId !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${displayName(row)} from friends`}
                  >
                    <Text style={styles.removeText}>Remove</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )
        ) : requestCount === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="person-add-outline" size={40} color={colors.muted} />
            <Text style={styles.emptyTitle}>No pending requests</Text>
            <Text style={styles.emptyText}>Friend requests show up here.</Text>
          </View>
        ) : (
          <View style={styles.list}>
            {incoming.length > 0 ? <Text style={styles.sectionLabel}>WANTS TO BE FRIENDS</Text> : null}
            {incoming.map((row) => (
              <View key={row.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{initialsOf(row)}</Text>
                  </View>
                  <View style={styles.cardBody}>
                    <Text style={styles.cardText}>
                      <Text style={styles.strong}>{displayName(row)}</Text> wants to be friends
                    </Text>
                    {row.friend_name && row.friend_email ? (
                      <Text style={styles.meta}>{row.friend_email}</Text>
                    ) : null}
                  </View>
                </View>
                <View style={styles.actions}>
                  <Pressable
                    style={[styles.acceptBtn, busyId !== null && styles.btnDisabled]}
                    onPress={() => void onAccept(row)}
                    disabled={busyId !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Accept friend request from ${displayName(row)}`}
                  >
                    <Text style={styles.acceptText}>
                      {busyId === row.id ? 'Working…' : 'Accept'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.rejectBtn, busyId !== null && styles.btnDisabled]}
                    onPress={() => void onRemove(row)}
                    disabled={busyId !== null}
                    accessibilityRole="button"
                    accessibilityLabel={`Reject friend request from ${displayName(row)}`}
                  >
                    <Text style={styles.rejectText}>Reject</Text>
                  </Pressable>
                </View>
              </View>
            ))}

            {outgoing.length > 0 ? <Text style={styles.sectionLabel}>SENT</Text> : null}
            {outgoing.map((row) => (
              <View key={row.id} style={styles.row}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{initialsOf(row)}</Text>
                </View>
                <View style={styles.rowBody}>
                  <Text numberOfLines={1} style={styles.rowName}>
                    {displayName(row)}
                  </Text>
                  <Text numberOfLines={1} style={styles.rowEmail}>
                    Request sent — awaiting response
                  </Text>
                </View>
                <Pressable
                  style={styles.removeBtn}
                  onPress={() => void onRemove(row)}
                  disabled={busyId !== null}
                  accessibilityRole="button"
                  accessibilityLabel={`Cancel friend request to ${displayName(row)}`}
                >
                  <Text style={styles.removeText}>
                    {busyId === row.id ? 'Working…' : 'Cancel'}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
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
  headerTitles: { flex: 1, alignItems: 'center' },
  headerTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  headerSub: { marginTop: 2, fontSize: 12, fontWeight: '600', color: colors.inkSoft },
  content: { padding: spacing.lg, paddingBottom: 60, gap: spacing.md },
  flash: { fontSize: 13, fontWeight: '600' },
  flashError: { color: colors.danger },
  flashInfo: { color: colors.brandStrong },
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
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnOn: { backgroundColor: colors.brandStrong },
  segmentText: { fontSize: 13, fontWeight: '700', color: colors.inkSoft },
  segmentTextOn: { color: colors.surface },
  sectionLabel: {
    marginTop: spacing.xs,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
    color: colors.inkSoft,
  },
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
  avatarText: { fontSize: 13, fontWeight: '800', color: colors.brandStrong },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  rowEmail: { fontSize: 12, fontWeight: '500', color: colors.inkSoft },
  actionBtn: {
    paddingHorizontal: spacing.md,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.brandStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnDone: { backgroundColor: colors.brandSoft },
  actionText: { fontSize: 12, fontWeight: '700', color: colors.surface },
  actionTextDone: { color: colors.brandStrong },
  removeBtn: {
    paddingHorizontal: spacing.md,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeText: { fontSize: 12, fontWeight: '700', color: colors.inkSoft },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    gap: spacing.md,
  },
  cardTop: { flexDirection: 'row', gap: spacing.md },
  cardBody: { flex: 1, minWidth: 0, gap: 4 },
  cardText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  strong: { fontWeight: '800' },
  meta: { fontSize: 12, fontWeight: '600', color: colors.inkSoft },
  actions: { flexDirection: 'row', gap: spacing.sm },
  acceptBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.brandStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptText: { fontSize: 14, fontWeight: '800', color: colors.surface },
  rejectBtn: {
    flex: 1,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectText: { fontSize: 14, fontWeight: '800', color: colors.inkSoft },
  btnDisabled: { opacity: 0.6 },
  empty: {
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingVertical: 48,
    paddingHorizontal: spacing.lg,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  emptyText: { textAlign: 'center', fontSize: 13, color: colors.inkSoft },
})
