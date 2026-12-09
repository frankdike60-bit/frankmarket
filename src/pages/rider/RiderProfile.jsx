import { useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { riderPhotoUrl, riderUpdateProfile, uploadMyRiderPhoto } from '../../lib/api/delivery.js'
import { isValidWhatsapp, normalizePhone } from '../../lib/format.js'
import { ErrorBox, Field, Success } from '../../components/ui.jsx'
import { Icon } from '../../components/Icons.jsx'

export default function RiderProfile() {
  const { user, rider, refresh } = useAuth()
  const [f, setF] = useState({ phone: rider.phone || '', whatsapp: rider.whatsapp_number || '', vehicle: rider.vehicle || '', plate: rider.plate_number || '' })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ok, setOk] = useState(false)
  const set = (k) => (e) => { setOk(false); setF((s) => ({ ...s, [k]: e.target.value })) }
  const photo = riderPhotoUrl(rider.photo_path)

  async function save(e) {
    e.preventDefault(); setError(null); setOk(false)
    const whatsapp = normalizePhone(f.whatsapp)
    if (!isValidWhatsapp(whatsapp)) return setError(new Error('Enter a valid WhatsApp number.'))
    setBusy(true)
    try {
      const photoPath = file ? await uploadMyRiderPhoto(user.id, file) : null
      await riderUpdateProfile({ ...f, whatsapp, photoPath })
      await refresh(); setFile(null); setOk(true)
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form className="card form" onSubmit={save}>
      <div className="rider-head">
        {photo ? <img className="rider-photo" src={photo} alt="" /> : <span className="rider-photo rider-photo-empty"><Icon name="user" size={26} /></span>}
        <div><strong>{rider.full_name}</strong>
          <p className="small muted">{rider.verified_at ? 'Verified rider' : 'Not verified'} · {rider.is_active ? 'Active' : 'Suspended'}</p></div>
      </div>
      {!rider.is_active && <p className="alert alert-warn">Your rider account is suspended{rider.suspended_reason ? `: ${rider.suspended_reason}` : ''}. You cannot receive deliveries. Contact FrankMarket support.</p>}
      <p className="small muted">Your name can only be changed by FrankMarket, because it must match your ID. Customers see your name, photo and phone number once you accept a delivery.</p>
      <Field label="Phone number" required inputMode="tel" value={f.phone} onChange={set('phone')} />
      <Field label="WhatsApp number" required inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')} />
      <Field label="Vehicle" value={f.vehicle} onChange={set('vehicle')} maxLength={80} />
      <Field label="Plate number" value={f.plate} onChange={set('plate')} maxLength={20} />
      <label className="field"><span className="field-label">New profile photo (optional)</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
      <ErrorBox error={error} />
      {ok && <Success>Profile saved.</Success>}
      <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </form>
  )
}
