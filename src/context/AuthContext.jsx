import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient.js'

const AuthContext = createContext(null)
export const useAuth = () => useContext(AuthContext)

export function homePathFor(role) {
  if (role === 'admin') return '/admin'
  if (role === 'seller') return '/seller'
  return '/'
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [seller, setSeller] = useState(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const userId = session?.user?.id ?? null

  // 1. Track the Supabase session (login, logout, token refresh, password-recovery links).
  useEffect(() => {
    if (!supabase) return undefined
    let active = true
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session)
      if (!data.session) setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (!next) {
        setProfile(null)
        setSeller(null)
        setLoading(false)
      }
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [])

  const loadAccount = useCallback(async (id) => {
    const p = await supabase.from('profiles').select('*').eq('id', id).maybeSingle()
    if (p.error) throw p.error
    let s = null
    if (p.data?.role === 'seller') {
      const r = await supabase.from('sellers').select('*').eq('owner_id', id).maybeSingle()
      if (r.error) throw r.error
      s = r.data
    }
    setProfile(p.data)
    setSeller(s)
  }, [])

  // 2. Load the profile (and shop, for sellers) whenever the signed-in user changes.
  useEffect(() => {
    if (!supabase || !userId) return undefined
    let active = true
    setLoading(true)
    loadAccount(userId)
      .catch((e) => console.error('Could not load account', e))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [userId, loadAccount])

  const signIn = useCallback(async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw error
  }, [])

  // `extra` carries role-specific data. The database trigger reads it to create the profile and,
  // for sellers, the shop. 'admin' can never be requested here: the database ignores it.
  const signUp = useCallback(async ({ email, password, role, fullName, phone, shopName, whatsappNumber }) => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/login`,
        data: {
          role, full_name: fullName, phone: phone || null,
          shop_name: shopName || null, whatsapp_number: whatsappNumber || null,
        },
      },
    })
    if (error) throw error
    // Supabase hides "already registered" by returning a user with no identities.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('User already registered')
    }
    return { signedIn: Boolean(data.session) }
  }, [])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
  }, [])

  const refresh = useCallback(() => (userId ? loadAccount(userId) : Promise.resolve()), [userId, loadAccount])

  const value = useMemo(
    () => ({
      configured: isSupabaseConfigured,
      session, user: session?.user ?? null, profile, seller, role: profile?.role ?? null,
      loading, signIn, signUp, signOut, refresh,
    }),
    [session, profile, seller, loading, signIn, signUp, signOut, refresh],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
