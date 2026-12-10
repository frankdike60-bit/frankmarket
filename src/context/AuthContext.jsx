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
  const [rider, setRider] = useState(null)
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
        setRider(null)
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
    // A rider is a registered account the admin has linked in the Delivery section.
    const rd = await supabase.from('riders').select('*').eq('user_id', id).maybeSingle()
    setProfile(p.data)
    setSeller(s)
    setRider(rd.data && rd.data.is_active ? rd.data : null)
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

  // `extra` carries role-specific data. The database trigger creates the profile and always makes it a customer.
  // Seller access only comes from an admin approving a seller application.
  const signUp = useCallback(async ({ email, password, fullName, phone }) => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/login`,
        data: {
          full_name: fullName, phone: phone || null,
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

  // Email code flow: the code is typed in on the site (works with Supabase "Confirm email" on).
  const verifySignupCode = useCallback(async (email, code) => {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: String(code).trim(), type: 'signup' })
    if (error) throw error
  }, [])
  const resendSignupCode = useCallback(async (email) => {
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() })
    if (error) throw error
  }, [])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
  }, [])

  const refresh = useCallback(() => (userId ? loadAccount(userId) : Promise.resolve()), [userId, loadAccount])

  const value = useMemo(
    () => ({
      configured: isSupabaseConfigured,
      session, user: session?.user ?? null, profile, seller, rider, role: profile?.role ?? null,
      loading, signIn, signUp, verifySignupCode, resendSignupCode, signOut, refresh,
    }),
    [session, profile, seller, rider, loading, signIn, signUp, verifySignupCode, resendSignupCode, signOut, refresh],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
