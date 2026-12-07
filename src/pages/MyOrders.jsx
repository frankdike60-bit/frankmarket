import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAsync } from '../lib/useAsync.js'
import { cancelMyOrder, fetchMyOrders } from '../lib/api/orders.js'
import { startCardPayment } from '../lib/api/payments.js'
import { PAYMENT_METHODS } from '../lib/config.js'
import { buildOrderMessage, formatDate, formatMoney, whatsappLink } from '../lib/format.js'
import { EmptyState, ErrorBox, Loading, StatusBadge } from '../components/ui.jsx'

export default function MyOrders() {
  const { data, loading, error, reload } = useAsync(fetchMyOrders, [])
  const [actionError, setActionError] = useState(null)
  const [busy, setBusy] = useState(null)
  const location = useLocation()
  const payError = location.state?.payError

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
        const message = buildOrderMessage({
          ...o, seller_name: o.seller?.shop_name || 'there',
          items: o.order_items.map((i) => ({ name: i.product_name, quantity: i.quantity, unit_price: i.unit_price })),
        })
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
              Payment: {PAYMENT_METHODS[o.payment_method]} · <StatusBadge status={o.payment_status} kind="payment" />
            </p>
            <p className="small muted">Delivery: {o.delivery_name}, {o.delivery_phone}, {o.delivery_address}</p>
            <div className="actions">
              {o.seller?.whatsapp_number && (
                <a className="btn btn-whatsapp btn-sm" href={whatsappLink(o.seller.whatsapp_number, message)} target="_blank" rel="noopener noreferrer">
                  Message seller on WhatsApp
                </a>
              )}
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
