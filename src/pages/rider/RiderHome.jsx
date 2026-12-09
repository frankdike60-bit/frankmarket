import { useEffect, useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { fetchRiderDeliveries, riderUpdateDelivery, riderPhotoUrl } from '../../lib/api/delivery.js'
import { formatDate, formatMoney, whatsappLink, normalizePhone } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'
import { Icon } from '../../components/Icons.jsx'
import RiderEarnings from './RiderEarnings.jsx'
import RiderProfile from './RiderProfile.jsx'

const LIVE = ['assigned', 'accepted', 'picked_up', 'on_the_way']
const LABEL = { assigned: 'New delivery', accepted: 'Accepted', picked_up: 'Picked up', on_the_way: 'On the way', delivered: 'Delivered', rejected: 'Rejected', reassigned: 'Reassigned', cancelled: 'Cancelled' }
const BADGE = { assigned: 'badge-pending', accepted: 'badge-confirmed', picked_up: 'badge-shipped', on_the_way: 'badge-shipped', delivered: 'badge-delivered', rejected: 'badge-cancelled', reassigned: 'badge-cancelled', cancelled: 'badge-cancelled' }
const maps = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`

export default function RiderHome() {
  const { rider } = useAuth()
  const { data, loading, error, reload } = useAsync(fetchRiderDeliveries, [])
  const [tab, setTab] = useState('active')
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [eta, setEta] = useState({})
  const [codes, setCodes] = useState({})

  // New assignments appear without reloading: refresh every 20 seconds.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload() }, 20000)
    return () => clearInterval(t)
  }, [reload])

  async function act(d, action, extra = {}) {
    setBusy(d.delivery_id); setActionError(null)
    try {
      const res = await riderUpdateDelivery(d.delivery_id, action, { etaMinutes: Number(eta[d.delivery_id]) || null, ...extra })
      if (res && res.ok === false) {
        setCodes((s) => ({ ...s, [d.delivery_id]: '' }))
        setActionError(new Error(res.error === 'code_locked' ? 'code_locked' : 'wrong_code'))
        reload()
        return
      }
      setCodes((s) => ({ ...s, [d.delivery_id]: '' }))
      reload()
    } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  if (loading && !data) return <Loading />
  const all = data || []
  const rows = all.filter((d) => (tab === 'active' ? LIVE.includes(d.status) : !LIVE.includes(d.status)))
  const photo = riderPhotoUrl(rider?.photo_path)

  return (
    <section className="container narrow page">
      <div className="rider-head">
        {photo ? <img className="rider-photo" src={photo} alt="" /> : <span className="rider-photo rider-photo-empty"><Icon name="user" size={26} /></span>}
        <div><h1 className="dash-title">Rider dashboard</h1><p className="muted small">{rider?.full_name}</p></div>
      </div>
      <div className="chips">
        <button className={`chip ${tab === 'active' ? 'chip-on' : ''}`} onClick={() => setTab('active')}>Active ({all.filter((d) => LIVE.includes(d.status)).length})</button>
        <button className={`chip ${tab === 'history' ? 'chip-on' : ''}`} onClick={() => setTab('history')}>History ({all.filter((d) => d.status === 'delivered').length} done)</button>
        <button className={`chip ${tab === 'earnings' ? 'chip-on' : ''}`} onClick={() => setTab('earnings')}>Earnings</button>
        <button className={`chip ${tab === 'profile' ? 'chip-on' : ''}`} onClick={() => setTab('profile')}>Profile</button>
      </div>
      <p className="small notice">FrankMarket has already collected the delivery fee. Never ask a customer for money. If a customer is asked to pay you, they can report it.</p>
      {tab === 'earnings' && <RiderEarnings />}
      {tab === 'profile' && <RiderProfile />}
      {(tab === 'active' || tab === 'history') && <>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {rows.length === 0 && <EmptyState title={tab === 'active' ? 'No deliveries right now' : 'No past deliveries'}>{tab === 'active' ? 'When FrankMarket assigns you an order it will appear here.' : 'Completed and cancelled deliveries will be listed here.'}</EmptyState>}
      {rows.map((d) => (
        <div className="card" key={d.delivery_id}>
          <div className="between">
            <h2 className="h3">Order #{d.order_number}</h2>
            <span className={`badge ${BADGE[d.status]}`}>{LABEL[d.status]}</span>
          </div>
          <p className="small muted">Assigned {formatDate(d.assigned_at)} · You earn <strong>{formatMoney(d.your_earning, d.currency)}</strong> for this delivery</p>
          {d.customer_address && (
            <>
              <div className="box">
                <span className="small muted">Deliver to</span>
                <strong>{d.customer_name}</strong>
                <span>{d.customer_address}</span>
                <span>{d.customer_phone}</span>
                {d.note && <span className="small muted">Note: {d.note}</span>}
                <div className="actions">
                  <a className="btn btn-primary btn-sm" href={`tel:${d.customer_phone}`}><Icon name="phoneCall" size={16} />&nbsp;Call customer</a>
                  <a className="btn btn-whatsapp btn-sm" target="_blank" rel="noopener noreferrer" href={whatsappLink(normalizePhone(d.customer_phone), `Hello, I am your FrankMarket rider for order #${d.order_number}.`)}>WhatsApp</a>
                  <a className="btn btn-outline btn-sm" target="_blank" rel="noopener noreferrer" href={maps(d.customer_address)}><Icon name="pin" size={16} />&nbsp;Open map</a>
                </div>
              </div>
              <div className="box">
                <span className="small muted">Pick up from</span>
                <strong>{d.shop_name}</strong>
                {d.pickup_address && <span>{d.pickup_address}</span>}
                <div className="actions">
                  {d.shop_whatsapp && <a className="btn btn-whatsapp btn-sm" target="_blank" rel="noopener noreferrer" href={whatsappLink(d.shop_whatsapp, `Hello, I am the FrankMarket rider for order #${d.order_number}.`)}>WhatsApp seller</a>}
                  {d.pickup_address && <a className="btn btn-outline btn-sm" target="_blank" rel="noopener noreferrer" href={maps(d.pickup_address)}><Icon name="pin" size={16} />&nbsp;Open map</a>}
                </div>
              </div>
            </>
          )}
          <ul className="plain small">{(d.items || []).map((i, k) => <li key={k}>{i.quantity} × {i.name}</li>)}</ul>
          {d.estimated_delivery_at && LIVE.includes(d.status) && <p className="small"><strong>Estimated delivery:</strong> {formatDate(d.estimated_delivery_at)}</p>}
          {['assigned', 'accepted', 'picked_up'].includes(d.status) && (
            <label className="small muted">Estimated time to deliver, in minutes (optional)
              <input type="number" inputMode="numeric" min="1" max="1440" value={eta[d.delivery_id] || ''} onChange={(e) => setEta((s) => ({ ...s, [d.delivery_id]: e.target.value }))} />
            </label>
          )}
          <div className="actions">
            {d.status === 'assigned' && (
              <>
                <button className="btn btn-primary btn-sm" disabled={busy === d.delivery_id} onClick={() => act(d, 'accept')}>Accept delivery</button>
                <button className="btn btn-danger btn-sm" disabled={busy === d.delivery_id}
                  onClick={() => { const r = window.prompt('Why can you not take this delivery? (optional)', ''); if (r !== null) act(d, 'reject', { reason: r }) }}>Reject</button>
              </>
            )}
            {d.status === 'accepted' && <button className="btn btn-primary btn-sm" disabled={busy === d.delivery_id} onClick={() => act(d, 'picked_up')}>Mark as picked up</button>}
            {d.status === 'picked_up' && <button className="btn btn-primary btn-sm" disabled={busy === d.delivery_id} onClick={() => act(d, 'on_the_way')}>I am on the way</button>}
          </div>
          {['picked_up', 'on_the_way'].includes(d.status) && (
            d.code_locked
              ? <p className="alert alert-warn">Too many wrong codes. FrankMarket support must confirm this delivery. Do not hand over any money.</p>
              : (
                <div className="box">
                  <label className="field"><span className="field-label">Customer’s 6-digit delivery code</span>
                    <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" placeholder="______" value={codes[d.delivery_id] || ''}
                      onChange={(e) => setCodes((s) => ({ ...s, [d.delivery_id]: e.target.value.replace(/\D/g, '') }))} />
                    <span className="small muted">The customer shows this code in their FrankMarket app when they receive the parcel.</span></label>
                  <button className="btn btn-accent btn-sm" disabled={busy === d.delivery_id || (codes[d.delivery_id] || '').length !== 6}
                    onClick={() => act(d, 'delivered', { code: codes[d.delivery_id] })}>Confirm delivered</button>
                </div>
              )
          )}
        </div>
      ))}
      </>}
    </section>
  )
}
