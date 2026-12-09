import { Link } from 'react-router-dom'
import { useAsync } from '../../lib/useAsync.js'
import { countPendingApplications } from '../../lib/api/applications.js'
import { fetchAuditLog, fetchStats } from '../../lib/api/admin.js'
import { formatDate, formatMoney } from '../../lib/format.js'
import { ErrorBox, Loading } from '../../components/ui.jsx'

export default function AdminOverview() {
  const { data, loading, error, reload } = useAsync(async () => ({ stats: await fetchStats(), log: await fetchAuditLog(), apps: await countPendingApplications() }), [])
  if (loading && !data) return <Loading />
  if (!data) return <ErrorBox error={error} onRetry={reload} />
  const s = data.stats
  return (
    <>
      <div className="stat-grid">
        <Link to="/admin/applications" className="stat stat-alert"><strong>{data.apps}</strong><span>Seller applications waiting for you</span></Link>
        <Link to="/admin/requests" className="stat"><strong>{s.plan_requests_pending}</strong><span>Plan requests</span></Link>
        <Link to="/admin/sellers" className="stat"><strong>{s.sellers_active}</strong><span>Active shops</span></Link>
        <Link to="/admin/finance" className="stat"><strong>Finance</strong><span>Earnings, payouts and paid orders</span></Link>
        <Link to="/admin/users" className="stat"><strong>{s.customers}</strong><span>Customers</span></Link>
        <Link to="/admin/orders" className="stat"><strong>{s.orders}</strong><span>Orders ({s.orders_pending} pending)</span></Link>
        <div className="stat"><strong>{formatMoney(s.sales_total)}</strong><span>Order value incl. delivery (not cancelled)</span></div>
        <div className="stat"><strong>{formatMoney(s.commission_total || 0)}</strong><span>Your commission ({Math.round(Number(s.commission_rate || 0) * 1000) / 10}%, not cancelled)</span></div>
        <div className="stat"><strong>{formatMoney(s.commission_on_paid || 0)}</strong><span>Commission on paid orders</span></div>
        <div className="stat"><strong>{s.products}</strong><span>Live products</span></div>
        <div className="stat"><strong>{s.sellers_suspended}</strong><span>Suspended shops</span></div>
      </div>
      <h2 className="h3">Recent admin actions</h2>
      {data.log.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <ul className="plain small">
          {data.log.map((l) => <li key={l.id}>{formatDate(l.created_at)} · {l.action.replaceAll('_', ' ')}</li>)}
        </ul>
      )}
    </>
  )
}
