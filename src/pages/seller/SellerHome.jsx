import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { sellerCounts } from '../../lib/api/seller.js'
import { Icon } from '../../components/Icons.jsx'
import { ErrorBox, Loading, ProfileHeader } from '../../components/ui.jsx'
import { formatMonthYear } from '../../lib/format.js'

const STATUS = { active: ['badge-confirmed', 'Approved'], pending: ['badge-pending', 'Waiting for approval'], suspended: ['badge-cancelled', 'Suspended'] }

export default function SellerHome() {
  const { seller } = useAuth()
  const { data, loading, error, reload } = useAsync(() => sellerCounts(seller.id), [seller.id])
  if (loading && !data) return <Loading />
  const [cls, label] = STATUS[seller.status] || ['badge-pending', seller.status]
  return (
    <div className="profile-page">
      <ProfileHeader
        name={seller.shop_name}
        line1={seller.slug ? `blitzmarket / ${seller.slug}` : null}
        line2={seller.created_at ? `Selling since ${formatMonthYear(seller.created_at)}` : null}
        badge={<span className={`badge ${cls} role-badge`}>{label}</span>}
      />
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <div className="stat-grid stat-grid-pro">
          <Link to="/seller/orders" className="stat"><strong>{data.pendingOrders}</strong><span>Orders waiting for you</span></Link>
          <Link to="/seller/orders" className="stat"><strong>{data.allOrders}</strong><span>Total orders</span></Link>
          <Link to="/seller/products" className="stat"><strong>{data.activeProducts}</strong><span>Live products</span></Link>
          <Link to="/seller/products" className="stat"><strong>{data.products}</strong><span>All products</span></Link>
        </div>
      )}
      {seller.status === 'active' && <Link className="btn btn-primary btn-block" to="/seller/products/new">Add a product</Link>}

      <div className="tile-grid">
        <Link className="tile" to="/seller/products"><span className="tile-ic"><Icon name="box" size={22} /></span><strong>Products</strong><small>Add and edit</small></Link>
        <Link className="tile" to="/seller/orders"><span className="tile-ic"><Icon name="truck" size={22} /></span><strong>Orders</strong><small>Prepare and track</small></Link>
        <Link className="tile" to="/seller/earnings"><span className="tile-ic"><Icon name="star" size={22} /></span><strong>Earnings</strong><small>Sales and commission</small></Link>
        <Link className="tile" to="/seller/payout"><span className="tile-ic"><Icon name="wallet" size={22} /></span><strong>Wallet &amp; Payouts</strong><small>Bank account</small></Link>
        <Link className="tile" to="/seller/settings"><span className="tile-ic"><Icon name="settings" size={22} /></span><strong>Shop settings</strong><small>Name and contact</small></Link>
        <Link className="tile" to="/seller/plan"><span className="tile-ic"><Icon name="tag" size={22} /></span><strong>Plan</strong><small>Limits and upgrade</small></Link>
      </div>
    </div>
  )
}
