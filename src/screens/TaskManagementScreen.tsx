import { useCallback, useMemo, useState } from 'react'
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import DateBanner from '../components/DateBanner'
import MomentumCard from '../components/MomentumCard'
import TaskCard from '../components/TaskCard'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import { FilterChips } from './TodayScreen'
import { useTasks } from '../store/TasksContext'
import { useAuthStore } from '../store/authStore'
import { useSyncStore } from '../store/syncStore'
import { isReadOnly } from '../lib/isReadOnly'
import { syncAll } from '../services/syncService'
import { colors, radius, spacing } from '../theme'
import { formatDateLabel, todayKey } from '../utils/date'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'

export default function TaskManagementScreen() {
  const { selectedDate, tasks, addTask, updateTask, toggleTask, deleteTask, refresh } = useTasks()
  const { isSyncing } = useSyncStore()
  const meId = useAuthStore((s) => s.user?.id ?? '')
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)
  const [filter, setFilter] = useState<'all' | 'mine' | 'shared'>('all')

  const visibleTasks = useMemo(() => {
    if (filter === 'mine') return tasks.filter((t) => t.owner_id === meId)
    if (filter === 'shared') return tasks.filter((t) => t.owner_id !== meId)
    return tasks
  }, [tasks, filter, meId])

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

  const onRefresh = useCallback(async () => {
    await syncAll()
    refresh()
  }, [refresh])

  return (
    <View style={styles.screen}>
      <Header />

      <DateBanner label={formatDateLabel(selectedDate)} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isSyncing} onRefresh={onRefresh} />}
      >
        <MomentumCard completed={completed} total={tasks.length} />

        <View style={styles.section}>
          <Text style={styles.h2}>
            {selectedDate === todayKey() ? "Today's tasks" : formatDateLabel(selectedDate)}
          </Text>
        </View>

        <FilterChips filter={filter} onChange={setFilter} />

        {visibleTasks.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {filter === 'shared'
                ? 'No tasks shared with you for this day yet.'
                : 'Nothing planned yet. Add your first task with the + button.'}
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {visibleTasks.map((task, index) => (
              <TaskCard
                key={task.id}
                task={task}
                index={index}
                editable={editable}
                readOnly={isReadOnly(task, meId)}
                onToggle={() => toggleTask(task.id)}
                onEdit={() => openEdit(task)}
                onDelete={() => deleteTask(task.id)}
                onShare={() => {
                  if (isReadOnly(task, meId)) return
                  navigation.navigate('SearchUsers', { taskId: task.id })
                }}
                onOpen={() => navigation.navigate('TaskDetail', { taskId: task.id })}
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
})
