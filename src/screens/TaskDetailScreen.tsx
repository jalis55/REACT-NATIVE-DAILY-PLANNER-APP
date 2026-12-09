import { Alert } from '../utils/alert'
import { useCallback, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AddTaskSheet from '../components/AddTaskSheet'
import * as repository from '../db/repository'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { useTasks } from '../store/TasksContext'
import { useAuthStore } from '../store/authStore'
import { isReadOnly } from '../lib/isReadOnly'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import { formatDateLabel, formatTimeAmPm } from '../utils/date'

export default function TaskDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const route = useRoute<RouteProp<MainStackParamList, 'TaskDetail'>>()
  const { taskId } = route.params
  const insets = useSafeAreaInsets()
  const user = useAuthStore((s) => s.user)
  const [task, setTask] = useState<Task | null>(null)
  const refreshKey = useTaskRefreshStore((s) => s.key)
  const [loaded, setLoaded] = useState(false)

  const [editing, setEditing] = useState<Task | null>(null)
  const { today, refresh } = useTasks()
  const meId = user?.id ?? ''
  const readOnly = task ? (task.date < today || isReadOnly(task, meId)) : false

  useFocusEffect(
    useCallback(() => {
      void refreshKey // Re-read when sync updates the local task.
      // Offline-first: the task lives in the local DB.
      setTask(repository.getTask(taskId))
      setLoaded(true)
    }, [taskId, refreshKey]),
  )

  const isOwner = !!task && !!user && task.owner_id === user.id && !readOnly && !repository.isDefaultTaskId(task.id)

  const saveTask = (patch: repository.TaskUpdate, original?: Task) => {
    if (!task || !isOwner) return
    try {
      const updated = repository.updateTask(task.id, patch, original)
      if (!updated) {
        Alert.alert('Task is read-only or unavailable')
        return
      }
      setEditing(null)
      setTask(updated)
      refresh()
    } catch (error) {
      Alert.alert('Could not save task', error instanceof Error ? error.message : 'Try again.')
    }
  }

  const confirmDelete = () => {
    if (!task || !isOwner) return
    Alert.alert('Delete task?', `Remove “${task.title || 'Untitled task'}”?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        try {
          if (!repository.deleteTask(task.id)) {
            Alert.alert('Task is read-only or unavailable')
            return
          }
          refresh()
          navigation.goBack()
        } catch {
          Alert.alert('Could not delete task', 'Try again.')
        }
      } },
    ])
  }

  const openShare = () => {
    if (!task || !isOwner) return
    navigation.navigate('SearchUsers', { taskId: task.id })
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
        <Text style={styles.headerTitle}>Task</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {!loaded ? <ActivityIndicator color={colors.brandStrong} /> : !task ? (
          <View style={styles.missing}>
            <Text style={styles.missingText}>This task no longer exists.</Text>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.title}>{task.title || 'Untitled task'}</Text>

              <View style={styles.metaRow}>
                <Ionicons name="calendar-outline" size={16} color={colors.inkSoft} />
                <Text style={styles.metaText}>{formatDateLabel(task.date)}</Text>
              </View>

              <View style={styles.metaRow}>
                <Ionicons name="time-outline" size={16} color={colors.inkSoft} />
                <Text style={styles.metaText}>
                  {task.time ? formatTimeAmPm(task.time) : 'Any time'}
                </Text>
              </View>

              <View style={styles.metaRow}>
                <Ionicons
                  name={task.isCompleted ? 'checkmark-circle' : 'ellipse-outline'}
                  size={16}
                  color={task.isCompleted ? colors.brandStrong : colors.inkSoft}
                />
                <Text style={styles.metaText}>
                  {task.isCompleted ? 'Completed' : 'Pending'}
                </Text>
              </View>

              {task.is_shared && (
                <View style={styles.ownerBadge}>
                  <Ionicons name="lock-closed" size={13} color={colors.brandStrong} />
                  <Text style={styles.ownerBadgeText}>
                    Shared by {task.owner_name ?? 'another user'}
                  </Text>
                </View>
              )}
            </View>

            {isOwner && (
              <View style={styles.actions}>
                <DetailAction icon="checkmark-circle-outline"
                  label={task.isCompleted ? 'Mark incomplete' : 'Complete task'}
                  onPress={() => saveTask({ status: task.isCompleted ? 'pending' : 'completed' })}
                />
                <DetailAction icon="pencil-outline" label="Edit task" onPress={() => setEditing(task)} />
                <DetailAction icon="people-outline" label="Share task" onPress={openShare} />
                <DetailAction icon="trash-outline" label="Delete task" onPress={confirmDelete} danger />
              </View>
            )}

            {readOnly && (
              <Text style={styles.readOnlyNote}>
                {task.date < today ? 'Past plans are read-only.' : 'Shared tasks are read-only.'}
              </Text>
            )}
          </>
        )}
      </ScrollView>
      <AddTaskSheet
        visible={!!editing && isOwner}
        mode="edit"
        initialTitle={editing?.title ?? ''}
        initialTime={editing?.time ?? ''}
        onSubmit={(title, taskTime) => saveTask({ title: title.trim(), taskTime }, editing ?? undefined)}
        onClose={() => setEditing(null)}
      />
    </View>
  )
}

function DetailAction({ icon, label, onPress, danger = false }: {
  icon: keyof typeof Ionicons.glyphMap
  label: string
  onPress: () => void
  danger?: boolean
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.actionButton, pressed && styles.actionPressed]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <Ionicons name={icon} size={18} color={danger ? colors.danger : colors.brandStrong} />
      <Text style={[styles.actionText, danger && styles.dangerText]}>{label}</Text>
    </Pressable>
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
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
  },
  title: { fontSize: 24, fontWeight: 800, letterSpacing: -0.4, color: colors.ink },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  metaText: { fontSize: 14, fontWeight: 600, color: colors.ink },
  ownerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    backgroundColor: colors.brandSoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  ownerBadgeText: { fontSize: 12, fontWeight: 700, color: colors.brandStrong },
  actions: { gap: spacing.sm },
  dangerText: { color: colors.danger },
  actionButton: {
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
  actionPressed: { opacity: 0.7 },
  actionText: { fontSize: 15, fontWeight: 700, color: colors.brandStrong },
  readOnlyNote: { fontSize: 12, fontWeight: 600, color: colors.inkSoft, textAlign: 'center' },
  missing: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingVertical: 48,
    paddingHorizontal: spacing.lg,
  },
  missingText: { textAlign: 'center', fontSize: 13, color: colors.inkSoft },
})
