import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { expireUnpaidOrders, fetchFinanceOrders, fetchFinanceSummary } from '../../lib/api/admin.js'
import { reconcilePayments } from '../../lib/api/payments.js'
import { formatDate, formatMoney } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading, Success } from '../../components/ui.jsx'

export default function AdminFinance() {
  const { data, loading, error, reload } = useAsync(async () => ({ s: await fetchFinanceSummary(), rows: await fetchFinanceOrders() }), [])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [actionError, setActionError] = useState(null)
  if (loading && !data) return <Loading />
  if (!data || !data.s) return <ErrorBox error={error} onRetry={reload} />
  const { s } = data
  const rows = data.rows || []
  const net = Number(s.commission) + Number(s.delivery_collected) + Number(s.buyer_protection || 0) - Number(s.rider_earned)

  async function check() {
    setBusy(true); setMsg(''); setActionError(null)
    try {
      const r = await reconcilePayments()
      setMsg(`Checked ${r.checked} pending payment(s) with Paystack: ${r.results?.success || 0} confirmed, ${r.results?.failed || 0} failed, ${r.results?.pending || 0} still waiting. ${r.transfers_settled || 0} payout(s) settled. ${r.orders_expired || 0} unpaid order(s) expired.`)
      reload()
    } catch (e) { setActionError(e) } finally { setBusy(false) }
  }
  async function expire() {
    setBusy(true); setMsg(''); setActionError(null)
    try { const n = await expireUnpaidOrders(); setMsg(`${n} unpaid order(s) older than 24 hours were cancelled and their stock returned.`); reload() } catch (e) { setActionError(e) } finally { setBusy(false) }
  }
  return (
    <>
      <p className="muted small">Only <strong>paid</strong> orders are counted. Every figure comes from the orders and rider ledger below it.</p>
      <div className="stat-grid">
        <div className="stat"><strong>{formatMoney(net)}</strong><span>BlitzMarket earnings (commission + delivery + Buyer Protection − rider pay)</span></div>
        <div className="stat"><strong>{formatMoney(s.customers_paid)}</strong><span>Paid by customers ({s.paid_orders} orders)</span></div>
        <div className="stat"><strong>{formatMoney(s.commission)}</strong><span>Commission ({Math.round(Number(s.commission_rate) * 1000) / 10}% now)</span></div>
        <div className="stat"><strong>{formatMoney(s.delivery_collected)}</strong><span>Delivery fees collected</span></div>
        <div className="stat"><strong>{formatMoney(s.buyer_protection || 0)}</strong><span>Buyer Protection fees (yours)</span></div>
        <div className="stat"><strong>{formatMoney(s.seller_payouts)}</strong><span>Owed to sellers (paid by Paystack split)</span></div>
        <div className="stat"><strong>{formatMoney(s.rider_earned)}</strong><span>Rider earnings (net of reversals)</span></div>
        <div className="stat"><strong>{formatMoney(s.rider_paid_out)}</strong><span>Paid out to riders</span></div>
        <div className="stat"><strong>{formatMoney(s.rider_owed)}</strong><span>Still owed to riders</span></div>
        <div className="stat"><strong>{formatMoney(s.free_delivery_cost)}</strong><span>Free-delivery promotions (cost standard fee)</span></div>
      </div>
      <p className="small muted">Paystack also charges its own processing fee on every payment. It is taken from your Paystack balance, so check Paystack’s own reports for your exact bank profit.</p>
      <div className="actions">
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check pending payments with Paystack'}</button>
        <button className="btn btn-outline btn-sm" disabled={busy} onClick={expire}>Cancel unpaid orders older than 24h</button>
        <button className="btn btn-outline btn-sm" onClick={reload}>Refresh</button>
      </div>
      <p className="small muted">{s.unpaid_open_orders} unpaid order(s) are waiting for payment.</p>
      <ErrorBox error={actionError} />
      {msg && <Success>{msg}</Success>}
      <h2 className="h3">Paid orders</h2>
      {rows.length === 0 && <EmptyState title="No paid orders yet">Real payments will appear here once customers pay.</EmptyState>}
      {rows.map((r) => (
        <div className="card tight" key={r.order_id}>
          <div className="between"><strong>Order #{r.order_number} · {r.shop}</strong><strong>{formatMoney(r.total)}</strong></div>
          <p className="small muted">{formatDate(r.paid_at)} · {r.channel === 'transfer' ? 'bank transfer' : 'card'} · ref {r.reference || '—'}{r.status === 'cancelled' ? ' · cancelled' : ''}</p>
          <p className="small">Products {formatMoney(r.products)} · delivery {r.delivery_free ? 'free' : formatMoney(r.delivery_fee)} · Buyer Protection {formatMoney(r.protection || 0)} · commission {formatMoney(r.commission)} · seller {formatMoney(r.seller_payout)} · rider {formatMoney(r.rider_earning)} · <strong>you keep {formatMoney(r.platform_net)}</strong></p>
        </div>
      ))}
    </>
  )
}
