import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useCart } from '../context/CartContext.jsx'
import { placeOrder } from '../lib/api/orders.js'
import { startCardPayment } from '../lib/api/payments.js'
import { fetchCartPaymentOptions } from '../lib/api/payouts.js'
import { PAYMENT_METHODS } from '../lib/config.js'
import { formatMoney } from '../lib/format.js'
import { ErrorBox, Field, Loading } from '../components/ui.jsx'
import { AreaPicker, FeeSummary, loadArea, useDeliveryQuote } from '../components/DeliveryArea.jsx'

export default function Checkout() {
  const { profile } = useAuth()
  const cart = useCart()
  const navigate = useNavigate()
  const [f, setF] = useState({
    name: profile?.full_name || '', phone: profile?.phone || '',
    address: [profile?.address_line, profile?.city, profile?.state].filter(Boolean).join(', '),
    note: '', paymentMethod: 'card',
  })
  const [area, setArea] = useState(() => loadArea(profile))
  const sig = cart.items.map((i) => i.id + ':' + i.quantity).join(',')
  const dq = useDeliveryQuote(area, sig)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))
  // Card / bank transfer are only offered when every seller in the cart has added a payout account.
  const [options, setOptions] = useState({ card: true, bank_transfer: true })
  const cartSize = cart.items.length
  useEffect(() => {
    let stop = false
    fetchCartPaymentOptions().then((o) => { if (!stop && o) setOptions(o) }).catch(() => {})
    return () => { stop = true }
  }, [cartSize])
  const cardOk = options.card !== false
  const noPayment = !cardOk
  const quoteReady = !!dq.quote && !dq.error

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

  // The order is saved in the database first (placedVia is always 'web' now).
  async function submit(e, placedVia) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const orders = await placeOrder({ ...f, state: area.state, city: area.city.trim(), placedVia })
      // Orders are saved (unpaid) first; then the customer is sent to Paystack to pay for products and delivery together.
      await cart.refresh()
      try {
        const url = await startCardPayment(orders.map((o) => o.order_id), f.paymentMethod)
        window.location.assign(url)
        return
      } catch (payErr) {
        navigate('/orders', { replace: true, state: { payError: payErr.message } })
        return
      }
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
          <AreaPicker area={area} onChange={setArea} idPrefix="co" />
          <Field label="Delivery address" required value={f.address} onChange={set('address')} maxLength={400} autoComplete="street-address" hint="House number, street, city, state" />
          <Field label="Note to the seller (optional)" value={f.note} onChange={set('note')} maxLength={500} />
        </div>

        <div className="card">
          <h2 className="h3">Payment</h2>
          {Object.entries(PAYMENT_METHODS).map(([value, label]) => (
            <label className="radio" key={value}>
              <input type="radio" name="pay" value={value} checked={f.paymentMethod === value} onChange={set('paymentMethod')} disabled={!cardOk} />
              <span>{label}{!cardOk && <span className="small muted"> — not available: a seller in your cart has not set this up yet</span>}</span>
            </label>
          ))}
          {noPayment && <p className="alert alert-error">A seller in your cart has not finished setting up payments yet, so this order cannot be paid for right now. Please try again later or remove that seller’s items.</p>}
          <p className="small muted">{f.paymentMethod === 'card'
            ? 'You will be taken to Paystack’s secure page to pay with your card. BlitzPay never sees or stores your card details; payments are processed by Paystack.'
            : 'Paystack will show you a bank account number to transfer to. Your order is confirmed automatically when the transfer arrives. Pay the exact amount shown.'}
            {' '}One payment covers your products and the delivery fee.</p>
        </div>

        <div className="card summary">
          {cart.items.map((i) => (
            <div className="between small" key={i.id}><span>{i.quantity} × {i.product.name}</span><span>{formatMoney(i.quantity * i.product.price, i.product.currency)}</span></div>
          ))}
          <hr />
          <FeeSummary subtotal={cart.total} currency={cart.currency} quote={dq.quote} loading={dq.loading} error={dq.error} needArea={!area.state} />
        </div>

        <ErrorBox error={error} />
        <button className="btn btn-primary btn-block" disabled={busy || noPayment || !quoteReady}>{busy ? 'Please wait…' : quoteReady ? `Pay ${formatMoney(dq.quote.total, cart.currency)} ${f.paymentMethod === 'card' ? 'with card' : 'by bank transfer'}` : 'Choose your delivery state'}</button>
      </form>
    </section>
  )
}
