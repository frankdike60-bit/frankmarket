import { useState } from 'react'
import { useAsync } from '../lib/useAsync.js'
import { fetchReviewSummary, fetchSellerReviews, submitReview } from '../lib/api/reviews.js'
import { formatDate } from '../lib/format.js'
import { ErrorBox } from './ui.jsx'
import { Icon } from './Icons.jsx'

export function Stars({ value, size = 16 }) {
  const v = Math.round(Number(value) || 0)
  return (
    <span className="stars" role="img" aria-label={`${Number(value) || 0} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <span key={n} className={n <= v ? 'star on' : 'star'}><Icon name="star" size={size} /></span>)}
    </span>
  )
}

// "4.6 ★★★★★ (12 reviews)", or nothing when the shop has no reviews yet.
export function RatingLine({ sellerId }) {
  const { data } = useAsync(() => fetchReviewSummary(sellerId).catch(() => null), [sellerId])
  if (!data || !data.count) return <span className="small muted">No reviews yet</span>
  return <span className="rating-line"><Stars value={data.average} size={14} /> <strong>{Number(data.average).toFixed(1)}</strong> <span className="muted">({data.count} {data.count === 1 ? 'review' : 'reviews'})</span></span>
}

export function ShopReviews({ sellerId }) {
  const summary = useAsync(() => fetchReviewSummary(sellerId).catch(() => null), [sellerId])
  const list = useAsync(() => fetchSellerReviews(sellerId, 20).catch(() => []), [sellerId])
  const rows = list.data || []
  return (
    <section className="card shop-reviews">
      <div className="between"><h2 className="h3">Customer reviews</h2>{summary.data && summary.data.count > 0 && <RatingLine sellerId={sellerId} />}</div>
      {rows.length === 0 && <p className="muted small">No reviews yet. Only customers who received an order from this shop can leave one.</p>}
      {rows.map((r) => (
        <div className="review" key={r.id}>
          <div className="between"><Stars value={r.rating} size={14} /><span className="small muted">{formatDate(r.created_at)}</span></div>
          {r.comment && <p>{r.comment}</p>}
          <p className="small muted">{r.reviewer} · verified buyer</p>
        </div>
      ))}
    </section>
  )
}

// Shown on a delivered order that has not been reviewed yet.
export function ReviewForm({ orderId, shopName, onDone }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function submit(e) {
    e.preventDefault()
    if (!rating) { setError(new Error('Please choose a star rating first.')); return }
    setBusy(true); setError(null)
    try { await submitReview(orderId, rating, comment.trim()); onDone() } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <form className="box form review-form" onSubmit={submit}>
      <strong>How was {shopName || 'this shop'}?</strong>
      <div className="star-input" role="radiogroup" aria-label="Your rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} className={n <= rating ? 'star on' : 'star'} onClick={() => setRating(n)}><Icon name="star" size={30} /></button>
        ))}
      </div>
      <label className="field"><span className="field-label">Your review (optional)</span>
        <textarea rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Was the item as described? Was the seller helpful?" />
      </label>
      <ErrorBox error={error} />
      <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Sending…' : 'Submit review'}</button>
    </form>
  )
}
