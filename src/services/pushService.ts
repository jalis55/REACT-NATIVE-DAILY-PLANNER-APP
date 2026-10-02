import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { supabase } from '../lib/supabase'

// Foreground behavior: show banner + list, play sound. Set once at import so
// pushes are visible while the app is open (Step 3.7).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

const ANDROID_CHANNEL_ID = 'collab-updates'

function resolveProjectId(): string | undefined {
  const expoConfig = Constants.expoConfig as
    | { extra?: { eas?: { projectId?: string } } }
    | null
    | undefined
  const easConfig = Constants.easConfig as { projectId?: string } | null | undefined
  return expoConfig?.extra?.eas?.projectId ?? easConfig?.projectId
}

/**
 * Register this device for collab push (Step 3.7).
 * - Physical device only (push tokens don't exist on simulators).
 * - Requests permissions; on deny returns null without throwing.
 * - Upserts the Expo push token into device_tokens (self-only RLS).
 * Safe to call on every sign-in; failures only warn (push is best-effort).
 */
export async function registerPushToken(userId: string): Promise<string | null> {
  try {
    if (!Device.isDevice) {
      console.log('[PushService] Skipping: not a physical device')
      return null
    }

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: 'Collaboration updates',
        importance: Notifications.AndroidImportance.DEFAULT,
      })
    }

    const { status: existing } = await Notifications.getPermissionsAsync()
    const finalStatus =
      existing === 'granted' ? existing : (await Notifications.requestPermissionsAsync()).status
    if (finalStatus !== 'granted') {
      console.log('[PushService] Permission denied')
      return null
    }

    // projectId attributes the token to this EAS project; undefined falls back
    // to the legacy manifest resolution (works before `eas init`).
    const projectId = resolveProjectId()
    const { data: token } = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    )

    const { error } = await supabase
      .from('device_tokens')
      .upsert({ user_id: userId, token }, { onConflict: 'user_id,token' })
    if (error) throw error

    console.log('[PushService] Registered push token')
    return token
  } catch (err) {
    console.warn('[PushService] Registration failed (push is best-effort):', err)
    return null
  }
}

/** Remove this device's token on sign-out so a signed-out device gets no pushes. */
export async function unregisterPushToken(userId: string, token: string): Promise<void> {
  try {
    await supabase.from('device_tokens').delete().eq('user_id', userId).eq('token', token)
  } catch (err) {
    console.warn('[PushService] Unregister failed:', err)
  }
}
