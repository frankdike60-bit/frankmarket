import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { decideRiderApplication, fetchRiderApplications, riderPhotoUrl, signedRiderDocUrl } from '../../lib/api/delivery.js'
import { formatDate, whatsappLink } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'

export default function AdminRiderApps() {
  const { data, loading, error, reload } = useAsync(fetchRiderApplications, [])
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [note, setNote] = useState({})
  if (loading && !data) return <Loading />
  const list = data || []
  const pending = list.filter((a) => a.status === 'pending')

  async function openDoc(a) {
    setActionError(null)
    try { window.open(await signedRiderDocUrl(a.id_doc_path), '_blank', 'noopener') } catch (e) { setActionError(e) }
  }
  async function decide(a, approve) {
    if (!approve && !(note[a.id] || '').trim() && !window.confirm('Reject without a reason?')) return
    setBusy(a.id); setActionError(null)
    try { await decideRiderApplication(a.id, approve, note[a.id]); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }
  return (
    <>
      <p className="muted small">{pending.length} waiting for review. Check the photo and the ID, and that the name matches. Approving makes the person a verified rider who can receive deliveries.</p>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {list.length === 0 && <EmptyState title="No rider applications yet">When someone applies at /rider/apply it will appear here.</EmptyState>}
      {list.map((a) => (
        <div className="card" key={a.id}>
          <div className="between"><h3 className="h3">{a.full_name}</h3>
            <span className={`badge ${a.status === 'pending' ? 'badge-pending' : a.status === 'approved' ? 'badge-delivered' : 'badge-cancelled'}`}>{a.status}</span></div>
          <div className="rider-card">
            {riderPhotoUrl(a.photo_path) && <img className="rider-photo" src={riderPhotoUrl(a.photo_path)} alt={a.full_name} />}
            <div className="rider-info">
              <span className="small muted">{a.applicant?.email}</span>
              <span className="small">{a.phone} · WhatsApp {a.whatsapp_number}</span>
              <span className="small">{[a.vehicle, a.plate_number].filter(Boolean).join(' · ')}{a.state ? ` · ${[a.city, a.state].filter(Boolean).join(', ')}` : ''}</span>
              <span className="small muted">Applied {formatDate(a.created_at)}</span>
            </div>
          </div>
          <div className="actions">
            <button className="btn btn-outline btn-sm" onClick={() => openDoc(a)}>View ID document</button>
            <a className="btn btn-whatsapp btn-sm" target="_blank" rel="noopener noreferrer" href={whatsappLink(a.whatsapp_number)}>WhatsApp</a>
          </div>
          {a.status === 'pending' ? (
            <>
              <label className="field"><span className="field-label">Note (shown to the applicant if rejected)</span>
                <input value={note[a.id] || ''} maxLength={500} onChange={(e) => setNote((s) => ({ ...s, [a.id]: e.target.value }))} /></label>
              <div className="actions">
                <button className="btn btn-primary btn-sm" disabled={busy === a.id} onClick={() => decide(a, true)}>Approve rider</button>
                <button className="btn btn-danger btn-sm" disabled={busy === a.id} onClick={() => decide(a, false)}>Reject</button>
              </div>
            </>
          ) : a.admin_note && <p className="small muted">Note: {a.admin_note}</p>}
        </div>
      ))}
    </>
  )
}
