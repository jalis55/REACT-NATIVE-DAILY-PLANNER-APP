import { Alert } from '../utils/alert'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSyncStore } from '../store/syncStore'
import { colors, spacing } from '../theme'
import { inspectTaskConflict, resolveTaskConflict } from '../services/syncService'
import { formatDateLabel, formatSyncTime, formatTimeAmPm, isPastDate } from '../utils/date'

export default function SyncBanner() {
  const { isOnline, isSyncing, pendingOps, lastSyncAt, failedCount, conflictIds } = useSyncStore()
  const [showSynced, setShowSynced] = useState(false)

  useEffect(() => {
    if (lastSyncAt && !isSyncing && pendingOps === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowSynced(true)
      const timer = setTimeout(() => setShowSynced(false), 4000)
      return () => clearTimeout(timer)
    }
  }, [lastSyncAt, isSyncing, pendingOps])

  const reviewConflict = async (taskId: string) => {
    try {
      const review = await inspectTaskConflict(taskId)
      const describe = (row: typeof review.local | null) => row
        ? `${row.title || 'Untitled task'} · ${formatDateLabel(row.task_date)} · ${formatTimeAmPm(row.task_time) || 'Any time'} · ${row.is_deleted ? 'Deleted' : row.status === 'completed' ? 'Completed' : 'Pending'}`
        : 'Task is absent'
      const copyDay = isPastDate(review.local.task_date) ? ' The copy will appear in today’s plan.' : ''
      Alert.alert('Review sync conflict',
        `On this device: ${describe(review.local)}

On the server: ${describe(review.remote)}

Keep the server version and save your local details as a separate task.${copyDay}`,
        [
          { text: 'Later', style: 'cancel' },
          { text: 'Save both', onPress: () => {
            void resolveTaskConflict(review).catch((error: unknown) => {
              Alert.alert('Could not save both versions', error instanceof Error ? error.message : 'Try again.')
            })
          } },
        ],
      )
    } catch (error) {
      Alert.alert('Could not review changes', error instanceof Error ? error.message : 'Try again when connected.')
    }
  }

  if (!isOnline) {
    return (
      <View style={styles.offlineBanner}>
        <Text style={styles.offlineText}>You&apos;re offline — changes will sync later</Text>
      </View>
    )
  }

  const showPending = pendingOps > 0 && !isSyncing
  const showSyncNotice = showSynced && !isSyncing && pendingOps === 0 && lastSyncAt

  if (isSyncing || showPending || showSyncNotice) {
    return (
      <View style={styles.container}>
        {isSyncing && (
          <View style={styles.syncBar}>
            <View style={[styles.syncIndicator, styles.syncAnimating]} />
          </View>
        )}
        {failedCount > 0 && (
          <Text accessibilityLiveRegion="polite" style={styles.pendingText}>Some tasks could not sync. Your changes are saved on this device.</Text>
        )}
        {conflictIds.length > 0 && (
          <Pressable accessibilityRole="button" onPress={() => void reviewConflict(conflictIds[0])}>
            <Text style={styles.reviewText}>Review sync conflict{conflictIds.length === 1 ? '' : 's'}</Text>
          </Pressable>
        )}
        {showPending && (
          <Text style={styles.pendingText}>{pendingOps} change{pendingOps === 1 ? '' : 's'} pending sync</Text>
        )}
        {showSyncNotice && (
          <Text style={styles.lastSync}>Synced {formatSyncTime(lastSyncAt)}</Text>
        )}
      </View>
    )
  }

  return null
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  offlineBanner: {
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginHorizontal: spacing.lg,
    borderRadius: 12,
    marginBottom: spacing.sm,
  },
  offlineText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 600,
  },
  syncBar: {
    width: '100%',
    height: 3,
    backgroundColor: colors.line,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: spacing.xs,
  },
  syncIndicator: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.brandStrong,
  },
  syncAnimating: {
    opacity: 0.5,
  },
  pendingText: {
    fontSize: 11,
    fontWeight: 600,
    color: colors.inkSoft,
  },
  reviewText: { color: colors.brandStrong, fontWeight: 700, paddingVertical: spacing.sm },
  lastSync: {
    fontSize: 11,
    color: colors.muted,
  },
})
