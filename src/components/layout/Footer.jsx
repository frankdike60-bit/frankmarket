import { Link } from 'react-router-dom'
import { APP_NAME } from '../../lib/config.js'
import { useAuth } from '../../context/AuthContext.jsx'

export default function Footer() {
  const { user, role } = useAuth()
  return (
    <footer className="site-footer">
      <div className="container footer-row">
        <div>
          <strong>{APP_NAME}</strong>
          <p className="muted small">Shop from local sellers and pay securely.</p>
        </div>
        <div className="footer-links">
          <Link to="/shop">Shop</Link>
          <Link to="/support">Contact support</Link>
          {!user && <Link to="/register">Create account</Link>}
          {(!user || role === 'customer') && <Link to="/sell">Become a seller</Link>}
          {!user && <Link to="/login">Log in</Link>}
        </div>
      </div>
      <div className="container small muted footer-copy">
        © {new Date().getFullYear()} {APP_NAME}. All rights reserved.
      </div>
    </footer>
  )
}
