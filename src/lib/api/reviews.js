import { supabase } from '../supabaseClient.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

export const fetchReviewSummary = (sellerId) => supabase.rpc('seller_review_summary', { p_seller: sellerId }).then(ok)
export const fetchSellerReviews = (sellerId, limit = 20) => supabase.rpc('list_seller_reviews', { p_seller: sellerId, p_limit: limit }).then(ok)
export const submitReview = (orderId, rating, comment) => supabase.rpc('submit_review', { p_order_id: orderId, p_rating: rating, p_comment: comment || null }).then(ok)
// The reviews this customer has already written (RLS returns only their own).
export const fetchMyReviews = () => supabase.from('seller_reviews').select('id, order_id, rating, comment').then(ok)
// Admin
export const fetchAllReviews = () =>
  supabase.from('seller_reviews').select('id, rating, comment, created_at, seller:sellers(shop_name), order:orders(order_number)').order('created_at', { ascending: false }).limit(100).then(ok)
export const adminDeleteReview = (id, reason) => supabase.rpc('admin_delete_review', { p_review: id, p_reason: reason || null }).then(ok)
