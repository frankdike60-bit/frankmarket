import { useState } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { checkPaymentSetup } from '../lib/api/payments.js'

// Live self-test. Every check below talks to the REAL Supabase project (no simulated data).
// It only reads, or tries things that must be refused. Nothing is created or changed.
const denied = (error) => Boolean(error) && /permission denied|row-level security|not_authenticated|forbidden|JWT|401|403/i.test(`${error.message} ${error.code} ${error.status}`)

export default function Health() {
  const { user, role } = useAuth()
  const [rows, setRows] = useState([])
  const [running, setRunning] = useState(false)

  async function run() {
    setRunning(true)
    setRows([])
    const out = []
    const add = (name, pass, detail) => { out.push({ name, pass, detail }); setRows([...out]) }
    const check = async (name, fn) => {
      try { const r = await fn(); add(name, r.pass, r.detail) } catch (e) { add(name, false, String(e?.message || e)) }
    }

    await check('Database reachable: categories load', async () => {
      const { data, error } = await supabase.from('categories').select('slug')
      return { pass: !error && data.length >= 6, detail: error ? error.message : `${data.length} categories` }
    })
    await check('Plans load (free, growth, pro)', async () => {
      const { data, error } = await supabase.from('plans').select('code')
      const codes = (data || []).map((p) => p.code)
      return { pass: !error && ['free', 'growth', 'pro'].every((c) => codes.includes(c)), detail: error ? error.message : codes.join(', ') }
    })
    await check('Product search function works', async () => {
      const { error } = await supabase.rpc('search_products', { p_limit: 1 })
      return { pass: !error, detail: error ? error.message : 'ok' }
    })
    await check('Product image storage bucket exists', async () => {
      // Ask for a file that does not exist. Storage answers "Object not found" when the bucket exists
      // and "Bucket not found" when it does not. (Describing a bucket is hidden from visitors.)
      const url = supabase.storage.from('product-images').getPublicUrl('health-check-probe.jpg').data.publicUrl
      const res = await fetch(url)
      const body = await res.text()
      if (/bucket not found/i.test(body)) return { pass: false, detail: 'bucket missing' }
      return { pass: res.status < 500, detail: 'bucket exists (' + res.status + ')' }
    })

    if (!user) {
      await check('Visitors are blocked from reading orders', async () => {
        const { data, error } = await supabase.from('orders').select('id').limit(1)
        return { pass: denied(error) || (data && data.length === 0 && !error), detail: error ? error.message : 'no rows exposed' }
      })
      await check('Visitors are blocked from reading profiles', async () => {
        const { data, error } = await supabase.from('profiles').select('id').limit(1)
        return { pass: denied(error) || (data && data.length === 0), detail: error ? error.message : 'no rows exposed' }
      })
      await check('Visitors cannot place orders', async () => {
        const { error } = await supabase.rpc('place_order', { p_delivery_name: 'x', p_delivery_phone: 'x', p_delivery_address: 'x' })
        return { pass: denied(error), detail: error ? error.message : 'ALLOWED (bad)' }
      })
      add('Log in, then run this page again for the signed-in checks', true, '')
    } else {
      await check('Your profile loads', async () => {
        const { data, error } = await supabase.from('profiles').select('id, role').eq('id', user.id).maybeSingle()
        return { pass: !error && Boolean(data), detail: error ? error.message : `role = ${data?.role}` }
      })
      if (role !== 'admin') {
        await check('You cannot make yourself an administrator', async () => {
          const { error } = await supabase.from('profiles').update({ role: 'admin' }).eq('id', user.id)
          return { pass: Boolean(error), detail: error ? error.message : 'ALLOWED (bad)' }
        })
        await check('You cannot read admin statistics', async () => {
          const { error } = await supabase.rpc('admin_stats')
          return { pass: Boolean(error), detail: error ? error.message : 'ALLOWED (bad)' }
        })
      } else {
        await check('Admin statistics load', async () => {
          const { data, error } = await supabase.rpc('admin_stats')
          return { pass: !error && data && typeof data.customers === 'number', detail: error ? error.message : JSON.stringify(data) }
        })
      }
      if (role === 'admin') {
        await check('Paystack key is saved and accepted by Paystack', async () => {
          const r = await checkPaymentSetup()
          return { pass: r.paystack_accepts_key === true && (r.key_kind === 'test' || r.key_kind === 'live'), detail: `${r.key_kind} mode${r.paystack_message ? ': ' + r.paystack_message : ''}` }
        })
      }
      await check('You can read your own orders list (may be empty)', async () => {
        const { error } = await supabase.from('orders').select('id').limit(1)
        return { pass: !error, detail: error ? error.message : 'ok' }
      })
      await check('You cannot write an order directly (must use checkout)', async () => {
        const { error } = await supabase.from('orders').insert({ customer_id: user.id, seller_id: user.id, total: 1, delivery_name: 'x', delivery_phone: 'x', delivery_address: 'x' })
        return { pass: Boolean(error), detail: error ? error.message : 'ALLOWED (bad)' }
      })
    }
    setRunning(false)
  }

  if (!isSupabaseConfigured) {
    return <section className="container narrow center-block"><h1>Not connected</h1><p className="muted">The Supabase URL and key are missing from this app's settings.</p></section>
  }
  const failed = rows.filter((r) => !r.pass).length
  return (
    <section className="container narrow page">
      <h1>System check</h1>
      <p className="muted">Runs live tests against your real database. Nothing is created or changed.</p>
      <p className="small">Signed in as: <strong>{user ? `${user.email} (${role})` : 'visitor'}</strong></p>
      <button className="btn btn-primary btn-block" onClick={run} disabled={running}>{running ? 'Testing…' : 'Run checks'}</button>
      {rows.length > 0 && !running && (
        <div className={`alert ${failed ? 'alert-error' : 'alert-ok'}`}>{failed ? `${failed} check(s) failed. Send me a screenshot.` : 'All checks passed.'}</div>
      )}
      {rows.map((r) => (
        <div className="card" key={r.name}>
          <strong>{r.pass ? '✅' : '❌'} {r.name}</strong>
          {r.detail && <p className="small muted" style={{ overflowWrap: 'anywhere' }}>{r.detail}</p>}
        </div>
      ))}
    </section>
  )
}
