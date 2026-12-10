import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { deleteDeliveryRate, fetchDeliveryRates, fetchDeliverySettings, saveDeliveryRate, saveDeliverySettings } from '../../lib/api/delivery.js'
import { formatMoney } from '../../lib/format.js'
import { fetchBuyerProtection, fetchFinanceSummary, setBuyerProtection, setCommission } from '../../lib/api/admin.js'
import { NG_STATES } from '../../components/DeliveryArea.jsx'
import { EmptyState, ErrorBox, Field, Loading, Success } from '../../components/ui.jsx'

const toLocalInput = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '')
const num = (v) => (v === '' || v == null ? null : Number(v))

function SettingsForm({ settings, onSaved }) {
  const [f, setF] = useState({
    base_fee: settings.base_fee, per_km_fee: settings.per_km_fee, default_distance_km: settings.default_distance_km,
    allow_unlisted_areas: settings.allow_unlisted_areas, free_delivery_active: settings.free_delivery_active,
    free_delivery_min_order: settings.free_delivery_min_order ?? '', free_delivery_ends_at: toLocalInput(settings.free_delivery_ends_at),
    free_delivery_note: settings.free_delivery_note || '', rider_share_percent: settings.rider_share_percent, min_withdrawal: settings.min_withdrawal,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ok, setOk] = useState(false)
  const set = (k) => (e) => { setOk(false); setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })) }
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null); setOk(false)
    try {
      await saveDeliverySettings({
        base_fee: Number(f.base_fee), per_km_fee: Number(f.per_km_fee), default_distance_km: Number(f.default_distance_km),
        allow_unlisted_areas: f.allow_unlisted_areas, free_delivery_active: f.free_delivery_active,
        free_delivery_min_order: num(f.free_delivery_min_order), free_delivery_ends_at: f.free_delivery_ends_at ? new Date(f.free_delivery_ends_at).toISOString() : null,
        free_delivery_note: f.free_delivery_note, rider_share_percent: Number(f.rider_share_percent), min_withdrawal: Number(f.min_withdrawal),
      })
      setOk(true); onSaved()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form className="card form" onSubmit={save}>
      <h2 className="h3">Delivery charges</h2>
      <p className="small muted">Fee = base fee + (fee per km × distance), unless a route below has a fixed fee. Customers see this fee before they pay.</p>
      <Field label="Base fee (₦)" type="number" min="0" step="1" required value={f.base_fee} onChange={set('base_fee')} />
      <Field label="Fee per kilometre (₦)" type="number" min="0" step="1" required value={f.per_km_fee} onChange={set('per_km_fee')} />
      <Field label="Distance used for areas with no route (km)" type="number" min="0" step="0.5" required value={f.default_distance_km} onChange={set('default_distance_km')} />
      <label className="radio"><input type="checkbox" checked={f.allow_unlisted_areas} onChange={set('allow_unlisted_areas')} /><span>Deliver to areas that have no route below (uses the distance above). Untick to deliver only to listed routes.</span></label>
      <h3 className="h3">Rider pay</h3>
      <Field label="Rider earns this % of the standard delivery fee" type="number" min="0" max="100" step="0.5" required value={f.rider_share_percent} onChange={set('rider_share_percent')} hint="The rest stays with BlitzMarket." />
      <Field label="Minimum withdrawal (₦)" type="number" min="0" step="1" required value={f.min_withdrawal} onChange={set('min_withdrawal')} />
      <h3 className="h3">Free delivery promotion</h3>
      <label className="radio"><input type="checkbox" checked={f.free_delivery_active} onChange={set('free_delivery_active')} /><span><strong>Free delivery is ON</strong> — customers pay no delivery fee. Riders are still paid their share, by BlitzMarket.</span></label>
      <Field label="Only for orders from (₦, optional)" type="number" min="0" step="1" value={f.free_delivery_min_order} onChange={set('free_delivery_min_order')} hint="Applies to each shop’s products total." />
      <Field label="Ends at (optional)" type="datetime-local" value={f.free_delivery_ends_at} onChange={set('free_delivery_ends_at')} hint="Leave empty to keep it on until you switch it off." />
      <Field label="Message shown to customers (optional)" maxLength={200} value={f.free_delivery_note} onChange={set('free_delivery_note')} />
      <ErrorBox error={error} />
      {ok && <Success>Saved. New quotes use these prices straight away.</Success>}
      <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save charges'}</button>
    </form>
  )
}

