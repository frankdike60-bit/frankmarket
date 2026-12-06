import { supabase } from '../supabaseClient.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

export const fetchStats = () => supabase.rpc('admin_stats').then(ok)

export const fetchSellers = () =>
  supabase
    .from('sellers')
    .select('*, owner:profiles(full_name, email, phone), plan:plans(name)')
    .order('created_at', { ascending: false })
    .then(ok)

export const setSellerStatus = (id, status) => supabase.rpc('admin_set_seller_status', { p_seller_id: id, p_status: status }).then(ok)

export const fetchPlanRequests = () =>
  supabase
    .from('plan_requests')
    .select('*, plan:plans(name, price_monthly, currency), seller:sellers(shop_name, whatsapp_number)')
    .order('created_at', { ascending: false })
    .limit(100)
    .then(ok)

export const decidePlanRequest = (id, approve, note, months) =>
  supabase.rpc('admin_decide_plan_request', { p_request_id: id, p_approve: approve, p_note: note || null, p_months: months }).then(ok)

export const fetchAllPlans = () => supabase.from('plans').select('*').order('sort_order').then(ok)
export const savePlan = (id, values) => supabase.from('plans').update(values).eq('id', id).then(ok)
export const createPlan = (values) => supabase.from('plans').insert(values).then(ok)

export const fetchAllOrders = () =>
  supabase
    .from('orders')
    .select('*, seller:sellers(shop_name), order_items(id, product_name, quantity, unit_price)')
    .order('created_at', { ascending: false })
    .limit(200)
    .then(ok)

export const fetchUsers = () =>
  supabase.from('profiles').select('id, role, full_name, email, phone, created_at').order('created_at', { ascending: false }).limit(300).then(ok)

export const saveCategory = (id, values) => supabase.from('categories').update(values).eq('id', id).then(ok)
export const createCategory = (values) => supabase.from('categories').insert(values).then(ok)

export const fetchAuditLog = () =>
  supabase.from('admin_audit_log').select('*').order('created_at', { ascending: false }).limit(50).then(ok)
