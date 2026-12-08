import { useEffect, useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { fetchBanks, fetchMyPayoutAccount, resolveAccount, savePayoutAccount } from '../../lib/api/payouts.js'
import { ErrorBox, Field, Loading, Success } from '../../components/ui.jsx'

// The seller's own bank account. Card payments from customers are split by Paystack: the seller's share goes
// straight to this account and FrankMarket's commission stays with FrankMarket.
export default function SellerPayout() {
  const saved = useAsync(fetchMyPayoutAccount, [])
  const [banks, setBanks] = useState(null)
  const [keyKind, setKeyKind] = useState('')
  const [bank, setBank] = useState('')
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')      // account name found by Paystack, or typed in test mode
  const [found, setFound] = useState(false) // true when Paystack confirmed the name
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let stop = false
    fetchBanks().then((r) => { if (!stop) { setBanks(r.banks); setKeyKind(r.key_kind) } }).catch((e) => !stop && setError(e))
    return () => { stop = true }
  }, [])

  const bankName = banks?.find((b) => b.code === bank)?.name || ''
  const numberOk = /^[0-9]{10}$/.test(number)

  async function check() {
    setError(null); setMsg(''); setFound(false); setName('')
    if (!bank || !numberOk) return setError(new Error('Choose your bank and enter your 10-digit account number.'))
    setBusy(true)
    try {
      const r = await resolveAccount(bank, number)
      if (r.account_name) { setName(r.account_name); setFound(true) }
      else if (r.key_kind === 'test') setMsg('Test mode: Paystack cannot look up real account names yet. Type the name on the account below.')
      else throw new Error('We could not find that account. Check the bank and the account number.')
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  async function save() {
    setError(null); setMsg('')
    setBusy(true)
    try {
      await savePayoutAccount({ bank_code: bank, bank_name: bankName, account_number: number, account_name: found ? undefined : name })
      setMsg('Payout account saved. Customers can now pay you by card.')
      setNumber(''); setBank(''); setName(''); setFound(false)
      saved.reload()
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  if (saved.loading && !saved.data) return <Loading />
  const a = saved.data
  const canSave = bank && numberOk && name.trim() && !busy

  return (
    <div className="form">
      <h2 className="h3">Payout account</h2>
      <p className="muted small">Add your own bank account. When a customer pays by card, FrankMarket's 5% commission is taken automatically and the rest is sent to this account by Paystack. Only your own account should be used.</p>
      <ErrorBox error={saved.error} onRetry={saved.reload} />

      {a && (
        <div className="card">
          <strong>Current account</strong>
          <p>{a.bank_name} · ****{a.account_number.slice(-4)}<br />{a.account_name} {a.name_verified ? '✅ verified' : '(name not verified)'}</p>
          <p className="small muted">{a.subaccount_code ? 'Card payments are switched on for your shop.' : 'Card payments are not switched on yet.'} To change the account, fill the form below.</p>
        </div>
      )}

      <div className="card">
        <h3 className="h3">{a ? 'Change account' : 'Add your account'}</h3>
        {!banks && !error && <Loading text="Loading banks…" />}
        {banks && (
          <>
            <Field label="Bank">
              <select value={bank} onChange={(e) => { setBank(e.target.value); setFound(false); setName('') }}>
                <option value="">Choose your bank</option>
                {banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
              </select>
            </Field>
            <Field label="Account number" inputMode="numeric" maxLength={10} value={number}
              onChange={(e) => { setNumber(e.target.value.replace(/\D/g, '')); setFound(false); setName('') }} hint="10 digits" />
            {!found && !name && <button type="button" className="btn btn-outline btn-block" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check account'}</button>}
            {found && <p><strong>{name}</strong><br /><span className="small muted">This is the name on the account. Save only if it is yours.</span></p>}
            {!found && keyKind === 'test' && msg.startsWith('Test mode') && (
              <Field label="Name on the account" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            )}
            <ErrorBox error={error} />
            <Success>{msg}</Success>
            {(found || name) && <button type="button" className="btn btn-primary btn-block" disabled={!canSave} onClick={save}>{busy ? 'Saving…' : 'Save payout account'}</button>}
          </>
        )}
        {!banks && error && <ErrorBox error={error} />}
      </div>
    </div>
  )
}
