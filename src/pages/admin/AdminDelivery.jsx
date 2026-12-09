import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import {
  assignRider, completeDeliveryByAdmin, reinstateRider, suspendRider, fetchDeliveries, fetchDeliveryQueue, fetchRidersOverview, riderPhotoUrl, saveRider, uploadRiderPhoto,
} from '../../lib/api/delivery.js'
import { formatDate, formatMoney, whatsappLink } from '../../lib/format.js'
import { EmptyState, ErrorBox, Field, Loading } from '../../components/ui.jsx'
import { Icon } from '../../components/Icons.jsx'

const LIVE = ['assigned', 'accepted', 'picked_up', 'on_the_way']
const LABEL = { assigned: 'Waiting for rider to accept', accepted: 'Accepted', picked_up: 'Picked up', on_the_way: 'On the way', delivered: 'Delivered', rejected: 'Rejected by rider', reassigned: 'Reassigned', cancelled: 'Cancelled' }
const BADGE = { assigned: 'badge-pending', accepted: 'badge-confirmed', picked_up: 'badge-shipped', on_the_way: 'badge-shipped', delivered: 'badge-delivered', rejected: 'badge-cancelled', reassigned: 'badge-cancelled', cancelled: 'badge-cancelled' }

function AssignPanel({ orderId, riders, currentRiderId, onDone, onCancel }) {
  const [riderId, setRiderId] = useState('')
  const [eta, setEta] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const options = riders.filter((r) => r.is_active && r.id !== currentRiderId)
  async function go() {
    setBusy(true); setError(null)
    try { await assignRider(orderId, riderId, Number(eta) || null); onDone() } catch (e) { setError(e) } finally { setBusy(false) }
  }
  return (
    <div className="box">
      <label className="field"><span className="field-label">Choose a rider</span>
        <select value={riderId} onChange={(e) => setRiderId(e.target.value)}>
          <option value="">Select…</option>
          {options.map((r) => <option key={r.id} value={r.id}>{r.full_name} — {r.active_deliveries > 0 ? `busy (${r.active_deliveries})` : 'available'}</option>)}
        </select>
      </label>
      <label className="field"><span className="field-label">Estimated delivery time in minutes (optional)</span>
        <input type="number" inputMode="numeric" min="1" value={eta} onChange={(e) => setEta(e.target.value)} />
      </label>
      {options.length === 0 && <p className="small warn">No active riders yet. Add one in the Riders tab.</p>}
      <ErrorBox error={error} />
      <div className="actions">
        <button className="btn btn-primary btn-sm" disabled={!riderId || busy} onClick={go}>{busy ? 'Assigning…' : 'Assign rider'}</button>
        <button className="btn btn-outline btn-sm" onClick={onCancel}>Close</button>
      </div>
    </div>
  )
}

