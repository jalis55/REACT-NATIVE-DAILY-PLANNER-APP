import { useCallback, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import { useTasks } from '../store/TasksContext'
import { isReadOnly } from '../lib/isReadOnly'
import { badgePalette, colors, radius, spacing } from '../theme'
import {
  dateKey,
  formatDateLabel,
  formatMonthLabel,
  parseDateKey,
  splitTimeLabel,
  todayKey,
  weekdaysShort,
} from '../utils/date'
import type { MainStackParamList } from '../navigation/types'
import type { Task } from '../types'

/** Weekly rest day (Friday in this locale). */
const REST_DAY = 5

/** Gutter label for an hour: 13 -> "1 PM". */
function hourLabel(hour: number): string {
  const parts = splitTimeLabel(`${String(hour).padStart(2, '0')}:00`)
  return parts ? `${parts.time.split(':')[0]} ${parts.period}` : ''
}

/** `key` moved by `days`, as a "YYYY-MM-DD" key. */
function shiftKey(key: string, days: number): string {
  const d = parseDateKey(key)
  d.setDate(d.getDate() + days)
  return dateKey(d.getFullYear(), d.getMonth(), d.getDate())
}

/** "YYYY-MM-DD" key of the Sunday that starts the week containing `key`. */
function startOfWeek(key: string): string {
  return shiftKey(key, -parseDateKey(key).getDay())
}

/** Hour (0-23) of a "HH:MM" time, or null when the task has no time. */
function hourOf(time: string): number | null {
  const [h] = time.split(':').map(Number)
  return Number.isNaN(h) ? null : h
}

export default function CalendarScreen() {
  const stackNav = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const { selectedDate, setSelectedDate, tasks, addTask, updateTask, toggleTask, refresh, sortOption, setSortOption } =
    useTasks()

  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)

  const today = todayKey()

  useFocusEffect(
    useCallback(() => {
      refresh()
    }, [refresh]),
  )

  const week = useMemo(() => {
    const start = parseDateKey(startOfWeek(selectedDate))
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
      return {
        key: dateKey(d.getFullYear(), d.getMonth(), d.getDate()),
        day: d.getDate(),
        weekday: d.getDay(),
      }
    })
  }, [selectedDate])

  const monthLabel = useMemo(() => {
    const mid = parseDateKey((week[3] ?? week[0]).key)
    return formatMonthLabel(mid.getFullYear(), mid.getMonth())
  }, [week])

  const allDay = useMemo(() => tasks.filter((t) => hourOf(t.time) === null), [tasks])

  const hours = useMemo(() => {
    const timed = tasks.map((t) => hourOf(t.time)).filter((h): h is number => h !== null)
    if (timed.length === 0) return []
    const from = Math.min(...timed)
    const to = Math.max(...timed)
    return Array.from({ length: to - from + 1 }, (_, i) => from + i)
  }, [tasks])

  const editable = selectedDate >= today

  const shiftWeek = (delta: number) => {
    setSelectedDate(shiftKey(selectedDate, delta * 7))
  }

  const goToday = () => {
    setSelectedDate(today)
  }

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

  const submitTask = (title: string, time: string) => {
    if (editing) {
      void updateTask(editing.id, { title, time })
    } else {
      void addTask(title, time)
    }
    closeSheet()
  }

  const renderBlock = (task: Task) => {
    const tone = badgePalette[tasks.indexOf(task) % badgePalette.length]
    const readOnly = isReadOnly(task)
    const canMutate = editable && !readOnly

    return (
      <Pressable
        key={task.id}
        onPress={() => stackNav.navigate('TaskDetail', { taskId: task.id })}
        style={[styles.block, { backgroundColor: tone.bg, borderLeftColor: tone.fg }]}
        accessibilityRole="button"
        accessibilityLabel={`Open ${task.title || 'task'}`}
      >
        <Text
          numberOfLines={1}
          style={[styles.blockText, { color: tone.fg }, task.isCompleted && styles.blockTextDone]}
        >
          {task.isCompleted ? '✓ ' : ''}
          {task.title || 'Untitled task'}
        </Text>

        {canMutate && (
          <Pressable
            onPress={() => openEdit(task)}
            hitSlop={8}
            style={styles.blockAction}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${task.title}`}
          >
            <Ionicons name="pencil" size={14} color={tone.fg} />
          </Pressable>
        )}

        {readOnly ? (
          <Ionicons name="lock-closed" size={12} color={tone.fg} />
        ) : (
          <Pressable
            onPress={() => void toggleTask(task.id)}
            disabled={!editable}
            hitSlop={8}
            style={styles.blockAction}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: task.isCompleted }}
            accessibilityLabel={`Toggle ${task.title}`}
          >
            <Ionicons
              name={task.isCompleted ? 'checkmark-circle' : 'ellipse-outline'}
              size={17}
              color={tone.fg}
            />
          </Pressable>
        )}
      </Pressable>
    )
  }

  return (
    <View style={styles.screen}>
      <Header sortOption={sortOption} onSortChange={setSortOption} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => refresh()} />}
      >
        <View style={styles.card}>
          <View style={styles.head}>
            <Pressable
              onPress={() => shiftWeek(-1)}
              style={styles.navBtn}
              accessibilityLabel="Previous week"
            >
              <Ionicons name="chevron-back" size={18} color={colors.inkSoft} />
            </Pressable>

            <Text style={styles.month}>{monthLabel}</Text>

            <View style={styles.headRight}>
              <Pressable onPress={goToday} style={styles.todayBtn} accessibilityLabel="Go to today">
                <Text style={styles.todayText}>TODAY</Text>
              </Pressable>
              <Pressable
                onPress={() => shiftWeek(1)}
                style={styles.navBtn}
                accessibilityLabel="Next week"
              >
                <Ionicons name="chevron-forward" size={18} color={colors.inkSoft} />
              </Pressable>
            </View>
          </View>

          <View style={styles.weekRow}>
            {week.map((d) => (
              <View key={`label-${d.key}`} style={styles.weekCell}>
                <Text style={[styles.weekday, d.weekday === REST_DAY && styles.weekdayRest]}>
                  {weekdaysShort()[d.weekday].toUpperCase()}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.weekRow}>
            {week.map((d) => {
              const isSelected = d.key === selectedDate
              const isToday = d.key === today && !isSelected
              const isRest = d.weekday === REST_DAY && !isSelected && !isToday
              return (
                <View key={d.key} style={styles.weekCell}>
                  <Pressable
                    onPress={() => setSelectedDate(d.key)}
                    style={[
                      styles.dayBtn,
                      isToday && styles.dayToday,
                      isSelected && styles.daySelected,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={`${weekdaysShort()[d.weekday]} ${d.day}`}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        isRest && styles.dayTextRest,
                        isToday && styles.dayTextToday,
                        isSelected && styles.dayTextSelected,
                      ]}
                    >
                      {d.day}
                    </Text>
                  </Pressable>
                </View>
              )
            })}
          </View>
        </View>

        <View style={styles.agenda}>
          <Text style={styles.agendaTitle}>
            {selectedDate === today ? 'Today' : formatDateLabel(selectedDate)}
          </Text>

          {tasks.length === 0 ? (
            <Text style={styles.empty}>
              Nothing planned for this day yet — tap + to add one.
            </Text>
          ) : (
            <>
              {allDay.length > 0 && (
                <View style={styles.hourRow}>
                  <Text style={styles.hourLabel}>All day</Text>
                  <View style={styles.slots}>{allDay.map(renderBlock)}</View>
                </View>
              )}

              {hours.map((hour) => {
                const blocks = tasks.filter((t) => hourOf(t.time) === hour)
                return (
                  <View key={hour} style={styles.hourRow}>
                    <Text style={styles.hourLabel}>{hourLabel(hour)}</Text>
                    <View style={styles.slots}>{blocks.map(renderBlock)}</View>
                  </View>
                )
              })}
            </>
          )}
        </View>
      </ScrollView>

      {editable && <FAB onPress={openAdd} />}

      <AddTaskSheet
        visible={sheetOpen}
        mode={editing ? 'edit' : 'add'}
        initialTitle={editing?.title ?? ''}
        initialTime={editing?.time ?? ''}
        onSubmit={submitTask}
        onClose={closeSheet}
      />
    </View>
  )
}

const CELL = `${100 / 7}%`

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  content: { padding: spacing.lg, paddingBottom: 120, gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    marginBottom: spacing.sm,
  },
  headRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  navBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  month: { fontSize: 15, fontWeight: '700', color: colors.ink },
  todayBtn: {
    height: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayText: { fontSize: 11, fontWeight: '700', letterSpacing: 1, color: colors.brandStrong },
  weekRow: { flexDirection: 'row', alignItems: 'center' },
  weekCell: { width: CELL, alignItems: 'center' },
  weekday: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: colors.muted,
    marginBottom: 2,
  },
  weekdayRest: { color: colors.danger },
  dayBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  daySelected: { backgroundColor: colors.brand },
  dayToday: { backgroundColor: colors.brandSoft },
  dayText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  dayTextRest: { color: colors.danger },
  dayTextToday: { color: colors.brandStrong, fontWeight: '700' },
  dayTextSelected: { color: '#FFFFFF', fontWeight: '700' },
  agenda: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
    paddingBottom: spacing.sm,
  },
  agendaTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  empty: {
    fontSize: 13,
    color: colors.inkSoft,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  hourRow: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    minHeight: 58,
    paddingRight: spacing.md,
  },
  hourLabel: {
    width: 56,
    paddingTop: spacing.sm,
    fontSize: 14,
    fontWeight: '600',
    color: colors.inkSoft,
    textAlign: 'center',
  },
  slots: { flex: 1, gap: 4, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  block: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderLeftWidth: 3,
    borderRadius: 4,
    paddingLeft: spacing.sm,
    paddingRight: spacing.sm,
    paddingVertical: 8,
    minHeight: 34,
  },
  blockText: { flex: 1, fontSize: 13, fontWeight: '700' },
  blockTextDone: { opacity: 0.55, textDecorationLine: 'line-through' },
  blockAction: { alignItems: 'center', justifyContent: 'center' },
})
