import { useState } from 'react'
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
        This page needs the BlitzMarket database. Add your Supabase URL and anon key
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

// ---- Profile-style building blocks (account + seller dashboards, sign-up) ----

// Field with a round icon on the left (and an optional show/hide toggle for passwords).
export function IconField({ label, icon, type = 'text', hint, ...inputProps }) {
  const [show, setShow] = useState(false)
  const isPw = type === 'password'
  return (
    <label className="ifield-wrap">
      <span className="ifield-label">{label}</span>
      <span className="ifield">
        <span className="ifield-ic"><Icon name={icon} size={18} /></span>
        <input type={isPw && show ? 'text' : type} {...inputProps} />
        {isPw && (
          <button type="button" className="ifield-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}>
            <Icon name={show ? 'eye' : 'eyeOff'} size={18} />
          </button>
        )}
      </span>
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

// Round avatar with the first letter (or a photo when given).
export function Avatar({ name, src, size = 72 }) {
  const letter = (name || '?').trim().charAt(0).toUpperCase() || '?'
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {src ? <img src={src} alt="" /> : letter}
    </span>
  )
}

export function ProfileHeader({ name, line1, line2, avatarSrc, badge }) {
  return (
    <div className="profile-head">
      <Avatar name={name} src={avatarSrc} />
      <div className="profile-head-text">
        <h1>{name}</h1>
        {line1 && <p className="profile-line">{line1}</p>}
        {line2 && <p className="profile-line muted">{line2}</p>}
        {badge}
      </div>
    </div>
  )
}

export function MenuSection({ title, children }) {
  return (
    <div className="menu-section">
      {title && <p className="menu-title">{title}</p>}
      <div className="menu-list">{children}</div>
    </div>
  )
}

// One tappable row: icon, title, subtitle, optional count/value pill and a chevron.
// Pass `to` for a link, `onClick` for a button.
export function MenuRow({ icon, title, sub, to, onClick, badge, danger = false, open, external = false }) {
  const inner = (
    <>
      <span className="menu-ic"><Icon name={icon} size={22} /></span>
      <span className="menu-text"><strong>{title}</strong>{sub && <small>{sub}</small>}</span>
      {badge !== undefined && badge !== null && <span className={`menu-badge${badge === 0 || badge === '0' ? ' zero' : ''}`}>{badge}</span>}
      {!danger && <Icon name="chevron" size={18} className={`menu-chev${open ? ' open' : ''}`} />}
    </>
  )
  const cls = `menu-row${danger ? ' danger' : ''}`
  if (to) return external ? <a className={cls} href={to}>{inner}</a> : <Link className={cls} to={to}>{inner}</Link>
  return <button type="button" className={cls} onClick={onClick} aria-expanded={open === undefined ? undefined : open}>{inner}</button>
}
