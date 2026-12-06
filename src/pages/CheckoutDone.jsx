import { Link, useLocation } from 'react-router-dom'
import { buildOrderMessage, formatMoney, whatsappLink } from '../lib/format.js'
import { PAYMENT_METHODS } from '../lib/config.js'

function readSaved() {
  try {
    return JSON.parse(sessionStorage.getItem('fm_last_orders') || '[]')
  } catch {
    return []
  }
}

export default function CheckoutDone() {
  const { state } = useLocation()
  const orders = state?.orders || readSaved()

  if (orders.length === 0) {
    return (
      <section className="container narrow center-block">
        <h1>No recent order</h1>
        <Link className="btn btn-primary" to="/orders">See my orders</Link>
      </section>
    )
  }

  return (
    <section className="container narrow page">
      <h1>Order placed ✅</h1>
      <p className="muted">Your order{orders.length > 1 ? 's are' : ' is'} saved. Tap the green button to send the details to the seller on WhatsApp so you can agree on delivery.</p>
      {orders.map((o) => (
        <div className="card" key={o.order_id}>
          <div className="between">
            <h2 className="h3">Order #{o.order_number}</h2>
            <strong>{formatMoney(o.total, o.currency)}</strong>
          </div>
          <p className="small muted">{o.seller_name} · {PAYMENT_METHODS[o.payment_method]}</p>
          <ul className="plain">
            {o.items.map((i) => <li key={i.name}>{i.quantity} × {i.name}</li>)}
          </ul>
          <a className="btn btn-whatsapp btn-block" target="_blank" rel="noopener noreferrer"
            href={whatsappLink(o.whatsapp_number, buildOrderMessage(o))}>
            Send order to {o.seller_name} on WhatsApp
          </a>
        </div>
      ))}
      <p><Link className="btn btn-outline" to="/orders">Track my orders</Link>{' '}<Link className="btn btn-outline" to="/shop">Keep shopping</Link></p>
    </section>
  )
}
