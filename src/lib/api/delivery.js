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
export const riderUpdateDelivery = (id, action, { reason, etaMinutes } = {}) =>
  supabase.rpc('rider_update_delivery', { p_delivery_id: id, p_action: action, p_reason: reason || null, p_eta_minutes: etaMinutes || null }).then(ok)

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

// ---- Notifications ----
export const fetchNotifications = () =>
  supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(50).then(ok)
export const countUnreadNotifications = async () => {
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
  if (error) throw error
  return count || 0
}
export const markNotificationsRead = () => supabase.rpc('mark_notifications_read').then(ok)
