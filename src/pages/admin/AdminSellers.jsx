import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { fetchSellers, setSellerStatus } from '../../lib/api/admin.js'
import { formatDate, whatsappLink } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'

const BADGE = { pending: 'badge-pending', active: 'badge-delivered', suspended: 'badge-cancelled' }

export default function AdminSellers() {
  const { data, loading, error, reload } = useAsync(fetchSellers, [])
  const [filter, setFilter] = useState('pending')
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)

  async function change(s, status) {
    setBusy(s.id); setActionError(null)
    try { await setSellerStatus(s.id, status); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  if (loading && !data) return <Loading />
  const rows = (data || []).filter((s) => filter === 'all' || s.status === filter)

  return (
    <>
      <div className="chips">
        {['pending', 'active', 'suspended', 'all'].map((s) => (
          <button key={s} className={`chip ${filter === s ? 'chip-on' : ''}`} onClick={() => setFilter(s)}>{s[0].toUpperCase() + s.slice(1)}</button>
        ))}
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {rows.length === 0 && <EmptyState title="No shops here" />}
      {rows.map((s) => (
        <div className="card" key={s.id}>
          <div className="between">
            <h3 className="h3">{s.shop_name}</h3>
            <span className={`badge ${BADGE[s.status]}`}>{s.status}</span>
          </div>
          <p className="small muted">
            {s.owner?.full_name || 'No name'} · {s.owner?.email} · {s.plan?.name || 'No plan'} · joined {formatDate(s.created_at)}
          </p>
          <p className="small">WhatsApp: <a href={whatsappLink(s.whatsapp_number)} target="_blank" rel="noopener noreferrer">{s.whatsapp_number}</a></p>
          <div className="actions">
            {s.status !== 'active' && <button className="btn btn-primary btn-sm" disabled={busy === s.id} onClick={() => change(s, 'active')}>{s.status === 'pending' ? 'Approve' : 'Reactivate'}</button>}
            {s.status !== 'suspended' && <button className="btn btn-danger btn-sm" disabled={busy === s.id}
              onClick={() => window.confirm(`Suspend ${s.shop_name}? Its products will be hidden.`) && change(s, 'suspended')}>Suspend</button>}
          </div>
        </div>
      ))}
    </>
  )
}
