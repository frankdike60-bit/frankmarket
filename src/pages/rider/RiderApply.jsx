import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { applyAsRider, fetchMyRiderApplications, uploadMyRiderDoc, uploadMyRiderPhoto } from '../../lib/api/delivery.js'
import { isValidWhatsapp, normalizePhone, formatDate } from '../../lib/format.js'
import { NG_STATES } from '../../components/DeliveryArea.jsx'
import { ErrorBox, Field, Loading, NotConnected } from '../../components/ui.jsx'

export default function RiderApply() {
  const { configured, user, profile, role, rider, loading: authLoading, refresh } = useAuth()
  const apps = useAsync(() => (user ? fetchMyRiderApplications() : []), [user?.id])
  const [f, setF] = useState({ fullName: profile?.full_name || '', phone: profile?.phone || '', whatsapp: '', vehicle: '', plate: '', state: '', city: '' })
  const [photo, setPhoto] = useState(null)
  const [idDoc, setIdDoc] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  if (!configured) return <NotConnected />
  if (authLoading) return <Loading />
  if (!user) {
    return (
      <section className="container narrow page">
        <h1>Ride with BlitzLogistics</h1>
        <p className="muted">Deliver orders in your area and earn on every completed delivery. Create a free account first, then send your rider application. BlitzMarket checks every rider before they can receive deliveries.</p>
        <div className="card"><div className="actions">
          <Link className="btn btn-primary" to="/register" state={{ from: '/rider/apply' }}>Create account</Link>
          <Link className="btn btn-outline" to="/login" state={{ from: '/rider/apply' }}>I already have an account</Link>
        </div></div>
      </section>
    )
  }
  if (rider) return <section className="container narrow page"><h1>You are a BlitzLogistics rider</h1><Link className="btn btn-primary" to="/rider">Open rider dashboard</Link></section>
  if (role !== 'customer') return <section className="container narrow page"><h1>Ride with BlitzLogistics</h1><p className="muted">Only customer accounts can apply to be a rider. Use a separate account for riding.</p></section>
  if (apps.loading && !apps.data) return <Loading />
  const list = apps.data || []
  const pending = list.find((a) => a.status === 'pending')
  const last = list[0]

  async function submit(e) {
    e.preventDefault(); setError(null)
    const whatsapp = normalizePhone(f.whatsapp)
    const phone = normalizePhone(f.phone)
    if (!f.fullName.trim()) return setError(new Error('Enter your full name.'))
    if (!isValidWhatsapp(phone)) return setError(new Error('Enter a valid phone number.'))
    if (!isValidWhatsapp(whatsapp)) return setError(new Error('Enter a valid WhatsApp number.'))
    if (!f.state) return setError(new Error('Choose the state you ride in.'))
    if (!photo || !idDoc) return setError(new Error('Upload your photo and a photo of your ID.'))
    setBusy(true)
    try {
      const photoPath = await uploadMyRiderPhoto(user.id, photo)
      const idDocPath = await uploadMyRiderDoc(user.id, idDoc)
      await applyAsRider({ ...f, fullName: f.fullName.trim(), phone: f.phone.trim(), whatsapp, photoPath, idDocPath })
      await apps.reload(); await refresh()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }

  return (
    <section className="container narrow page">
      <h1>Ride with BlitzLogistics</h1>
      <p className="muted">BlitzMarket collects delivery fees from customers and pays you after each confirmed delivery. You never collect money from customers.</p>
      {pending ? (
        <div className="card"><span className="badge badge-pending">Pending approval</span>
          <p className="small muted">Your application was sent {formatDate(pending.created_at)}. BlitzMarket will review your photo and ID, and your rider dashboard opens as soon as you are approved.</p></div>
      ) : (
        <form className="form card" onSubmit={submit}>
          {last?.status === 'rejected' && <p className="alert alert-warn">Your last application was not approved{last.admin_note ? `: ${last.admin_note}` : ''}. You can apply again.</p>}
          <Field label="Full name (as on your ID)" required value={f.fullName} onChange={set('fullName')} maxLength={100} />
          <Field label="Phone number" required inputMode="tel" value={f.phone} onChange={set('phone')} hint="Customers tap this to call you." />
          <Field label="WhatsApp number" required inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')} />
          <label className="field"><span className="field-label">State you ride in</span>
            <select required value={f.state} onChange={set('state')}><option value="">Choose…</option>{NG_STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <Field label="City or area" value={f.city} onChange={set('city')} maxLength={80} />
          <Field label="Vehicle (bike, car…)" value={f.vehicle} onChange={set('vehicle')} maxLength={80} />
          <Field label="Plate number (optional)" value={f.plate} onChange={set('plate')} maxLength={20} />
          <label className="field"><span className="field-label">Your photo (clear face)</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" required onChange={(e) => setPhoto(e.target.files?.[0] || null)} /></label>
          <label className="field"><span className="field-label">Photo of your ID (NIN slip, licence, voter or passport)</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" required onChange={(e) => setIdDoc(e.target.files?.[0] || null)} />
            <span className="small muted">Only BlitzMarket administrators can open this file.</span></label>
          <ErrorBox error={error} />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Send application'}</button>
        </form>
      )}
    </section>
  )
}
