import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { decidePlanRequest, fetchPlanRequests } from '../../lib/api/admin.js'
import { formatDate, formatMoney, whatsappLink } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'

export default function AdminRequests() {
  const { data, loading, error, reload } = useAsync(fetchPlanRequests, [])
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [months, setMonths] = useState({})
  const [notes, setNotes] = useState({})

  async function decide(r, approve) {
    setBusy(r.id); setActionError(null)
    try {
      await decidePlanRequest(r.id, approve, notes[r.id], Number(months[r.id] || 1))
      reload()
    } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  if (loading && !data) return <Loading />
  return (
    <>
      <p className="muted small">Approve a request only after you have received the payment. Approving starts a subscription for the chosen number of months.</p>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {data && data.length === 0 && <EmptyState title="No plan requests yet" />}
      {(data || []).map((r) => (
        <div className="card" key={r.id}>
          <div className="between">
            <h3 className="h3">{r.seller?.shop_name}</h3>
            <span className={`badge ${r.status === 'approved' ? 'badge-delivered' : r.status === 'rejected' ? 'badge-cancelled' : 'badge-pending'}`}>{r.status}</span>
          </div>
          <p className="small">
            Wants <strong>{r.plan?.name}</strong> ({formatMoney(r.plan?.price_monthly, r.plan?.currency)}/month) · {formatDate(r.created_at)}
          </p>
          {r.seller_note && <p className="small muted">Seller note: {r.seller_note}</p>}
          {r.admin_note && <p className="small muted">Admin note: {r.admin_note}</p>}
          {r.seller?.whatsapp_number && <p className="small"><a href={whatsappLink(r.seller.whatsapp_number)} target="_blank" rel="noopener noreferrer">WhatsApp the seller</a></p>}
          {r.status === 'pending' && (
            <div className="pay-row">
              <input placeholder="Note (optional)" maxLength={300} value={notes[r.id] || ''} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} />
              <select value={months[r.id] || 1} onChange={(e) => setMonths((m) => ({ ...m, [r.id]: e.target.value }))} aria-label="Months">
                {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}</option>)}
              </select>
              <button className="btn btn-primary btn-sm" disabled={busy === r.id} onClick={() => decide(r, true)}>Approve</button>
              <button className="btn btn-outline btn-sm" disabled={busy === r.id} onClick={() => decide(r, false)}>Reject</button>
            </div>
          )}
        </div>
      ))}
    </>
  )
}
