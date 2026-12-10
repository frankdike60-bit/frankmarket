import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { Loading } from '../../components/ui.jsx'

export default function SellerLayout() {
  const { seller, loading } = useAuth()
  const { pathname } = useLocation()
  const isHome = pathname.replace(/\/$/, '') === '/seller'
  if (loading) return <Loading />
  if (!seller) {
    return (
      <section className="container narrow center-block">
        <h1>No shop found</h1>
        <p className="muted">Your account has no shop attached. Please contact BlitzMarket support.</p>
      </section>
    )
  }
  return (
    <section className="container page">
      {!isHome && <Link to="/seller" className="back-link">‹ Seller dashboard</Link>}
      {!isHome && <h1 className="dash-title">{seller.shop_name}</h1>}
      {seller.status === 'pending' && (
        <div className="alert alert-warn">Your shop is waiting for approval by BlitzMarket. You can set it up now, but products cannot be added and the shop stays hidden until it is approved.</div>
      )}
      {seller.status === 'suspended' && (
        <div className="alert alert-error">Your shop is suspended. Customers cannot see it or order from it. Please contact BlitzMarket support.</div>
      )}
      {!isHome && <nav className="subnav" aria-label="Seller dashboard">
        <NavLink to="/seller" end>Overview</NavLink>
        <NavLink to="/seller/products">Products</NavLink>
        <NavLink to="/seller/orders">Orders</NavLink>
        <NavLink to="/seller/settings">Shop settings</NavLink>
        <NavLink to="/seller/earnings">Earnings</NavLink>
        <NavLink to="/seller/payout">Payout account</NavLink>
        <NavLink to="/seller/plan">Plan</NavLink>
      </nav>}
      <Outlet />
    </section>
  )
}
