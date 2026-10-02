import type { Session, User } from '@supabase/supabase-js'
import { create } from 'zustand'
import { supabase } from '../lib/supabase'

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
    set({ error: null })
    try {
      const { error } = await supabase.auth.signOut()
      if (error) {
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
    } catch {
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

supabase.auth.onAuthStateChange(async (_event, session) => {
  const user = session?.user ?? null
  useAuthStore.setState({ session, user })
  if (user) {
    void useAuthStore.getState().fetchProfile()
    return
  }
  useAuthStore.setState({ profile: null })
})

supabase.auth.getSession().then(({ data: { session } }) => {
  const user = session?.user ?? null
  useAuthStore.setState({ session, user, loading: false })
  if (user) {
    void useAuthStore.getState().fetchProfile()
  }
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
