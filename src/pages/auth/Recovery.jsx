import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { ErrorBox, Field, Loading, NotConnected, Success } from '../../components/ui.jsx'

export function ForgotPassword() {
  const { configured } = useAuth()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [sent, setSent] = useState(false)

  if (!configured) return <NotConnected />

  async function onSubmit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    setBusy(false)
    if (err) setError(err)
    else setSent(true)
  }

  return (
    <section className="container narrow auth-card">
      <h1>Reset your password</h1>
      {sent ? (
        <Success>If an account exists for {email}, a reset link is on its way. Check your inbox.</Success>
      ) : (
        <form onSubmit={onSubmit} className="form">
          <Field label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <ErrorBox error={error} />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
      <p className="small"><Link to="/login">Back to log in</Link></p>
    </section>
  )
}

// Opened from the link in the reset email. Supabase signs the person in temporarily so they can set a new password.
export function ResetPassword() {
  const { configured, user, loading } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  if (!configured) return <NotConnected />
  if (loading) return <Loading />
  if (!user && !done) {
    return (
      <section className="container narrow auth-card">
        <h1>Link expired</h1>
        <p className="muted">This reset link is invalid or has expired.</p>
        <Link className="btn btn-primary" to="/forgot-password">Request a new link</Link>
      </section>
    )
  }

  async function onSubmit(e) {
    e.preventDefault()
    if (password.length < 8) return setError(new Error('Password should be at least 8 characters.'))
    setBusy(true)
    setError(null)
    const { error: err } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (err) setError(err)
    else {
      setDone(true)
      setTimeout(() => navigate('/', { replace: true }), 1500)
    }
  }

  return (
    <section className="container narrow auth-card">
      <h1>Choose a new password</h1>
      {done ? (
        <Success>Password updated. Taking you to BlitzMarket…</Success>
      ) : (
        <form onSubmit={onSubmit} className="form">
          <Field label="New password" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 8 characters" />
          <ErrorBox error={error} />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        </form>
      )}
    </section>
  )
}
