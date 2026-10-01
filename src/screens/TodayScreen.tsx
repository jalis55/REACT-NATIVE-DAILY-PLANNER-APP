import { useState, useCallback } from 'react'
import { RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import DateBanner from '../components/DateBanner'
import MomentumCard from '../components/MomentumCard'
import TaskCard from '../components/TaskCard'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import SyncBanner from '../components/SyncBanner'
import { useTasks } from '../store/TasksContext'
import { useSyncStore } from '../store/syncStore'
import { syncAll } from '../services/syncService'
import { colors, radius, spacing } from '../theme'
import { formatDateLabel, formatTimeAmPm, todayKey } from '../utils/date'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'

export default function TodayScreen() {
  const { selectedDate, tasks, addTask, updateTask, toggleTask, deleteTask, refresh } = useTasks()
  const { isSyncing, pendingOps, lastSyncAt } = useSyncStore()
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)

  useFocusEffect(
    useCallback(() => {
      void syncAll()
      refresh()
    }, [refresh]),
  )

  const completed = tasks.filter((t) => t.isCompleted).length
  const editable = selectedDate >= todayKey()

  const openAdd = () => {
    setEditing(null)
    setSheetOpen(true)
  }

  const openEdit = (task: Task) => {
    setEditing(task)
    setSheetOpen(true)
  }

  const closeSheet = () => {
    setSheetOpen(false)
    setEditing(null)
  }

  const submit = (title: string, time: string) => {
    if (editing) {
      updateTask(editing.id, { title, time })
    } else {
      addTask(title, time)
    }
    closeSheet()
  }

  const share = async (task: Task) => {
    const text = task.time ? `${task.title} — ${formatTimeAmPm(task.time)}` : task.title
    try {
      await Share.share({ message: text })
    } catch {
      // dismissed
    }
  }

  const openDetail = (task: Task) => {
    navigation.navigate('TaskDetail', { taskId: task.id })
  }

  const onRefresh = useCallback(async () => {
    await syncAll()
    refresh()
  }, [refresh])

  return (
    <View style={styles.screen}>
      <SyncBanner />
      <Header />

      {pendingOps > 0 && !isSyncing && (
        <View style={styles.pendingRow}>
          <Text style={styles.pendingText}>{pendingOps} change{pendingOps === 1 ? '' : 's'} pending sync</Text>
        </View>
      )}

      <DateBanner label={formatDateLabel(selectedDate)} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isSyncing} onRefresh={onRefresh} />}
      >
        <MomentumCard completed={completed} total={tasks.length} />

        <View style={styles.section}>
          <Text style={styles.h2}>
            {editable ? "Today's tasks" : formatDateLabel(selectedDate)}
          </Text>
        </View>

        {tasks.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              Nothing planned yet. Add your first task with the + button.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {tasks.map((task, index) => (
              <TaskCard
                key={task.id}
                task={task}
                index={index}
                editable={editable}
                onToggle={() => toggleTask(task.id)}
                onEdit={() => openEdit(task)}
                onDelete={() => deleteTask(task.id)}
                onShare={() => share(task)}
                onOpen={() => openDetail(task)}
              />
            ))}
          </View>
        )}
      </ScrollView>

      {editable && <FAB onPress={openAdd} />}

      <AddTaskSheet
        visible={sheetOpen}
        mode={editing ? 'edit' : 'add'}
        initialTitle={editing?.title ?? ''}
        initialTime={editing?.time ?? ''}
        onSubmit={submit}
        onClose={closeSheet}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  content: { padding: spacing.lg, paddingBottom: 120, gap: spacing.md },
  section: { gap: 6 },
  h2: { fontSize: 24, fontWeight: 800, letterSpacing: -0.4, color: colors.ink },
  list: { gap: spacing.md },
  empty: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingVertical: 48,
    paddingHorizontal: spacing.lg,
  },
  emptyText: { textAlign: 'center', fontSize: 13, color: colors.inkSoft },
  pendingRow: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  pendingText: { fontSize: 12, fontWeight: 600, color: colors.inkSoft },
})
