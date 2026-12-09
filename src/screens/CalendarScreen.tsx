import { useCallback, useMemo, useState } from 'react'
import { useWindowDimensions, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import SyncBanner from '../components/SyncBanner'
import FAB from '../components/FAB'
import AddTaskSheet from '../components/AddTaskSheet'
import { useTasks } from '../store/TasksContext'
import { syncAll } from '../services/syncService'
import { colors, radius, spacing } from '../theme'
import {
  dateKey,
  formatDayShort,
  formatMonthLabel,
  parseDateKey,
  weekdaysShort,
} from '../utils/date'
import type { MainStackParamList } from '../navigation/types'

type CalendarEvent = {
  id: string
  time: string
  title: string
  completed: boolean
  category: 'purple' | 'orange'
}

const HOUR_HEIGHT = 60
const TIMELINE_START_HOUR = 0
const TIMELINE_END_HOUR = 23
const TIME_COLUMN_WIDTH = 56
const EVENT_GUTTER = 8

const EVENT_COLORS: Record<CalendarEvent['category'], { bg: string; border: string }> = {
  purple: { bg: '#EDE9FE', border: '#7C3AED' },
  orange: { bg: '#FFEDD5', border: '#EA580C' },
}

type PositionedEvent = CalendarEvent & {
  top: number
  height: number
  leftPx: number
  widthPx: number
}

function weekStart(dateStr: string): Date {
  const dt = parseDateKey(dateStr)
  const d = new Date(dt)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - d.getDay())
  return d
}

function addDays(dateStr: string, days: number): string {
  const d = parseDateKey(dateStr)
  d.setDate(d.getDate() + days)
  return dateKey(d.getFullYear(), d.getMonth(), d.getDate())
}

function timeToY(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return ((h - TIMELINE_START_HOUR) * 60 + m) * (HOUR_HEIGHT / 60)
}

function formatTimeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 || 12
  return `${displayH}:${String(m).padStart(2, '0')} ${period}`
}

function layoutEvents(events: CalendarEvent[], contentWidth: number): PositionedEvent[] {
  const layouted = events.map((e) => ({
    ...e,
    top: timeToY(e.time),
    height: HOUR_HEIGHT,
    leftPx: 0,
    widthPx: contentWidth,
  }))

  const clusters: number[][] = []
  for (let i = 0; i < layouted.length; i++) {
    let added = false
    for (const cluster of clusters) {
      const overlaps = cluster.some(
        (j) =>
          layouted[i].top < layouted[j].top + layouted[j].height &&
          layouted[j].top < layouted[i].top + layouted[i].height,
      )
      if (overlaps) {
        cluster.push(i)
        added = true
        break
      }
    }
    if (!added) clusters.push([i])
  }

  for (const cluster of clusters) {
    if (cluster.length > 1) {
      const slotWidth = (contentWidth - EVENT_GUTTER * (cluster.length - 1)) / cluster.length
      cluster.forEach((idx, order) => {
        layouted[idx].widthPx = slotWidth
        layouted[idx].leftPx = order * (slotWidth + EVENT_GUTTER)
      })
    }
  }

  return layouted
}

