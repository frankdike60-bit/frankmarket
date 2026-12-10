import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { fetchSellerEarnings } from '../../lib/api/account.js'
import { ErrorBox, Loading, StatusBadge } from '../../components/ui.jsx'
import { formatDate, formatMoney } from '../../lib/format.js'

// Real figures from this shop's paid orders. Card and transfer payments are split by Paystack at payment time,
// so "earned" is what Paystack sends straight to the shop's payout account (products minus BlitzMarket's commission).
export default function SellerEarnings() {
  const { seller } = useAuth()
  const { data, loading, error, reload } = useAsync(() => fetchSellerEarnings(seller.id), [seller.id])
  if (loading && !data) return <Loading />
  const m = (n) => formatMoney(n, 'NGN')
  return (
    <>
      <h2 className="h3">Earnings</h2>
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <>
          <div className="stat-grid stat-grid-pro">
            <div className="stat"><strong>{m(data.earned)}</strong><span>Total earned</span></div>
            <div className="stat"><strong>{data.paidOrders}</strong><span>Paid orders</span></div>
            <div className="stat"><strong>{m(data.sales)}</strong><span>Products sold</span></div>
            <div className="stat"><strong>{m(data.commission)}</strong><span>BlitzMarket commission</span></div>
          </div>
          <p className="small muted">
            Earned on delivered orders: <strong>{m(data.deliveredEarned)}</strong> · Still in progress: <strong>{m(data.inProgressEarned)}</strong>.
            Your share is sent by Paystack to your payout account when the customer pays. Delivery fees go to BlitzLogistics and are not part of your earnings.
          </p>
          <h2 className="h3">Paid orders</h2>
          {data.rows.length === 0 && <p className="muted">No paid orders yet. They appear here as soon as a customer pays.</p>}
          <ul className="plain">
            {data.rows.map((r) => (
              <li key={r.id} className="card between">
                <div>
                  <strong>Order #{r.order_number}</strong>
                  <p className="small muted">{formatDate(r.paid_at || r.created_at)} · <StatusBadge status={r.status} /></p>
                </div>
                <div className="right">
                  <strong>{m(r.seller_payout)}</strong>
                  <p className="small muted">after {Math.round(Number(r.commission_rate) * 1000) / 10}% commission</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
