import { useEffect, useState } from 'react'
import { quoteDelivery } from '../lib/api/delivery.js'
import { formatMoney, friendlyError } from '../lib/format.js'

export const NG_STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'FCT Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo',
  'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara']

const KEY = 'fm_ship_to'
export function loadArea(profile) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (saved && typeof saved.state === 'string') return { state: saved.state, city: saved.city || '' }
  } catch { /* private mode */ }
  return { state: NG_STATES.includes(profile?.state) ? profile.state : '', city: profile?.city || '' }
}
export function saveArea(a) { try { localStorage.setItem(KEY, JSON.stringify(a)) } catch { /* ignore */ } }

// Asks the server what delivery will cost for the current cart. The browser never computes a fee.
export function useDeliveryQuote(area, cartSignature) {
  const [state, setState] = useState({ quote: null, error: null, loading: false })
  useEffect(() => {
    if (!area.state) { setState({ quote: null, error: null, loading: false }); return undefined }
    let stop = false
    setState((s) => ({ ...s, loading: true, error: null }))
    const t = setTimeout(() => {
      quoteDelivery(area.state, area.city.trim())
        .then((quote) => { if (!stop) setState({ quote, error: null, loading: false }) })
        .catch((e) => { if (!stop) setState({ quote: null, error: friendlyError(e), loading: false }) })
    }, 350)
    return () => { stop = true; clearTimeout(t) }
  }, [area.state, area.city, cartSignature])
  return state
}

export function AreaPicker({ area, onChange, idPrefix = 'area' }) {
  const set = (k) => (e) => { const a = { ...area, [k]: e.target.value }; onChange(a); saveArea(a) }
  return (
    <div className="area-picker">
      <label className="field" htmlFor={`${idPrefix}-state`}><span className="field-label">Deliver to (state)</span>
        <select id={`${idPrefix}-state`} value={area.state} onChange={set('state')} required>
          <option value="">Choose your state…</option>
          {NG_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <label className="field" htmlFor={`${idPrefix}-city`}><span className="field-label">City or area (optional)</span>
        <input id={`${idPrefix}-city`} value={area.city} onChange={set('city')} maxLength={80} placeholder="For example Ikeja" />
      </label>
    </div>
  )
}

// Products, delivery and total, always shown as separate lines.
export function FeeSummary({ subtotal, quote, currency = 'NGN', loading, error, needArea }) {
  if (needArea) return <p className="small muted">Choose your state to see the delivery charge before you pay.</p>
  if (error) return <p className="alert alert-error">{error}</p>
  const shops = quote?.shops || []
  return (
    <div className="fee-summary" aria-live="polite">
      <div className="between"><span>Products</span><span>{formatMoney(subtotal, currency)}</span></div>
      {loading && !quote ? <div className="between small muted"><span>Delivery</span><span>Calculating…</span></div> : quote && (
        <>
          {shops.length > 1
            ? shops.map((s) => (
              <div className="between small" key={s.seller_id}><span>Delivery · {s.shop_name}</span><span>{s.free ? <><s className="muted">{formatMoney(s.standard_fee, currency)}</s> Free</> : formatMoney(s.fee, currency)}</span></div>
            ))
            : <div className="between"><span>Delivery{shops[0]?.free ? ' (free promotion)' : ''}</span><span>{shops[0]?.free ? <><s className="muted">{formatMoney(shops[0].standard_fee, currency)}</s> Free</> : formatMoney(quote.delivery_total, currency)}</span></div>}
          <div className="between total-line"><strong>Total to pay</strong><strong>{formatMoney(quote.total, currency)}</strong></div>
          {shops.some((s) => s.promo_note) && <p className="small muted">{shops.find((s) => s.promo_note).promo_note}</p>}
        </>
      )}
      <p className="small muted">The delivery charge is paid to BlitzLogistics together with your products. Riders never ask for extra money.</p>
    </div>
  )
}
