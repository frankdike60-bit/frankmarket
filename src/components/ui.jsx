import { Link } from 'react-router-dom'
import { ORDER_STATUS, PAYMENT_STATUS } from '../lib/config.js'
import { friendlyError, formatMoney } from '../lib/format.js'
import { imageUrl } from '../lib/api/catalog.js'
import { Icon } from './Icons.jsx'

export function Loading({ text = 'Loading…' }) {
  return <p className="muted center-text pad" role="status">{text}</p>
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null
  return (
    <div className="alert alert-error" role="alert">
      {friendlyError(error)}
      {onRetry && <button type="button" className="link-btn" onClick={onRetry}>Try again</button>}
    </div>
  )
}

export function Success({ children }) {
  if (!children) return null
  return <div className="alert alert-ok" role="status">{children}</div>
}

export function NotConnected() {
  return (
    <section className="container narrow center-block">
      <h1>Database not connected</h1>
      <p className="muted">
        This page needs the FrankMarket database. Add your Supabase URL and anon key
        (see the setup guide), then reload.
      </p>
    </section>
  )
}

export function Field({ label, hint, error, children, ...inputProps }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children || <input {...inputProps} />}
      {hint && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  )
}

export function StatusBadge({ status, kind = 'order' }) {
  const label = (kind === 'payment' ? PAYMENT_STATUS : ORDER_STATUS)[status] || status
  return <span className={`badge badge-${status}`}>{label}</span>
}

export function ProductImage({ path, alt, className = '' }) {
  const src = imageUrl(path)
  return src
    ? <img className={`product-img ${className}`} src={src} alt={alt || ''} loading="lazy" />
    : <div className={`product-img placeholder ${className}`} aria-hidden="true"><Icon name="bag" size={34} /><span>No photo yet</span></div>
}

export function ProductCard({ product }) {
  const out = product.stock != null && product.stock <= 0
  const low = !out && product.stock != null && product.stock <= 5
  return (
    <Link to={`/product/${product.id}`} className={`product-card${out ? ' is-out' : ''}`}>
      <div className="pc-media">
        <ProductImage path={product.image_path} alt={product.name} />
        {out && <span className="pc-tag pc-tag-out">Out of stock</span>}
        {low && <span className="pc-tag pc-tag-low">Only {product.stock} left</span>}
      </div>
      <div className="product-card-body">
        <h3>{product.name}</h3>
        <p className="price">{formatMoney(product.price, product.currency)}</p>
        {product.seller_name && <p className="pc-shop"><Icon name="store" size={13} /><span>{product.seller_name}</span></p>}
      </div>
    </Link>
  )
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  )
}
