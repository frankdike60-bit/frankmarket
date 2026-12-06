import { NavLink, Outlet } from 'react-router-dom'

export default function AdminLayout() {
  return (
    <section className="container page">
      <h1 className="dash-title">Administrator</h1>
      <nav className="subnav" aria-label="Admin dashboard">
        <NavLink to="/admin" end>Overview</NavLink>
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