function RiderForm({ rider, onDone, onCancel }) {
  const [f, setF] = useState({
    email: '', fullName: rider?.full_name || '', phone: rider?.phone || '', whatsapp: rider?.whatsapp_number || '',
    vehicle: rider?.vehicle || '', active: rider ? rider.is_active : true,
  })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const photoPath = file ? await uploadRiderPhoto(file) : null
      await saveRider({ id: rider?.id, email: f.email, fullName: f.fullName, phone: f.phone, whatsapp: f.whatsapp.replace(/\D/g, ''), vehicle: f.vehicle, photoPath, active: f.active })
      onDone()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="form card">
      <h3 className="h3">{rider ? `Edit ${rider.full_name}` : 'Add a delivery rider'}</h3>
      {!rider && <Field label="Rider’s account email" type="email" required value={f.email} onChange={set('email')} hint="The rider must first create a normal account on the website with this email." />}
      <Field label="Full name" required value={f.fullName} onChange={set('fullName')} maxLength={100} />
      <Field label="Phone number" required inputMode="tel" value={f.phone} onChange={set('phone')} hint="Customers tap this to call the rider." />
      <Field label="WhatsApp number" required inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')} hint="International digits, for example 2348012345678" />
      <Field label="Vehicle (optional)" value={f.vehicle} onChange={set('vehicle')} maxLength={80} />
      <label className="field"><span className="field-label">Profile photo {rider?.photo_path ? '(choose a new one to replace)' : ''}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </label>
      <label className="radio"><input type="checkbox" checked={f.active} onChange={(e) => setF((s) => ({ ...s, active: e.target.checked }))} /><span>Active (can receive deliveries)</span></label>
      <ErrorBox error={error} />
      <div className="actions">
        <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save rider'}</button>
        <button type="button" className="btn btn-outline btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

export default function AdminDelivery() {
  const queue = useAsync(fetchDeliveryQueue, [])
  const deliveries = useAsync(fetchDeliveries, [])
  const riders = useAsync(fetchRidersOverview, [])
  const [tab, setTab] = useState('queue')
  const [panel, setPanel] = useState(null) // order id with open assign panel
  const [form, setForm] = useState(null) // 'new' | rider
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)

  const reloadAll = () => { queue.reload(); deliveries.reload(); riders.reload() }
  const ridersList = riders.data || []
  const all = deliveries.data || []
  const q = queue.data || []
  const active = all.filter((d) => LIVE.includes(d.status))
  const done = all.filter((d) => d.status === 'delivered')
  const closed = all.filter((d) => ['cancelled', 'rejected', 'reassigned'].includes(d.status))
  const available = ridersList.filter((r) => r.is_active && r.active_deliveries === 0).length
  const busyCount = ridersList.filter((r) => r.is_active && r.active_deliveries > 0).length

  async function toggle(r) {
    setBusy(r.id); setActionError(null)
    try {
      if (r.is_active) {
        const reason = window.prompt(`Suspend ${r.full_name}? They will stop receiving deliveries and cannot withdraw. Reason (the rider sees it):`, '')
        if (reason === null) return
        await suspendRider(r.id, reason)
      } else await reinstateRider(r.id)
      reloadAll()
    } catch (e) { setActionError(e) } finally { setBusy(null) }
  }
  async function forceComplete(d) {
    const note = window.prompt(`Finish order #${d.order?.order_number} without the customer’s code? The rider is paid. Say why (kept in the audit log):`, '')
    if (!note || !note.trim()) return
    setBusy(d.id); setActionError(null)
    try { await completeDeliveryByAdmin(d.id, note.trim()); reloadAll() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  if ((queue.loading && !queue.data) || (deliveries.loading && !deliveries.data)) return <Loading />
  const err = queue.error || deliveries.error || riders.error

  const DeliveryCard = ({ d }) => (
    <div className="card">
      <div className="between"><h3 className="h3">Order #{d.order?.order_number}</h3><span className={`badge ${BADGE[d.status]}`}>{LABEL[d.status]}</span></div>
      <p className="small muted">{d.order?.seller?.shop_name} → {d.order?.delivery_name}, {d.order?.delivery_address}</p>
      <p className="small">Rider: <strong>{d.rider?.full_name}</strong> · {d.rider?.phone} · assigned {formatDate(d.assigned_at)}</p>
      {d.estimated_delivery_at && LIVE.includes(d.status) && <p className="small">ETA {formatDate(d.estimated_delivery_at)}</p>}
      {d.delivered_at && <p className="small">Delivered {formatDate(d.delivered_at)}</p>}
      {d.reject_reason && <p className="small muted">Reason: {d.reject_reason}</p>}
      {d.status === 'delivered' && <p className="small muted">Rider earning {d.rider_earning != null ? formatMoney(d.rider_earning) : '—'}{d.confirmed_by_admin ? ' · confirmed by admin, not by code' : ' · confirmed with customer code'}</p>}
      {['picked_up', 'on_the_way'].includes(d.status) && d.code_attempts > 0 && <p className="small warn">{d.code_attempts} wrong code attempt{d.code_attempts === 1 ? '' : 's'}{d.code_attempts >= 5 ? ' — locked' : ''}</p>}
      {LIVE.includes(d.status) && (
        <>
          <div className="actions"><button className="btn btn-outline btn-sm" onClick={() => setPanel(panel === d.order_id ? null : d.order_id)}>Reassign rider</button>
            {['picked_up', 'on_the_way'].includes(d.status) && <button className="btn btn-outline btn-sm" disabled={busy === d.id} onClick={() => forceComplete(d)}>Confirm delivered (admin)</button>}</div>
          {panel === d.order_id && <AssignPanel orderId={d.order_id} riders={ridersList} currentRiderId={d.rider_id} onDone={() => { setPanel(null); reloadAll() }} onCancel={() => setPanel(null)} />}
        </>
      )}
    </div>
  )

  return (
    <>
      <div className="stat-grid">
        <div className="stat"><strong>{q.length}</strong><span>Orders needing a rider</span></div>
        <div className="stat"><strong>{active.length}</strong><span>Active deliveries</span></div>
        <div className="stat"><strong>{available}</strong><span>Riders available</span></div>
        <div className="stat"><strong>{busyCount}</strong><span>Riders busy</span></div>
      </div>
      <div className="chips">
        {[['queue', `Needs rider (${q.length})`], ['active', `Active (${active.length})`], ['done', `Completed (${done.length})`], ['closed', `Cancelled (${closed.length})`], ['riders', `Riders (${ridersList.length})`]].map(([k, l]) => (
          <button key={k} className={`chip ${tab === k ? 'chip-on' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
        <button className="chip" onClick={reloadAll}>Refresh</button>
      </div>
      <ErrorBox error={err} onRetry={reloadAll} />
      <ErrorBox error={actionError} />

      {tab === 'queue' && (
        <>
          {q.length === 0 && <EmptyState title="No orders waiting for a rider">Paid orders that the seller has confirmed will appear here.</EmptyState>}
          {q.map((o) => (
            <div className="card" key={o.order_id}>
              <div className="between"><h3 className="h3">Order #{o.order_number}</h3><span className="badge badge-confirmed">{o.status}</span></div>
              <p className="small muted">{o.shop_name} · {formatMoney(o.total, o.currency)} · {formatDate(o.created_at)}</p>
              <p className="small">{o.delivery_name}, {o.delivery_phone}<br />{o.delivery_address}</p>
              {o.last_rejection && <p className="small warn">A rider rejected this order: {o.last_rejection}</p>}
              <div className="actions"><button className="btn btn-primary btn-sm" onClick={() => setPanel(panel === o.order_id ? null : o.order_id)}>Assign rider</button></div>
              {panel === o.order_id && <AssignPanel orderId={o.order_id} riders={ridersList} onDone={() => { setPanel(null); reloadAll() }} onCancel={() => setPanel(null)} />}
            </div>
          ))}
        </>
      )}
      {tab === 'active' && (active.length === 0 ? <EmptyState title="No active deliveries" /> : active.map((d) => <DeliveryCard key={d.id} d={d} />))}
      {tab === 'done' && (done.length === 0 ? <EmptyState title="No completed deliveries yet" /> : done.map((d) => <DeliveryCard key={d.id} d={d} />))}
      {tab === 'closed' && (closed.length === 0 ? <EmptyState title="Nothing here" /> : closed.map((d) => <DeliveryCard key={d.id} d={d} />))}

      {tab === 'riders' && (
        <>
          {form ? (
            <RiderForm rider={form === 'new' ? null : form} onDone={() => { setForm(null); reloadAll() }} onCancel={() => setForm(null)} />
          ) : (
            <p><button className="btn btn-primary btn-sm" onClick={() => setForm('new')}>Add rider</button></p>
          )}
          {ridersList.length === 0 && !form && <EmptyState title="No riders yet">Add your first delivery rider.</EmptyState>}
          {ridersList.map((r) => {
            const photo = riderPhotoUrl(r.photo_path)
            const state = !r.is_active ? [r.verified_at ? 'Suspended' : 'Inactive', 'badge-cancelled'] : r.active_deliveries > 0 ? ['Busy', 'badge-pending'] : ['Available', 'badge-delivered']
            return (
              <div className="card" key={r.id}>
                <div className="rider-card">
                  {photo ? <img className="rider-photo" src={photo} alt={r.full_name} /> : <span className="rider-photo rider-photo-empty"><Icon name="user" size={26} /></span>}
                  <div className="rider-info">
                    <div className="between"><strong>{r.full_name}</strong><span className={`badge ${state[1]}`}>{state[0]}</span></div>
                    <span className="small muted">{r.email} · {r.phone}{r.vehicle ? ` · ${r.vehicle}` : ''}</span>
                    <span className="small muted">{r.active_deliveries} in progress · {r.completed_deliveries} completed · balance {formatMoney(r.balance)}{r.verified_at ? ' · verified' : ''}</span>
                    {r.suspended_reason && <span className="small warn">Suspended: {r.suspended_reason}</span>}
                    <div className="actions">
                      <button className="btn btn-outline btn-sm" onClick={() => setForm(r)}>Edit</button>
                      <button className={`btn btn-sm ${r.is_active ? 'btn-danger' : 'btn-primary'}`} disabled={busy === r.id} onClick={() => toggle(r)}>{r.is_active ? 'Suspend' : 'Reinstate'}</button>
                      <a className="btn btn-whatsapp btn-sm" target="_blank" rel="noopener noreferrer" href={whatsappLink(r.whatsapp_number)}>WhatsApp</a>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </>
      )}
    </>
  )
}
