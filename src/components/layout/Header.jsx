import { useState } from 'react'
import NotificationBell from '../NotificationBell.jsx'
import { Icon } from '../Icons.jsx'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { APP_NAME } from '../../lib/config.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { useCart } from '../../context/CartContext.jsx'

export default function Header() {
  const [open, setOpen] = useState(false)
  const { user, role, rider, signOut } = useAuth()
  const { count } = useCart()
  const navigate = useNavigate()
  const close = () => setOpen(false)

  async function logout() {
    close()
    await signOut()
    navigate('/', { replace: true })
  }

  return (
    <header className="site-header">
      <div className="container header-row">
        <Link to="/" className="brand" onClick={close}>
          <img className="brand-logo" src="/brand-48.png" alt="" width="36" height="36" />
          {APP_NAME}
        </Link>

        <div className="header-right">
          {!user && (
            <div className="quick-auth">
              <Link to="/login" className="quick-login" onClick={close}>Log in</Link>
              <Link to="/register" className="btn btn-primary btn-sm" onClick={close}>Sign up</Link>
            </div>
          )}
          {user && <NotificationBell onClick={close} />}
          {user && role !== 'admin' && (
            <Link to="/cart" className="cart-link" onClick={close} aria-label={`Cart, ${count} items`}>
              <Icon name="cart" size={22} />{count > 0 && <span className="cart-count">{count}</span>}
            </Link>
          )}
          <button className="menu-toggle" aria-label="Toggle menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            <Icon name={open ? 'close' : 'menu'} size={24} />
          </button>
        </div>

        <nav className={`nav ${open ? 'nav-open' : ''}`}>
          <NavLink to="/shop" onClick={close}>Shop</NavLink>
          {!user && (
            <>
              <NavLink to="/sell" onClick={close}>Become a seller</NavLink>
              <NavLink to="/login" className="nav-auth" onClick={close}>Log in</NavLink>
              <Link to="/register" className="btn btn-primary btn-sm nav-auth" onClick={close}>Sign up</Link>
            </>
          )}
          {role === 'customer' && <NavLink to="/orders" onClick={close}>My orders</NavLink>}
          {role === 'customer' && <NavLink to="/sell" onClick={close}>Become a seller</NavLink>}
          {role === 'seller' && (
            <>
              <NavLink to="/seller" onClick={close}>Seller dashboard</NavLink>
              <NavLink to="/orders" onClick={close}>My purchases</NavLink>
            </>
          )}
          {rider && <NavLink to="/rider" onClick={close}>Rider dashboard</NavLink>}
          {role === 'customer' && !rider && <NavLink to="/rider/apply" onClick={close}>Become a rider</NavLink>}
          {role === 'admin' && <NavLink to="/admin" onClick={close}>Admin</NavLink>}
          {user && <NavLink to="/account" onClick={close}>Account</NavLink>}
          {user && <button className="btn btn-outline btn-sm" onClick={logout}>Log out</button>}
        </nav>
      </div>
    </header>
  )
}
