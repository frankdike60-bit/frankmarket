import { supabase } from '../supabaseClient.js'
import { BUCKET, VIDEO_BUCKET } from './catalog.js'
import { resizeImage } from '../format.js'
import { checkVideo, makeVideoPoster, uploadToBucket } from '../media.js'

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
  const vids = await supabase.from('product_videos').select('storage_path, poster_path').eq('product_id', product.id).then(({ data }) => data || [])
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
  const posters = vids.map((v) => v.poster_path).filter(Boolean)
  if (posters.length) await supabase.storage.from(BUCKET).remove(posters)
  if (vids.length) await supabase.storage.from(VIDEO_BUCKET).remove(vids.map((v) => v.storage_path))
  ok(await supabase.from('products').delete().eq('id', product.id))
}

// ---- Photos: resized, uploaded to the seller's own folder, recorded in product_images ----
export async function addProductImage(userId, productId, file, sortOrder, onProgress) {
  const blob = await resizeImage(file)
  const path = `${userId}/${productId}/${crypto.randomUUID()}.jpg`
  await uploadToBucket(BUCKET, path, blob, 'image/jpeg', onProgress)
  const row = await supabase.from('product_images').insert({ product_id: productId, storage_path: path, sort_order: sortOrder })
  if (row.error) {
    await supabase.storage.from(BUCKET).remove([path])
    throw row.error
  }
}

export async function replaceProductImage(userId, productId, image, file, onProgress) {
  const blob = await resizeImage(file)
  const path = `${userId}/${productId}/${crypto.randomUUID()}.jpg`
  await uploadToBucket(BUCKET, path, blob, 'image/jpeg', onProgress)
  const row = await supabase.from('product_images').update({ storage_path: path }).eq('id', image.id)
  if (row.error) {
    await supabase.storage.from(BUCKET).remove([path])
    throw row.error
  }
  await supabase.storage.from(BUCKET).remove([image.storage_path])
}

export async function removeProductImage(image) {
  ok(await supabase.from('product_images').delete().eq('id', image.id))
  await supabase.storage.from(BUCKET).remove([image.storage_path])
}

export const setMainImage = (imageId) => supabase.rpc('set_main_product_image', { p_image: imageId }).then(ok)

// ---- Videos: MP4 / MOV in the 'product-videos' bucket, first-frame poster in 'product-images' ----
async function uploadVideoFiles(userId, productId, file, onProgress) {
  const checked = checkVideo(file)
  if (checked.error) throw new Error(checked.error)
  const id = crypto.randomUUID()
  const ext = checked.type === 'video/quicktime' ? 'mov' : 'mp4'
  const videoPath = `${userId}/${productId}/${id}.${ext}`
  let posterPath = null
  const poster = await makeVideoPoster(file)
  if (poster) {
    const p = `${userId}/${productId}/poster-${id}.jpg`
    try { await uploadToBucket(BUCKET, p, poster, 'image/jpeg'); posterPath = p } catch { posterPath = null }
  }
  try {
    await uploadToBucket(VIDEO_BUCKET, videoPath, file, checked.type, onProgress)
  } catch (err) {
    if (posterPath) await supabase.storage.from(BUCKET).remove([posterPath])
    throw err
  }
  return { videoPath, posterPath, type: checked.type }
}

export async function addProductVideo(userId, productId, file, sortOrder, onProgress) {
  const up = await uploadVideoFiles(userId, productId, file, onProgress)
  const row = await supabase.from('product_videos').insert({
    product_id: productId, storage_path: up.videoPath, poster_path: up.posterPath, content_type: up.type, size_bytes: file.size, sort_order: sortOrder,
  })
  if (row.error) {
    await supabase.storage.from(VIDEO_BUCKET).remove([up.videoPath])
    if (up.posterPath) await supabase.storage.from(BUCKET).remove([up.posterPath])
    throw row.error
  }
}

export async function replaceProductVideo(userId, productId, video, file, onProgress) {
  const up = await uploadVideoFiles(userId, productId, file, onProgress)
  const row = await supabase.from('product_videos').update({ storage_path: up.videoPath, poster_path: up.posterPath, content_type: up.type, size_bytes: file.size }).eq('id', video.id)
  if (row.error) {
    await supabase.storage.from(VIDEO_BUCKET).remove([up.videoPath])
    if (up.posterPath) await supabase.storage.from(BUCKET).remove([up.posterPath])
    throw row.error
  }
  await supabase.storage.from(VIDEO_BUCKET).remove([video.storage_path])
  if (video.poster_path) await supabase.storage.from(BUCKET).remove([video.poster_path])
}

export async function removeProductVideo(video) {
  ok(await supabase.from('product_videos').delete().eq('id', video.id))
  await supabase.storage.from(VIDEO_BUCKET).remove([video.storage_path])
  if (video.poster_path) await supabase.storage.from(BUCKET).remove([video.poster_path])
}

export const updateVideoCaption = (id, caption) =>
  supabase.from('product_videos').update({ caption: caption.trim() || null }).eq('id', id).then(ok)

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
