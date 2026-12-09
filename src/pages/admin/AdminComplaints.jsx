import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { fetchComplaints, resolveComplaint } from '../../lib/api/delivery.js'
import { formatDate, formatMoney, whatsappLink, normalizePhone } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'

const CAT = { late: 'Late delivery', not_received: 'Not received', damaged: 'Damaged', rider_conduct: 'Rider behaviour', extra_charge: 'Rider asked for money', other: 'Other' }

export default function AdminComplaints() {
  const { data, loading, error, reload } = useAsync(fetchComplaints, [])
  const [note, setNote] = useState({})
  const [reverse, setReverse] = useState({})
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  if (loading && !data) return <Loading />
  const list = data || []
  async function decide(c, status) {
    setBusy(c.id); setActionError(null)
    try { await resolveComplaint(c.id, status, note[c.id], reverse[c.id]); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }
  return (
    <>
      <p className="muted small">{list.filter((c) => c.status === 'open').length} open. “Reverse the rider’s earning” takes that delivery’s pay back (once only).</p>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {list.length === 0 && <EmptyState title="No delivery complaints">Customers can report a problem from My orders.</EmptyState>}
      {list.map((c) => (
        <div className="card" key={c.id}>
          <div className="between"><h3 className="h3">Order #{c.order_number} · {CAT[c.category]}</h3>
            <span className={`badge ${c.status === 'open' ? 'badge-pending' : c.status === 'resolved' ? 'badge-delivered' : 'badge-cancelled'}`}>{c.status}</span></div>
          <p>{c.details}</p>
          <p className="small muted">{formatDate(c.created_at)} · {c.customer_name}, {c.customer_phone}{c.rider_name ? ` · Rider ${c.rider_name}` : ' · no rider'}{c.earning ? ` · earning ${formatMoney(c.earning)}${c.earning_reversed ? ' (reversed)' : ''}` : ''}</p>
          <div className="actions"><a className="btn btn-whatsapp btn-sm" target="_blank" rel="noopener noreferrer" href={whatsappLink(normalizePhone(c.customer_phone))}>WhatsApp customer</a></div>
          {c.status === 'open' ? (
            <>
              <label className="field"><span className="field-label">Reply to the customer</span><input maxLength={500} value={note[c.id] || ''} onChange={(e) => setNote((s) => ({ ...s, [c.id]: e.target.value }))} /></label>
              {c.earning > 0 && !c.earning_reversed && <label className="radio"><input type="checkbox" checked={!!reverse[c.id]} onChange={(e) => setReverse((s) => ({ ...s, [c.id]: e.target.checked }))} /><span>Reverse the rider’s earning for this delivery</span></label>}
              <div className="actions">
                <button className="btn btn-primary btn-sm" disabled={busy === c.id} onClick={() => decide(c, 'resolved')}>Mark resolved</button>
                <button className="btn btn-outline btn-sm" disabled={busy === c.id} onClick={() => decide(c, 'dismissed')}>Dismiss</button>
              </div>
            </>
          ) : c.admin_note && <p className="small muted">Reply: {c.admin_note}</p>}
        </div>
      ))}
    </>
  )
}
