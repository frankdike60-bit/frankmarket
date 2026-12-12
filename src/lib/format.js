import { paymentMethodLabel } from './config.js'

export function formatMoney(amount, currency = 'NGN') {
  const n = Number(amount)
  if (!Number.isFinite(n)) return ''
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
    }).format(n)
  } catch {
    return `${currency} ${n}`
  }
}

export function formatTime(value) {
  if (!value) return ''
  return new Date(value).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })
}

export function formatDate(value) {
  if (!value) return ''
  return new Date(value).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })
}

export function formatMonthYear(value) {
  if (!value) return ''
  return new Date(value).toLocaleDateString('en-NG', { month: 'long', year: 'numeric' })
}

// Turn a phone number typed by a person into WhatsApp's international digits-only format.
// A leading 0 is treated as a Nigerian number (234...). Numbers already starting with a country
// code are kept as they are.
export function normalizePhone(input) {
  let d = String(input || '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = '234' + d.slice(1)
  return d
}

export const isValidWhatsapp = (digits) => /^[0-9]{8,15}$/.test(digits)

export function whatsappLink(number, text) {
  const q = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${String(number).replace(/\D/g, '')}${q}`
}

export function buildOrderMessage(o) {
  const lines = (o.items || []).map(
    (i) => `- ${i.quantity} x ${i.name} (${formatMoney(i.unit_price, o.currency)} each)`,
  )
  return [
    `Hello ${o.seller_name}, I placed order #${o.order_number} on BlitzMarket.`,
    '',
    ...lines,
    '',
    `Total: ${formatMoney(o.total, o.currency)}`,
    `Payment: ${paymentMethodLabel(o.payment_method, o.pay_channel)}`,
    `Deliver to: ${o.delivery_name}, ${o.delivery_phone}, ${o.delivery_address}`,
  ].join('\n')
}

