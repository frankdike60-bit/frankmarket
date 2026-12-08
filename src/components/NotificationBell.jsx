import { Link } from 'react-router-dom'
import { useEffect } from 'react'
import { useAsync } from '../lib/useAsync.js'
import { countUnreadNotifications } from '../lib/api/delivery.js'
import { useAuth } from '../context/AuthContext.jsx'
import { Icon } from './Icons.jsx'

// Unread count refreshes every 30 seconds while the page is open.
export default function NotificationBell({ onClick }) {
  const { user } = useAuth()
  const unread = useAsync(() => (user ? countUnreadNotifications().catch(() => 0) : 0), [user?.id])
  const reload = unread.reload
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload() }, 30000)
    return () => clearInterval(t)
  }, [reload])
  const n = unread.data || 0
  return (
    <Link to="/notifications" className="cart-link" onClick={onClick} aria-label={`Notifications, ${n} unread`}>
      <Icon name="bell" size={22} />{n > 0 && <span className="cart-count">{n > 9 ? '9+' : n}</span>}
    </Link>
  )
}
