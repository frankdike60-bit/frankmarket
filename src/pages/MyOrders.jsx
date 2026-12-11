import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAsync } from '../lib/useAsync.js'
import { cancelMyOrder, fetchMyOrders } from '../lib/api/orders.js'
import { startCardPayment } from '../lib/api/payments.js'
import { fetchOrderDelivery, fileComplaint, fetchMyComplaints } from '../lib/api/delivery.js'
import { fetchMyReviews } from '../lib/api/reviews.js'
import { ReviewForm, Stars } from '../components/Reviews.jsx'
import OrderTracking from '../components/OrderTracking.jsx'
import BankDetails from '../components/BankDetails.jsx'
import { paymentMethodLabel } from '../lib/config.js'
import { formatDate, formatMoney } from '../lib/format.js'
import { EmptyState, ErrorBox, Loading, StatusBadge } from '../components/ui.jsx'

const COMPLAINT_TYPES = { late: 'Delivery is late', not_received: 'I did not receive my order', damaged: 'Item arrived damaged', rider_conduct: 'Rider behaviour', extra_charge: 'Rider asked me for money', other: 'Something else' }

function ComplaintForm({ order, existing, onDone }) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState('late')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  if (existing?.status === 'open') return <p className="small muted">Your complaint is with BlitzMarket: {COMPLAINT_TYPES[existing.category]}. We will reply here.</p>
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(null)
    try { await fileComplaint(order.id, category, details.trim()); setOpen(false); setDetails(''); onDone() } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <div>
      {existing && <p className="small muted">Last complaint {existing.status}{existing.admin_note ? `: ${existing.admin_note}` : ''}</p>}
      {!open ? <button className="link-btn" onClick={() => setOpen(true)}>Report a delivery problem</button> : (
        <form className="box form" onSubmit={submit}>
          <label className="field"><span className="field-label">What went wrong?</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>{Object.entries(COMPLAINT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label className="field"><span className="field-label">Tell us more</span>
            <textarea required rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
          </label>
          <ErrorBox error={error} />
          <div className="actions"><button className="btn btn-primary btn-sm" disabled={busy || !details.trim()}>{busy ? 'Sending…' : 'Send to BlitzMarket'}</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(false)}>Cancel</button></div>
        </form>
      )}
    </div>
  )
}

