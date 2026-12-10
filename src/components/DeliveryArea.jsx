import { useEffect, useState } from 'react'
import { quoteDelivery } from '../lib/api/delivery.js'
import { formatMoney, friendlyError } from '../lib/format.js'
import { Icon } from './Icons.jsx'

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
      <label className="pick-card" htmlFor={`${idPrefix}-state`}>
        <span className="pick-text">
          <span className="pick-label">Deliver to (state)</span>
          <span className={`pick-value${area.state ? '' : ' placeholder'}`}>{area.state || 'Choose state'}</span>
        </span>
        <Icon name="chevron" size={20} />
        <select id={`${idPrefix}-state`} value={area.state} onChange={set('state')} required aria-label="Deliver to (state)">
          <option value="">Choose your state…</option>
          {NG_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      <label className="pick-card pick-input" htmlFor={`${idPrefix}-city`}>
        <span className="pick-text">
          <span className="pick-label">City or area (optional)</span>
          <input id={`${idPrefix}-city`} value={area.city} onChange={set('city')} maxLength={80} placeholder="For example Ikeja" />
        </span>
      </label>
    </div>
  )
}

// Product price, delivery, Buyer Protection and total, always shown as separate lines. All amounts come from the server quote.
export function FeeSummary({ subtotal, quote, currency = 'NGN', loading, error, needArea }) {
  if (needArea) return <p className="small muted">Choose your state to see the delivery charge before you pay.</p>
  if (error) return <p className="alert alert-error">{error}</p>
  const shops = quote?.shops || []
  const prot = Number(quote?.protection_total || 0)
  return (
    <div className="fee-summary" aria-live="polite">
      <div className="fee-row"><span className="fee-ic"><Icon name="tag" size={18} /></span><span className="fee-name">Product price</span><span className="fee-amt">{formatMoney(subtotal, currency)}</span></div>
      {loading && !quote ? <div className="fee-row muted"><span className="fee-ic"><Icon name="truck" size={18} /></span><span className="fee-name">Delivery Fee</span><span className="fee-amt">Calculating…</span></div> : quote && (
        <>
          {shops.length > 1
            ? shops.map((s) => (
              <div className="fee-row" key={s.seller_id}><span className="fee-ic"><Icon name="truck" size={18} /></span><span className="fee-name">Delivery · {s.shop_name}</span><span className="fee-amt">{s.free ? <><s className="muted">{formatMoney(s.standard_fee, currency)}</s> Free</> : formatMoney(s.fee, currency)}</span></div>
            ))
            : <div className="fee-row"><span className="fee-ic"><Icon name="truck" size={18} /></span><span className="fee-name">Delivery Fee{shops[0]?.free ? ' (free promotion)' : ''}</span><span className="fee-amt">{shops[0]?.free ? <><s className="muted">{formatMoney(shops[0].standard_fee, currency)}</s> Free</> : formatMoney(quote.delivery_total, currency)}</span></div>}
          <div className="fee-row"><span className="fee-ic"><Icon name="shield" size={18} /></span><span className="fee-name">Buyer Protection</span><span className="fee-amt">{formatMoney(prot, currency)}</span></div>
          <div className="between total-line"><strong>Total to pay</strong><strong>{formatMoney(quote.total, currency)}</strong></div>
          {shops.some((s) => s.promo_note) && <p className="small muted">{shops.find((s) => s.promo_note).promo_note}</p>}
        </>
      )}
    </div>
  )
}
