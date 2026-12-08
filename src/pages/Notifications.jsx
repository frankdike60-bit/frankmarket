import { Link } from 'react-router-dom'
import { useEffect } from 'react'
import { useAsync } from '../lib/useAsync.js'
import { useAuth } from '../context/AuthContext.jsx'
import { fetchNotifications, markNotificationsRead } from '../lib/api/delivery.js'
import { formatDate } from '../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../components/ui.jsx'

export default function Notifications() {
  const { role, rider } = useAuth()
  const { data, loading, error, reload } = useAsync(fetchNotifications, [])
  const target = role === 'admin' ? '/admin/delivery' : role === 'seller' ? '/seller/orders' : rider ? '/rider' : '/orders'

  // Opening the page marks everything as read (after the list has loaded, so unread ones stay highlighted once).
  useEffect(() => {
    if (data && data.some((n) => !n.read_at)) {
      const t = setTimeout(() => markNotificationsRead().catch(() => {}), 1500)
      return () => clearTimeout(t)
    }
    return undefined
  }, [data])

  if (loading && !data) return <Loading />
  return (
    <section className="container narrow page">
      <div className="between"><h1>Notifications</h1><button className="link-btn" onClick={reload}>Refresh</button></div>
      <ErrorBox error={error} onRetry={reload} />
      {data && data.length === 0 && <EmptyState title="No notifications yet">Order and delivery updates will appear here.</EmptyState>}
      {(data || []).map((n) => (
        <Link to={n.order_id ? target : '#'} className={`card notif ${n.read_at ? '' : 'notif-new'}`} key={n.id}>
          <strong>{n.title}</strong>
          {n.body && <span className="small">{n.body}</span>}
          <span className="small muted">{formatDate(n.created_at)}</span>
        </Link>
      ))}
    </section>
  )
}
