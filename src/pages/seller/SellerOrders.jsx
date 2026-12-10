import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { fetchSellerOrders, setOrderPayment, updateOrderStatus } from '../../lib/api/orders.js'
import { ORDER_STATUS, paymentMethodLabel } from '../../lib/config.js'
import { formatDate, formatMoney } from '../../lib/format.js'
import { fetchOrderDelivery } from '../../lib/api/delivery.js'
import { EmptyState, ErrorBox, Loading, StatusBadge } from '../../components/ui.jsx'

// The only moves the database allows. The buttons mirror its rules.
const NEXT = {
  pending: [['confirmed', 'Confirm order']],
  confirmed: [['processing', 'Start processing']],
  // after processing, a BlitzLogistics rider picks up and delivers (the rider updates these steps)
}
const DELIVERY_LABEL = { assigned: 'assigned', accepted: 'rider accepted', picked_up: 'picked up', on_the_way: 'on the way', delivered: 'delivered' }
const CAN_CANCEL = ['pending', 'confirmed', 'processing']

export default function SellerOrders() {
  const { seller } = useAuth()
  const { data, loading, error, reload } = useAsync(fetchSellerOrders, [])
  const [filter, setFilter] = useState('all')
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [refs, setRefs] = useState({})
  const [info, setInfo] = useState({})
  const ids = (data || []).map((o) => o.id).join(',')
  useEffect(() => {
    if (!ids) return undefined
    let stop = false
    fetchOrderDelivery(ids.split(',')).then((rows) => { if (!stop) setInfo(Object.fromEntries(rows.map((r) => [r.order_id, r]))) }).catch(() => {})
    return () => { stop = true }
  }, [ids])

  async function run(id, fn) {
    setBusy(id)
    setActionError(null)
    try { await fn(); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  if (loading && !data) return <Loading />
  const orders = (data || []).filter((o) => filter === 'all' || o.status === filter)

  return (
    <>
      <h2 className="h3">Orders</h2>
      <div className="chips">
        {['all', ...Object.keys(ORDER_STATUS)].map((s) => (
          <button key={s} className={`chip ${filter === s ? 'chip-on' : ''}`} onClick={() => setFilter(s)}>
            {s === 'all' ? 'All' : ORDER_STATUS[s]}
          </button>
        ))}
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {orders.length === 0 && <EmptyState title="No orders here">Orders from customers will appear in this list.</EmptyState>}
      {orders.map((o) => (
        <div className="card" key={o.id}>
          <div className="between">
            <h3 className="h3">Order #{o.order_number}</h3>
            <StatusBadge status={o.status} />
          </div>
          <p className="small muted">{formatDate(o.created_at)} · placed via {o.placed_via === 'whatsapp' ? 'WhatsApp checkout' : 'website'}</p>
          <ul className="plain">
            {o.order_items.map((i) => (
              <li key={i.id} className="between"><span>{i.quantity} × {i.product_name}</span><span>{formatMoney(i.unit_price * i.quantity, o.currency)}</span></li>
            ))}
          </ul>
          <div className="between"><strong>Products</strong><strong>{formatMoney(Number(o.total) - Number(o.delivery_fee || 0) - Number(o.buyer_protection_fee || 0), o.currency)}</strong></div>
          {Number(o.delivery_fee) > 0 && <p className="small muted">The customer also paid {formatMoney(o.delivery_fee, o.currency)} delivery to BlitzMarket. A BlitzMarket rider collects the parcel from you, so you do not handle delivery money.</p>}
          {Number(o.commission_rate) > 0 && (
            <>
              <div className="between small muted"><span>BlitzMarket fee ({Math.round(Number(o.commission_rate) * 1000) / 10}%)</span><span>− {formatMoney(o.commission_amount, o.currency)}</span></div>
              <div className="between"><strong>You receive</strong><strong>{formatMoney(o.seller_payout, o.currency)}</strong></div>
            </>
          )}
          <div className="box">
            <strong>{o.delivery_name}</strong>
            <div>{o.delivery_phone}</div>
            <div>{o.delivery_address}</div>
            {o.note && <div className="small muted">Note: {o.note}</div>}
          </div>
          <p className="small">
            {paymentMethodLabel(o.payment_method, o.pay_channel)} · <StatusBadge status={o.payment_status} kind="payment" />
            {o.payment_reference && <span className="muted"> · ref {o.payment_reference}</span>}
          </p>
          {['confirmed', 'processing', 'shipped', 'delivered'].includes(o.status) && (
            <p className="small">
              <strong>Delivery:</strong>{' '}
              {info[o.id]?.rider_name
                ? `${info[o.id].rider_name} (${info[o.id].rider_phone}) · ${DELIVERY_LABEL[info[o.id].status]}`
                : info[o.id] ? 'Rider assigned, waiting for acceptance' : o.payment_status === 'paid' ? 'Waiting for BlitzMarket to assign a rider' : 'A rider is assigned after the order is paid'}
            </p>
          )}
          <div className="actions">
            {o.status === 'shipped' && !info[o.id] && <button className="btn btn-primary btn-sm" disabled={busy === o.id} onClick={() => run(o.id, () => updateOrderStatus(o.id, 'delivered'))}>Mark as delivered</button>}
            {(NEXT[o.status] || []).map(([to, label]) => (
              <button key={to} className="btn btn-primary btn-sm" disabled={busy === o.id} onClick={() => run(o.id, () => updateOrderStatus(o.id, to))}>{label}</button>
            ))}
            {CAN_CANCEL.includes(o.status) && !(o.payment_method === 'card' && o.payment_status === 'paid') && (
              <button className="btn btn-danger btn-sm" disabled={busy === o.id}
                onClick={() => window.confirm(`Cancel order #${o.order_number}? Stock will be returned.`) && run(o.id, () => updateOrderStatus(o.id, 'cancelled'))}>
                Cancel order
              </button>
            )}
          </div>
          {o.payment_method === 'card' && o.status !== 'cancelled' && (
            <div className="pay-row">
              <span className="small muted">Card payments are confirmed automatically by Paystack.</span>
              {o.payment_status === 'paid' && (
                <button className="btn btn-outline btn-sm" disabled={busy === o.id}
                  onClick={() => window.confirm('Only mark as refunded after you have actually refunded the customer. Continue?') && run(o.id, () => setOrderPayment(o.id, 'refunded'))}>Mark as refunded</button>
              )}
            </div>
          )}
          {o.payment_method !== 'card' && o.status !== 'cancelled' && (
            <div className="pay-row">
              {o.payment_status !== 'paid' ? (
                <>
                  <input placeholder="Payment reference (optional)" value={refs[o.id] || ''} maxLength={100}
                    onChange={(e) => setRefs((r) => ({ ...r, [o.id]: e.target.value }))} />
                  <button className="btn btn-outline btn-sm" disabled={busy === o.id} onClick={() => run(o.id, () => setOrderPayment(o.id, 'paid', refs[o.id]))}>Mark as paid</button>
                </>
              ) : (
                <button className="btn btn-outline btn-sm" disabled={busy === o.id} onClick={() => run(o.id, () => setOrderPayment(o.id, 'unpaid'))}>Mark as unpaid</button>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  )
}
