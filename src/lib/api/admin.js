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
  supabase.from('profiles').select('id, role, full_name, email, phone, created_at, is_blocked, blocked_reason').order('created_at', { ascending: false }).limit(300).then(ok)

export const saveCategory = (id, values) => supabase.from('categories').update(values).eq('id', id).then(ok)
export const createCategory = (values) => supabase.from('categories').insert(values).then(ok)

export const fetchAuditLog = () =>
  supabase.from('admin_audit_log').select('*').order('created_at', { ascending: false }).limit(50).then(ok)

export const setCommission = (rate) => supabase.rpc('admin_set_commission', { p_rate: rate }).then(ok)
export const fetchBuyerProtection = () => supabase.from('platform_settings').select('buyer_protection_percent, buyer_protection_flat').single().then(ok)
export const setBuyerProtection = (percent, flat) => supabase.rpc('admin_set_buyer_protection', { p_percent: percent, p_flat: flat }).then(ok)
export const setUserBlocked = (id, blocked, reason) => supabase.rpc('admin_set_user_blocked', { p_user: id, p_blocked: blocked, p_reason: reason || null }).then(ok)
export const fetchFinanceSummary = () => supabase.rpc('admin_finance_summary').then(ok)
export const fetchFinanceOrders = () => supabase.rpc('admin_finance_orders', { p_limit: 200 }).then(ok)
export const expireUnpaidOrders = () => supabase.rpc('admin_expire_unpaid_orders', { p_hours: 24 }).then(ok)
