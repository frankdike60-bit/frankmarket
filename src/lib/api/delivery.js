import { supabase } from '../supabaseClient.js'
import { resizeImage } from '../format.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

export const RIDER_BUCKET = 'rider-photos'
export function riderPhotoUrl(path) {
  if (!supabase || !path) return null
  return supabase.storage.from(RIDER_BUCKET).getPublicUrl(path).data.publicUrl
}

// Tracking info for orders the caller may see (customer: own orders; seller: own shop; admin: all).
export const fetchOrderDelivery = (orderIds) =>
  orderIds.length ? supabase.rpc('order_delivery_info', { p_order_ids: orderIds }).then(ok) : Promise.resolve([])

// ---- Rider ----
export const fetchRiderDeliveries = () => supabase.rpc('rider_deliveries').then(ok)
// Returns { ok:true } or { ok:false, error:'wrong_code'|'code_locked', attempts_left }
export const riderUpdateDelivery = (id, action, { reason, etaMinutes, code } = {}) =>
  supabase.rpc('rider_update_delivery', { p_delivery_id: id, p_action: action, p_reason: reason || null, p_eta_minutes: etaMinutes || null, p_code: code || null }).then(ok)

// ---- Admin ----
export const fetchRidersOverview = () => supabase.rpc('admin_riders_overview').then(ok)
export const fetchDeliveryQueue = () => supabase.rpc('admin_delivery_queue').then(ok)
export const assignRider = (orderId, riderId, etaMinutes) =>
  supabase.rpc('admin_assign_rider', { p_order_id: orderId, p_rider_id: riderId, p_eta_minutes: etaMinutes || null }).then(ok)
export const saveRider = (v) =>
  supabase.rpc('admin_save_rider', {
    p_rider_id: v.id || null, p_email: v.email || null, p_full_name: v.fullName, p_phone: v.phone, p_whatsapp: v.whatsapp,
    p_vehicle: v.vehicle || null, p_photo_path: v.photoPath || null, p_active: v.active,
  }).then(ok)
export const setRiderActive = (id, active) => supabase.rpc('admin_set_rider_active', { p_rider_id: id, p_active: active }).then(ok)
export const fetchDeliveries = () =>
  supabase
    .from('deliveries')
    .select('*, rider:riders(full_name, phone), order:orders(order_number, status, total, currency, delivery_name, delivery_phone, delivery_address, seller:sellers(shop_name))')
    .order('created_at', { ascending: false })
    .limit(300)
    .then(ok)

export async function uploadRiderPhoto(file) {
  const blob = await resizeImage(file, 600, 0.85)
  const path = `${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(RIDER_BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return path
}

// ---- Delivery charges (customer) ----
export const quoteDelivery = (state, city) => supabase.rpc('quote_delivery', { p_state: state, p_city: city || null }).then(ok)

// ---- Complaints ----
export const fileComplaint = (orderId, category, details) =>
  supabase.rpc('customer_file_complaint', { p_order_id: orderId, p_category: category, p_details: details }).then(ok)
export const fetchMyComplaints = () =>
  supabase.from('delivery_complaints').select('id, order_id, category, details, status, admin_note, created_at').order('created_at', { ascending: false }).then(ok)
export const fetchComplaints = () => supabase.rpc('admin_complaints').then(ok)
export const resolveComplaint = (id, status, note, reverseEarning) =>
  supabase.rpc('admin_resolve_complaint', { p_id: id, p_status: status, p_note: note || null, p_reverse_earning: !!reverseEarning }).then(ok)

// ---- Rider registration ----
export const RIDER_DOCS_BUCKET = 'rider-docs'
async function uploadTo(bucket, userId, file) {
  const blob = await resizeImage(file, 1600, 0.85)
  const path = `${userId}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(bucket).upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return path
}
export const uploadMyRiderPhoto = (userId, file) => uploadTo(RIDER_BUCKET, userId, file)
export const uploadMyRiderDoc = (userId, file) => uploadTo(RIDER_DOCS_BUCKET, userId, file)
export const applyAsRider = (v) =>
  supabase.rpc('apply_as_rider', {
    p_full_name: v.fullName, p_phone: v.phone, p_whatsapp: v.whatsapp, p_vehicle: v.vehicle || null, p_plate: v.plate || null,
    p_state: v.state || null, p_city: v.city || null, p_photo_path: v.photoPath, p_id_doc_path: v.idDocPath,
  }).then(ok)
