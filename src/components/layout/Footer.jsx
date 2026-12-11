import { Link } from 'react-router-dom'
import { APP_NAME } from '../../lib/config.js'
import { useAuth } from '../../context/AuthContext.jsx'

export default function Footer() {
  const { user, role } = useAuth()
  return (
    <footer className="site-footer">
      <div className="container footer-row">
        <div>
          <strong className="footer-brand"><img src="/brand-48.png" alt="" width="28" height="28" />{APP_NAME}</strong>
          <p className="muted small">From Seller to Your Doorstep</p>
        </div>
        <div className="footer-links">
          <Link to="/shop">Shop</Link>
          <Link to="/support">Contact support</Link>
          <Link to="/terms">Terms &amp; Conditions</Link>
          <Link to="/privacy">Privacy Policy</Link>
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
