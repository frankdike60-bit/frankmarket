import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAsync } from '../lib/useAsync.js'
import { cancelMyOrder, fetchMyOrders } from '../lib/api/orders.js'
import { startCardPayment } from '../lib/api/payments.js'
import { fetchOrderDelivery } from '../lib/api/delivery.js'
import OrderTracking from '../components/OrderTracking.jsx'
import BankDetails from '../components/BankDetails.jsx'
import { paymentMethodLabel } from '../lib/config.js'
import { formatDate, formatMoney } from '../lib/format.js'
import { EmptyState, ErrorBox, Loading, StatusBadge } from '../components/ui.jsx'

export default function MyOrders() {
  const { data, loading, error, reload } = useAsync(fetchMyOrders, [])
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

  async function payNow(o) {
    setBusy(o.id)
    setActionError(null)
    try {
      window.location.assign(await startCardPayment([o.id]))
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
      {payError && <ErrorBox error={new Error(payError + ' Your order is saved: tap Pay now on it to try again.')} />}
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
            <div className="between"><strong>Total</strong><strong>{formatMoney(o.total, o.currency)}</strong></div>
            <p className="small">
              Payment: {paymentMethodLabel(o.payment_method)} · <StatusBadge status={o.payment_status} kind="payment" />
            </p>
            {o.payment_method === 'bank_transfer' && o.payment_status === 'unpaid' && o.status !== 'cancelled' && <BankDetails orderId={o.id} />}
            {o.status !== 'pending' && <OrderTracking order={o} delivery={info[o.id]} />}
            <p className="small muted">Delivery: {o.delivery_name}, {o.delivery_phone}, {o.delivery_address}</p>
            <div className="actions">
              {o.payment_method === 'card' && o.payment_status === 'unpaid' && o.status === 'pending' && (
                <button className="btn btn-primary btn-sm" disabled={busy === o.id} onClick={() => payNow(o)}>Pay now</button>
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
