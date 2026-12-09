import { supabase } from '../supabaseClient.js'

// Card payments run through a server-side function. The browser never sees the Paystack secret key
// and never decides an amount or marks anything paid: the server reads the total from the order.
async function callPayments(body) {
  const { data, error } = await supabase.functions.invoke('paystack', { body })
  if (error) {
    // A non-2xx reply carries the server's reason in its body.
    let reason = null
    try { reason = (await error.context.json())?.error } catch { /* ignore */ }
    const messages = {
      orders_not_payable: 'This order can no longer be paid for by card.',
      payments_not_configured: 'Card payments are not switched on yet.',
      payments_key_wrong: 'Card payments are being set up. Please try again later or choose another payment method.',
      payments_key_rejected: 'Card payments are being set up. Please try again later or choose another payment method.',
      paystack_init_failed: 'Could not start the card payment. Please try again.',
      payment_not_found: 'We could not find that payment.',
    }
    throw new Error(messages[reason] || 'Card payment problem. Please try again.')
  }
  return data
}

// Returns the Paystack page address; the caller sends the customer there.
export async function startCardPayment(orderIds, channel) {
  const data = await callPayments({ action: 'init', order_ids: orderIds, ...(channel ? { channel } : {}) })
  if (!data?.authorization_url) throw new Error('Could not start the card payment. Please try again.')
  return data.authorization_url
}

// Asks the server to check the payment with Paystack. result: success | failed | pending | unknown | error
export const verifyCardPayment = (reference) => callPayments({ action: 'verify', reference })

// Admin helper: checks the server's Paystack key without revealing it.
export const reconcilePayments = () => callPayments({ action: 'reconcile' })
export const checkPaymentSetup = () => callPayments({ action: 'health' })
