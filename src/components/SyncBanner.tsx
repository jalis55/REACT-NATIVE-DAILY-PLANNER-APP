import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSyncStore } from '../store/syncStore'
import { colors, spacing } from '../theme'
import { formatSyncTime } from '../utils/date'

export default function SyncBanner() {
  const { isOnline, isSyncing, pendingOps, lastSyncAt } = useSyncStore()
  const [showSynced, setShowSynced] = useState(false)

  useEffect(() => {
    if (lastSyncAt && !isSyncing && pendingOps === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowSynced(true)
      const timer = setTimeout(() => setShowSynced(false), 4000)
      return () => clearTimeout(timer)
    }
  }, [lastSyncAt, isSyncing, pendingOps])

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
  lastSync: {
    fontSize: 11,
    color: colors.muted,
  },
})
