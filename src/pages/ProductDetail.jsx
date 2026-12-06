import { useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useCart } from '../context/CartContext.jsx'
import { useAsync } from '../lib/useAsync.js'
import { fetchProduct, imageUrl } from '../lib/api/catalog.js'
import { formatMoney, whatsappLink } from '../lib/format.js'
import { EmptyState, ErrorBox, Loading, NotConnected, ProductImage, Success } from '../components/ui.jsx'

export default function ProductDetail() {
  const { configured, user, role } = useAuth()
  const cart = useCart()
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [qty, setQty] = useState(1)
  const [pic, setPic] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [added, setAdded] = useState(false)

  const { data: p, loading, error: loadError, reload } = useAsync(() => (configured ? fetchProduct(id) : null), [configured, id])

  if (!configured) return <NotConnected />
  if (loading && !p) return <Loading />
  if (loadError) return <section className="container page"><ErrorBox error={loadError} onRetry={reload} /></section>
  if (!p || !p.is_active) {
    return (
      <section className="container page">
        <EmptyState title="Product not found" action={<Link className="btn btn-primary" to="/shop">Browse products</Link>}>
          It may have been removed or is not available any more.
        </EmptyState>
      </section>
    )
  }

  const images = [...(p.product_images || [])].sort((a, b) => a.sort_order - b.sort_order)
  const out = p.stock != null && p.stock <= 0
  const maxQty = p.stock != null ? Math.max(1, Math.min(99, p.stock)) : 99
  const isOwner = false // sellers cannot buy their own products; the database also blocks it at checkout

  async function addToCart() {
    if (!user) return navigate('/login', { state: { from: location.pathname } })
    setBusy(true); setError(null); setAdded(false)
    try {
      await cart.add(p, qty)
      setAdded(true)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const ask = whatsappLink(
    p.seller.whatsapp_number,
    `Hello ${p.seller.shop_name}, I saw "${p.name}" (${formatMoney(p.price, p.currency)}) on FrankMarket. Is it available?`,
  )

  return (
    <section className="container page product-page">
      <div className="gallery">
        {images.length ? (
          <img className="product-img big" src={imageUrl(images[Math.min(pic, images.length - 1)].storage_path)} alt={p.name} />
        ) : <ProductImage path={null} className="big" />}
        {images.length > 1 && (
          <div className="thumbs">
            {images.map((im, i) => (
              <button key={im.id} className={`thumb ${i === pic ? 'thumb-on' : ''}`} onClick={() => setPic(i)} aria-label={`Photo ${i + 1}`}>
                <img src={imageUrl(im.storage_path)} alt="" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="product-info">
        {p.category && <Link className="pill" to={`/shop?category=${p.category.slug}`}>{p.category.name}</Link>}
        <h1>{p.name}</h1>
        <p className="price big-price">{formatMoney(p.price, p.currency)}</p>
        <p className="small">Sold by <Link to={`/store/${p.seller.slug}`}><strong>{p.seller.shop_name}</strong></Link>
          {(p.seller.city || p.seller.state) && <span className="muted"> · {[p.seller.city, p.seller.state].filter(Boolean).join(', ')}</span>}</p>
        {p.description && <p className="desc">{p.description}</p>}
        {p.stock != null && !out && p.stock <= 5 && <p className="small warn">Only {p.stock} left</p>}
        {out ? <span className="badge badge-cancelled">Out of stock</span> : (
          <>
            <div className="qty-row">
              <span className="field-label">Quantity</span>
              <div className="qty">
                <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Less">−</button>
                <span aria-live="polite">{qty}</span>
                <button type="button" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} aria-label="More">+</button>
              </div>
            </div>
            {role === 'admin' ? <p className="muted small">Admin accounts cannot place orders.</p> : (
              <button className="btn btn-primary btn-block" onClick={addToCart} disabled={busy || isOwner}>
                {busy ? 'Adding…' : user ? 'Add to cart' : 'Log in to add to cart'}
              </button>
            )}
          </>
        )}
        <ErrorBox error={error} />
        {added && <Success>Added to your cart. <Link to="/cart">View cart</Link></Success>}
        <a className="btn btn-whatsapp btn-block" href={ask} target="_blank" rel="noopener noreferrer">Ask the seller on WhatsApp</a>
      </div>
    </section>
  )
}
