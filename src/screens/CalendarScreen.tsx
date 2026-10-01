import { useCallback, useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Header from '../components/Header'
import SyncBanner from '../components/SyncBanner'
import TaskCard from '../components/TaskCard'
import { FilterChips } from './TodayScreen'
import { useTasks } from '../store/TasksContext'
import { useAuthStore } from '../store/authStore'
import { syncAll } from '../services/syncService'
import { isReadOnly } from '../lib/isReadOnly'
import { colors, radius, spacing } from '../theme'
import {
  dateKey,
  daysInMonth,
  firstWeekday,
  formatDateLabel,
  formatMonthLabel,
  todayKey,
  weekdaysShort,
} from '../utils/date'
import type { MainStackParamList, RootTabParamList } from '../navigation/types'

type Props = BottomTabScreenProps<RootTabParamList, 'Calendar'>

export default function CalendarScreen({ navigation }: Props) {
  const { selectedDate, setSelectedDate, tasks, toggleTask, deleteTask, refresh } = useTasks()
  const meId = useAuthStore((s) => s.user?.id ?? '')
  const stackNav = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const [filter, setFilter] = useState<'all' | 'mine' | 'shared'>('all')

  const visibleTasks = useMemo(() => {
    const dayTasks = tasks.filter((t) => t.date === selectedDate)
    if (filter === 'mine') return dayTasks.filter((t) => t.owner_id === meId)
    if (filter === 'shared') return dayTasks.filter((t) => t.owner_id !== meId)
    return dayTasks
  }, [tasks, selectedDate, filter, meId])

  useFocusEffect(
    useCallback(() => {
      void syncAll()
      refresh()
    }, [refresh]),
  )
  const [cursor, setCursor] = useState(() => {
    const [y, m] = selectedDate.split('-').map(Number)
    return { year: y, month: m - 1 }
  })

  const today = todayKey()

  const cells = useMemo(() => {
    const lead = firstWeekday(cursor.year, cursor.month)
    const total = daysInMonth(cursor.year, cursor.month)
    const out: (number | null)[] = []
    for (let i = 0; i < lead; i += 1) out.push(null)
    for (let d = 1; d <= total; d += 1) out.push(d)
    return out
  }, [cursor])

  const shiftMonth = (delta: number) => {
    setCursor((c) => {
      const dt = new Date(c.year, c.month + delta, 1)
      return { year: dt.getFullYear(), month: dt.getMonth() }
    })
  }

  const goToday = () => {
    const [y, m] = today.split('-').map(Number)
    setCursor({ year: y, month: m - 1 })
  }

  const pick = (day: number) => {
    const key = dateKey(cursor.year, cursor.month, day)
    if (key < today) return
    setSelectedDate(key)
    navigation.navigate('Today')
  }

  return (
    <View style={styles.screen}>
      <SyncBanner />
      <Header />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.section}>
          <Text style={styles.eyebrow}>YOUR SCHEDULE</Text>
          <Text style={styles.h2}>Pick a day</Text>
          <Text style={styles.sub}>Tap a date to open its task list.</Text>
        </View>

        <FilterChips filter={filter} onChange={setFilter} />

        <View style={styles.card}>
          <View style={styles.head}>
            <Pressable
              onPress={() => shiftMonth(-1)}
              style={styles.navBtn}
              accessibilityLabel="Previous month"
            >
              <Ionicons name="chevron-back" size={18} color={colors.inkSoft} />
            </Pressable>

            <Text style={styles.month}>{formatMonthLabel(cursor.year, cursor.month)}</Text>

            <View style={styles.headRight}>
              <Pressable onPress={goToday} style={styles.todayBtn}>
                <Text style={styles.todayText}>TODAY</Text>
              </Pressable>
              <Pressable
                onPress={() => shiftMonth(1)}
                style={styles.navBtn}
                accessibilityLabel="Next month"
              >
                <Ionicons name="chevron-forward" size={18} color={colors.inkSoft} />
              </Pressable>
            </View>
          </View>

          <View style={styles.weekRow}>
            {weekdaysShort().map((d) => (
              <Text key={d} style={styles.weekday}>
                {d}
              </Text>
            ))}
          </View>

          <View style={styles.grid}>
            {cells.map((day, i) => {
              if (day === null) return <View key={`empty-${i}`} style={styles.cell} />
              const key = dateKey(cursor.year, cursor.month, day)
              const isSelected = key === selectedDate
              const isToday = key === today
              const isPast = key < today
              return (
                <Pressable
                  key={key}
                  disabled={isPast}
                  onPress={() => pick(day)}
                  style={[
                    styles.cell,
                    styles.dayBtn,
                    isSelected && styles.daySelected,
                    isToday && !isSelected && styles.dayToday,
                    isPast && styles.dayPast,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      isSelected && styles.dayTextSelected,
                      isToday && !isSelected && styles.dayTextToday,
                      isPast && styles.dayTextPast,
                    ]}
                  >
                    {day}
                  </Text>
                  {isToday && !isSelected && <View style={styles.todayDot} />}
                </Pressable>
              )
            })}

            <View style={styles.dayTasks}>
              <Text style={styles.dayTasksTitle}>
                {selectedDate === today ? 'Today' : formatDateLabel(selectedDate)}
              </Text>
              {visibleTasks.length === 0 ? (
                <Text style={styles.dayTasksEmpty}>
                  {filter === 'shared'
                    ? 'No tasks shared with you for this day yet.'
                    : 'No tasks for this day yet.'}
                </Text>
              ) : (
                <View style={styles.dayTasksList}>
                  {visibleTasks.map((task, index) => {
                    const ro = isReadOnly(task, meId)
                    return (
                      <TaskCard
                        key={task.id}
                        task={task}
                        index={index}
                        editable={selectedDate >= today}
                        readOnly={ro}
                        onToggle={() => toggleTask(task.id)}
                        onEdit={() => {}}
                        onDelete={() => deleteTask(task.id)}
                        onShare={() => {
                          if (ro) return
                          stackNav.navigate('SearchUsers', { taskId: task.id })
                        }}
                        onOpen={() => stackNav.navigate('TaskDetail', { taskId: task.id })}
                      />
                    )
                  })}
                </View>
              )}
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  )
}

