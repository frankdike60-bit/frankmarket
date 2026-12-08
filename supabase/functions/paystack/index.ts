// FrankMarket card payments via Paystack. One function, three jobs:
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
  return { ok: res.ok && data.status === true, data }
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
    const init = await paystack('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: user.email, amount: pay.amount_kobo, currency: 'NGN', reference,
        callback_url: SITE_URL + '/payment/return',
        // Paystack pays each seller their share directly; the rest (FrankMarket's commission) stays with us.
        // bearer_type 'account': FrankMarket, not the seller, pays Paystack's processing fee.
        split: { type: 'flat', bearer_type: 'account', currency: 'NGN', name: reference, subaccounts: pay.splits },
        metadata: { customer_id: user.id, order_ids: orderIds },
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
