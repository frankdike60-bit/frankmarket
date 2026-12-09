import { supabase } from '../supabaseClient.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

// ---- Cart (rows live in Supabase, protected by RLS so each customer only sees their own) ----
export const fetchCart = () =>
  supabase
    .from('cart_items')
    .select('id, quantity, product:products(id, name, price, currency, stock, is_active, seller:sellers(id, shop_name, slug, status), product_images(storage_path, sort_order))')
    .order('created_at')
    .then(ok)

export const saveCartQuantity = (userId, productId, quantity) =>
  supabase
    .from('cart_items')
    .upsert({ customer_id: userId, product_id: productId, quantity }, { onConflict: 'customer_id,product_id' })
    .then(ok)

export const removeCartItem = (id) => supabase.from('cart_items').delete().eq('id', id).then(ok)
export const clearCart = (userId) => supabase.from('cart_items').delete().eq('customer_id', userId).then(ok)

// ---- Orders (created and changed only through secure database functions) ----
export const placeOrder = (form) =>
  supabase
    .rpc('place_order', {
      p_delivery_name: form.name, p_delivery_phone: form.phone, p_delivery_address: form.address,
      p_note: form.note || null, p_payment_method: form.paymentMethod, p_placed_via: form.placedVia,
      p_delivery_state: form.state || null, p_delivery_city: form.city || null,
    })
    .then(ok)

export const fetchMyOrders = () =>
  supabase
    .from('orders')
    .select('*, seller:sellers(shop_name, whatsapp_number), order_items(id, product_name, unit_price, quantity)')
    .order('created_at', { ascending: false })
    .then(ok)

export const cancelMyOrder = (id) => supabase.rpc('cancel_my_order', { p_order_id: id }).then(ok)

export const fetchSellerOrders = () =>
  supabase
    .from('orders')
    .select('*, order_items(id, product_name, unit_price, quantity)')
    .order('created_at', { ascending: false })
    .limit(200)
    .then(ok)

export const updateOrderStatus = (id, status) =>
  supabase.rpc('update_order_status', { p_order_id: id, p_status: status }).then(ok)

export const setOrderPayment = (id, status, reference) =>
  supabase.rpc('set_order_payment', { p_order_id: id, p_status: status, p_reference: reference || null }).then(ok)
