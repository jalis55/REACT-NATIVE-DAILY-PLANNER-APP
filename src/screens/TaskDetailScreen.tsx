import { useCallback, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as repository from '../db/repository'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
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

  // Same gating as TaskCard: static ✅/⬜, no edit/delete/share controls,
  // 🔒 badge with the owner's name. UI-only — RLS enforces at the DB layer.
  const meId = user?.id ?? ''
  const readOnly = task ? isReadOnly(task, meId) : false

  useFocusEffect(
    useCallback(() => {
      void refreshKey // Re-read when sync updates the local task.
      // Offline-first: the task lives in the local DB.
      setTask(repository.getTask(taskId))
      setLoaded(true)
    }, [taskId, refreshKey]),
  )

  const isOwner = !!task && !!user && task.owner_id === user.id && !readOnly && !repository.isDefaultTaskId(task.id)

  const openShare = () => {
    if (!task) return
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
        {!loaded ? null : !task ? (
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
                <Text style={styles.staticGlyph}>
                  {readOnly ? (task.isCompleted ? '✅' : '⬜') : ''}
                </Text>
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
              <Pressable
                style={({ pressed }) => [styles.shareBtn, pressed && styles.shareBtnPressed]}
                onPress={openShare}
                accessibilityRole="button"
                accessibilityLabel="Share this task"
              >
                <Ionicons name="people-outline" size={18} color={colors.brandStrong} />
                <Text style={styles.shareText}>Share with someone</Text>
              </Pressable>
            )}

            {task.is_shared && (
              <Text style={styles.readOnlyNote}>
                Shared tasks are read-only on this device.
              </Text>
            )}
          </>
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
  staticGlyph: { fontSize: 14 },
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
  shareBtn: {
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
  shareBtnPressed: { opacity: 0.7 },
  shareText: { fontSize: 15, fontWeight: 700, color: colors.brandStrong },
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
