import Constants from 'expo-constants'
import * as Sentry from '@sentry/react-native'

const SENTRY_DSN =
  (Constants.expoConfig?.extra?.sentryDsn as string | undefined) ??
  process.env.EXPO_PUBLIC_SENTRY_DSN

export { Sentry }

export function initSentry(): void {
  if (!SENTRY_DSN) {
    console.log('[sentry] No DSN configured — crash reporting disabled')
    return
  }

  Sentry.init({
    dsn: SENTRY_DSN,
    debug: __DEV__,
    sendDefaultPii: false,
    tracesSampleRate: 0.2,
    environment: getEnvironment(),
    beforeSend(event) {
      if (event.breadcrumbs?.length) {
        event.breadcrumbs = event.breadcrumbs.filter((b) => {
          const data = b.data ?? {}
          const hasPii =
            'task_title' in data ||
            'email' in data ||
            'name' in data ||
            'taskTitle' in data
          return !hasPii
        })
      }
      return event
    },
    beforeBreadcrumb(breadcrumb) {
      const data = breadcrumb.data ?? {}
      const clean: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(data)) {
        if (
          key.toLowerCase().includes('task_title') ||
          key.toLowerCase().includes('email') ||
          key.toLowerCase().includes('name')
        ) {
          continue
        }
        clean[key] = value
      }
      breadcrumb.data = clean
      return breadcrumb
    },
  })
}

function getEnvironment(): string {
  const manifest = Constants.manifest2 as unknown as
    | { release_channel?: string }
    | undefined
    | null
  if (manifest?.release_channel) return manifest.release_channel
  if (__DEV__) return 'development'
  return 'production'
}

export function isCrashReportsEnabled(): boolean {
  const client = Sentry.getClient()
  return client?.getOptions().enabled ?? false
}

export function setCrashReportsEnabled(enabled: boolean): void {
  const client = Sentry.getClient()
  if (client) {
    client.getOptions().enabled = enabled
  }
}

const retryCounts = new Map<string, number>()

export function getRetryCount(taskId: string): number {
  return retryCounts.get(taskId) ?? 0
}

export function incrementRetryCount(taskId: string): number {
  const next = getRetryCount(taskId) + 1
  retryCounts.set(taskId, next)
  return next
}

export function clearRetryCount(taskId: string): void {
  retryCounts.delete(taskId)
}

export function addSyncFailureBreadcrumb(
  opType: 'create' | 'update' | 'delete',
  taskId: string,
): void {
  const retryCount = incrementRetryCount(taskId)
  Sentry.addBreadcrumb({
    category: 'sync.failure',
    message: 'Sync op failed',
    data: {
      op_type: opType,
      task_id: taskId,
      retry_count: retryCount,
    },
    level: 'warning',
  })
}