export const fetchMyRiderApplications = () =>
  supabase.from('rider_applications').select('id, status, admin_note, created_at').order('created_at', { ascending: false }).then(ok)
export const fetchRiderApplications = () =>
  supabase.from('rider_applications').select('*, applicant:profiles!rider_applications_user_id_fkey(email)').order('created_at', { ascending: false }).limit(200).then(ok)
export const decideRiderApplication = (id, approve, note) =>
  supabase.rpc('admin_decide_rider_application', { p_id: id, p_approve: approve, p_note: note || null }).then(ok)
export async function signedRiderDocUrl(path) {
  const { data, error } = await supabase.storage.from(RIDER_DOCS_BUCKET).createSignedUrl(path, 300)
  if (error) throw error
  return data.signedUrl
}

export const countPendingRiderApplications = async () => {
  const { count, error } = await supabase.from('rider_applications').select('id', { count: 'exact', head: true }).eq('status', 'pending')
  if (error) throw error
  return count || 0
}
export const countOpenComplaints = async () => {
  const { count, error } = await supabase.from('delivery_complaints').select('id', { count: 'exact', head: true }).eq('status', 'open')
  if (error) throw error
  return count || 0
}

// ---- Rider portal ----
export const riderUpdateProfile = (v) =>
  supabase.rpc('rider_update_profile', { p_phone: v.phone, p_whatsapp: v.whatsapp, p_vehicle: v.vehicle || null, p_plate: v.plate || null, p_photo_path: v.photoPath || null }).then(ok)
export const fetchRiderEarnings = () => supabase.rpc('rider_earnings_summary').then(ok)
export const requestWithdrawal = (amount) => supabase.rpc('rider_request_withdrawal', { p_amount: amount }).then(ok)

// ---- Admin: money ----
export const fetchDeliverySettings = () => supabase.from('delivery_settings').select('*').maybeSingle().then(ok)
export const fetchDeliveryRates = () => supabase.from('delivery_rates').select('*').order('from_state').order('to_state').order('to_city', { nullsFirst: true }).then(ok)
export const saveDeliverySettings = (v) =>
  supabase.rpc('admin_save_delivery_settings', {
    p_base_fee: v.base_fee, p_per_km_fee: v.per_km_fee, p_default_distance_km: v.default_distance_km, p_allow_unlisted: v.allow_unlisted_areas,
    p_free_active: v.free_delivery_active, p_free_min_order: v.free_delivery_min_order, p_free_ends_at: v.free_delivery_ends_at,
    p_free_note: v.free_delivery_note, p_rider_share: v.rider_share_percent, p_min_withdrawal: v.min_withdrawal,
  }).then(ok)
export const saveDeliveryRate = (v) =>
  supabase.rpc('admin_save_delivery_rate', {
    p_id: v.id || null, p_from_state: v.from_state, p_to_state: v.to_state, p_to_city: v.to_city || null,
    p_distance_km: v.distance_km === '' ? null : v.distance_km, p_fixed_fee: v.fixed_fee === '' ? null : v.fixed_fee, p_active: v.is_active,
  }).then(ok)
export const deleteDeliveryRate = (id) => supabase.rpc('admin_delete_delivery_rate', { p_id: id }).then(ok)
export const fetchRiderPayouts = () => supabase.rpc('admin_rider_payouts').then(ok)
export const rejectWithdrawal = (id, note) => supabase.rpc('admin_reject_withdrawal', { p_id: id, p_note: note || null }).then(ok)
export const markWithdrawalPaid = (id, reference, note) => supabase.rpc('admin_mark_withdrawal_paid', { p_id: id, p_reference: reference, p_note: note || null }).then(ok)
export const suspendRider = (id, reason) => supabase.rpc('admin_suspend_rider', { p_rider_id: id, p_reason: reason }).then(ok)
export const reinstateRider = (id) => supabase.rpc('admin_reinstate_rider', { p_rider_id: id }).then(ok)
export const completeDeliveryByAdmin = (id, note) => supabase.rpc('admin_complete_delivery', { p_delivery_id: id, p_note: note }).then(ok)

// ---- Notifications ----
export const fetchNotifications = () =>
  supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(50).then(ok)
export const countUnreadNotifications = async () => {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
  if (error) throw error
  return count || 0
}
export const markNotificationsRead = () => supabase.rpc('mark_notifications_read').then(ok)
