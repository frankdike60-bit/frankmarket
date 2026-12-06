import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { ErrorBox, Field, NotConnected } from '../../components/ui.jsx'
import { isValidWhatsapp, normalizePhone } from '../../lib/format.js'

// One form for both account types. `seller` switches on the shop fields.
export default function Register({ seller = false }) {
  const { configured, signUp } = useAuth()
  const navigate = useNavigate()
  const [f, setF] = useState({ fullName: '', email: '', phone: '', password: '', confirm: '', shopName: '', whatsapp: '' })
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
    const whatsapp = normalizePhone(f.whatsapp)
    if (seller && !isValidWhatsapp(whatsapp)) {
      return setError(new Error('Enter a valid WhatsApp number, for example 08012345678.'))
    }
    setBusy(true)
    try {
      const { signedIn } = await signUp({
        email: f.email, password: f.password, role: seller ? 'seller' : 'customer',
        fullName: f.fullName.trim(), phone: f.phone.trim(),
        shopName: seller ? f.shopName.trim() : null, whatsappNumber: seller ? whatsapp : null,
      })
      if (signedIn) navigate(seller ? '/seller' : '/', { replace: true })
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
        <p>
          We sent a confirmation link to <strong>{f.email}</strong>. Open it, then{' '}
          <Link to="/login">log in</Link>.
        </p>
        {seller && <p className="muted">After you log in, your shop will wait for FrankMarket approval before it goes live.</p>}
      </section>
    )
  }

  return (
    <section className="container narrow auth-card">
      <h1>{seller ? 'Open your shop' : 'Create your account'}</h1>
      <p className="muted">
        {seller
          ? 'Sell on FrankMarket and receive orders on WhatsApp. New shops are reviewed before they go live.'
          : 'Save your cart, place orders and track them in one place.'}
      </p>
      <form onSubmit={onSubmit} className="form">
        <Field label="Your full name" required autoComplete="name" value={f.fullName} onChange={set('fullName')} maxLength={100} />
        {seller && (
          <>
            <Field label="Shop name" required value={f.shopName} onChange={set('shopName')} maxLength={80} />
            <Field label="Shop WhatsApp number" required inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')}
              hint="Customers send their orders to this number. Example: 08012345678" />
          </>
        )}
        <Field label="Email" type="email" required autoComplete="email" value={f.email} onChange={set('email')} />
        <Field label={seller ? 'Your phone number (optional)' : 'Phone number (optional)'} inputMode="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} />
        <Field label="Password" type="password" required minLength={8} autoComplete="new-password" value={f.password} onChange={set('password')} hint="At least 8 characters" />
        <Field label="Confirm password" type="password" required autoComplete="new-password" value={f.confirm} onChange={set('confirm')} />
        <ErrorBox error={error} />
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Creating account…' : seller ? 'Open my shop' : 'Create account'}
        </button>
      </form>
      <p className="small muted">
        Already have an account? <Link to="/login">Log in</Link>.{' '}
        {seller ? <Link to="/register">I am a customer</Link> : <Link to="/sell">I want to sell</Link>}
      </p>
    </section>
  )
}
