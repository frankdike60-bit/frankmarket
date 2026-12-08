import { NavLink, Outlet } from 'react-router-dom'
import { useAsync } from '../../lib/useAsync.js'
import { countPendingApplications } from '../../lib/api/applications.js'

export default function AdminLayout() {
  const pending = useAsync(() => countPendingApplications().catch(() => 0), [])
  const n = pending.data || 0
  return (
    <section className="container page">
      <h1 className="dash-title">Administrator</h1>
      <nav className="subnav" aria-label="Admin dashboard">
        <NavLink to="/admin" end>Overview</NavLink>
        <NavLink to="/admin/applications">Seller applications{n > 0 && <span className="nav-badge">{n}</span>}</NavLink>
        <NavLink to="/admin/delivery">Delivery</NavLink>
        <NavLink to="/admin/sellers">Sellers</NavLink>
        <NavLink to="/admin/requests">Plan requests</NavLink>
        <NavLink to="/admin/plans">Plans</NavLink>
        <NavLink to="/admin/orders">Orders</NavLink>
        <NavLink to="/admin/users">Users</NavLink>
        <NavLink to="/admin/categories">Categories</NavLink>
      </nav>
      <Outlet />
    </section>
  )
}