function RateForm({ rate, onDone, onCancel }) {
  const [f, setF] = useState({
    id: rate?.id, from_state: rate?.from_state || '', to_state: rate?.to_state || '', to_city: rate?.to_city || '',
    distance_km: rate?.distance_km ?? '', fixed_fee: rate?.fixed_fee ?? '', is_active: rate ? rate.is_active : true,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null)
    try { await saveDeliveryRate({ ...f, distance_km: num(f.distance_km), fixed_fee: num(f.fixed_fee) }); onDone() } catch (err) { setError(err) } finally { setBusy(false) }
  }
  const states = (v) => <><option value="">Choose…</option>{NG_STATES.map((s) => <option key={s}>{s}</option>)}{v && !NG_STATES.includes(v) && <option>{v}</option>}</>
  return (
    <form className="card form" onSubmit={save}>
      <h3 className="h3">{rate ? 'Edit route' : 'Add a route'}</h3>
      <label className="field"><span className="field-label">Seller’s state (pick-up)</span><select required value={f.from_state} onChange={set('from_state')}>{states(f.from_state)}</select></label>
      <label className="field"><span className="field-label">Customer’s state (delivery)</span><select required value={f.to_state} onChange={set('to_state')}>{states(f.to_state)}</select></label>
      <Field label="Customer’s city or area (optional)" value={f.to_city} onChange={set('to_city')} hint="Leave empty for the whole state. A city route overrides the state route." />
      <Field label="Distance (km)" type="number" min="0" step="0.5" value={f.distance_km} onChange={set('distance_km')} hint="Used with the base fee and per-km fee." />
      <Field label="Fixed fee (₦, optional)" type="number" min="0" step="1" value={f.fixed_fee} onChange={set('fixed_fee')} hint="If you enter a fixed fee it is used instead of the distance formula." />
      <label className="radio"><input type="checkbox" checked={f.is_active} onChange={set('is_active')} /><span>Active</span></label>
      <ErrorBox error={error} />
      <div className="actions"><button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save route'}</button><button type="button" className="btn btn-outline btn-sm" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

function CommissionForm() {
  const { data, reload } = useAsync(fetchFinanceSummary, [])
  const [v, setV] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ok, setOk] = useState(false)
  if (!data) return null
  const pct = Math.round(Number(data.commission_rate) * 1000) / 10
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null); setOk(false)
    try { await setCommission(Number(v) / 100); setOk(true); setV(''); reload() } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form className="card form" onSubmit={save}>
      <h2 className="h3">Commission</h2>
      <p className="small muted">BlitzMarket keeps this share of the <strong>products</strong> total on every order (never of the delivery fee). Now: <strong>{pct}%</strong>. A change applies to new orders only; old orders keep their rate.</p>
      <Field label="New commission (%)" type="number" min="0" max="50" step="0.1" required value={v} onChange={(e) => { setOk(false); setV(e.target.value) }} />
      <ErrorBox error={error} />
      {ok && <Success>Commission updated for new orders.</Success>}
      <button className="btn btn-primary btn-sm" disabled={busy || v === ''}>{busy ? 'Saving…' : 'Save commission'}</button>
    </form>
  )
}

