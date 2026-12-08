import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { decideApplication, fetchApplications } from '../../lib/api/applications.js'
import { formatDate, whatsappLink } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'

const BADGE = { pending: 'badge-pending', approved: 'badge-delivered', rejected: 'badge-cancelled' }
const LABEL = { pending: 'Pending approval', approved: 'Approved', rejected: 'Rejected' }

export default function AdminApplications() {
  const { data, loading, error, reload } = useAsync(fetchApplications, [])
  const [filter, setFilter] = useState('pending')
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)

  async function decide(a, approve) {
    const who = a.applicant?.full_name || a.applicant?.email || 'this person'
    let note = null
    if (approve) { if (!window.confirm(`Approve ${who}? They will become a seller with an active shop "${a.shop_name}".`)) return }
    else {
      note = window.prompt(`Reject ${who}? They stay a normal customer. Optional message to show them:`, '')
      if (note === null) return
    }
    setBusy(a.id); setActionError(null)
    try { await decideApplication(a.id, approve, note); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  if (loading && !data) return <Loading />
  const all = data || []
  const rows = all.filter((a) => filter === 'all' || a.status === filter)
  const count = (s) => all.filter((a) => a.status === s).length

  return (
    <>
      <h2 className="h3">Seller applications</h2>
      <div className="chips">
        {['pending', 'approved', 'rejected', 'all'].map((s) => (
          <button key={s} className={`chip ${filter === s ? 'chip-on' : ''}`} onClick={() => setFilter(s)}>
            {s[0].toUpperCase() + s.slice(1)}{s !== 'all' ? ` (${count(s)})` : ''}
          </button>
        ))}
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {rows.length === 0 && <EmptyState title="No applications here" />}
      {rows.map((a) => (
        <div className="card" key={a.id}>
          <div className="between">
            <h3 className="h3">{a.applicant?.full_name || 'No name'}</h3>
            <span className={`badge ${BADGE[a.status]}`}>{LABEL[a.status]}</span>
          </div>
          <p className="small muted">
            {a.applicant?.email} · {a.applicant?.phone || 'no phone on profile'} · applied {formatDate(a.created_at)}
          </p>
          <p className="small"><strong>Shop:</strong> {a.shop_name}</p>
          <p className="small">WhatsApp: <a href={whatsappLink(a.whatsapp_number)} target="_blank" rel="noopener noreferrer">{a.whatsapp_number}</a></p>
          {a.description && <p className="small"><strong>About:</strong> {a.description}</p>}
          {a.admin_note && <p className="small muted">Your note: {a.admin_note}</p>}
          {a.status === 'pending' && (
            <div className="actions">
              <button className="btn btn-primary btn-sm" disabled={busy === a.id} onClick={() => decide(a, true)}>Approve</button>
              <button className="btn btn-danger btn-sm" disabled={busy === a.id} onClick={() => decide(a, false)}>Reject</button>
            </div>
          )}
        </div>
      ))}
    </>
  )
}