export default function CalendarScreen() {
  const { today, selectedDate, setSelectedDate, tasks, addTask, refresh } = useTasks()
  const { width: screenWidth } = useWindowDimensions()
  const [calendarWidth, setCalendarWidth] = useState(0)
  const [sheetOpen, setSheetOpen] = useState(false)
  const editable = selectedDate >= today
  const showAddSheet = editable && sheetOpen

  const daySwipe = useMemo(() => PanResponder.create({
    // Only claim a deliberate horizontal drag. Taps and vertical timeline
    // scrolling stay with the task controls and ScrollView.
    onMoveShouldSetPanResponderCapture: (_event, gesture) =>
      !showAddSheet &&
      gesture.numberActiveTouches === 1 &&
      Math.abs(gesture.dx) > 18 &&
      Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.8,
    onPanResponderRelease: (_event, gesture) => {
      if (Math.abs(gesture.dx) < 60 || Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.8) return
      setSelectedDate(addDays(selectedDate, gesture.dx < 0 ? 1 : -1))
    },
  }), [selectedDate, setSelectedDate, showAddSheet])

  useFocusEffect(
    useCallback(() => {
      void syncAll()
      refresh()
    }, [refresh]),
  )

  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const openDetail = (taskId: string) => navigation.navigate('TaskDetail', { taskId })

  const selectedDateObj = useMemo(() => parseDateKey(selectedDate), [selectedDate])
  const dayInfo = formatDayShort(selectedDate)
  const monthLabel = formatMonthLabel(selectedDateObj.getFullYear(), selectedDateObj.getMonth())

  const dayTasks = useMemo(
    () => tasks.filter((t) => t.date === selectedDate),
    [tasks, selectedDate],
  )

  const dayEventCount = dayTasks.length

  const dayEvents = useMemo(() => {
    return dayTasks
      .filter((t) => t.time && t.time.trim() !== '')
      .filter((t) => {
        const [h] = t.time.split(':').map(Number)
        return h >= TIMELINE_START_HOUR && h <= TIMELINE_END_HOUR
      })
      .map((t, index): CalendarEvent => ({
        id: t.id,
        time: t.time,
        title: t.title,
        completed: t.isCompleted,
        category: (index % 2 === 0 ? 'purple' : 'orange'),
      }))
  }, [dayTasks])

  const untimedTasks = useMemo(
    () => dayTasks.filter((t) => !t.time || t.time.trim() === ''),
    [dayTasks],
  )

  const weekDates = useMemo(() => {
    const start = weekStart(selectedDate)
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      return d
    })
  }, [selectedDate])

  const shiftWeek = (delta: number) => {
    setSelectedDate(addDays(selectedDate, delta * 7))
  }

  const goToToday = () => {
    setSelectedDate(today)
  }

  const pickDate = (date: Date) => {
    const key = dateKey(date.getFullYear(), date.getMonth(), date.getDate())
    setSelectedDate(key)
  }

   const timeLabels = useMemo(() => {
     return Array.from({ length: TIMELINE_END_HOUR - TIMELINE_START_HOUR + 1 }, (_, i) => {
       const h = TIMELINE_START_HOUR + i
       const period = h >= 12 ? 'PM' : 'AM'
       const displayH = h % 12 || 12
       return { hour: h, label: `${displayH} ${period}` }
     })
   }, [])

  const timelineHeight = timeLabels.length * HOUR_HEIGHT
  const contentWidth = Math.max(1, (calendarWidth || screenWidth) - TIME_COLUMN_WIDTH - spacing.lg * 2)
  const positionedEvents = useMemo(
    () => layoutEvents(dayEvents, contentWidth),
    [dayEvents, contentWidth],
  )

  return (
    <View style={styles.screen} onLayout={(event) => setCalendarWidth(event.nativeEvent.layout.width)} {...daySwipe.panHandlers}>
      <View style={styles.headerSection}>
        <Text style={styles.eyebrow}>YOUR SCHEDULE</Text>
        <Text style={styles.monthLabel}>{monthLabel}</Text>
        <Text style={styles.dayInfo}>
          {dayInfo} · {dayEventCount === 0 ? 'No plans' : `${dayEventCount} plan${dayEventCount === 1 ? '' : 's'}`}
        </Text>
        {!editable && <Text style={styles.dayInfo}>Past plans are read-only.</Text>}

        <View style={styles.headerActions}>
          <Pressable
            style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
            onPress={goToToday}
            accessibilityRole="button"
            accessibilityLabel="Go to today"
          >
            <Text style={styles.pillText}>Today</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
            onPress={() => shiftWeek(-1)}
            accessibilityRole="button"
            accessibilityLabel="Previous week"
          >
            <Ionicons name="chevron-back" size={18} color={colors.inkSoft} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
            onPress={() => shiftWeek(1)}
            accessibilityRole="button"
            accessibilityLabel="Next week"
          >
            <Ionicons name="chevron-forward" size={18} color={colors.inkSoft} />
          </Pressable>
        </View>
      </View>

      <View style={styles.dayStrip}>
        <View style={styles.weekdayRow}>
          {weekdaysShort().map((d) => (
            <Text key={d} style={styles.weekday}>
              {d.toUpperCase()}
            </Text>
          ))}
        </View>

        <View style={styles.dateRow}>
          {weekDates.map((date) => {
            const key = dateKey(date.getFullYear(), date.getMonth(), date.getDate())
            const isSelected = key === selectedDate
            const isToday = key === today
            const isPast = key < today
            return (
              <Pressable
                key={key}
                onPress={() => pickDate(date)}
                style={[
                  styles.dateCell,
                  isSelected && styles.dateSelected,
                  isToday && !isSelected && styles.dateToday,
                  isPast && styles.datePast,
                ]}
                accessibilityRole="button"
                accessibilityLabel={formatDayShort(key)}
              >
                <Text
                  style={[
                    styles.dateText,
                    isSelected && styles.dateTextSelected,
                    isToday && !isSelected && styles.dateTextToday,
                    isPast && styles.dateTextPast,
                  ]}
                >
                  {date.getDate()}
                </Text>
                {(isSelected || (isToday && !isSelected)) && (
                  <View style={[styles.eventDot, isSelected && styles.eventDotSelected]} />
                )}
              </Pressable>
            )
          })}
        </View>
      </View>

      <SyncBanner />
      <ScrollView
        style={styles.timelineScroll}
        contentContainerStyle={styles.timelineContent}
        showsVerticalScrollIndicator={false}
      >
        {untimedTasks.length > 0 && (
          <View style={styles.allDaySection}>
            <Text style={styles.allDayLabel}>ALL DAY</Text>
            {untimedTasks.map((t) => (
              <Pressable
                key={t.id}
                onPress={() => openDetail(t.id)}
                style={[styles.allDayCard, t.isCompleted && styles.allDayCardDone]}
                accessibilityRole="button"
                accessibilityLabel={`Open ${t.title || 'task'} details`}
              >
                <View style={styles.allDayContent}>
                  <Text
                    style={[styles.allDayTitle, t.isCompleted && styles.eventTitleDone]}
                    numberOfLines={1}
                  >
                    {t.title}
                  </Text>
                  <Text style={styles.allDayTime}>
                    {t.isCompleted ? 'Done' : 'All day'}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}

        <View style={[styles.timelineGrid, { height: timelineHeight }]}>
          {timeLabels.map((label, i) => {
            const top = i * HOUR_HEIGHT
            return (
              <View key={label.hour} style={[styles.timeRow, { top }]}>
                <Text style={styles.timeLabel}>{label.label}</Text>
                <View style={styles.timeLine} />
              </View>
            )
          })}

          {positionedEvents.map((e) => {
            const ec = EVENT_COLORS[e.category]
            return (
              <Pressable
                key={e.id}
                onPress={() => openDetail(e.id)}
                style={[
                  styles.eventCard,
                  {
                    top: e.top,
                    height: e.height,
                    left: TIME_COLUMN_WIDTH + EVENT_GUTTER / 2 + e.leftPx,
                    width: e.widthPx,
                    borderLeftColor: ec.border,
                    backgroundColor: ec.bg,
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel={`Open ${e.title || 'task'} details`}
              >
                <View style={styles.eventContent}>
                  <Text
                    style={[styles.eventTitle, e.completed && styles.eventTitleDone]}
                    numberOfLines={1}
                  >
                    {e.title}
                  </Text>
                  <Text style={styles.eventTime} numberOfLines={1}>
                    {formatTimeLabel(e.time)} · {e.completed ? 'Done' : editable ? 'Pending' : 'Incomplete'}
                  </Text>
                </View>
              </Pressable>
            )
          })}
        </View>
      </ScrollView>

      {editable && <FAB onPress={() => setSheetOpen(true)} />}

      <AddTaskSheet
        visible={showAddSheet}
        mode="add"
        initialTitle=""
        initialTime=""
        onSubmit={(title, time) => {
          if (addTask(title, time)) setSheetOpen(false)
        }}
        onClose={() => setSheetOpen(false)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.app,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.6,
    color: colors.inkSoft,
  },
  headerSection: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.xs,
  },
  monthLabel: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
    color: colors.ink,
  },
  dayInfo: {
    fontSize: 13,
    color: colors.inkSoft,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-end',
  },
  pillBtn: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    color: colors.inkSoft,
  },
  dayStrip: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  weekdayRow: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  dateRow: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  dateCell: {
    flex: 1,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  dateSelected: {
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
  },
  dateToday: {
    backgroundColor: colors.brandSoft,
    borderRadius: radius.pill,
  },
  datePast: { opacity: 0.4 },
  dateText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  dateTextSelected: { color: '#FFFFFF' },
  dateTextToday: { color: colors.brandStrong },
  dateTextPast: { color: colors.muted },
  eventDot: {
    position: 'absolute',
    bottom: 2,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.brand,
  },
  eventDotSelected: { backgroundColor: '#FFFFFF' },
  timelineScroll: {
    flex: 1,
  },
  timelineContent: {
    paddingHorizontal: spacing.lg,
  },
  timelineGrid: {
    paddingLeft: TIME_COLUMN_WIDTH,
    position: 'relative',
  },
  allDaySection: {
    paddingBottom: spacing.md,
    gap: spacing.xs,
  },
  allDayLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.6,
    color: colors.inkSoft,
    paddingTop: spacing.sm,
  },
  allDayCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderLeftWidth: 3,
    borderLeftColor: colors.brand,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  allDayCardDone: {
    opacity: 0.6,
  },
  allDayContent: {
    flex: 1,
    minWidth: 0,
  },
  allDayTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  allDayTime: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.inkSoft,
  },
  timeRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: HOUR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeLabel: {
    position: 'absolute',
    left: 0,
    width: TIME_COLUMN_WIDTH,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'right',
    paddingRight: spacing.xs,
    color: colors.muted,
  },
  timeLine: {
    position: 'absolute',
    left: TIME_COLUMN_WIDTH,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.line,
  },
  eventCard: {
    position: 'absolute',
    borderRadius: radius.md,
    borderLeftWidth: 3,
    borderLeftColor: colors.inkSoft,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    gap: 2,
  },
  eventContent: {
    flex: 1,
    minWidth: 0,
  },
  eventTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  eventTitleDone: { textDecorationLine: 'line-through', opacity: 0.6 },
  eventTime: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.inkSoft,
  },
})