const CELL = `${100 / 7}%`

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  content: { padding: spacing.lg, paddingBottom: 60, gap: spacing.xl },
  section: { gap: 6 },
  eyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 1.6, color: colors.inkSoft },
  h2: { fontSize: 24, fontWeight: '800', letterSpacing: -0.4, color: colors.ink },
  sub: { fontSize: 13, color: colors.inkSoft },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  headRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  navBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.app,
    alignItems: 'center',
    justifyContent: 'center',
  },
  month: { fontSize: 15, fontWeight: '700', color: colors.ink },
  todayBtn: {
    height: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayText: { fontSize: 11, fontWeight: '700', letterSpacing: 1, color: colors.brandStrong },
  weekRow: { flexDirection: 'row' },
  weekday: {
    width: CELL,
    textAlign: 'center',
    paddingBottom: 8,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: CELL, height: 44, alignItems: 'center', justifyContent: 'center' },
  dayBtn: { borderRadius: radius.sm },
  daySelected: { backgroundColor: colors.brand },
  dayToday: { backgroundColor: colors.brandSoft },
  dayPast: { opacity: 0.45 },
  dayText: { fontSize: 14, fontWeight: '600', color: colors.inkSoft },
  dayTextSelected: { color: '#FFFFFF' },
  dayTextToday: { color: colors.brandStrong },
  dayTextPast: { color: colors.muted },
  dayTasks: { gap: spacing.sm },
  dayTasksTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  dayTasksEmpty: { fontSize: 13, color: colors.inkSoft },
  dayTasksList: { gap: spacing.md },
  todayDot: {
    position: 'absolute',
    bottom: 5,
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.brand,
  },
})
