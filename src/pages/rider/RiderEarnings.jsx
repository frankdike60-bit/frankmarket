import { useEffect, useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { fetchRiderEarnings, requestWithdrawal } from '../../lib/api/delivery.js'
import { fetchBanks, saveRiderPayoutAccount } from '../../lib/api/payouts.js'
import { resolveAccount } from '../../lib/api/payouts.js'
import { formatDate, formatMoney } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading, Success } from '../../components/ui.jsx'

const WD_LABEL = { requested: 'Waiting for FrankMarket', processing: 'Being paid', paid: 'Paid', rejected: 'Rejected', failed: 'Failed — refunded' }
const WD_BADGE = { requested: 'badge-pending', processing: 'badge-shipped', paid: 'badge-delivered', rejected: 'badge-cancelled', failed: 'badge-cancelled' }
const TX_LABEL = { earning: 'Delivery earning', earning_reversal: 'Earning reversed', withdrawal: 'Withdrawal', withdrawal_reversal: 'Withdrawal refunded' }

function BankForm({ onSaved, current }) {
  const [banks, setBanks] = useState([])
  const [f, setF] = useState({ bank_code: '', account_number: '', account_name: '' })
  const [resolved, setResolved] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => { fetchBanks().then((r) => setBanks(r.banks || [])).catch((e) => setError(e)) }, [])
  const set = (k) => (e) => { setResolved(null); setF((s) => ({ ...s, [k]: e.target.value })) }
  async function lookup() {
    setError(null); setBusy(true)
    try { const r = await resolveAccount(f.bank_code, f.account_number); setResolved(r.account_name || ''); if (!r.account_name) setError(new Error('We could not find that account name. Check the bank and number.')) } catch (e) { setError(e) } finally { setBusy(false) }
  }
  async function save(e) {
    e.preventDefault(); setError(null); setBusy(true)
    try {
      const bank = banks.find((b) => b.code === f.bank_code)
      await saveRiderPayoutAccount({ bank_code: f.bank_code, bank_name: bank?.name || '', account_number: f.account_number, account_name: f.account_name })
      onSaved()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form className="form box" onSubmit={save}>
      <label className="field"><span className="field-label">Bank</span>
        <select required value={f.bank_code} onChange={set('bank_code')}><option value="">Choose your bank…</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
      <label className="field"><span className="field-label">Account number</span>
        <input required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} value={f.account_number} onChange={set('account_number')} /></label>
      <div className="actions"><button type="button" className="btn btn-outline btn-sm" disabled={busy || !f.bank_code || f.account_number.length !== 10} onClick={lookup}>Check account name</button></div>
      {resolved && <p className="alert alert-success">Account name: <strong>{resolved}</strong></p>}
      <ErrorBox error={error} />
      <div className="actions"><button className="btn btn-primary btn-sm" disabled={busy || !f.bank_code || f.account_number.length !== 10}>{current ? 'Change bank account' : 'Save bank account'}</button></div>
    </form>
  )
}

export default function RiderEarnings() {
  const { data, loading, error, reload } = useAsync(fetchRiderEarnings, [])
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [msg, setMsg] = useState('')
  const [editBank, setEditBank] = useState(false)
  if (loading && !data) return <Loading />
  if (!data) return <ErrorBox error={error} onRetry={reload} />
  const acct = data.payout_account
  const open = (data.withdrawals || []).some((w) => ['requested', 'processing'].includes(w.status))

  async function submit(e) {
    e.preventDefault(); setBusy(true); setActionError(null); setMsg('')
    try { await requestWithdrawal(Number(amount)); setAmount(''); setMsg('Withdrawal requested. FrankMarket will pay it to your bank account.'); reload() } catch (err) { setActionError(err) } finally { setBusy(false) }
  }

  return (
    <>
      <div className="stat-grid">
        <div className="stat"><strong>{formatMoney(data.balance)}</strong><span>Available balance</span></div>
        <div className="stat"><strong>{formatMoney(data.total_earned)}</strong><span>Total earned</span></div>
        <div className="stat"><strong>{data.completed_deliveries}</strong><span>Completed deliveries</span></div>
      </div>

      <div className="card">
        <h2 className="h3">Bank account for payouts</h2>
        {acct && !editBank ? (
          <>
            <p className="small">{acct.account_name}<br />{acct.bank_name} · {acct.account_number}{acct.name_verified ? ' · name checked' : ''}</p>
            <button className="link-btn" disabled={open} onClick={() => setEditBank(true)}>Change bank account</button>
            {open && <p className="small muted">You cannot change your bank while a withdrawal is waiting.</p>}
          </>
        ) : <BankForm current={!!acct} onSaved={() => { setEditBank(false); reload() }} />}
      </div>

      <form className="card form" onSubmit={submit}>
        <h2 className="h3">Withdraw</h2>
        <p className="small muted">Minimum {formatMoney(data.min_withdrawal)}. FrankMarket pays your bank account; the money leaves your balance as soon as you ask.</p>
        <label className="field"><span className="field-label">Amount (₦)</span>
          <input type="number" inputMode="decimal" min={data.min_withdrawal} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!acct || open} /></label>
        <ErrorBox error={actionError} />
        {msg && <Success>{msg}</Success>}
        <button className="btn btn-primary btn-sm" disabled={busy || !acct || open || !amount}>{busy ? 'Requesting…' : 'Request withdrawal'}</button>
        {!acct && <p className="small muted">Add your bank account first.</p>}
        {open && <p className="small muted">You already have a withdrawal waiting.</p>}
      </form>

      <h2 className="h3">Withdrawals</h2>
      {(data.withdrawals || []).length === 0 && <EmptyState title="No withdrawals yet" />}
      {(data.withdrawals || []).map((w) => (
        <div className="card" key={w.id}>
          <div className="between"><strong>{formatMoney(w.amount)}</strong><span className={`badge ${WD_BADGE[w.status]}`}>{WD_LABEL[w.status]}</span></div>
          <p className="small muted">{formatDate(w.requested_at)} · ref {w.reference}{w.admin_note ? ` · ${w.admin_note}` : ''}</p>
        </div>
      ))}

      <h2 className="h3">Transactions</h2>
      {(data.transactions || []).length === 0 && <EmptyState title="Nothing yet">Each completed delivery adds an earning here.</EmptyState>}
      {(data.transactions || []).map((t) => (
        <div className="card tight" key={t.id}>
          <div className="between"><span>{TX_LABEL[t.type]}{t.note ? ` · ${t.note}` : ''}</span><strong className={Number(t.amount) < 0 ? 'neg' : 'pos'}>{Number(t.amount) < 0 ? '−' : '+'}{formatMoney(Math.abs(t.amount))}</strong></div>
          <p className="small muted">{formatDate(t.created_at)} · {t.reference}</p>
        </div>
      ))}
    </>
  )
}
