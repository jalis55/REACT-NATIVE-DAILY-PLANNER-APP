import { useCallback, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import SyncBanner from '../components/SyncBanner'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import { FilterChips } from './TodayScreen'
import { useTasks } from '../store/TasksContext'
import { useAuthStore } from '../store/authStore'
import { syncAll } from '../services/syncService'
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

/** Weekly rest day, accented red like the reference (Friday in this locale). */
const REST_DAY = 5

type Tone = { bg: string; fg: string }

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
  const { selectedDate, setSelectedDate, tasks, addTask, updateTask, toggleTask, refresh } =
    useTasks()
  const meId = useAuthStore((s) => s.user?.id ?? '')

  const [filter, setFilter] = useState<'all' | 'mine' | 'shared'>('all')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<Task | null>(null)

  const today = todayKey()

  useFocusEffect(
    useCallback(() => {
      void syncAll()
      refresh()
    }, [refresh]),
  )

  // The strip always shows the selected day's week — a single source of truth,
  // so it also follows a selection made on the Tasks tab with no syncing effect.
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

  // A week can straddle two months — label it with its mid-week day.
  const monthLabel = useMemo(() => {
    const mid = parseDateKey((week[3] ?? week[0]).key)
    return formatMonthLabel(mid.getFullYear(), mid.getMonth())
  }, [week])

  const visibleTasks = useMemo(() => {
    if (filter === 'mine') return tasks.filter((t) => t.owner_id === meId)
    if (filter === 'shared') return tasks.filter((t) => t.owner_id !== meId)
    return tasks
  }, [tasks, filter, meId])

  // Stable pastel tone per task, so two tasks in one hour differ (see reference).
  const toneOf = useMemo(() => {
    const map = new Map<string, Tone>()
    visibleTasks.forEach((t, i) => map.set(t.id, badgePalette[i % badgePalette.length]))
    return map
  }, [visibleTasks])

  const allDay = useMemo(() => visibleTasks.filter((t) => hourOf(t.time) === null), [visibleTasks])

  // Contiguous rows spanning the day's timed range, so the gaps between events
  // still read as time (like the reference). A day with no timed tasks shows no
  // rows at all rather than a wall of empty hours. Uses `tasks` (not the
  // filtered list) so the grid does not jump when the filter changes.
  const hours = useMemo(() => {
    const timed = tasks.map((t) => hourOf(t.time)).filter((h): h is number => h !== null)
    if (timed.length === 0) return []
    const from = Math.min(...timed)
    const to = Math.max(...timed)
    return Array.from({ length: to - from + 1 }, (_, i) => from + i)
  }, [tasks])

  // Past days can be browsed but not edited (matches isReadOnly / the old guard).
  const editable = selectedDate >= today

  // Paging the strip moves the selection, so there is no second date to keep
  // in sync (and the agenda always matches the highlighted day).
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

  /** Owners edit their own task in place (the Tasks tab uses the same sheet). */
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
      updateTask(editing.id, { title, time })
    } else {
      addTask(title, time)
    }
    closeSheet()
  }

  const renderBlock = (task: Task) => {
    const tone = toneOf.get(task.id) ?? badgePalette[0]
    const readOnly = isReadOnly(task, meId)
    const canMutate = editable && !readOnly
    const mine = task.owner_id === meId
    const title = mine || !task.owner_name ? task.title : `${task.title} · ${task.owner_name}`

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
          {title || 'Untitled task'}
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
            onPress={() => toggleTask(task.id)}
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
      <SyncBanner />
      <Header />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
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

        <FilterChips filter={filter} onChange={setFilter} />

        <View style={styles.agenda}>
          <Text style={styles.agendaTitle}>
            {selectedDate === today ? 'Today' : formatDateLabel(selectedDate)}
          </Text>

          {visibleTasks.length === 0 && (
            <Text style={styles.empty}>
              {filter === 'shared'
                ? 'No tasks shared with you for this day yet.'
                : 'Nothing planned for this day yet — tap + to add one.'}
            </Text>
          )}

          {allDay.length > 0 && (
            <View style={styles.hourRow}>
              <Text style={styles.hourLabel}>All day</Text>
              <View style={styles.slots}>{allDay.map(renderBlock)}</View>
            </View>
          )}

          {hours.map((hour) => {
            const blocks = visibleTasks.filter((t) => hourOf(t.time) === hour)
            return (
              <View key={hour} style={styles.hourRow}>
                <Text style={styles.hourLabel}>{hourLabel(hour)}</Text>
                <View style={styles.slots}>{blocks.map(renderBlock)}</View>
              </View>
            )
          })}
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
