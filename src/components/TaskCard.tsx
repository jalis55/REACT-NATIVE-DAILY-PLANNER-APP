import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { badgePalette, colors, radius, spacing } from '../theme'
import { splitTimeLabel } from '../utils/date'
import type { Task } from '../types'

type Props = {
  task: Task
  index: number
  editable: boolean
  onToggle: () => void
  onEdit: () => void
  onDelete: () => void
  onShare: () => void
  /** Open the TaskDetail screen for this task (Phase 3). */
  onOpen: () => void
}

export default function TaskCard({
  task,
  index,
  editable,
  onToggle,
  onEdit,
  onDelete,
  onShare,
  onOpen,
}: Props) {
  const label = splitTimeLabel(task.time)
  const tone = badgePalette[index % badgePalette.length]

  return (
    <Pressable
      style={styles.card}
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Open ${task.title || 'task'} details`}
    >
      {label ? (
        <View style={[styles.badge, { backgroundColor: tone.bg }]}>
          <Text style={[styles.badgeTime, { color: tone.fg }]}>{label.time}</Text>
          <Text style={[styles.badgePeriod, { color: tone.fg }]}>{label.period}</Text>
        </View>
      ) : (
        <View style={[styles.badge, styles.badgeEmpty]}>
          <Ionicons name="time-outline" size={20} color={colors.muted} />
        </View>
      )}

      <View style={styles.body}>
        <Text
          numberOfLines={1}
          style={[styles.title, task.isCompleted && styles.titleDone]}
        >
          {task.title || 'Untitled task'}
        </Text>

        <View style={styles.actions}>
          {editable && (
            <Pressable
              onPress={onEdit}
              style={styles.iconBtn}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${task.title}`}
            >
              <Ionicons name="pencil" size={15} color={colors.muted} />
            </Pressable>
          )}
          {editable && (
            <Pressable
              onPress={onDelete}
              style={styles.iconBtn}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${task.title}`}
            >
              <Ionicons name="trash-outline" size={15} color={colors.muted} />
            </Pressable>
          )}
          <Pressable
            onPress={onShare}
            style={styles.iconBtn}
            accessibilityRole="button"
            accessibilityLabel={`Share ${task.title}`}
          >
            <Ionicons name="people-outline" size={15} color={colors.muted} />
          </Pressable>
        </View>
      </View>

      <Pressable
        onPress={onToggle}
        disabled={!editable}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: task.isCompleted }}
        style={[styles.check, task.isCompleted ? styles.checkOn : styles.checkOff]}
      >
        {task.isCompleted && <Ionicons name="checkmark" size={16} color="#FFFFFF" />}
      </Pressable>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeEmpty: { backgroundColor: colors.app },
  badgeTime: { fontSize: 13, fontWeight: '700' },
  badgePeriod: { fontSize: 10, fontWeight: '600', marginTop: 1 },
  body: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  titleDone: { color: colors.muted, textDecorationLine: 'line-through' },
  actions: { flexDirection: 'row', alignItems: 'center', marginTop: 6, marginLeft: -6 },
  iconBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  check: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  checkOff: { backgroundColor: colors.surface, borderColor: colors.line },
})
