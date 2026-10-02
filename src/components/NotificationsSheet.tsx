import { useState } from 'react'
import type { ComponentProps } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { colors, radius, spacing } from '../theme'

type IconName = ComponentProps<typeof Ionicons>['name']

type Notification = {
  id: string
  icon: IconName
  title: string
  body: string
  time: string
  unread: boolean
}

// Dummy data — swap for real notifications once the backend is wired up.
const DUMMY_NOTIFICATIONS: Notification[] = [
  {
    id: '1',
    icon: 'sunny-outline',
    title: 'Good morning!',
    body: 'You have 4 tasks planned for today.',
    time: '8:00 AM',
    unread: true,
  },
  {
    id: '2',
    icon: 'alarm-outline',
    title: 'Task starting soon',
    body: '"Team standup" begins in 15 minutes.',
    time: '9:45 AM',
    unread: true,
  },
  {
    id: '3',
    icon: 'checkmark-circle-outline',
    title: 'Task completed',
    body: 'Nice work finishing "Review pull requests".',
    time: '11:20 AM',
    unread: false,
  },
  {
    id: '4',
    icon: 'flame-outline',
    title: 'Streak going strong',
    body: "You're on a 6-day planning streak. Keep it up!",
    time: 'Yesterday',
    unread: false,
  },
  {
    id: '5',
    icon: 'cloud-done-outline',
    title: 'Everything synced',
    body: 'Your tasks are safely backed up.',
    time: 'Yesterday',
    unread: false,
  },
]

type Props = {
  visible: boolean
  onClose: () => void
}

export default function NotificationsSheet({ visible, onClose }: Props) {
  const [items, setItems] = useState(DUMMY_NOTIFICATIONS)
  const unreadCount = items.filter((n) => n.unread).length

  const markRead = (id: string) =>
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, unread: false } : n)))

  const markAllRead = () => setItems((prev) => prev.map((n) => ({ ...n, unread: false })))

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.handle} />

          <View style={styles.head}>
            <View style={styles.headLeft}>
              <Text style={styles.heading}>Notifications</Text>
              {unreadCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unreadCount}</Text>
                </View>
              )}
            </View>

            {unreadCount > 0 && (
              <Pressable onPress={markAllRead} accessibilityRole="button">
                <Text style={styles.markAll}>Mark all read</Text>
              </Pressable>
            )}
          </View>

          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {items.map((n) => (
              <Pressable
                key={n.id}
                style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}
                onPress={() => markRead(n.id)}
              >
                <View style={[styles.iconBubble, n.unread && styles.iconBubbleUnread]}>
                  <Ionicons
                    name={n.icon}
                    size={18}
                    color={n.unread ? colors.brandStrong : colors.inkSoft}
                  />
                </View>

                <View style={styles.itemBody}>
                  <Text style={styles.itemTitle}>{n.title}</Text>
                  <Text style={styles.itemText}>{n.body}</Text>
                  <Text style={styles.itemTime}>{n.time}</Text>
                </View>

                {n.unread && <View style={styles.dot} />}
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(16,25,15,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    maxHeight: '80%',
  },
  handle: {
    alignSelf: 'center',
    width: 48,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.line,
    marginBottom: spacing.md,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  headLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heading: { fontSize: 18, fontWeight: '800', color: colors.ink },
  badge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
  markAll: { fontSize: 13, fontWeight: '700', color: colors.brandStrong },
  list: { marginHorizontal: -spacing.xs },
  listContent: { gap: spacing.sm, paddingBottom: spacing.sm },
  item: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.app,
  },
  itemPressed: { opacity: 0.7 },
  iconBubble: {
    width: 38,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBubbleUnread: { backgroundColor: colors.brandSoft },
  itemBody: { flex: 1, minWidth: 0, gap: 2 },
  itemTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  itemText: { fontSize: 13, color: colors.inkSoft },
  itemTime: { fontSize: 11, fontWeight: '600', color: colors.muted, marginTop: 2 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.brand,
    marginTop: 6,
  },
})
