import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import DateRangeModal from '../components/DateRangeModal'
import {
  getReportPage,
  getReportSummary,
  type ReportFilters,
  type ReportTask,
} from '../db/repository'
import type {
  TaskHistoryScope,
  TaskHistoryStatus,
  TaskHistorySummary,
} from '../db/types'
import { syncAll } from '../services/syncService'
import { useTaskRefreshStore } from '../store/taskRefreshStore'
import { colors, radius, spacing } from '../theme'
import {
  dateKey,
  daysInMonth,
  formatDayShort,
  formatTimeAmPm,
  todayKey,
} from '../utils/date'
import type { MainStackParamList } from '../navigation/types'

type RangePreset = 'all' | 'today' | 'week' | 'month' | 'custom'

type ReportSection = { title: string; data: ReportTask[] }

const PAGE_SIZE = 100

const DATE_PRESETS: { id: RangePreset; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'custom', label: 'Custom' },
]

const STATUS_OPTIONS: { id: TaskHistoryStatus; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'completed', label: 'Completed' },
  { id: 'incomplete', label: 'Incomplete' },
  { id: 'overdue', label: 'Overdue' },
]

const SCOPE_OPTIONS: { id: TaskHistoryScope; label: string }[] = [
  { id: 'mine', label: 'Mine' },
  { id: 'shared', label: 'Shared with me' },
  { id: 'all', label: 'All' },
]

