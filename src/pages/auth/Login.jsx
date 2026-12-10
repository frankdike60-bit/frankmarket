import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, homePathFor } from '../../context/AuthContext.jsx'
import { ErrorBox, IconField, NotConnected } from '../../components/ui.jsx'

export default function Login() {
  const { configured, signIn, user, profile, rider, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  // Once signed in and the profile is loaded, go to the right place for the role.
  useEffect(() => {
    if (user && profile && !loading) {
      const from = location.state?.from
      navigate(profile.role === 'customer' && from ? from : rider && profile.role === 'customer' ? '/rider' : homePathFor(profile.role), { replace: true })
    }
  }, [user, profile, rider, loading, navigate, location.state])

  if (!configured) return <NotConnected />

  async function onSubmit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signIn(email, password)
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <section className="container narrow auth-card">
      <h1>Log in</h1>
      <p className="muted">Welcome back to BlitzMarket.</p>
      <form onSubmit={onSubmit} className="form">
        <IconField label="Email" icon="mail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <IconField label="Password" icon="lock" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <ErrorBox error={error} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
      </form>
      <p className="small"><Link to="/forgot-password">Forgot your password?</Link></p>
      <p className="small muted">
        New here? <Link to="/register">Create a customer account</Link> or <Link to="/sell">open a shop</Link>.
      </p>
    </section>
  )
}
