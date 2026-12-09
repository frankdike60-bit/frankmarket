import { useState } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { AreaPicker, FeeSummary, loadArea, useDeliveryQuote } from '../components/DeliveryArea.jsx'
import { Link } from 'react-router-dom'
import { useCart } from '../context/CartContext.jsx'
import { formatMoney } from '../lib/format.js'
import { EmptyState, ErrorBox, Loading, ProductImage } from '../components/ui.jsx'

export default function Cart() {
  const cart = useCart()
  const { profile } = useAuth()
  const [area, setArea] = useState(() => loadArea(profile))
  const sig = cart.items.map((i) => i.id + ':' + i.quantity).join(',')
  const dq = useDeliveryQuote(area, sig)
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)

  async function run(item, fn) {
    setBusyId(item.id)
    setError(null)
    try { await fn() } catch (e) { setError(e) } finally { setBusyId(null) }
  }

  if (cart.loading && cart.items.length === 0) return <Loading />
  if (cart.items.length === 0) {
    return (
      <section className="container page">
        <EmptyState title="Your cart is empty" action={<Link className="btn btn-primary" to="/shop">Start shopping</Link>}>
          Add products and they will wait here.
        </EmptyState>
      </section>
    )
  }

  // Group by seller: one order is created per seller at checkout.
  const groups = new Map()
  cart.items.forEach((i) => {
    const key = i.product.seller?.id || 'unknown'
    if (!groups.has(key)) groups.set(key, { seller: i.product.seller, lines: [] })
    groups.get(key).lines.push(i)
  })
  const unavailable = cart.items.some((i) => !i.product.is_active || i.product.seller?.status !== 'active'
    || (i.product.stock != null && i.product.stock < i.quantity))

  return (
    <section className="container page">
      <h1>Your cart</h1>
      <ErrorBox error={error} />
      {[...groups.values()].map(({ seller, lines }) => (
        <div className="card" key={seller?.id}>
          <h2 className="h3">{seller?.shop_name || 'Shop'}</h2>
          {lines.map((i) => {
            const p = i.product
            const bad = !p.is_active || p.seller?.status !== 'active' || (p.stock != null && p.stock < i.quantity)
            const img = [...(p.product_images || [])].sort((a, b) => a.sort_order - b.sort_order)[0]?.storage_path
            return (
              <div className="cart-line" key={i.id}>
                <ProductImage path={img} alt={p.name} className="thumb-img" />
                <div className="cart-line-main">
                  <Link to={`/product/${p.id}`}><strong>{p.name}</strong></Link>
                  <span className="price">{formatMoney(p.price, p.currency)}</span>
                  {bad && <span className="small warn">
                    {!p.is_active || p.seller?.status !== 'active' ? 'No longer available' : `Only ${p.stock} in stock`}. Change or remove this item.
                  </span>}
                  <div className="qty small-qty">
                    <button disabled={busyId === i.id || i.quantity <= 1} onClick={() => run(i, () => cart.setQuantity(i, i.quantity - 1))} aria-label="Less">−</button>
                    <span>{i.quantity}</span>
                    <button disabled={busyId === i.id || i.quantity >= 99 || (p.stock != null && i.quantity >= p.stock)} onClick={() => run(i, () => cart.setQuantity(i, i.quantity + 1))} aria-label="More">+</button>
                    <button className="link-btn" disabled={busyId === i.id} onClick={() => run(i, () => cart.remove(i))}>Remove</button>
                  </div>
                </div>
                <strong>{formatMoney(p.price * i.quantity, p.currency)}</strong>
              </div>
            )
          })}
        </div>
      ))}
      <div className="card summary">
        <h2 className="h3">Delivery</h2>
        <AreaPicker area={area} onChange={setArea} idPrefix="cart" />
        <FeeSummary subtotal={cart.total} currency={cart.currency} quote={dq.quote} loading={dq.loading} error={dq.error} needArea={!area.state} />
        {groups.size > 1 && <p className="small muted">Your items come from {groups.size} shops, so {groups.size} separate orders will be created.</p>}
        {unavailable
          ? <button className="btn btn-primary btn-block" disabled>Fix unavailable items to continue</button>
          : <Link className="btn btn-primary btn-block" to="/checkout">Checkout</Link>}
      </div>
    </section>
  )
}
