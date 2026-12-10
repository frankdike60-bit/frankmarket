import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useAsync } from '../lib/useAsync.js'
import { applyToSell, fetchMyApplications } from '../lib/api/applications.js'
import { isValidWhatsapp, normalizePhone, formatDate } from '../lib/format.js'
import { ErrorBox, Field, Loading, NotConnected } from '../components/ui.jsx'
import SupportCard from '../components/SupportCard.jsx'

export default function BecomeSeller() {
  const { configured, user, profile, role, loading: authLoading, refresh } = useAuth()
  const apps = useAsync(() => (user ? fetchMyApplications() : []), [user?.id, role])
  const [f, setF] = useState({ shopName: '', whatsapp: '', description: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  if (!configured) return <NotConnected />
  if (authLoading) return <Loading />

  // 1. Visitors: they must have a customer account first.
  if (!user) {
    return (
      <section className="container narrow page">
        <h1>Become a seller</h1>
        <p className="muted">Everyone starts as a customer. Create a free account, then send your seller application. BlitzMarket reviews every application, and your seller dashboard opens only after you are approved.</p>
        <div className="card">
          <div className="actions">
            <Link className="btn btn-primary" to="/register" state={{ from: '/sell' }}>Create account</Link>
            <Link className="btn btn-outline" to="/login" state={{ from: '/sell' }}>I already have an account</Link>
          </div>
        </div>
        <SupportCard message="Hello BlitzMarket, I want to become a seller." />
      </section>
    )
  }

  if (role === 'admin') {
    return <section className="container narrow page"><h1>Become a seller</h1><p className="muted">You are signed in as the administrator. Review applications in the <Link to="/admin/applications">Seller applications</Link> section.</p></section>
  }
  if (role === 'seller') {
    return (
      <section className="container narrow page">
        <h1>You are an approved seller</h1>
        <p className="muted">Your seller account is active.</p>
        <Link className="btn btn-primary" to="/seller">Open seller dashboard</Link>
      </section>
    )
  }

  if (apps.loading && !apps.data) return <Loading />
  const list = apps.data || []
  const pending = list.find((a) => a.status === 'pending')
  const last = list[0]
  const name = profile?.full_name || ''
  const who = `${name ? name + ', ' : ''}${user.email}`

  async function submit(e) {
    e.preventDefault()
    setError(null)
    const whatsapp = normalizePhone(f.whatsapp)
    if (!f.shopName.trim()) return setError(new Error('Enter your shop or business name.'))
    if (!isValidWhatsapp(whatsapp)) return setError(new Error('Enter a valid WhatsApp number, for example 08012345678.'))
    setBusy(true)
    try {
      await applyToSell({ shopName: f.shopName.trim(), whatsapp, description: f.description.trim() })
      await apps.reload()
      await refresh()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  if (pending) {
    return (
      <section className="container narrow page">
        <h1>Application received</h1>
        <div className="card">
          <p><span className="badge badge-pending">Pending approval</span></p>
          <p className="small muted">Submitted {formatDate(pending.created_at)}. You stay a normal customer until BlitzMarket approves you. You can keep shopping meanwhile.</p>
          <div className="box small">
            <span><strong>Shop:</strong> {pending.shop_name}</span>
            <span><strong>WhatsApp:</strong> {pending.whatsapp_number}</span>
            {pending.description && <span><strong>About:</strong> {pending.description}</span>}
          </div>
        </div>
        <SupportCard
          title="Ask for faster approval"
          message={`Hello BlitzMarket, I applied to become a seller.\nName: ${name || '-'}\nEmail: ${user.email}\nShop: ${pending.shop_name}\nPlease approve my seller application.`}
        />
      </section>
    )
  }

  return (
    <section className="container narrow page">
      <h1>Become a seller</h1>
      <p className="muted">Tell us about your business. BlitzMarket reviews every application. Your seller dashboard and product listing unlock only after approval.</p>
      {last?.status === 'rejected' && (
        <div className="alert alert-warn">
          Your last application was not approved{last.admin_note ? `: ${last.admin_note}` : '.'} You can update your details and apply again.
        </div>
      )}
      <form onSubmit={submit} className="form card">
        <p className="small muted">Applying as {who}</p>
        <Field label="Shop or business name" required value={f.shopName} onChange={set('shopName')} maxLength={80} />
        <Field label="Shop WhatsApp number" required inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')} hint="Example: 08012345678" />
        <Field label="What do you sell? (optional)" value={f.description} onChange={set('description')} maxLength={1000} />
        <ErrorBox error={error} />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Submit application'}</button>
      </form>
      <SupportCard message={`Hello BlitzMarket, I want to become a seller.\nName: ${name || '-'}\nEmail: ${user.email}`} />
    </section>
  )
}