function ProtectionForm() {
  const { data, reload } = useAsync(fetchBuyerProtection, [])
  const [pct, setPct] = useState(null)
  const [flat, setFlat] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ok, setOk] = useState(false)
  if (!data) return null
  const p = pct ?? data.buyer_protection_percent
  const fl = flat ?? data.buyer_protection_flat
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null); setOk(false)
    try { await setBuyerProtection(Number(p), Number(fl)); setOk(true); setPct(null); setFlat(null); reload() } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form className="card form" onSubmit={save}>
      <h2 className="h3">Buyer Protection fee</h2>
      <p className="small muted">Charged to the buyer on every order, together with the products and delivery. It is <strong>all yours</strong>: it never goes to the seller and no commission is taken from it. It is calculated as a percentage of the products plus an optional flat amount per order. Now: <strong>{Number(data.buyer_protection_percent)}%</strong> + <strong>{formatMoney(data.buyer_protection_flat)}</strong>. Both are 0 until you set them. A change applies to new orders only.</p>
      <Field label="Percentage of products (%)" type="number" min="0" max="20" step="0.1" required value={p} onChange={(e) => { setOk(false); setPct(e.target.value) }} />
      <Field label="Flat amount per order (₦)" type="number" min="0" max="100000" step="1" required value={fl} onChange={(e) => { setOk(false); setFlat(e.target.value) }} />
      <ErrorBox error={error} />
      {ok && <Success>Buyer Protection updated for new orders.</Success>}
      <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Save Buyer Protection'}</button>
    </form>
  )
}

export default function AdminPricing() {
  const settings = useAsync(fetchDeliverySettings, [])
  const rates = useAsync(fetchDeliveryRates, [])
  const [form, setForm] = useState(null)
  const [err, setErr] = useState(null)
  if ((settings.loading && !settings.data) || (rates.loading && !rates.data)) return <Loading />
  const s = settings.data
  const feeFor = (r) => (r.fixed_fee != null ? Number(r.fixed_fee) : s ? Number(s.base_fee) + Number(s.per_km_fee) * Number(r.distance_km || 0) : 0)
  async function remove(r) {
    if (!window.confirm(`Delete the route ${r.from_state} → ${r.to_city ? r.to_city + ', ' : ''}${r.to_state}?`)) return
    setErr(null)
    try { await deleteDeliveryRate(r.id); rates.reload() } catch (e) { setErr(e) }
  }
  return (
    <>
      <ErrorBox error={settings.error || rates.error} onRetry={() => { settings.reload(); rates.reload() }} />
      <CommissionForm />
      <ProtectionForm />
      {s && <SettingsForm settings={s} onSaved={settings.reload} />}
      <h2 className="h3">Routes</h2>
      <p className="small muted">Prices by area. A shop in the “from” state delivering to the “to” state (and city) uses this route.</p>
      <ErrorBox error={err} />
      {form ? <RateForm rate={form === 'new' ? null : form} onDone={() => { setForm(null); rates.reload() }} onCancel={() => setForm(null)} />
        : <p><button className="btn btn-primary btn-sm" onClick={() => setForm('new')}>Add route</button></p>}
      {(rates.data || []).length === 0 && !form && <EmptyState title="No routes yet">Until you add routes, every area uses the base fee plus the per-km fee for the default distance.</EmptyState>}
      {(rates.data || []).map((r) => (
        <div className="card" key={r.id}>
          <div className="between"><strong>{r.from_state} → {r.to_city ? `${r.to_city}, ` : ''}{r.to_state}</strong><span className={`badge ${r.is_active ? 'badge-delivered' : 'badge-cancelled'}`}>{r.is_active ? 'Active' : 'Off'}</span></div>
          <p className="small muted">{r.distance_km != null ? `${r.distance_km} km · ` : ''}{r.fixed_fee != null ? 'fixed fee' : 'distance formula'} → customer pays <strong>{formatMoney(feeFor(r))}</strong></p>
          <div className="actions"><button className="btn btn-outline btn-sm" onClick={() => setForm(r)}>Edit</button><button className="btn btn-danger btn-sm" onClick={() => remove(r)}>Delete</button></div>
        </div>
      ))}
    </>
  )
}
