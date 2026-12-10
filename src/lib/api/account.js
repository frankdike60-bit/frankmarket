import { supabase } from '../supabaseClient.js'

const ok = ({ data, error }) => {
  if (error) throw error
  return data
}

// Anonymises and locks the signed-in account (the database refuses while money or a delivery is in progress).
export const deleteMyAccount = () => supabase.rpc('delete_my_account').then(ok)

// Real sales figures for one shop, read from its own paid orders (row security limits this to the seller).
export async function fetchSellerEarnings(sellerId) {
  const rows = ok(await supabase
    .from('orders')
    .select('id, order_number, status, total, delivery_fee, commission_rate, commission_amount, seller_payout, currency, created_at, paid_at')
    .eq('seller_id', sellerId)
    .eq('payment_status', 'paid')
    .order('paid_at', { ascending: false })
    .limit(500))
  const num = (v) => Number(v || 0)
  const sum = (f) => rows.reduce((t, r) => t + f(r), 0)
  const done = rows.filter((r) => r.status === 'delivered')
  return {
    rows,
    paidOrders: rows.length,
    sales: sum((r) => num(r.total) - num(r.delivery_fee)),
    commission: sum((r) => num(r.commission_amount)),
    earned: sum((r) => num(r.seller_payout)),
    deliveredEarned: done.reduce((t, r) => t + num(r.seller_payout), 0),
    inProgressEarned: rows.filter((r) => r.status !== 'delivered' && r.status !== 'cancelled').reduce((t, r) => t + num(r.seller_payout), 0),
  }
}
