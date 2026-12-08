import { Link } from 'react-router-dom'
import { PLATFORM_WHATSAPP } from '../lib/config.js'
import { whatsappLink } from '../lib/format.js'

// The real support channel: a WhatsApp chat with the FrankMarket team (number set in VITE_PLATFORM_WHATSAPP).
export default function Support() {
  return (
    <section className="container narrow page">
      <h1>Contact support</h1>
      <p className="muted">Problem with an order or a payment? Want to sell on FrankMarket? Chat with the FrankMarket team on WhatsApp.</p>
      {PLATFORM_WHATSAPP ? (
        <div className="card">
          <h2 className="h3">Chat with FrankMarket</h2>
          <p className="small muted">Include your order number if your question is about an order.</p>
          <p>
            <a className="btn btn-whatsapp btn-block" target="_blank" rel="noopener noreferrer"
              href={whatsappLink(PLATFORM_WHATSAPP, 'Hello FrankMarket, I need help.')}>Support on WhatsApp</a>
          </p>
          <p>
            <a className="btn btn-outline btn-block" target="_blank" rel="noopener noreferrer"
              href={whatsappLink(PLATFORM_WHATSAPP, 'Hello FrankMarket, I want to become a seller.')}>I want to become a seller (WhatsApp)</a>
          </p>
          <p className="small muted">
            To apply properly, <Link to="/sell">send your seller application</Link> on the website.
          </p>
        </div>
      ) : (
        <div className="card"><p>Support chat is being set up. Please check back soon.</p></div>
      )}
    </section>
  )
}
