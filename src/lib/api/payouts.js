import { supabase } from '../supabaseClient.js'

// Bank list, account-name lookup and saving go through the server function (it holds the Paystack key).
async function call(body) {
  const { data, error } = await supabase.functions.invoke('paystack', { body })
  if (error) {
    let reason = null, message = null
    try { const j = await error.context.json(); reason = j?.error; message = j?.message } catch { /* ignore */ }
    const known = {
      resolve_failed: 'We could not find that account. Check the bank and the 10-digit account number.',
      bad_account: 'Choose your bank and enter your 10-digit account number.',
      account_name_required: 'Type the name on the account.',
      subaccount_failed: message ? 'Paystack could not set up this account: ' + message : 'Paystack could not set up this account.',
      no_shop: 'Only sellers can add a payout account.',
      banks_unavailable: 'Could not load the bank list. Please try again.',
      not_a_rider: 'Only delivery riders can add a payout account.',
      withdrawal_already_open: 'You have a withdrawal waiting. Wait until it is paid before you change your bank account.',
      withdrawal_not_open: 'This withdrawal was already handled.',
      claim_failed: 'Could not start this payout. Please refresh and try again.',
      recipient_failed: message ? 'Paystack could not add this bank account: ' + message : 'Paystack could not add this bank account.',
      transfer_refused: message ? 'Paystack refused the transfer: ' + message + '. The withdrawal is back in the list; nothing was sent.' : 'Paystack refused the transfer. Nothing was sent.',
      transfer_unconfirmed: 'We could not confirm if the transfer was sent. Do NOT pay again: press Check status on this withdrawal.',
    }
    throw new Error(known[reason] || 'Something went wrong. Please try again.')
  }
  return data
}

export const fetchBanks = () => call({ action: 'banks' })
export const resolveAccount = (bank_code, account_number) => call({ action: 'resolve', bank_code, account_number })
export const savePayoutAccount = (f) => call({ action: 'save_payout', ...f })

export const saveRiderPayoutAccount = (f) => call({ action: 'save_rider_payout', ...f })
export const payRiderWithdrawal = (withdrawal_id) => call({ action: 'payout', withdrawal_id })
export const checkRiderWithdrawal = (withdrawal_id) => call({ action: 'payout_check', withdrawal_id })

export const fetchMyPayoutAccount = () =>
  supabase.from('seller_payout_accounts').select('bank_name, account_number, account_name, name_verified, subaccount_code, subaccount_mode, updated_at')
    .maybeSingle().then(({ data, error }) => { if (error) throw error; return data })

export const fetchCartPaymentOptions = () =>
  supabase.rpc('cart_payment_options').then(({ data, error }) => { if (error) throw error; return data })

export const fetchBankDetailsForOrder = (orderId) =>
  supabase.rpc('seller_bank_for_order', { p_order_id: orderId }).then(({ data, error }) => { if (error) throw error; return data })
