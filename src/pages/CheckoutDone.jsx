import { Link, useLocation } from 'react-router-dom'
import { formatMoney } from '../lib/format.js'
import { paymentMethodLabel } from '../lib/config.js'
import BankDetails from '../components/BankDetails.jsx'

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
      <p className="muted">Your order{orders.length > 1 ? 's are' : ' is'} saved. The seller can see it in their dashboard and will confirm it. You can follow its progress under My orders.</p>
      {orders.map((o) => (
        <div className="card" key={o.order_id}>
          <div className="between">
            <h2 className="h3">Order #{o.order_number}</h2>
            <strong>{formatMoney(o.total, o.currency)}</strong>
          </div>
          <p className="small muted">{o.seller_name} · {paymentMethodLabel(o.payment_method)}</p>
          <ul className="plain">
            {o.items.map((i) => <li key={i.name}>{i.quantity} × {i.name}</li>)}
          </ul>
          {o.payment_method === 'bank_transfer' && <BankDetails orderId={o.order_id} autoLoad />}
        </div>
      ))}
      <p><Link className="btn btn-outline" to="/orders">Track my orders</Link>{' '}<Link className="btn btn-outline" to="/shop">Keep shopping</Link></p>
    </section>
  )
}
