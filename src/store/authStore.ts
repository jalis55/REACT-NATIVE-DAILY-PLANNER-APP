import type { Session, User } from '@supabase/supabase-js'
import { create } from 'zustand'
import { supabase } from '../lib/supabase'
import { clearLocalData } from '../db/database'

export type Profile = {
  id: string
  name: string | null
  email: string | null
  avatar_url: string | null
  created_at: string
}

export type AuthState = {
  session: Session | null
  user: User | null
  profile: Profile | null
  loading: boolean
  error: string | null
}

export type AuthActions = {
  signIn: (email: string, password: string) => Promise<void>
  signUp: (name: string, email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  fetchProfile: (user?: User) => Promise<void>
  clearError: () => void
}

export const useAuthStore = create<AuthState & AuthActions>()((set, get) => ({
  session: null,
  user: null,
  profile: null,
  loading: true,
  error: null,
  clearError: () => set({ error: null }),

  signIn: async (email, password) => {
    set({ error: null })
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
    } catch (e) {
      set({ error: toFriendly(e) })
    }
  },

  signUp: async (name, email, password) => {
    set({ error: null })
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { name } },
      })
      if (error) throw error
      if (!data.session) {
        set({
          error: 'Check your email for a confirmation link to activate your account.',
        })
        return
      }
      await get().fetchProfile(data.session.user)
    } catch (e) {
      set({ error: toFriendly(e) })
    }
  },

  /**
   * Sign out and remove this account's data from the device.
   *
   * supabase-js removes the stored session (and emits `SIGNED_OUT`) even when
   * the server-side revoke fails, so a network drop still logs the user out
   * locally. It only stays signed in if the stored session itself could not be
   * read/removed — in that case we keep the session and reject so the caller can
   * report the failure instead of pretending it worked.
   */
  signOut: async () => {
    set({ error: null })
    try {
      const { error } = await supabase.auth.signOut()
      if (error) {
        // Purely informational: the local session is gone either way.
        console.warn('authStore: remote sign-out failed:', error.message)
      }

      const { data } = await supabase.auth.getSession()
      if (data.session) {
        const message = 'Could not log out. Check your connection and try again.'
        set({ error: message })
        throw new Error(message)
      }

      set({ session: null, user: null, profile: null })
    } catch (e) {
      if (!get().error) set({ error: toFriendly(e) })
      throw e
    }
  },

  fetchProfile: async (user) => {
    const target = user ?? get().user
    if (!target) return
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, name, email, avatar_url, created_at')
        .eq('id', target.id)
        .single()

      if (error) {
        const fallback: Profile = {
          id: target.id,
          name: (target.user_metadata?.name as string) ?? null,
          email: target.email ?? null,
          avatar_url: target.user_metadata?.avatar_url ?? null,
          created_at: target.created_at ?? new Date().toISOString(),
        }
        set({ profile: fallback, error: null })
        return
      }

      const merged: Profile = {
        id: data.id,
        name: data.name ?? (target.user_metadata?.name as string) ?? null,
        email: data.email ?? target.email ?? null,
        avatar_url: data.avatar_url ?? null,
        created_at: data.created_at ?? new Date().toISOString(),
      }
      set({ profile: merged, error: null })
    } catch (e) {
      const fallback: Profile = {
        id: target.id,
        name: (target.user_metadata?.name as string) ?? null,
        email: target.email ?? null,
        avatar_url: target.user_metadata?.avatar_url ?? null,
        created_at: target.created_at ?? new Date().toISOString(),
      }
      set({ profile: fallback })
    }
  },
}))

/**
 * Wipe the device-wide local cache on the way out. Best-effort: a failure here
 * must never block a sign-out, and the DB is recreated lazily on next use.
 */
function clearLocalDataSafely(): void {
  try {
    clearLocalData()
  } catch (err) {
    console.warn('authStore: failed to clear local data:', err)
  }
}

supabase.auth.onAuthStateChange(async (event, session) => {
  const user = session?.user ?? null
  useAuthStore.setState({ session, user })
  if (user) {
    void useAuthStore.getState().fetchProfile()
    return
  }
  useAuthStore.setState({ profile: null })
  // `SIGNED_OUT` also fires on expiry and remote revocation, and Supabase's own
  // docs name it as the place to clear per-user storage.
  if (event === 'SIGNED_OUT') clearLocalDataSafely()
})

supabase.auth.getSession().then(({ data: { session } }) => {
  const user = session?.user ?? null
  useAuthStore.setState({
    session,
    user,
    loading: false,
  })
  if (user) {
    void useAuthStore.getState().fetchProfile()
    return
  }
  // Cold start with no session: drop anything a previous account left behind so
  // it can never surface for the next sign-in.
  clearLocalDataSafely()
})

function toFriendly(error: unknown): string {
  if (!error) return 'Something went wrong. Please try again.'
  const message = (error as { message?: string }).message
  if (!message) return 'Something went wrong. Please try again.'
  if (/network|failed to fetch|unable to resolve/i.test(message)) {
    return 'Network error — check your connection and try again.'
  }
  return message
}