// Convert technical database/auth errors into messages a shopper or seller can act on.
export function friendlyError(err) {
  const msg = String(err?.message || err || '')
  const after = (prefix) => msg.split(prefix)[1]?.replace(/^:\s*/, '').trim()
  if (msg.includes('seller_open_orders')) return 'Your shop still has paid orders that are not delivered yet. Finish them first, then delete your account.'
  if (msg.includes('open_orders')) return 'You still have an order in progress. Wait until it is delivered or cancelled, then delete your account.'
  if (msg.includes('rider_open_deliveries')) return 'You still have a delivery in progress. Finish it first, then delete your account.'
  if (msg.includes('rider_open_withdrawal')) return 'You have a withdrawal being processed. Wait until it is paid, then delete your account.'
  if (msg.includes('rider_has_balance')) return 'You still have money in your rider wallet. Withdraw it first, then delete your account.'
  if (msg.includes('admin_cannot_delete')) return 'Administrator accounts cannot be deleted here. Ask another administrator.'
  if (msg.includes('insufficient_stock')) return `Not enough stock for "${after('insufficient_stock')}". Lower the quantity in your cart.`
  if (msg.includes('product_unavailable')) return `"${after('product_unavailable')}" is no longer available. Remove it from your cart.`
  if (msg.includes('own_product')) return 'You cannot buy your own product.'
  if (msg.includes('cart_empty')) return 'Your cart is empty.'
  if (msg.includes('delivery_details_required')) return 'Please fill in your name, phone number and delivery address.'
  if (msg.includes('mixed_currency')) return 'Items in one order must use the same currency.'
  if (msg.includes('product_limit_reached')) return 'You have reached the product limit of your plan. Hide a product or upgrade your plan.'
  if (msg.includes('image_limit_reached')) return 'A product can have at most 6 photos.'
  if (msg.includes('video_limit_reached')) return 'A product can have at most 3 videos.'
  if (msg.includes('invalid_media_path')) return 'That upload was rejected for security reasons. Please try again.'
  if (msg.includes('invalid_status_change')) return 'That status change is not allowed for this order.'
  if (msg.includes('seller_card_unavailable')) return 'One of the sellers in your cart has not set up card payments yet. Choose another payment method.'
  if (msg.includes('seller_bank_unavailable')) return 'One of the sellers in your cart has not added bank details yet. Choose another payment method.'
  if (msg.includes('paid_card_order_cannot_cancel')) return 'This order was paid by card, so it cannot be cancelled here. To refund the customer, contact BlitzMarket support.'
  if (msg.includes('paid_order_contact_seller')) return 'This order is already paid. Please contact the seller or support for a refund.'
  if (msg.includes('order_not_cancellable')) return 'This order can no longer be cancelled.'
  if (msg.includes('plan_requests_one_pending')) return 'You already have a pending upgrade request.'
  if (msg.includes('Invalid login credentials')) return 'Wrong email or password.'
  if (msg.includes('Email not confirmed')) return 'Please confirm your email first. Check your inbox for the link.'
  if (msg.includes('User already registered')) return 'An account with this email already exists. Try logging in.'
  if (msg.includes('rider_delivery_required')) return 'BlitzLogistics riders handle pick-up and delivery. You only need to confirm and prepare the order.'
  if (msg.includes('user_not_found')) return 'No account with that email. Ask the rider to create an account at the website first, then add them here.'
  if (msg.includes('already_a_rider')) return 'That person is already a rider.'
  if (msg.includes('rider_has_active_deliveries')) return 'This rider still has deliveries in progress. Reassign them first.'
  if (msg.includes('rider_inactive')) return 'That rider is not active.'
  if (msg.includes('rider_already_assigned')) return 'This rider already has this delivery. Choose another rider.'
  if (msg.includes('order_not_paid')) return 'This order has not been paid yet, so a rider cannot be assigned.'
  if (msg.includes('order_not_ready_for_rider')) return 'The seller must confirm the order before a rider can be assigned.'
  if (msg.includes('invalid_delivery_change')) return 'That update is not allowed for this delivery right now.'
  if (msg.includes('invalid_eta')) return 'Enter the delivery time in minutes (1 or more).'
  if (msg.includes('invalid_phone')) return 'Enter a valid phone number.'
  if (msg.includes('rider_name_required')) return 'Enter the rider’s full name.'
  if (msg.includes('not_a_rider')) return 'This account is not an active delivery rider.'
  if (msg.includes('application_already_pending')) return 'You already have an application waiting for approval.'
  if (msg.includes('already_a_seller')) return 'You are already a seller.'
  if (msg.includes('shop_name_required')) return 'Enter your shop or business name.'
  if (msg.includes('application_not_pending')) return 'That application has already been decided.'
  if (msg.includes('invalid_whatsapp_number')) return 'Enter a valid WhatsApp number.'
  if (msg.includes('delivery_area_required')) return 'Choose the state you want the order delivered to.'
  if (msg.includes('delivery_not_available')) return 'Sorry, BlitzMarket does not deliver to that area yet.'
  if (msg.includes('delivery_fee_requires_card')) return 'Orders with a delivery fee must be paid by card, so the delivery is paid together with your products.'
  if (msg.includes('wrong_code')) return 'That code is not correct.'
  if (msg.includes('code_locked')) return 'Too many wrong codes. Contact BlitzMarket support to confirm this delivery.'
  if (msg.includes('rider_documents_required')) return 'Upload your photo and a photo of your ID.'
  if (msg.includes('bad_document_path')) return 'The uploaded file could not be used. Please upload again.'
  if (msg.includes('not_allowed_for_role')) return 'Only customer accounts can apply to be a rider.'
  if (msg.includes('payout_account_required')) return 'Add your bank account first.'
  if (msg.includes('below_minimum_withdrawal')) return 'That is below the minimum withdrawal.'
  if (msg.includes('insufficient_balance')) return 'That is more than your available balance.'
  if (msg.includes('withdrawal_already_open')) return 'You already have a withdrawal waiting.'
  if (msg.includes('invalid_amount')) return 'Enter a valid amount.'
  if (msg.includes('withdrawal_not_open')) return 'This withdrawal was already handled.'
  if (msg.includes('reference_required')) return 'Enter the bank transaction reference.'
  if (msg.includes('complaint_already_open')) return 'You already have an open complaint on this order.'
  if (msg.includes('details_required')) return 'Please describe the problem.'
  if (msg.includes('complaint_not_open')) return 'This complaint was already handled.'
  if (msg.includes('rate_needs_fee_or_distance')) return 'Enter a distance or a fixed fee.'
  if (msg.includes('rate_not_found')) return 'That rate no longer exists.'
  if (msg.includes('duplicate key') && msg.includes('delivery_rates')) return 'A rate for that area already exists. Edit it instead.'
  if (msg.includes('account_blocked')) return 'This account cannot place orders. Contact BlitzMarket support.'
  if (msg.includes('already_reviewed')) return 'You have already reviewed this order.'
  if (msg.includes('review_not_allowed')) return 'You can review a shop after your order has been delivered.'
  if (msg.includes('invalid_rating')) return 'Please choose a rating from 1 to 5 stars.'
  if (msg.includes('review_too_long')) return 'Your review is too long (500 characters at most).'
  if (msg.includes('review_not_found')) return 'That review no longer exists.'
  if (msg.includes('invalid_protection')) return 'Percentage must be between 0 and 20, and the flat amount between 0 and 100,000.'
  if (msg.includes('invalid_commission')) return 'Enter a rate between 0% and 50%.'
  if (msg.includes('cannot_block_admin')) return 'An administrator account cannot be blocked.'
  if (msg.includes('Password should be')) return 'Choose a longer password (at least 8 characters).'
  if (msg.includes('row-level security') || msg.includes('permission denied') || msg.includes('forbidden')) {
    return 'You are not allowed to do that.'
  }
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) return 'Cannot reach the server. Check your internet connection and try again.'
  if (msg.includes('duplicate key')) return 'That already exists.'
  return msg || 'Something went wrong. Please try again.'
}

// Shrink a photo in the browser before upload (phone photos are huge). Returns a JPEG Blob.
export async function resizeImage(file, maxSide = 1600, quality = 0.85) {
  if (!/^image\//.test(file.type)) throw new Error('Please choose an image file.')
  const bitmap = await createImageBitmap(file).catch(() => null)
  if (!bitmap) throw new Error('This image format is not supported. Please use a JPEG or PNG photo.')
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) throw new Error('Could not process this image.')
  return blob
}
