import { useEffect, useState } from 'react'
import { fetchBankDetailsForOrder } from '../lib/api/payouts.js'
import { formatMoney } from '../lib/format.js'
import { ErrorBox } from './ui.jsx'

// Shows the seller's bank account for a bank-transfer order, so the customer knows exactly where to pay.
export default function BankDetails({ orderId, autoLoad = false }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function load() {
    setBusy(true); setError(null)
    try { setD(await fetchBankDetailsForOrder(orderId)) } catch (e) { setError(e) } finally { setBusy(false) }
  }
  useEffect(() => { if (autoLoad) load() }, [orderId]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) {
    return (
      <>
        <ErrorBox error={error} />
        {!autoLoad && <button className="btn btn-outline btn-sm" disabled={busy} onClick={load}>{busy ? 'Loading…' : 'Show bank details to pay'}</button>}
      </>
    )
  }
  return (
    <div className="box">
      <strong>Pay {formatMoney(d.amount, d.currency)} to:</strong>
      <div>{d.bank_name}</div>
      <div>Account number: <strong>{d.account_number}</strong></div>
      <div>Account name: {d.account_name}</div>
      <div className="small muted">Use "Order #{d.order_number}" as the payment reference. The seller marks your order as paid once the money arrives.</div>
    </div>
  )
}
