import { NavLink, useLocation } from 'react-router-dom'
import { Icon } from '../Icons.jsx'
import { useAuth } from '../../context/AuthContext.jsx'

// Phone-style tab bar: Home, Browse, Sell, Profile. Shown on small screens only.
export default function BottomNav() {
  const { user, role, seller } = useAuth()
  const { pathname } = useLocation()
  const sellTo = seller && seller.status === 'active' ? '/seller/products/new' : '/sell'
  const profileTo = user ? '/account' : '/login'
  const profileOn = ['/account', '/orders', '/seller', '/rider', '/admin', '/login', '/register', '/notifications']
    .some((p) => pathname === p || pathname.startsWith(p + '/'))
  const browseOn = pathname === '/shop' || pathname.startsWith('/store/') || pathname.startsWith('/product/')
  if (pathname === '/checkout') return null   // the checkout has its own Pay now bar
  return (
    <nav className="bottom-nav" aria-label="Main">
      <NavLink to="/" end className={({ isActive }) => `bn-item${isActive ? ' on' : ''}`}>
        <Icon name="home" size={24} /><span>Home</span>
      </NavLink>
      <NavLink to="/shop" className={() => `bn-item${browseOn ? ' on' : ''}`}>
        <Icon name="grid" size={24} /><span>Browse</span>
      </NavLink>
      <NavLink to={sellTo} className={() => `bn-item bn-sell${pathname === '/sell' || pathname === '/seller/products/new' ? ' on' : ''}`} aria-label={role === 'seller' ? 'Add a product' : 'Sell'}>
        <span className="bn-plus"><Icon name="plus" size={26} /></span><span>Sell</span>
      </NavLink>
      <NavLink to={profileTo} className={() => `bn-item${profileOn ? ' on' : ''}`}>
        <Icon name="profile" size={24} /><span>Profile</span>
      </NavLink>
    </nav>
  )
}
