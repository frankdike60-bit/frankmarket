import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { ErrorBox, IconField, NotConnected } from '../../components/ui.jsx'

// Everyone registers as a customer. Selling is a separate, admin-approved application (/sell).
export default function Register() {
  const { configured, signUp, verifySignupCode, resendSignupCode } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [f, setF] = useState({ fullName: '', email: '', phone: '', password: '', confirm: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [needsConfirm, setNeedsConfirm] = useState(false)
  const [code, setCode] = useState('')
  const [info, setInfo] = useState(null)
  const [wait, setWait] = useState(0)
  useEffect(() => { if (wait <= 0) return undefined; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t) }, [wait])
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
      else { setNeedsConfirm(true); setWait(60) }
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  async function onVerify(e) {
    e.preventDefault()
    setError(null); setInfo(null)
    if (!/^\d{6,8}$/.test(code.trim())) return setError(new Error('Enter the code from your email (numbers only).'))
    setBusy(true)
    try {
      await verifySignupCode(f.email, code)
      navigate(location.state?.from || '/', { replace: true })
    } catch (err) {
      setError(new Error(/expired|invalid/i.test(err.message || '') ? 'That code is wrong or has expired. Check it, or tap "Send a new code".' : err.message))
    } finally {
      setBusy(false)
    }
  }

  async function onResend() {
    setError(null); setInfo(null)
    try {
      await resendSignupCode(f.email)
      setInfo('A new code was sent. Check your inbox and spam folder.')
      setWait(60)
    } catch (err) {
      setError(err)
    }
  }

  if (needsConfirm) {
    return (
      <section className="container narrow auth-card">
        <h1>Enter your code</h1>
        <p>We sent a verification code to <strong>{f.email}</strong>. Type it below to finish creating your account.</p>
        <form onSubmit={onVerify} className="form">
          <IconField label="Verification code" icon="lock" inputMode="numeric" autoComplete="one-time-code" required maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <ErrorBox error={error} />
          {info && <p className="small" role="status">{info}</p>}
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Checking…' : 'Verify and continue'}</button>
        </form>
        <p className="small muted">
          Didn't get it? Check spam. <button type="button" className="link-btn" onClick={onResend} disabled={wait > 0}>{wait > 0 ? `Send a new code (${wait}s)` : 'Send a new code'}</button>
        </p>
        <p className="small muted">Wrong email? <button type="button" className="link-btn" onClick={() => { setNeedsConfirm(false); setCode(''); setError(null) }}>Go back</button></p>
      </section>
    )
  }

  return (
    <section className="container narrow auth-card">
      <div className="auth-logo"><img src="/brand-48.png" alt="" width="64" height="64" /></div>
      <h1>Create your account</h1>
      <p className="muted">Save your cart, place orders and track them in one place. Want to sell? Create your account first, then apply to become a seller.</p>
      <form onSubmit={onSubmit} className="form">
        <IconField label="Your full name" icon="user" required autoComplete="name" value={f.fullName} onChange={set('fullName')} maxLength={100} />
        <IconField label="Email" icon="mail" type="email" required autoComplete="email" value={f.email} onChange={set('email')} />
        <IconField label="Phone number (optional)" icon="phone" inputMode="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} />
        <IconField label="Password" icon="lock" type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={set('password')} hint="At least 8 characters" />
        <IconField label="Confirm password" icon="lock" type="password" required autoComplete="new-password" value={f.confirm} onChange={set('confirm')} />
        <ErrorBox error={error} />
        <button className="btn btn-primary btn-block btn-lg" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        <p className="small muted center-text">By creating an account you agree to our <Link to="/terms" target="_blank">Terms &amp; Conditions</Link> and <Link to="/privacy" target="_blank">Privacy Policy</Link>.</p>
      </form>
      <p className="small muted">
        Already have an account? <Link to="/login" state={location.state}>Log in</Link>.
      </p>
    </section>
  )
}
