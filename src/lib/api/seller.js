import { supabase } from '../supabaseClient.js'
import { BUCKET } from './catalog.js'
import { resizeImage } from '../format.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

export const fetchMyProducts = (sellerId) =>
  supabase
    .from('products')
    .select('*, category:categories(name), product_images(id, storage_path, sort_order)')
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false })
    .then(ok)

export const fetchMyProduct = (id) =>
  supabase.from('products').select('*, product_images(id, storage_path, sort_order)').eq('id', id).maybeSingle().then(ok)

export const createProduct = (values) => supabase.from('products').insert(values).select('id').single().then(ok)
export const updateProduct = (id, values) => supabase.from('products').update(values).eq('id', id).then(ok)
export const setProductActive = (id, isActive) => updateProduct(id, { is_active: isActive })

export async function deleteProduct(product) {
  const paths = (product.product_images || []).map((i) => i.storage_path)
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
  ok(await supabase.from('products').delete().eq('id', product.id))
}

// Upload photos to the seller's own folder, then record them in product_images.
export async function addProductImages(userId, productId, files, startOrder = 0) {
  let order = startOrder
  for (const file of files) {
    const blob = await resizeImage(file)
    const path = `${userId}/${productId}/${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (up.error) throw up.error
    const row = await supabase.from('product_images').insert({ product_id: productId, storage_path: path, sort_order: order++ })
    if (row.error) {
      await supabase.storage.from(BUCKET).remove([path])
      throw row.error
    }
  }
}

export async function removeProductImage(image) {
  await supabase.storage.from(BUCKET).remove([image.storage_path])
  ok(await supabase.from('product_images').delete().eq('id', image.id))
}

export const updateShop = (id, values) => supabase.from('sellers').update(values).eq('id', id).then(ok)

export const fetchPlans = () => supabase.from('plans').select('*').eq('is_active', true).order('sort_order').then(ok)
export const fetchMyRequests = () =>
  supabase.from('plan_requests').select('*, plan:plans(name)').order('created_at', { ascending: false }).limit(10).then(ok)
export const fetchMySubscription = (sellerId) =>
  supabase
    .from('subscriptions')
    .select('*, plan:plans(name, code, max_products)')
    .eq('seller_id', sellerId)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .then(ok)
export const requestPlan = (planId, note) => supabase.rpc('request_plan', { p_plan_id: planId, p_note: note || null }).then(ok)

export async function sellerCounts(sellerId) {
  const count = async (q) => {
    const { count: c, error } = await q
    if (error) throw error
    return c || 0
  }
  const [products, activeProducts, pendingOrders, allOrders] = await Promise.all([
    count(supabase.from('products').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId)),
    count(supabase.from('products').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId).eq('is_active', true)),
    count(supabase.from('orders').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId).eq('status', 'pending')),
    count(supabase.from('orders').select('id', { count: 'exact', head: true }).eq('seller_id', sellerId)),
  ])
  return { products, activeProducts, pendingOrders, allOrders }
}