export default function MyOrders() {
  const { data, loading, error, reload } = useAsync(fetchMyOrders, [])
  const complaints = useAsync(() => fetchMyComplaints().catch(() => []), [])
  const reviews = useAsync(() => fetchMyReviews().catch(() => []), [])
  const [actionError, setActionError] = useState(null)
  const [info, setInfo] = useState({})
  const [busy, setBusy] = useState(null)
  const location = useLocation()
  const payError = location.state?.payError

  // Live tracking: look up delivery info for the loaded orders, and refresh everything every 20 seconds.
  const ids = (data || []).map((o) => o.id).join(',')
  useEffect(() => {
    if (!ids) return undefined
    let stop = false
    fetchOrderDelivery(ids.split(',')).then((rows) => { if (!stop) setInfo(Object.fromEntries(rows.map((r) => [r.order_id, r]))) }).catch(() => {})
    return () => { stop = true }
  }, [ids, data])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload() }, 20000)
    return () => clearInterval(t)
  }, [reload])

  async function payNow(o, channel) {
    setBusy(o.id)
    setActionError(null)
    try {
      window.location.assign(await startCardPayment([o.id], channel))
    } catch (e) {
      setActionError(e)
      setBusy(null)
    }
  }

  async function cancel(o) {
    if (!window.confirm(`Cancel order #${o.order_number}?`)) return
    setBusy(o.id)
    setActionError(null)
    try {
      await cancelMyOrder(o.id)
      reload()
    } catch (e) {
      setActionError(e)
    } finally {
      setBusy(null)
    }
  }

  if (loading && !data) return <Loading />

  return (
    <section className="container page">
      <h1>My orders</h1>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {payError && <ErrorBox error={new Error(payError + ' Your order is saved: pay for it again from this page.')} />}
      {data && data.length === 0 && (
        <EmptyState title="No orders yet" action={<Link className="btn btn-primary" to="/shop">Start shopping</Link>}>
          Orders you place will show up here.
        </EmptyState>
      )}
      {(data || []).map((o) => {
        return (
          <div className="card" key={o.id}>
            <div className="between">
              <h2 className="h3">Order #{o.order_number}</h2>
              <StatusBadge status={o.status} />
            </div>
            <p className="small muted">{o.seller?.shop_name || 'Shop'} · {formatDate(o.created_at)}</p>
            <ul className="plain">
              {o.order_items.map((i) => (
                <li key={i.id} className="between"><span>{i.quantity} × {i.product_name}</span><span>{formatMoney(i.unit_price * i.quantity, o.currency)}</span></li>
              ))}
            </ul>
            <div className="between small"><span>Products</span><span>{formatMoney(Number(o.total) - Number(o.delivery_fee || 0) - Number(o.buyer_protection_fee || 0), o.currency)}</span></div>
            <div className="between small"><span>Delivery{o.delivery_free ? ' (free promotion)' : ''}</span><span>{o.delivery_free ? 'Free' : formatMoney(o.delivery_fee || 0, o.currency)}</span></div>
            {Number(o.buyer_protection_fee) > 0 && <div className="between small"><span>Buyer Protection</span><span>{formatMoney(o.buyer_protection_fee, o.currency)}</span></div>}
            <div className="between"><strong>Total</strong><strong>{formatMoney(o.total, o.currency)}</strong></div>
            <p className="small">
              Payment: {paymentMethodLabel(o.payment_method, o.pay_channel)} · <StatusBadge status={o.payment_status} kind="payment" />
            </p>
            {o.payment_method === 'bank_transfer' && o.payment_status === 'unpaid' && o.status !== 'cancelled' && <BankDetails orderId={o.id} />}
            {o.status !== 'pending' && <OrderTracking order={o} delivery={info[o.id]} />}
            {info[o.id]?.confirmation_code && (
              <div className="code-box">
                <span className="small muted">Delivery code — give it to the rider only when you have your parcel</span>
                <strong className="code">{info[o.id].confirmation_code}</strong>
                <span className="small muted">Delivery is already paid. The rider must never ask you for money.</span>
              </div>
            )}
            {info[o.id]?.code_locked && <p className="alert alert-warn">Too many wrong codes were entered for this delivery. Please contact BlitzMarket support.</p>}
            <p className="small muted">Delivery: {o.delivery_name}, {o.delivery_phone}, {o.delivery_address}{o.delivery_state ? `, ${o.delivery_state}` : ''}</p>
            {['assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered'].includes(info[o.id]?.status) || o.status === 'delivered' || o.status === 'shipped'
              ? <ComplaintForm order={o} existing={(complaints.data || []).find((c) => c.order_id === o.id)} onDone={complaints.reload} /> : null}
            {o.status === 'delivered' && o.payment_status === 'paid' && (() => {
              const rv = (reviews.data || []).find((r) => r.order_id === o.id)
              return rv
                ? <p className="small"><Stars value={rv.rating} size={14} /> Thank you for reviewing {o.seller?.shop_name || 'this shop'}.</p>
                : <ReviewForm orderId={o.id} shopName={o.seller?.shop_name} onDone={reviews.reload} />
            })()}
            <div className="actions">
              {o.payment_method === 'card' && o.payment_status === 'unpaid' && o.status === 'pending' && (
                <>
                  <button className="btn btn-primary btn-sm" disabled={busy === o.id} onClick={() => payNow(o, 'card')}>Pay by card</button>
                  <button className="btn btn-outline btn-sm" disabled={busy === o.id} onClick={() => payNow(o, 'transfer')}>Pay by bank transfer</button>
                </>
              )}
              {o.status === 'pending' && o.payment_status !== 'paid' && (
                <button className="btn btn-outline btn-sm" disabled={busy === o.id} onClick={() => cancel(o)}>Cancel order</button>
              )}
            </div>
          </div>
        )
      })}
    </section>
  )
}
