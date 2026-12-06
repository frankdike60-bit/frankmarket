import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { createPlan, fetchAllPlans, savePlan } from '../../lib/api/admin.js'
import { ErrorBox, Field, Loading, Success } from '../../components/ui.jsx'

function PlanRow({ plan, onSaved, onError }) {
  const [f, setF] = useState({
    name: plan.name, price_monthly: String(plan.price_monthly),
    max_products: plan.max_products == null ? '' : String(plan.max_products), is_active: plan.is_active,
  })
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    try {
      await savePlan(plan.id, {
        name: f.name.trim(), price_monthly: Number(f.price_monthly),
        max_products: f.max_products === '' ? null : Number(f.max_products), is_active: f.is_active,
      })
      onSaved(`${f.name} saved.`)
    } catch (e) { onError(e) } finally { setBusy(false) }
  }
  return (
    <div className="card">
      <h3 className="h3">{plan.code}</h3>
      <div className="row-2">
        <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label="Price per month (NGN)" inputMode="decimal" value={f.price_monthly} onChange={(e) => setF({ ...f, price_monthly: e.target.value })} />
      </div>
      <Field label="Product limit" inputMode="numeric" hint="Leave empty for unlimited" value={f.max_products} onChange={(e) => setF({ ...f, max_products: e.target.value })} />
      <label className="radio"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /><span>Available to sellers</span></label>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>Save plan</button>
    </div>
  )
}

export default function AdminPlans() {
  const { data, loading, error, reload } = useAsync(fetchAllPlans, [])
  const [msg, setMsg] = useState('')
  const [actionError, setActionError] = useState(null)
  const [n, setN] = useState({ code: '', name: '', price: '', limit: '' })

  async function add(e) {
    e.preventDefault()
    setActionError(null)
    try {
      await createPlan({
        code: n.code.trim().toLowerCase(), name: n.name.trim(), price_monthly: Number(n.price || 0),
        max_products: n.limit === '' ? null : Number(n.limit), sort_order: (data?.length || 0) + 1,
      })
      setN({ code: '', name: '', price: '', limit: '' })
      setMsg('Plan created.')
      reload()
    } catch (err) { setActionError(err) }
  }

  if (loading && !data) return <Loading />
  return (
    <>
      <p className="muted small">Prices and limits you set here are what sellers see. Changing a limit applies to new products from then on.</p>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      <Success>{msg}</Success>
      {(data || []).map((p) => (
        <PlanRow key={p.id + p.price_monthly + p.max_products + p.name + p.is_active} plan={p}
          onSaved={(m) => { setMsg(m); setActionError(null); reload() }} onError={(e) => { setMsg(''); setActionError(e) }} />
      ))}
      <form className="form card" onSubmit={add}>
        <h3 className="h3">Add a plan</h3>
        <div className="row-2">
          <Field label="Code (letters, no spaces)" required pattern="[a-z0-9_-]+" value={n.code} onChange={(e) => setN({ ...n, code: e.target.value })} />
          <Field label="Name" required value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} />
        </div>
        <div className="row-2">
          <Field label="Price per month (NGN)" inputMode="decimal" value={n.price} onChange={(e) => setN({ ...n, price: e.target.value })} />
          <Field label="Product limit" inputMode="numeric" value={n.limit} onChange={(e) => setN({ ...n, limit: e.target.value })} hint="Empty = unlimited" />
        </div>
        <button className="btn btn-outline">Create plan</button>
      </form>
    </>
  )
}
