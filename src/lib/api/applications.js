import { supabase } from '../supabaseClient.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

// The customer's own applications (newest first). Row Level Security only returns their own rows.
export const fetchMyApplications = () =>
  supabase.from('seller_applications').select('*').order('created_at', { ascending: false }).limit(5).then(ok)

export const applyToSell = ({ shopName, whatsapp, description }) =>
  supabase.rpc('apply_to_become_seller', { p_shop_name: shopName, p_whatsapp: whatsapp, p_description: description || null }).then(ok)

// Admin only (enforced by the database).
export const fetchApplications = () =>
  supabase
    .from('seller_applications')
    .select('*, applicant:profiles!seller_applications_user_id_fkey(full_name, email, phone)')
    .order('created_at', { ascending: false })
    .limit(300)
    .then(ok)

export const decideApplication = (id, approve, note) =>
  supabase.rpc('admin_decide_seller_application', { p_application_id: id, p_approve: approve, p_note: note || null }).then(ok)

export const countPendingApplications = async () => {
  const { count, error } = await supabase.from('seller_applications').select('id', { count: 'exact', head: true }).eq('status', 'pending')
  if (error) throw error
  return count || 0
}