export default function ReportsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>()
  const insets = useSafeAreaInsets()

  const [preset, setPreset] = useState<RangePreset>('all')
  const [customFrom, setCustomFrom] = useState<string | undefined>()
  const [customTo, setCustomTo] = useState<string | undefined>()
  const [rangeOpen, setRangeOpen] = useState(false)

  const [status, setStatus] = useState<TaskHistoryStatus>('all')
  const [scope, setScope] = useState<TaskHistoryScope>('mine')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [includeDeleted, setIncludeDeleted] = useState(false)

  const [extra, setExtra] = useState<{
    key: string
    items: ReportTask[]
    hasMore: boolean
  } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const refreshKey = useTaskRefreshStore((s) => s.key)

  // Debounce the search box so every keystroke doesn't hit SQLite.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])

  const range = useMemo(() => {
    const now = new Date()
    if (preset === 'today') {
      const day = todayKey(now)
      return { from: day, to: day }
    }
    if (preset === 'week') {
      const start = new Date(now)
      start.setDate(start.getDate() - start.getDay()) // week starts Sunday
      const end = new Date(start)
      end.setDate(end.getDate() + 6)
      return { from: todayKey(start), to: todayKey(end) }
    }
    if (preset === 'month') {
      return {
        from: dateKey(now.getFullYear(), now.getMonth(), 1),
        to: dateKey(
          now.getFullYear(),
          now.getMonth(),
          daysInMonth(now.getFullYear(), now.getMonth()),
        ),
      }
    }
    if (preset === 'custom') {
      return { from: customFrom, to: customTo ?? customFrom }
    }
    return {}
  }, [preset, customFrom, customTo])

  const filters = useMemo<ReportFilters>(
    () => ({
      from: range.from,
      to: range.to,
      status,
      scope,
      search: debouncedSearch || undefined,
      includeDeleted,
    }),
    [range.from, range.to, status, scope, debouncedSearch, includeDeleted],
  )

  // SQLite is synchronous, so the first page can be derived during render.
  // Keeping it out of state avoids a setState-in-effect cascade and means the
  // list updates the instant a task is completed elsewhere in the app.
  const query = useMemo(
    () => ({ filters, version: refreshKey }),
    [filters, refreshKey],
  )
  const queryKey = `${JSON.stringify(query.filters)}|${query.version}`

  const firstPage = useMemo(() => {
    try {
      return getReportPage(query.filters, PAGE_SIZE, 0)
    } catch (err) {
      console.warn('Reports: failed to load history:', err)
      return { items: [] as ReportTask[], hasMore: false }
    }
  }, [query])

  const summary: TaskHistorySummary = useMemo(() => {
    try {
      return getReportSummary(query.filters)
    } catch (err) {
      console.warn('Reports: failed to load summary:', err)
      return { total: 0, completed: 0, incomplete: 0 }
    }
  }, [query])

  // Pages loaded beyond the first are kept with the query they belong to, so a
  // filter change automatically discards them.
  const extraPage = extra && extra.key === queryKey ? extra : null
  const items = useMemo(
    () => (extraPage ? [...firstPage.items, ...extraPage.items] : firstPage.items),
    [firstPage, extraPage],
  )
  const hasMore = extraPage ? extraPage.hasMore : firstPage.hasMore

  // Converge with the server when the screen opens, then re-query the local
  // mirror. The refresh trigger also updates the screen when a task is
  // completed while it is open.
  useFocusEffect(
    useCallback(() => {
      let active = true
      setSyncing(true)
      void (async () => {
        try {
          await syncAll()
        } catch (err) {
          console.warn('Reports: sync failed:', err)
        } finally {
          if (active) {
            setSyncing(false)
            useTaskRefreshStore.getState().refresh()
          }
        }
      })()
      return () => {
        active = false
      }
    }, []),
  )

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await syncAll()
    } catch (err) {
      console.warn('Reports: refresh sync failed:', err)
    } finally {
      setRefreshing(false)
      useTaskRefreshStore.getState().refresh()
    }
  }, [])

  const loadMore = useCallback(() => {
    if (!hasMore || loadingMore) return
    setLoadingMore(true)
    try {
      const page = getReportPage(filters, PAGE_SIZE, items.length)
      setExtra({
        key: queryKey,
        items: [...(extraPage?.items ?? []), ...page.items],
        hasMore: page.hasMore,
      })
    } catch (err) {
      console.warn('Reports: failed to load more history:', err)
    } finally {
      setLoadingMore(false)
    }
  }, [filters, hasMore, loadingMore, items.length, queryKey, extraPage])

  const sections = useMemo<ReportSection[]>(() => {
    const grouped = new Map<string, ReportTask[]>()
    for (const item of items) {
      const existing = grouped.get(item.date)
      if (existing) existing.push(item)
      else grouped.set(item.date, [item])
    }
    return [...grouped.entries()].map(([title, data]) => ({ title, data }))
  }, [items])

  const completedPct =
    summary.total === 0 ? 0 : Math.round((summary.completed / summary.total) * 100)

  const selectPreset = (next: RangePreset) => {
    if (next === 'custom') {
      setRangeOpen(true)
      return
    }
    setPreset(next)
  }

  const listHeader = (
    <View style={styles.headerBlock}>
      <View style={styles.summaryCard}>
        <View style={styles.summaryRow}>
          <Stat label="Total" value={summary.total} color={colors.ink} />
          <Stat label="Completed" value={summary.completed} color={colors.brandStrong} />
          <Stat label="Incomplete" value={summary.incomplete} color={colors.inkSoft} />
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${completedPct}%` }]} />
        </View>
        <Text style={styles.progressText}>
          {completedPct}% completed
          {summary.total === 0 ? ' — no tasks match these filters' : ''}
        </Text>
      </View>

      <Text style={styles.filterLabel}>Date range</Text>
      <Chips options={DATE_PRESETS} value={preset} onChange={selectPreset} />

      <Text style={styles.filterLabel}>Status</Text>
      <Chips options={STATUS_OPTIONS} value={status} onChange={setStatus} />

      <Text style={styles.filterLabel}>Owner</Text>
      <Chips options={SCOPE_OPTIONS} value={scope} onChange={setScope} />

      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search task titles"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
        {search.length > 0 ? (
          <Pressable
            onPress={() => setSearch('')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.toggleRow}>
        <View style={styles.toggleBody}>
          <Text style={styles.toggleTitle}>Show deleted tasks</Text>
          <Text style={styles.toggleSub}>Includes tasks you removed from your plan.</Text>
        </View>
        <Switch
          value={includeDeleted}
          onValueChange={setIncludeDeleted}
          trackColor={{ false: colors.line, true: colors.brand }}
          accessibilityLabel="Show deleted tasks"
        />
      </View>
    </View>
  )

  const empty = (
    <View style={styles.empty}>
      <Ionicons name="document-text-outline" size={28} color={colors.muted} />
      <Text style={styles.emptyText}>No tasks match these filters.</Text>
    </View>
  )

  const footer = loadingMore ? (
    <ActivityIndicator style={styles.loader} color={colors.brandStrong} />
  ) : hasMore ? (
    <Pressable
      style={({ pressed }) => [styles.loadMore, pressed && styles.pressed]}
      onPress={loadMore}
      accessibilityRole="button"
    >
      <Text style={styles.loadMoreText}>Load more</Text>
    </Pressable>
  ) : items.length > 0 ? (
    <Text style={styles.footerText}>End of history</Text>
  ) : null

  return (
    <View style={styles.screen}>
      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.topTitle}>Reports</Text>
        <View style={styles.topRight}>
          {syncing ? <ActivityIndicator size="small" color={colors.brandStrong} /> : null}
        </View>
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <HistoryRow
            task={item}
            onPress={() => navigation.navigate('TaskDetail', { taskId: item.id })}
          />
        )}
        renderSectionHeader={({ section }) => {
          const done = section.data.filter((t) => t.isCompleted && !t.isDeleted).length
          return (
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{formatDayShort(section.title)}</Text>
              <Text style={styles.sectionCount}>
                {done}/{section.data.length} done
              </Text>
            </View>
          )
        }}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      />

      {rangeOpen ? (
        <DateRangeModal
          visible
          initialStart={customFrom}
          initialEnd={customTo}
          onClose={() => setRangeOpen(false)}
          onApply={(start, end) => {
            setCustomFrom(start)
            setCustomTo(end)
            setPreset('custom')
            setRangeOpen(false)
          }}
        />
      ) : null}
    </View>
  )
}

function Chips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[]
  value: T
  onChange: (next: T) => void
}) {
  return (
    <View style={styles.chipRow}>
      {options.map((option) => {
        const active = option.id === value
        return (
          <Pressable
            key={option.id}
            onPress={() => onChange(option.id)}
            style={({ pressed }) => [
              styles.chip,
              active && styles.chipOn,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.chipText, active && styles.chipTextOn]}>{option.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  )
}

function statusFor(task: ReportTask): { label: string; fg: string; bg: string } {
  if (task.isDeleted) {
    return { label: 'Deleted', fg: colors.danger, bg: colors.dangerSoft }
  }
  if (task.isCompleted) {
    return { label: 'Done', fg: colors.brandStrong, bg: colors.brandSoft }
  }
  if (task.date < todayKey()) {
    return { label: 'Overdue', fg: '#B45309', bg: '#FEF3C7' }
  }
  return { label: 'Open', fg: colors.inkSoft, bg: colors.app }
}

function HistoryRow({ task, onPress }: { task: ReportTask; onPress: () => void }) {
  const status = statusFor(task)
  return (
    <Pressable
      style={({ pressed }) => [styles.item, pressed && !task.isDeleted && styles.pressed]}
      onPress={onPress}
      disabled={task.isDeleted}
      accessibilityRole="button"
      accessibilityLabel={`${task.title}, ${status.label}`}
    >
      <View style={[styles.statusBar, { backgroundColor: status.fg }]} />
      <View style={styles.itemBody}>
        <Text
          style={[styles.itemTitle, task.isCompleted && styles.itemTitleDone]}
          numberOfLines={2}
        >
          {task.title}
        </Text>
        <Text style={styles.itemMeta}>
          {formatTimeAmPm(task.time) || 'No time'}
          {task.is_shared ? ` · ${task.owner_name ?? 'Shared'}` : ''}
        </Text>
      </View>
      <View style={[styles.pill, { backgroundColor: status.bg }]}>
        <Text style={[styles.pillText, { color: status.fg }]}>{status.label}</Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.app },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -spacing.sm,
  },
  topTitle: { flex: 1, fontSize: 18, fontWeight: '800', color: colors.ink },
  topRight: { width: 36, alignItems: 'flex-end' },
  content: { padding: spacing.lg, paddingBottom: 60 },
  headerBlock: { gap: spacing.sm },
  summaryCard: {
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.md,
  },
  summaryRow: { flexDirection: 'row' },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  statLabel: { fontSize: 11, fontWeight: '700', color: colors.inkSoft, letterSpacing: 0.4 },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.app,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: colors.brandStrong },
  progressText: { fontSize: 11, color: colors.inkSoft, fontWeight: '600' },
  filterLabel: {
    marginTop: spacing.xs,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: colors.inkSoft,
    textTransform: 'uppercase',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipOn: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.inkSoft },
  chipTextOn: { color: colors.brandStrong, fontWeight: '700' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    marginTop: spacing.xs,
  },
  searchInput: { flex: 1, fontSize: 14, color: colors.ink, paddingVertical: 0 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    marginTop: spacing.xs,
  },
  toggleBody: { flex: 1, gap: 2 },
  toggleTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  toggleSub: { fontSize: 11, color: colors.inkSoft },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    backgroundColor: colors.app,
  },
  sectionTitle: { fontSize: 13, fontWeight: '800', color: colors.ink },
  sectionCount: { fontSize: 11, fontWeight: '600', color: colors.inkSoft },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  statusBar: { width: 3, alignSelf: 'stretch', borderRadius: 2 },
  itemBody: { flex: 1, gap: 2 },
  itemTitle: { fontSize: 14, fontWeight: '700', color: colors.ink },
  itemTitleDone: { color: colors.inkSoft, textDecorationLine: 'line-through' },
  itemMeta: { fontSize: 11, color: colors.inkSoft },
  pill: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.pill },
  pillText: { fontSize: 10, fontWeight: '800' },
  empty: {
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xl,
    paddingVertical: 40,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  emptyText: { fontSize: 13, color: colors.inkSoft, textAlign: 'center' },
  loader: { marginVertical: spacing.lg },
  loadMore: {
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    marginVertical: spacing.md,
  },
  loadMoreText: { fontSize: 12, fontWeight: '700', color: colors.brandStrong },
  footerText: {
    textAlign: 'center',
    fontSize: 11,
    color: colors.muted,
    marginVertical: spacing.md,
  },
  pressed: { opacity: 0.7 },
})
