import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth, homePathFor } from '../context/AuthContext.jsx'
import { Loading, NotConnected } from './ui.jsx'

// Route guard. `roles` limits who may enter; everyone else is sent to log in or to their own area.
// This only controls what is *shown*; the database enforces the real permissions with RLS.
export default function RequireAuth({ roles, rider: needRider = false }) {
  const { configured, user, role, rider, loading } = useAuth()
  const location = useLocation()

  if (!configured) return <NotConnected />
  if (loading) return <Loading />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (needRider && !rider) return <Navigate to="/" replace />
  if (roles && !roles.includes(role)) return <Navigate to={homePathFor(role)} replace />
  return <Outlet />
}
