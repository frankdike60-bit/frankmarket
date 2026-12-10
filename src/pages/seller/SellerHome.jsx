import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { sellerCounts } from '../../lib/api/seller.js'
import { ErrorBox, Loading, MenuRow, MenuSection, ProfileHeader } from '../../components/ui.jsx'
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

      <MenuSection title="Manage your shop">
        <MenuRow icon="box" title="Products" sub="Add, edit and hide products" to="/seller/products" badge={data ? data.products : undefined} />
        <MenuRow icon="truck" title="Orders" sub="Prepare orders and track delivery" to="/seller/orders" badge={data ? data.pendingOrders : undefined} />
        <MenuRow icon="settings" title="Shop settings" sub="Shop name, logo and contact details" to="/seller/settings" />
        <MenuRow icon="wallet" title="Payout account" sub="Where your sales money is paid" to="/seller/payout" />
        <MenuRow icon="star" title="Plan" sub="Your seller plan and limits" to="/seller/plan" />
      </MenuSection>
      <MenuSection title="More">
        {seller.status === 'active' && <MenuRow icon="store" title="View my public shop" sub="See what customers see" to={`/store/${seller.slug}`} />}
        <MenuRow icon="user" title="My account" sub="Profile, password and log out" to="/account" />
        <MenuRow icon="chat" title="Help and support" sub="Chat with BlitzMarket on WhatsApp" to="/support" />
      </MenuSection>
    </div>
  )
}
