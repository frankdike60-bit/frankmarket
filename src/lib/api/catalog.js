import { supabase } from '../supabaseClient.js'

export const BUCKET = 'product-images'
export const VIDEO_BUCKET = 'product-videos'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

export function imageUrl(path) {
  if (!supabase || !path) return null
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

export function videoUrl(path) {
  if (!supabase || !path) return null
  return supabase.storage.from(VIDEO_BUCKET).getPublicUrl(path).data.publicUrl
}

// Videos are loaded separately so a product page still works if videos are unavailable.
export const fetchProductVideos = (productId) =>
  supabase.from('product_videos').select('id, storage_path, poster_path, content_type, size_bytes, caption, sort_order')
    .eq('product_id', productId).order('sort_order').then(ok).catch(() => [])

export const fetchCategories = () =>
  supabase.from('categories').select('id, name, slug').order('sort_order').then(ok)

export const searchProducts = ({ query, category, seller, limit = 24, offset = 0 } = {}) =>
  supabase
    .rpc('search_products', {
      p_query: query || null, p_category: category || null, p_seller: seller || null,
      p_limit: limit, p_offset: offset,
    })
    .then(ok)

export const fetchProduct = (id) =>
  supabase
    .from('products')
    .select('*, category:categories(name, slug), seller:sellers(id, shop_name, slug, whatsapp_number, city, state), product_images(id, storage_path, sort_order)')
    .eq('id', id)
    .maybeSingle()
    .then(ok)

export const fetchShopBySlug = (slug) =>
  supabase.from('sellers').select('id, shop_name, slug, description, city, state, whatsapp_number').eq('slug', slug).maybeSingle().then(ok)
