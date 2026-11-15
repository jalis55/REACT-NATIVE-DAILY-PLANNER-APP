import { useMemo, useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import {
  dateKey,
  daysInMonth,
  firstWeekday,
  formatDayShort,
  formatMonthLabel,
  parseDateKey,
  todayKey,
  weekdaysShort,
} from '../utils/date'
import { colors, radius, spacing } from '../theme'

type Props = {
  visible: boolean
  initialStart?: string
  initialEnd?: string
  onClose: () => void
  onApply: (start: string, end: string) => void
}

/**
 * Lightweight month-grid range picker. Deliberately dependency-free (the app
 * doesn't bundle a native date picker): tap once for the start, once for the
 * end; tapping again starts a new range.
 */
export default function DateRangeModal({
  visible,
  initialStart,
  initialEnd,
  onClose,
  onApply,
}: Props) {
  const [cursor, setCursor] = useState(() => {
    const base = initialStart ? parseDateKey(initialStart) : new Date()
    return new Date(base.getFullYear(), base.getMonth(), 1)
  })
  const [start, setStart] = useState<string | undefined>(initialStart)
  const [end, setEnd] = useState<string | undefined>(initialEnd)

  // The screen mounts this component only while the picker is open, so the
  // initial state above is re-seeded from props on every open.

  const cells = useMemo(() => {
    const year = cursor.getFullYear()
    const month = cursor.getMonth()
    const out: (string | null)[] = Array.from({ length: firstWeekday(year, month) }, () => null)
    for (let day = 1; day <= daysInMonth(year, month); day += 1) {
      out.push(dateKey(year, month, day))
    }
    while (out.length % 7 !== 0) out.push(null)
    return out
  }, [cursor])

  const shiftMonth = (delta: number) => {
    setCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1))
  }

  const pickDay = (day: string) => {
    if (!start || end) {
      setStart(day)
      setEnd(undefined)
      return
    }
    if (day < start) {
      setStart(day)
      setEnd(undefined)
      return
    }
    setEnd(day)
  }

  const today = todayKey()
  const rangeLabel = start
    ? `${formatDayShort(start)} → ${formatDayShort(end ?? start)}`
    : 'Tap a start day, then an end day'

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Custom range</Text>
          <Text style={styles.rangeLabel} numberOfLines={2}>
            {rangeLabel}
          </Text>

          <View style={styles.monthRow}>
            <Pressable
              onPress={() => shiftMonth(-1)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Previous month"
            >
              <Ionicons name="chevron-back" size={20} color={colors.ink} />
            </Pressable>
            <Text style={styles.monthLabel}>
              {formatMonthLabel(cursor.getFullYear(), cursor.getMonth())}
            </Text>
            <Pressable
              onPress={() => shiftMonth(1)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Next month"
            >
              <Ionicons name="chevron-forward" size={20} color={colors.ink} />
            </Pressable>
          </View>

          <View style={styles.weekRow}>
            {weekdaysShort().map((day) => (
              <Text key={day} style={styles.weekday}>
                {day[0]}
              </Text>
            ))}
          </View>

          <View style={styles.grid}>
            {cells.map((day, index) => {
              if (!day) return <View key={`blank-${index}`} style={styles.cell} />

              const isStart = day === start
              const isEnd = day === end
              const inRange = !!start && !!end && day > start && day < end
              const isToday = day === today

              return (
                <Pressable
                  key={day}
                  style={[
                    styles.cell,
                    inRange && styles.cellInRange,
                    (isStart || isEnd) && styles.cellSelected,
                    isToday && !isStart && !isEnd && styles.cellToday,
                  ]}
                  onPress={() => pickDay(day)}
                  accessibilityRole="button"
                  accessibilityLabel={day}
                  accessibilityState={{ selected: isStart || isEnd }}
                >
                  <Text
                    style={[
                      styles.cellText,
                      inRange && styles.cellTextInRange,
                      (isStart || isEnd) && styles.cellTextSelected,
                    ]}
                  >
                    {parseDateKey(day).getDate()}
                  </Text>
                </Pressable>
              )
            })}
          </View>

          <View style={styles.actions}>
            <Pressable
              style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
              onPress={onClose}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.apply,
                !start && styles.applyDisabled,
                pressed && styles.pressed,
              ]}
              disabled={!start}
              onPress={() => {
                if (!start) return
                onApply(start, end ?? start)
              }}
              accessibilityRole="button"
              accessibilityState={{ disabled: !start }}
            >
              <Text style={styles.applyText}>Apply</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: '#00000066',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  title: { fontSize: 18, fontWeight: '800', color: colors.ink },
  rangeLabel: { fontSize: 12, color: colors.inkSoft, fontWeight: '600' },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  monthLabel: { fontSize: 15, fontWeight: '700', color: colors.ink },
  weekRow: { flexDirection: 'row' },
  weekday: {
    width: `${100 / 7}%`,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: {
    width: `${100 / 7}%`,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
  },
  cellInRange: { backgroundColor: colors.brandSoft, borderRadius: 0 },
  cellSelected: { backgroundColor: colors.brandStrong, borderRadius: 20 },
  cellToday: { borderWidth: 1, borderColor: colors.brand },
  cellText: { fontSize: 14, color: colors.ink },
  cellTextInRange: { color: colors.brandStrong, fontWeight: '600' },
  cellTextSelected: { color: colors.surface, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xs },
  cancel: {
    flex: 1,
    height: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { fontSize: 14, fontWeight: '700', color: colors.ink },
  apply: {
    flex: 1,
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.brandStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyDisabled: { opacity: 0.4 },
  applyText: { fontSize: 14, fontWeight: '700', color: colors.surface },
  pressed: { opacity: 0.7 },
})
