import { whatsappLink, formatDate } from '../lib/format.js'
import { riderPhotoUrl } from '../lib/api/delivery.js'
import { Icon } from './Icons.jsx'

const AFTER_ACCEPT = ['accepted', 'picked_up', 'on_the_way', 'delivered']

// The eight tracking steps. Each is computed from the real order and delivery rows, never hard-coded.
export function trackingSteps(order, delivery) {
  const ds = delivery?.status
  const st = order.status
  const confirmed = ['confirmed', 'processing', 'shipped', 'delivered'].includes(st)
  const steps = [
    { key: 'placed', label: 'Order Placed', done: true, at: order.created_at },
    { key: 'paid', label: 'Payment Confirmed', done: order.payment_status === 'paid' || order.payment_status === 'refunded', at: order.paid_at },
    { key: 'confirmed', label: 'Seller Confirmed', done: confirmed },
    { key: 'preparing', label: 'Preparing Order', done: ['processing', 'shipped', 'delivered'].includes(st) },
    { key: 'rider', label: 'Rider Assigned', done: AFTER_ACCEPT.includes(ds) || st === 'delivered', at: delivery?.accepted_at },
    { key: 'picked', label: 'Picked Up', done: ['picked_up', 'on_the_way', 'delivered'].includes(ds) || ['shipped', 'delivered'].includes(st), at: delivery?.picked_up_at },
    { key: 'way', label: 'On the Way', done: ['on_the_way', 'delivered'].includes(ds) || st === 'delivered', at: delivery?.on_the_way_at },
    { key: 'delivered', label: 'Delivered', done: st === 'delivered' || ds === 'delivered', at: delivery?.delivered_at },
  ]
  let current = -1
  steps.forEach((s, i) => { if (s.done) current = i })
  return { steps, current }
}

export function RiderCard({ delivery }) {
  if (!delivery?.rider_name) return null
  const photo = riderPhotoUrl(delivery.rider_photo_path)
  return (
    <div className="rider-card">
      {photo ? <img className="rider-photo" src={photo} alt={delivery.rider_name} /> : <span className="rider-photo rider-photo-empty"><Icon name="user" size={28} /></span>}
      <div className="rider-info">
        <strong>{delivery.rider_name}</strong>
        <span className="small muted">{delivery.rider_phone}</span>
        <div className="actions">
          <a className="btn btn-primary btn-sm" href={`tel:${delivery.rider_phone}`}><Icon name="phoneCall" size={16} />&nbsp;Call rider</a>
          <a className="btn btn-whatsapp btn-sm" target="_blank" rel="noopener noreferrer"
            href={whatsappLink(delivery.rider_whatsapp, 'Hello, I am the customer for your BlitzLogistics delivery.')}><Icon name="chat" size={16} />&nbsp;WhatsApp rider</a>
        </div>
      </div>
    </div>
  )
}

export default function OrderTracking({ order, delivery, showRider = true }) {
  if (order.status === 'cancelled') return <p className="alert alert-warn">This order was cancelled.</p>
  const { steps, current } = trackingSteps(order, delivery)
  const waitingForRider = order.payment_status === 'paid' && ['confirmed', 'processing'].includes(order.status)
    && (!delivery || delivery.status === 'assigned')
  return (
    <div className="tracking">
      <ol className="track-steps" aria-label="Order tracking">
        {steps.map((s, i) => (
          <li key={s.key} className={`${s.done ? 'done' : ''} ${i === current ? 'current' : ''}`} aria-current={i === current ? 'step' : undefined}>
            <span className="dot">{s.done ? <Icon name="check" size={12} /> : null}</span>
            <span className="track-label">{s.label}{s.done && s.at ? <small> · {formatDate(s.at)}</small> : null}</span>
          </li>
        ))}
      </ol>
      {waitingForRider && <p className="small muted">BlitzLogistics is arranging a delivery rider. You will be notified once a rider accepts your order.</p>}
      {delivery?.estimated_delivery_at && order.status !== 'delivered' && (
        <p className="small"><strong>Estimated delivery:</strong> {formatDate(delivery.estimated_delivery_at)}</p>
      )}
      {showRider && <RiderCard delivery={delivery} />}
    </div>
  )
}
