import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { verifyCardPayment } from '../lib/api/payments.js'
import { Loading } from '../components/ui.jsx'

// Paystack sends the customer back here with ?reference=... . We never trust the address itself:
// the server asks Paystack whether the payment really succeeded.
export default function PaymentReturn() {
  const [params] = useSearchParams()
  const reference = params.get('reference') || params.get('trxref') || ''
  const [state, setState] = useState({ phase: 'checking' })
  const tries = useRef(0)

  useEffect(() => {
    let stop = false
    async function check() {
      try {
        const r = await verifyCardPayment(reference)
        if (stop) return
        if (r.result === 'pending' && tries.current++ < 5) return setTimeout(check, 3000)
        setState({ phase: r.result, orders: r.summary?.orders || [] })
      } catch (e) {
        if (!stop) setState({ phase: 'error', message: e.message })
      }
    }
    if (reference) check()
    else setState({ phase: 'error', message: 'No payment reference found.' })
    return () => { stop = true }
  }, [reference])

  const orders = (state.orders || []).map((o) => '#' + o.order_number).join(', ')
  return (
    <section className="container narrow center-block page">
      {state.phase === 'checking' && <Loading text="Confirming your payment…" />}
      {state.phase === 'success' && (
        <>
          <h1>Payment received ✅</h1>
          <p className="muted">Thank you. {orders ? `Order ${orders} is now paid.` : 'Your order is now paid.'} The seller can see it in their dashboard.</p>
        </>
      )}
      {state.phase === 'failed' && (
        <>
          <h1>Payment not completed</h1>
          <p className="muted">You were not charged. Your order is still saved: open My orders and tap Pay now to try again.</p>
        </>
      )}
      {(state.phase === 'pending' || state.phase === 'unknown' || state.phase === 'error') && (
        <>
          <h1>We could not confirm it yet</h1>
          <p className="muted">{state.message || 'Paystack has not confirmed this payment yet.'} If money left your account it will be matched automatically within a few minutes. Check My orders shortly.</p>
        </>
      )}
      {state.phase !== 'checking' && <Link className="btn btn-primary" to="/orders">Go to my orders</Link>}
    </section>
  )
}
