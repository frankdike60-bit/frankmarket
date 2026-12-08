import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { ErrorBox, Field, NotConnected } from '../../components/ui.jsx'

// Everyone registers as a customer. Selling is a separate, admin-approved application (/sell).
export default function Register() {
  const { configured, signUp } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [f, setF] = useState({ fullName: '', email: '', phone: '', password: '', confirm: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [needsConfirm, setNeedsConfirm] = useState(false)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  if (!configured) return <NotConnected />

  async function onSubmit(e) {
    e.preventDefault()
    setError(null)
    if (f.password.length < 8) return setError(new Error('Password should be at least 8 characters.'))
    if (f.password !== f.confirm) return setError(new Error('The two passwords do not match.'))
    setBusy(true)
    try {
      const { signedIn } = await signUp({
        email: f.email, password: f.password, role: 'customer',
        fullName: f.fullName.trim(), phone: f.phone.trim(),
      })
      if (signedIn) navigate(location.state?.from || '/', { replace: true })
      else setNeedsConfirm(true)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  if (needsConfirm) {
    return (
      <section className="container narrow auth-card">
        <h1>Check your email</h1>
        <p>We sent a confirmation link to <strong>{f.email}</strong>. Open it, then <Link to="/login" state={location.state}>log in</Link>.</p>
      </section>
    )
  }

  return (
    <section className="container narrow auth-card">
      <h1>Create your account</h1>
      <p className="muted">Save your cart, place orders and track them in one place. Want to sell? Create your account first, then apply to become a seller.</p>
      <form onSubmit={onSubmit} className="form">
        <Field label="Your full name" required autoComplete="name" value={f.fullName} onChange={set('fullName')} maxLength={100} />
        <Field label="Email" type="email" required autoComplete="email" value={f.email} onChange={set('email')} />
        <Field label="Phone number (optional)" inputMode="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} />
        <Field label="Password" type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={set('password')} hint="At least 8 characters" />
        <Field label="Confirm password" type="password" required autoComplete="new-password" value={f.confirm} onChange={set('confirm')} />
        <ErrorBox error={error} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      <p className="small muted">
        Already have an account? <Link to="/login" state={location.state}>Log in</Link>.
      </p>
    </section>
  )
}
