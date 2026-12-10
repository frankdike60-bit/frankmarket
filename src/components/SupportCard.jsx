import { Link } from 'react-router-dom'
import { PLATFORM_WHATSAPP } from '../lib/config.js'
import { whatsappLink } from '../lib/format.js'
import { Icon } from './Icons.jsx'

// Real WhatsApp links to the BlitzMarket support number (VITE_PLATFORM_WHATSAPP). `message` is pre-filled for the person.
export default function SupportCard({ message, title = 'Contact support' }) {
  if (!PLATFORM_WHATSAPP) return null
  return (
    <div className="card support-card">
      <h2 className="h3">{title}</h2>
      <p className="small muted">Need help or want to speed up your approval? Chat with the BlitzMarket team directly on WhatsApp.</p>
      <div className="actions">
        <a className="btn btn-whatsapp" target="_blank" rel="noopener noreferrer" href={whatsappLink(PLATFORM_WHATSAPP, message)}>
          <Icon name="chat" size={18} />&nbsp;Chat with support on WhatsApp
        </a>
        <Link className="btn btn-outline" to="/support">Open support page</Link>
      </div>
    </div>
  )
}
