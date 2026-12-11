import { Link } from 'react-router-dom'
import { APP_NAME } from '../lib/config.js'

// Plain-language terms that describe how the platform actually works today.
export default function Terms() {
  return (
    <section className="container narrow page terms">
      <h1>Terms &amp; Conditions</h1>
      <p className="muted">Last updated December 2026. By creating an account, placing an order or selling on {APP_NAME} you agree to these terms.</p>

      <h2 className="h3">1. What {APP_NAME} is</h2>
      <p>{APP_NAME} is a marketplace. Independent sellers list products, buyers order them, and BlitzLogistics riders deliver them. {APP_NAME} does not own the products sold by sellers.</p>

      <h2 className="h3">2. Confirm before you pay</h2>
      <p>Before paying, contact the seller and confirm that the item is available. Ticking the box at checkout means you did this and that you accept these terms.</p>

      <h2 className="h3">3. Payments</h2>
      <p>Payments are made by card or bank transfer through Paystack. {APP_NAME} never sees or stores your card details. One payment covers the product price, the delivery fee and the Buyer Protection fee. An order is only confirmed after Paystack confirms the payment.</p>

      <h2 className="h3">4. Fees</h2>
      <p><strong>Delivery fee:</strong> paid to BlitzLogistics for collecting and delivering your order. <strong>Buyer Protection fee:</strong> paid to {APP_NAME} to cover the cost of protecting your purchase, support and dispute handling. Both fees are shown before you pay. <strong>Seller commission:</strong> {APP_NAME} keeps a percentage of the product price of each paid order; it is never taken from the delivery fee or the Buyer Protection fee.</p>

      <h2 className="h3">5. If something goes wrong</h2>
      <p>If your order cannot be delivered, or the item is not what was described, contact support on WhatsApp with your order number. When {APP_NAME} confirms the problem, the product payment is refunded to you. The delivery fee and the Buyer Protection fee are not refundable, because they cover shipping and protection costs that have already been incurred. Refunds are processed by {APP_NAME} and may take a few working days to reach your bank.</p>

      <h2 className="h3">6. Delivery</h2>
      <p>Delivery times are estimates. When your order arrives, you give the rider the delivery code shown on your order, which confirms delivery. Do not share the code with anyone before you have received and checked your parcel.</p>

      <h2 className="h3">7. Sellers</h2>
      <p>Sellers must list only items they are legally allowed to sell, describe them honestly, keep stock accurate and hand orders to the rider promptly. Sellers receive the product price minus {APP_NAME}'s commission, paid to the bank account they register. Counterfeit, stolen, illegal or dangerous goods are forbidden and such listings and shops may be removed.</p>

      <h2 className="h3">8. Riders</h2>
      <p>Riders are paid a share of the delivery fee for completed deliveries, and must be verified by {APP_NAME} before they can accept deliveries.</p>

      <h2 className="h3">9. Your account</h2>
      <p>Keep your password private; you are responsible for activity on your account. You can delete your account from your profile once you have no orders or balances in progress. {APP_NAME} may suspend accounts that break these terms or defraud others.</p>

      <h2 className="h3">10. Privacy</h2>
      <p>Our <Link to="/privacy">Privacy Policy</Link> explains this in full. In short, we use your details only to run the marketplace: to process orders and payments, deliver your parcels, and provide support. Sellers and riders see only what they need to complete your order, such as your name, phone number and delivery address.</p>

      <h2 className="h3">11. Changes and contact</h2>
      <p>We may update these terms and will show the date above. Questions? <Link to="/support">Contact support</Link>.</p>
    </section>
  )
}
