import { Link } from 'react-router-dom'
import { APP_NAME } from '../lib/config.js'

// Plain-language privacy policy that describes what the platform actually stores and shares today.
export default function Privacy() {
  return (
    <section className="container narrow page terms">
      <h1>Privacy Policy</h1>
      <p className="muted">Last updated December 2026. This explains what {APP_NAME} collects, why, and who sees it.</p>

      <h2 className="h3">1. What we collect</h2>
      <p><strong>Account details:</strong> your name, email address and password (stored securely, never readable by us), and your phone number and address if you add them. <strong>Orders:</strong> what you bought, the delivery name, phone number and address you entered, and your payment status. <strong>Sellers and riders:</strong> shop or rider details and the bank account you register to be paid. <strong>Reviews and complaints</strong> you write.</p>

      <h2 className="h3">2. Payments</h2>
      <p>Card and bank-transfer payments are handled by Paystack. {APP_NAME} never sees or stores your full card number or PIN. We keep the payment reference and its status so we can confirm your order and settle sellers and riders.</p>

      <h2 className="h3">3. Who sees your information</h2>
      <p>The seller of your order sees your name, phone number and delivery address so they can prepare it. The assigned rider sees the same, plus the order number, and only after accepting the delivery. Reviews show only your first name and the first letter of your last name. Our administrators can see account and order details to run the marketplace and handle complaints. We do not sell your personal data and we do not send you advertising from third parties.</p>

      <h2 className="h3">4. How we use it</h2>
      <p>To create your account, process and deliver orders, take payments, pay sellers and riders, prevent fraud, answer support requests and send you notifications about your orders. We send sign-up verification and password-reset codes to your email address.</p>

      <h2 className="h3">5. Service providers</h2>
      <p>We use Supabase to store data and run the service, Paystack to process payments, and an email provider to send you account codes. They process data only to provide those services.</p>

      <h2 className="h3">6. How long we keep it</h2>
      <p>We keep order and payment records for as long as the law and our accounting require. When you delete your account from your profile, your name, contact details and addresses are removed from your profile and your sign-in is disabled. Records of past orders, payments and reviews may remain without your personal details so sellers, riders and {APP_NAME} can keep correct financial records.</p>

      <h2 className="h3">7. Your choices</h2>
      <p>You can update your details from your profile at any time, and you can delete your account there once you have no orders or balances in progress. To ask what we hold about you, or to correct something you cannot change yourself, <Link to="/support">contact support</Link>.</p>

      <h2 className="h3">8. Security</h2>
      <p>Data is sent over encrypted connections and protected by access rules so customers, sellers and riders can only see their own records. No online service can promise perfect security, so please use a strong password and never share your delivery code, password or email codes with anyone.</p>

      <h2 className="h3">9. Changes and contact</h2>
      <p>We may update this policy and will change the date above when we do. Questions? <Link to="/support">Contact support</Link>. Our <Link to="/terms">Terms &amp; Conditions</Link> explain the rules of using {APP_NAME}.</p>
    </section>
  )
}
