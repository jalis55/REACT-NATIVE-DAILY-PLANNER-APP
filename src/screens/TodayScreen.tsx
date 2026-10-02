import { useState, useCallback } from 'react'
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import DateBanner from '../components/DateBanner'
import MomentumCard from '../components/MomentumCard'
import TaskCard from '../components/TaskCard'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import { useTasks } from '../store/TasksContext'
import { colors, radius, spacing } from '../theme'
import { formatDateLabel, todayKey } from '../utils/date'
import type { Task } from '../types'
import type { MainStackParamList } from '../navigation/types'

export default function TodayScreen() {
  const { selectedDate, tasks, loading, error, addTask, updateTask, toggleTask, deleteTask, refresh, sortOption, setSortOption } =
    useTasks()
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)

  const completed = tasks.filter((t) => t.isCompleted).length
  const editable = selectedDate >= todayKey()

  useFocusEffect(
    useCallback(() => {
      refresh()
    }, [refresh]),
  )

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
      void updateTask(editing.id, { title, time })
    } else {
      void addTask(title, time)
    }
    closeSheet()
  }

  const openDetail = (task: Task) => {
    navigation.navigate('TaskDetail', { taskId: task.id })
  }

  const onRefresh = useCallback(() => {
    refresh()
  }, [refresh])

  return (
    <View style={styles.screen}>
      <Header sortOption={sortOption} onSortChange={setSortOption} />

      <DateBanner label={formatDateLabel(selectedDate)} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} />}
      >
        {error ? <Text style={styles.error}>{error}</Text> : null}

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
                onToggle={() => void toggleTask(task.id)}
                onEdit={() => openEdit(task)}
                onDelete={() => void deleteTask(task.id)}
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
  error: { fontSize: 13, fontWeight: 600, color: colors.danger },
})
