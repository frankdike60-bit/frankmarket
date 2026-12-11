import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { adminDeleteReview, fetchAllReviews } from '../../lib/api/reviews.js'
import { formatDate } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading } from '../../components/ui.jsx'
import { Stars } from '../../components/Reviews.jsx'

export default function AdminReviews() {
  const { data, loading, error, reload } = useAsync(fetchAllReviews, [])
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  if (loading && !data) return <Loading />
  async function remove(r) {
    const reason = window.prompt('Why are you removing this review? (saved in the admin log)')
    if (reason === null) return
    setBusy(r.id); setActionError(null)
    try { await adminDeleteReview(r.id, reason.trim()); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }
  return (
    <>
      <p className="muted small">The latest 100 customer reviews. Remove only reviews that are abusive, fake or break the rules; every removal is logged.</p>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {(data || []).length === 0 && <EmptyState title="No reviews yet">Customers can review a shop after an order is delivered.</EmptyState>}
      {(data || []).map((r) => (
        <div className="card" key={r.id}>
          <div className="between"><strong>{r.seller?.shop_name || 'Shop'} · order #{r.order?.order_number}</strong><Stars value={r.rating} size={14} /></div>
          {r.comment ? <p>{r.comment}</p> : <p className="muted small">No written comment.</p>}
          <div className="between"><span className="small muted">{formatDate(r.created_at)}</span>
            <button className="btn btn-outline btn-sm" disabled={busy === r.id} onClick={() => remove(r)}>Remove</button></div>
        </div>
      ))}
    </>
  )
}
