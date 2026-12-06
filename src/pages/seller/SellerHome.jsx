import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { sellerCounts } from '../../lib/api/seller.js'
import { ErrorBox, Loading } from '../../components/ui.jsx'

export default function SellerHome() {
  const { seller } = useAuth()
  const { data, loading, error, reload } = useAsync(() => sellerCounts(seller.id), [seller.id])
  if (loading && !data) return <Loading />
  return (
    <>
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <div className="stat-grid">
          <Link to="/seller/orders" className="stat"><strong>{data.pendingOrders}</strong><span>Orders waiting for you</span></Link>
          <Link to="/seller/orders" className="stat"><strong>{data.allOrders}</strong><span>Total orders</span></Link>
          <Link to="/seller/products" className="stat"><strong>{data.activeProducts}</strong><span>Live products</span></Link>
          <Link to="/seller/products" className="stat"><strong>{data.products}</strong><span>All products</span></Link>
        </div>
      )}
      {seller.status === 'active' && (
        <p>
          <Link className="btn btn-primary" to="/seller/products/new">Add a product</Link>{' '}
          <Link className="btn btn-outline" to={`/store/${seller.slug}`}>View my public shop</Link>
        </p>
      )}
    </>
  )
}
