import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { fetchRiderPayouts, markWithdrawalPaid, rejectWithdrawal } from '../../lib/api/delivery.js'
import { checkRiderWithdrawal, payRiderWithdrawal } from '../../lib/api/payouts.js'
import { formatDate, formatMoney } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading, Success } from '../../components/ui.jsx'

const BADGE = { requested: 'badge-pending', processing: 'badge-shipped', paid: 'badge-delivered', rejected: 'badge-cancelled', failed: 'badge-cancelled' }
const LABEL = { requested: 'Needs payment', processing: 'Transfer in progress', paid: 'Paid', rejected: 'Rejected', failed: 'Failed (refunded)' }
const TX = { earning: 'Earning', earning_reversal: 'Reversal', withdrawal: 'Withdrawal', withdrawal_reversal: 'Refund' }

export default function AdminPayouts() {
  const { data, loading, error, reload } = useAsync(fetchRiderPayouts, [])
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [msg, setMsg] = useState('')
  const [tab, setTab] = useState('withdrawals')
  const [manual, setManual] = useState(null)
  const [ref, setRef] = useState('')
  if (loading && !data) return <Loading />
  const wds = data?.withdrawals || []
  const open = wds.filter((w) => ['requested', 'processing'].includes(w.status))
  const owed = (data?.riders || []).reduce((n, r) => n + Number(r.balance), 0)

  async function run(w, fn, done) {
    setBusy(w.id); setActionError(null); setMsg('')
    try { const r = await fn(); if (done) setMsg(done(r)); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }
  const sentence = (r) => ({
    success: 'Paid. Paystack confirmed the transfer.', pending: 'Paystack accepted the transfer. It will show as Paid when the bank confirms.',
    otp_required: 'Paystack needs an OTP to finish this transfer. Turn off transfer OTP in your Paystack dashboard (Settings → Preferences), then press Check status.',
    failed: 'The transfer failed. The money was returned to the rider’s balance.',
  }[r?.status] || 'Done.')

  return (
    <>
      <div className="stat-grid">
        <div className="stat"><strong>{open.length}</strong><span>Withdrawals to pay</span></div>
        <div className="stat"><strong>{formatMoney(open.reduce((n, w) => n + Number(w.amount), 0))}</strong><span>Amount waiting</span></div>
        <div className="stat"><strong>{formatMoney(owed)}</strong><span>Owed to all riders</span></div>
      </div>
      <div className="chips">
        {[['withdrawals', 'Withdrawals'], ['riders', 'Rider balances'], ['ledger', 'Transactions']].map(([k, l]) => <button key={k} className={`chip ${tab === k ? 'chip-on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
        <button className="chip" onClick={reload}>Refresh</button>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {msg && <Success>{msg}</Success>}

      {tab === 'withdrawals' && (wds.length === 0 ? <EmptyState title="No withdrawal requests yet" /> : wds.map((w) => (
        <div className="card" key={w.id}>
          <div className="between"><h3 className="h3">{w.rider_name} · {formatMoney(w.amount)}</h3><span className={`badge ${BADGE[w.status]}`}>{LABEL[w.status]}</span></div>
          <p className="small">{w.account_name}<br />{w.bank_name} · {w.account_number}</p>
          <p className="small muted">Requested {formatDate(w.requested_at)} · ref {w.reference}{w.external_reference ? ` · bank ref ${w.external_reference}` : ''}{w.method ? ` · ${w.method}` : ''}{w.admin_note ? ` · ${w.admin_note}` : ''}</p>
          {w.status === 'requested' && (
            <div className="actions">
              <button className="btn btn-primary btn-sm" disabled={busy === w.id}
                onClick={() => window.confirm(`Send ${formatMoney(w.amount)} to ${w.account_name} (${w.bank_name}) through Paystack now?`) && run(w, () => payRiderWithdrawal(w.id), sentence)}>Pay with Paystack</button>
              <button className="btn btn-outline btn-sm" disabled={busy === w.id} onClick={() => { setManual(manual === w.id ? null : w.id); setRef('') }}>I paid it myself</button>
              <button className="btn btn-danger btn-sm" disabled={busy === w.id}
                onClick={() => { const n = window.prompt('Reason for rejecting (the rider sees this). The money returns to their balance.', ''); if (n !== null) run(w, () => rejectWithdrawal(w.id, n)) }}>Reject</button>
            </div>
          )}
          {w.status === 'processing' && <div className="actions"><button className="btn btn-outline btn-sm" disabled={busy === w.id} onClick={() => run(w, () => checkRiderWithdrawal(w.id), sentence)}>Check status</button></div>}
          {manual === w.id && (
            <div className="box">
              <label className="field"><span className="field-label">Your bank’s transaction reference</span><input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={100} /></label>
              <button className="btn btn-primary btn-sm" disabled={busy === w.id || !ref.trim()} onClick={() => run(w, () => markWithdrawalPaid(w.id, ref, null), () => 'Marked as paid.').then(() => setManual(null))}>Confirm I paid</button>
            </div>
          )}
        </div>
      )))}

      {tab === 'riders' && (data?.riders || []).map((r) => (
        <div className="card tight" key={r.id}>
          <div className="between"><strong>{r.full_name}</strong><strong>{formatMoney(r.balance)}</strong></div>
          <p className="small muted">Earned {formatMoney(r.earned)} · paid out {formatMoney(r.paid_out)}</p>
        </div>
      ))}

      {tab === 'ledger' && (data?.recent_transactions || []).map((t) => (
        <div className="card tight" key={t.id}>
          <div className="between"><span>{t.rider_name} · {TX[t.type]}</span><strong className={Number(t.amount) < 0 ? 'neg' : 'pos'}>{formatMoney(t.amount)}</strong></div>
          <p className="small muted">{formatDate(t.created_at)} · {t.reference}{t.note ? ` · ${t.note}` : ''}</p>
        </div>
      ))}
    </>
  )
}
