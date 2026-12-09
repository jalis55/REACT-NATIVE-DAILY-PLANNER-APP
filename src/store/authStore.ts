import { isAuthRetryableFetchError, type Session, type User } from '@supabase/supabase-js'
import { create } from 'zustand'
import { Platform } from 'react-native'
import { getPendingOpsCount, getQueuedOps, prepareBrowserDatabase } from '../db/database'
import { readOfflineSession, supabase } from '../lib/supabase'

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

  signOut: async () => {
    if (getPendingOpsCount() > 0) {
      throw new Error('There are unsynced task changes on this device. Sync or review them before signing out.')
    }
    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
    } catch (e) {
      await supabase.auth.signOut({ scope: 'local' })
      // Even if revoking the session server-side fails (offline, expired
      // token), auth-js clears the persisted session locally — the user IS
      // signed out. Don't leave a stale error to show on the login screen.
      console.warn('Auth: server sign-out failed, clearing local session anyway:', e)
    } finally {
      set({ session: null, user: null, profile: null, error: null })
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

      if (get().user?.id !== target.id) return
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
    } catch {
      if (get().user?.id !== target.id) return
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

let sessionVersion = 0

async function applySession(session: Session | null): Promise<void> {
  const version = ++sessionVersion
  if (session && Platform.OS === 'web') {
    try {
      await prepareBrowserDatabase()
    } catch (error) {
      if (version === sessionVersion) useAuthStore.setState({ loading: false, error: toFriendly(error) })
      return
    }
    if (version !== sessionVersion) return
  }
  if (session && getPendingOpsCount() > 0 &&
      getQueuedOps().some((op) => JSON.parse(op.payload).owner_id !== session.user.id)) {
    useAuthStore.setState({
      session: null, user: null, profile: null, loading: false,
      error: 'Sign in with the account that has unsynced changes on this device.',
    })
    return
  }
  const user = session?.user ?? null
  useAuthStore.setState({ session, user, loading: false, ...(user ? {} : { profile: null }) })
  if (user) void useAuthStore.getState().fetchProfile(user)
}

supabase.auth.onAuthStateChange((event, session) => {
  // INITIAL_SESSION can be null after a retryable token refresh failure.
  // Let the bootstrap below check the SDK's retained session in that case.
  if (event !== 'INITIAL_SESSION') void applySession(session)
})

void supabase.auth.getSession().then(async ({ data: { session }, error }) => {
  if (!useAuthStore.getState().loading) return
  if (error && isAuthRetryableFetchError(error)) {
    session = await readOfflineSession()
    if (!useAuthStore.getState().loading) return
  }
  await applySession(session)
}).catch((error: unknown) => {
  useAuthStore.setState({ loading: false, error: toFriendly(error) })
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
