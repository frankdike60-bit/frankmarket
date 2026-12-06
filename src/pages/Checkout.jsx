import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useCart } from '../context/CartContext.jsx'
import { placeOrder } from '../lib/api/orders.js'
import { PAYMENT_METHODS } from '../lib/config.js'
import { formatMoney } from '../lib/format.js'
import { ErrorBox, Field, Loading } from '../components/ui.jsx'

export default function Checkout() {
  const { profile } = useAuth()
  const cart = useCart()
  const navigate = useNavigate()
  const [f, setF] = useState({
    name: profile?.full_name || '', phone: profile?.phone || '',
    address: [profile?.address_line, profile?.city, profile?.state].filter(Boolean).join(', '),
    note: '', paymentMethod: 'pay_on_delivery',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  if (cart.loading && cart.items.length === 0) return <Loading />
  if (cart.items.length === 0) {
    return (
      <section className="container narrow center-block">
        <h1>Nothing to check out</h1>
        <p className="muted">Your cart is empty.</p>
        <Link className="btn btn-primary" to="/shop">Browse products</Link>
      </section>
    )
  }

  // `placedVia` is recorded on the order. In both cases the order is saved in the database first;
  // the WhatsApp button on the next page then opens a ready-written message to each seller.
  async function submit(e, placedVia) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const orders = await placeOrder({ ...f, placedVia })
      const enriched = orders.map((o) => ({
        ...o, delivery_name: f.name, delivery_phone: f.phone, delivery_address: f.address,
      }))
      sessionStorage.setItem('fm_last_orders', JSON.stringify(enriched))
      await cart.refresh()
      navigate('/checkout/done', { replace: true, state: { orders: enriched, via: placedVia } })
    } catch (err) {
      setError(err)
      cart.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="container narrow page">
      <h1>Checkout</h1>
      <form className="form" onSubmit={(e) => submit(e, 'web')}>
        <div className="card">
          <h2 className="h3">Delivery details</h2>
          <Field label="Full name" required value={f.name} onChange={set('name')} maxLength={100} autoComplete="name" />
          <Field label="Phone number" required inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={30} autoComplete="tel" />
          <Field label="Delivery address" required value={f.address} onChange={set('address')} maxLength={400} autoComplete="street-address" hint="House number, street, city, state" />
          <Field label="Note to the seller (optional)" value={f.note} onChange={set('note')} maxLength={500} />
        </div>

        <div className="card">
          <h2 className="h3">Payment</h2>
          {Object.entries(PAYMENT_METHODS).map(([value, label]) => (
            <label className="radio" key={value}>
              <input type="radio" name="pay" value={value} checked={f.paymentMethod === value} onChange={set('paymentMethod')} />
              <span>{label}</span>
            </label>
          ))}
          <p className="small muted">FrankMarket does not take card payments yet. You pay the seller directly; they mark your order as paid.</p>
        </div>

        <div className="card summary">
          {cart.items.map((i) => (
            <div className="between small" key={i.id}><span>{i.quantity} × {i.product.name}</span><span>{formatMoney(i.quantity * i.product.price, i.product.currency)}</span></div>
          ))}
          <div className="between"><strong>Total</strong><strong>{formatMoney(cart.total, cart.currency)}</strong></div>
        </div>

        <ErrorBox error={error} />
        <button className="btn btn-whatsapp btn-block" type="button" disabled={busy} onClick={(e) => submit(e, 'whatsapp')}>
          {busy ? 'Placing order…' : 'Place order and send on WhatsApp'}
        </button>
        <button className="btn btn-outline btn-block" disabled={busy}>Place order without WhatsApp</button>
        <p className="small muted center-text">Either way your order is saved here and the seller sees it in their dashboard.</p>
      </form>
    </section>
  )
}
