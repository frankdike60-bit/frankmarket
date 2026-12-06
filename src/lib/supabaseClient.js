import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// True only when real credentials are present in .env
export const isSupabaseConfigured = Boolean(
  url && anonKey && !url.includes('YOUR-PROJECT') && !anonKey.includes('YOUR-ANON'),
)

// Created lazily-safe: if not configured we export null so features can show an honest
// "backend not connected" state instead of failing silently.
export const supabase = isSupabaseConfigured ? createClient(url, anonKey) : null
