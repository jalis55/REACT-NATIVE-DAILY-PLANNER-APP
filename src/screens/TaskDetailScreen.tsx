import { useCallback, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, Alert } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTasks } from '../store/TasksContext'
import { isReadOnly } from '../lib/isReadOnly'
import * as tasksApi from '../lib/tasksApi'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'
import { colors, radius, spacing } from '../theme'
import { formatDateLabel, formatTimeAmPm } from '../utils/date'

export default function TaskDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const route = useRoute<RouteProp<MainStackParamList, 'TaskDetail'>>()
  const { taskId } = route.params
  const insets = useSafeAreaInsets()
  const { refresh, deleteTask } = useTasks()
  const [task, setTask] = useState<Task | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadingAction, setLoadingAction] = useState(false)

  const readOnly = task ? isReadOnly(task) : false

  useFocusEffect(
    useCallback(() => {
      let cancelled = false
      const load = async () => {
        try {
          const fetched = await tasksApi.fetchTask(taskId)
          if (!cancelled) {
            setTask(fetched)
            setLoaded(true)
          }
        } catch (err) {
          if (!cancelled) {
            setLoaded(true)
            console.warn('Failed to load task:', err)
          }
        }
      }
      void load()
      return () => {
        cancelled = true
      }
    }, [taskId]),
  )

  const confirmDelete = () => {
    if (!task) return
    Alert.alert('Delete task?', `Remove "${task.title || 'Untitled task'}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setLoadingAction(true)
          try {
            await deleteTask(task.id)
            refresh()
            navigation.goBack()
          } finally {
            setLoadingAction(false)
          }
        },
      },
    ])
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
        {task && !readOnly && (
          <Pressable
            onPress={confirmDelete}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel="Delete task"
            disabled={loadingAction}
          >
            <Ionicons name="trash-outline" size={22} color={colors.danger} />
          </Pressable>
        )}
        {!task && <View style={styles.backBtn} />}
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
                  {readOnly ? '✅' : ''}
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
            </View>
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
