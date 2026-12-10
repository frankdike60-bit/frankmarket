// BlitzMarket card payments via Paystack. One function, three jobs:
//   POST {action:"init", order_ids:[...]}   (logged-in customer)  -> returns Paystack checkout URL
//   POST {action:"verify", reference}       (logged-in customer)  -> asks Paystack, marks orders paid
//   POST (Paystack webhook, signed)         -> marks orders paid even if the customer closes the page
// The Paystack SECRET key lives only in Supabase secrets. Amounts always come from the database, never the browser.
import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
// Trim: a stray space or line break pasted with the key is the most common cause of Paystack's "invalid_key".
const PAYSTACK_SECRET = (Deno.env.get('PAYSTACK_SECRET_KEY') ?? '').trim().replace(/^["']|["']$/g, '')
// Describes the key WITHOUT revealing it.
const keyKind = /^sk_test_/.test(PAYSTACK_SECRET) ? 'test' : /^sk_live_/.test(PAYSTACK_SECRET) ? 'live'
  : /^pk_/.test(PAYSTACK_SECRET) ? 'public_key_by_mistake' : PAYSTACK_SECRET ? 'wrong_format' : 'missing'
const SITE_URL = (Deno.env.get('SITE_URL') ?? 'https://frankmarket.vercel.app').replace(/\/$/, '')

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

async function hmacSha512Hex(secret: string, body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

async function paystack(path: string, init?: RequestInit) {
  const res = await fetch('https://api.paystack.co' + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + PAYSTACK_SECRET, 'Content-Type': 'application/json' },
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok && data.status === true, data, http: res.status }
}

// Ask Paystack what really happened, then update the database. Safe to run many times.
async function verifyAndConfirm(reference: string) {
  const { ok, data } = await paystack('/transaction/verify/' + encodeURIComponent(reference))
  if (!ok) return { status: 'unknown', message: data?.message ?? 'Could not reach Paystack' }
  const tx = data.data
  if (tx.status === 'success') {
    const { error } = await admin.rpc('confirm_card_payment', {
      p_reference: reference, p_amount_kobo: tx.amount, p_currency: tx.currency,
    })
    if (error) return { status: 'error', message: error.message }
    return { status: 'success' }
  }
  if (tx.status === 'failed' || tx.status === 'abandoned' || tx.status === 'reversed') {
    await admin.rpc('fail_card_payment', { p_reference: reference })
    return { status: 'failed' }
  }
  return { status: 'pending' } // ongoing / pending / queued
}

// Rider payouts. Ask Paystack what really happened to a transfer, then settle the withdrawal. Safe to repeat.
async function verifyTransfer(reference: string) {
  const r = await paystack('/transfer/verify/' + encodeURIComponent(reference))
  if (!r.ok) return { status: 'unknown', message: r.data?.message ?? 'Could not reach Paystack' }
  const t = r.data.data
  if (t.status === 'success') {
    const { data } = await admin.rpc('settle_withdrawal', { p_reference: reference, p_outcome: 'success', p_transfer_code: t.transfer_code ?? null, p_note: null })
    return { status: 'success', settled: data }
  }
  if (t.status === 'failed' || t.status === 'reversed') {
    const { data } = await admin.rpc('settle_withdrawal', { p_reference: reference, p_outcome: 'failed', p_transfer_code: null, p_note: t.reason ?? 'Transfer ' + t.status })
    return { status: 'failed', settled: data }
  }
  return { status: 'pending' } // pending / processing / otp
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (keyKind === 'missing') return json({ error: 'payments_not_configured' }, 503)
  if (keyKind === 'public_key_by_mistake' || keyKind === 'wrong_format') return json({ error: 'payments_key_wrong', key_kind: keyKind }, 503)

  const raw = await req.text()

  // ---- Paystack webhook (identified by its signature header) ----
  const signature = req.headers.get('x-paystack-signature')
  if (signature) {
    const expected = await hmacSha512Hex(PAYSTACK_SECRET, raw)
    if (!safeEqual(expected, signature.toLowerCase())) return json({ error: 'bad_signature' }, 401)
    let event: any
    try { event = JSON.parse(raw) } catch { return json({ error: 'bad_json' }, 400) }
    if (event?.event === 'charge.success' && typeof event?.data?.reference === 'string') {
      const r = await verifyAndConfirm(event.data.reference)
      // Unknown references (not ours) are ignored with 200 so Paystack does not keep retrying.
      return json({ received: true, result: r.status })
    }
    if (['transfer.success', 'transfer.failed', 'transfer.reversed'].includes(event?.event) && typeof event?.data?.reference === 'string') {
      if (/^WD-[a-f0-9]{32}$/.test(event.data.reference)) {
        const r = await verifyTransfer(event.data.reference)
        return json({ received: true, result: r.status })
      }
    }
    return json({ received: true })
  }

  // ---- Everything else needs a logged-in user ----
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: u, error: uerr } = await admin.auth.getUser(token)
  if (uerr || !u?.user) return json({ error: 'not_authenticated' }, 401)
  const user = u.user

  let body: any
  try { body = JSON.parse(raw) } catch { return json({ error: 'bad_json' }, 400) }

  // Safe self-check: tells you if the saved key is the right kind and if Paystack accepts it. Never returns the key.
  if (body.action === 'health') {
    const { data: prof } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ error: 'forbidden' }, 403)
    const r = await paystack('/transaction/totals')
    return json({ key_kind: keyKind, paystack_accepts_key: r.ok, paystack_message: r.ok ? null : (r.data?.message ?? null) })
  }

  // Admin: ask Paystack about every payment still "pending" (for example after a missed webhook) and settle each one.
  if (body.action === 'reconcile') {
    const { data: prof } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ error: 'forbidden' }, 403)
    const { data: pend } = await admin.from('payments').select('reference').eq('status', 'pending').order('created_at', { ascending: false }).limit(40)
    const results: Record<string, number> = { success: 0, failed: 0, pending: 0, error: 0, unknown: 0 }
    for (const p of pend ?? []) {
      const r = await verifyAndConfirm(p.reference)
      results[r.status] = (results[r.status] ?? 0) + 1
    }
    const { data: w } = await admin.from('rider_withdrawals').select('reference').eq('status', 'processing').limit(40)
    let transfers = 0
    for (const x of w ?? []) { const r = await verifyTransfer(x.reference); if (r.status === 'success' || r.status === 'failed') transfers++ }
    const { data: expired } = await admin.rpc('expire_unpaid_orders', { p_hours: 24 })
    return json({ checked: (pend ?? []).length, results, transfers_settled: transfers, orders_expired: expired ?? 0 })
  }

  if (body.action === 'init') {
    const orderIds: string[] = Array.isArray(body.order_ids) ? body.order_ids.filter((x: unknown) => typeof x === 'string') : []
    if (!orderIds.length || orderIds.length > 20) return json({ error: 'no_orders' }, 400)
    const reference = 'FM-' + crypto.randomUUID().replace(/-/g, '').slice(0, 24)
    const { data: pay, error } = await admin.rpc('create_card_payment', {
      p_customer: user.id, p_order_ids: orderIds, p_reference: reference,
    })
    if (error) return json({ error: error.message.includes('orders_not_payable') ? 'orders_not_payable' : error.message.includes('seller_card_unavailable') ? 'seller_card_unavailable' : 'payment_failed' }, 400)
    // Every seller's share must be paid into a subaccount created with the SAME kind of key (test or live).
    if (!(pay.modes ?? []).every((m: string) => m === keyKind)) {
      await admin.rpc('fail_card_payment', { p_reference: reference })
      return json({ error: 'seller_card_unavailable' }, 400)
    }
    // Card or bank transfer: both are paid through Paystack and verified by the server the same way.
    let channel: string = body.channel === 'transfer' || body.channel === 'card' ? body.channel : ''
    if (!channel) {
      const { data: rows } = await admin.from('orders').select('pay_channel').in('id', orderIds)
      channel = (rows ?? []).length && (rows ?? []).every((r: any) => r.pay_channel === 'transfer') ? 'transfer' : 'card'
    }
    // Orders nobody paid for do not hold stock forever (a payment started in the last 3 hours protects an order).
    admin.rpc('expire_unpaid_orders', { p_hours: 24 }).then(() => {}, () => {})
    const init = await paystack('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: user.email, amount: pay.amount_kobo, currency: 'NGN', reference,
        channels: [channel === 'transfer' ? 'bank_transfer' : 'card'],
        callback_url: SITE_URL + '/payment/return',
        // Paystack pays each seller their share directly; the rest (BlitzMarket's commission) stays with us.
        // bearer_type 'account': BlitzMarket, not the seller, pays Paystack's processing fee.
        split: { type: 'flat', bearer_type: 'account', currency: 'NGN', name: reference, subaccounts: pay.splits },
        metadata: { customer_id: user.id, order_ids: orderIds, channel },
      }),
    })
    if (!init.ok) {
      await admin.rpc('fail_card_payment', { p_reference: reference })
      const invalidKey = init.data?.code === 'invalid_key' || /invalid key/i.test(String(init.data?.message ?? ''))
      return json({ error: invalidKey ? 'payments_key_rejected' : 'paystack_init_failed', message: init.data?.message }, 502)
    }
    return json({ authorization_url: init.data.data.authorization_url, reference })
  }

  if (body.action === 'verify') {
    const reference = String(body.reference ?? '')
    if (!/^FM-[A-Za-z0-9-]{8,60}$/.test(reference)) return json({ error: 'bad_reference' }, 400)
    // Only the customer who started this payment may check it.
    const { data: own } = await admin.rpc('payment_summary', { p_reference: reference, p_customer: user.id })
    if (!own) return json({ error: 'payment_not_found' }, 404)
    const r = await verifyAndConfirm(reference)
    const { data: summary } = await admin.rpc('payment_summary', { p_reference: reference, p_customer: user.id })
    return json({ result: r.status, summary })
  }

  // ---- Seller payout account (the seller's own bank account) ----
  if (body.action === 'banks') {
    const banks: { name: string; code: string }[] = []
    for (let page = 1; page <= 6; page++) {
      const r = await paystack('/bank?country=nigeria&perPage=100&page=' + page)
      if (!r.ok) return json({ error: 'banks_unavailable', message: r.data?.message }, 502)
      const list = r.data.data ?? []
      for (const b of list) if (b.active !== false && b.code && b.name) banks.push({ name: b.name, code: String(b.code) })
      if (list.length < 100) break
    }
    const seen = new Set<string>()
    const unique = banks.filter((b) => (seen.has(b.code) ? false : (seen.add(b.code), true))).sort((a, b) => a.name.localeCompare(b.name))
    return json({ banks: unique, key_kind: keyKind })
  }

  // ---- Rider bank account (same checks as sellers: Paystack must resolve the name in live mode) ----
  if (body.action === 'save_rider_payout') {
    const bankCode = String(body.bank_code ?? '')
    const accountNumber = String(body.account_number ?? '')
    if (!/^[0-9]{2,6}$/.test(bankCode) || !/^[0-9]{10}$/.test(accountNumber)) return json({ error: 'bad_account' }, 400)
    const resolved = await paystack('/bank/resolve?account_number=' + accountNumber + '&bank_code=' + bankCode)
    let accountName: string, verified = false
    if (resolved.ok) { accountName = resolved.data.data.account_name; verified = true }
    else if (keyKind === 'test') accountName = String(body.account_name ?? '').trim().slice(0, 120)
    else return json({ error: 'resolve_failed', message: resolved.data?.message ?? null }, 400)
    if (!accountName) return json({ error: 'account_name_required' }, 400)
    const { error } = await admin.rpc('save_rider_payout_account', {
      p_user: user.id, p_bank_code: bankCode, p_bank_name: String(body.bank_name ?? '').slice(0, 100) || 'Bank',
      p_account_number: accountNumber, p_account_name: accountName, p_verified: verified,
    })
    if (error) return json({ error: error.message.includes('withdrawal_already_open') ? 'withdrawal_already_open' : error.message.includes('not_a_rider') ? 'not_a_rider' : 'save_failed' }, 400)
    return json({ saved: true, account_name: accountName, verified })
  }

  // ---- Admin: pay a rider withdrawal through Paystack Transfers ----
  if (body.action === 'payout' || body.action === 'payout_check') {
    const { data: prof } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ error: 'forbidden' }, 403)
    const id = String(body.withdrawal_id ?? '')
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'bad_request' }, 400)

    if (body.action === 'payout_check') {
      const { data: w } = await admin.from('rider_withdrawals').select('reference, status').eq('id', id).maybeSingle()
      if (!w) return json({ error: 'withdrawal_not_found' }, 404)
      if (w.status !== 'processing') return json({ status: w.status })
      return json(await verifyTransfer(w.reference))
    }

    // The database lets only ONE caller claim a withdrawal, so two clicks can never send two transfers.
    const { data: claim, error: cerr } = await admin.rpc('claim_withdrawal_for_transfer', { p_id: id, p_admin: user.id })
    if (cerr) return json({ error: cerr.message.includes('withdrawal_not_open') ? 'withdrawal_not_open' : 'claim_failed' }, 409)
    const release = () => admin.rpc('release_withdrawal_claim', { p_reference: claim.reference })

    let recipient: string | null = claim.recipient_mode === keyKind ? claim.recipient_code : null
    if (!recipient) {
      const rec = await paystack('/transferrecipient', { method: 'POST', body: JSON.stringify({
        type: 'nuban', name: claim.account_name, account_number: claim.account_number, bank_code: claim.bank_code, currency: 'NGN' }) })
      if (!rec.ok) { await release(); return json({ error: 'recipient_failed', message: rec.data?.message ?? null }, 502) }
      recipient = rec.data.data.recipient_code
      const { data: wr } = await admin.from('rider_withdrawals').select('rider_id').eq('id', id).maybeSingle()
      if (wr) await admin.rpc('save_rider_recipient', { p_rider: wr.rider_id, p_code: recipient, p_mode: keyKind })
    }

    let tr
    try {
      // The withdrawal reference is the transfer reference: Paystack refuses a second transfer with the same one.
      tr = await paystack('/transfer', { method: 'POST', body: JSON.stringify({
        source: 'balance', amount: claim.amount_kobo, recipient, reference: claim.reference, reason: 'BlitzLogistics rider earnings', currency: 'NGN' }) })
    } catch {
      // Network failure: we cannot know if Paystack got it. Stay "processing"; the admin presses Check status.
      return json({ error: 'transfer_unconfirmed', message: 'The request may or may not have reached Paystack. Press Check status before doing anything else.' }, 502)
    }
    if (!tr.ok) {
      if (tr.http >= 400 && tr.http < 500) { await release(); return json({ error: 'transfer_refused', message: tr.data?.message ?? null }, 400) }
      return json({ error: 'transfer_unconfirmed', message: 'Paystack did not confirm. Press Check status before doing anything else.' }, 502)
    }
    const st = tr.data.data?.status
    if (st === 'success') {
      await admin.rpc('settle_withdrawal', { p_reference: claim.reference, p_outcome: 'success', p_transfer_code: tr.data.data.transfer_code ?? null, p_note: null })
      return json({ status: 'success' })
    }
    if (st === 'failed' || st === 'reversed') {
      await admin.rpc('settle_withdrawal', { p_reference: claim.reference, p_outcome: 'failed', p_transfer_code: null, p_note: 'Transfer ' + st })
      return json({ status: 'failed' })
    }
    // pending / otp: Paystack finishes it and tells our webhook
    return json({ status: st === 'otp' ? 'otp_required' : 'pending' })
  }

  if (body.action === 'resolve' || body.action === 'save_payout') {
    const bankCode = String(body.bank_code ?? '')
    const accountNumber = String(body.account_number ?? '')
    if (!/^[0-9]{2,6}$/.test(bankCode) || !/^[0-9]{10}$/.test(accountNumber)) return json({ error: 'bad_account' }, 400)

    const resolved = await paystack('/bank/resolve?account_number=' + accountNumber + '&bank_code=' + bankCode)
    if (body.action === 'resolve') {
      if (!resolved.ok) return json({ error: 'resolve_failed', message: resolved.data?.message ?? null, key_kind: keyKind }, 200)
      return json({ account_name: resolved.data.data.account_name, key_kind: keyKind })
    }

    // save_payout: the signed-in user must own a shop
    const { data: shop } = await admin.from('sellers').select('id, shop_name').eq('owner_id', user.id).maybeSingle()
    if (!shop) return json({ error: 'no_shop' }, 403)
    let accountName: string, verified = false
    if (resolved.ok) { accountName = resolved.data.data.account_name; verified = true }
    else if (keyKind === 'test') accountName = String(body.account_name ?? '').trim().slice(0, 120) // Paystack cannot look up real names in test mode
    else return json({ error: 'resolve_failed', message: resolved.data?.message ?? null }, 400)
    if (!accountName) return json({ error: 'account_name_required' }, 400)
    const bankName = String(body.bank_name ?? '').slice(0, 100) || 'Bank'

    const { data: existing } = await admin.from('seller_payout_accounts').select('subaccount_code, subaccount_mode').eq('seller_id', shop.id).maybeSingle()
    const { data: settings } = await admin.from('platform_settings').select('commission_rate').eq('id', true).maybeSingle()
    const pct = Math.round(Number(settings?.commission_rate ?? 0.05) * 10000) / 100
    const fields = { business_name: shop.shop_name, settlement_bank: bankCode, account_number: accountNumber }
    const reuse = existing?.subaccount_code && existing.subaccount_mode === keyKind
    const sub = reuse
      ? await paystack('/subaccount/' + encodeURIComponent(existing.subaccount_code), { method: 'PUT', body: JSON.stringify(fields) })
      : await paystack('/subaccount', { method: 'POST', body: JSON.stringify({ ...fields, percentage_charge: pct }) })
    if (!sub.ok) return json({ error: 'subaccount_failed', message: sub.data?.message ?? null }, 502)
    const code = reuse ? existing.subaccount_code : sub.data.data.subaccount_code
    const { error } = await admin.rpc('save_payout_account', {
      p_owner: user.id, p_bank_code: bankCode, p_bank_name: bankName, p_account_number: accountNumber,
      p_account_name: accountName, p_verified: verified, p_subaccount_code: code, p_mode: keyKind,
    })
    if (error) return json({ error: 'save_failed' }, 500)
    return json({ saved: true, account_name: accountName, verified })
  }

  return json({ error: 'unknown_action' }, 400)
})
