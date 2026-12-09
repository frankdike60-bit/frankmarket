import { useState } from 'react'
import { useAsync } from '../../lib/useAsync.js'
import { createCategory, fetchAllOrders, fetchUsers, saveCategory, setUserBlocked } from '../../lib/api/admin.js'
import { fetchCategories } from '../../lib/api/catalog.js'
import { ORDER_STATUS } from '../../lib/config.js'
import { formatDate, formatMoney } from '../../lib/format.js'
import { EmptyState, ErrorBox, Field, Loading, StatusBadge, Success } from '../../components/ui.jsx'

export function AdminOrders() {
  const { data, loading, error, reload } = useAsync(fetchAllOrders, [])
  const [filter, setFilter] = useState('all')
  if (loading && !data) return <Loading />
  const rows = (data || []).filter((o) => filter === 'all' || o.status === filter)
  return (
    <>
      <div className="chips">
        {['all', ...Object.keys(ORDER_STATUS)].map((s) => (
          <button key={s} className={`chip ${filter === s ? 'chip-on' : ''}`} onClick={() => setFilter(s)}>{s === 'all' ? 'All' : ORDER_STATUS[s]}</button>
        ))}
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {rows.length === 0 && <EmptyState title="No orders" />}
      {rows.map((o) => (
        <div className="card" key={o.id}>
          <div className="between"><strong>#{o.order_number} · {o.seller?.shop_name}</strong><StatusBadge status={o.status} /></div>
          <p className="small muted">{formatDate(o.created_at)} · {o.delivery_name} · {o.delivery_phone}</p>
          <p className="small">{o.order_items.map((i) => `${i.quantity}× ${i.product_name}`).join(', ')}</p>
          <div className="between"><span className="small">Payment: <StatusBadge status={o.payment_status} kind="payment" /></span><strong>{formatMoney(o.total, o.currency)}</strong></div>
          <div className="between small muted"><span>Your commission ({Math.round(Number(o.commission_rate) * 1000) / 10}%)</span><span>{formatMoney(o.commission_amount, o.currency)} · seller gets {formatMoney(o.seller_payout, o.currency)}</span></div>
        </div>
      ))}
    </>
  )
}

export function AdminUsers() {
  const { data, loading, error, reload } = useAsync(fetchUsers, [])
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState(null)
  async function toggleBlock(u) {
    let reason = null
    if (!u.is_blocked) { reason = window.prompt(`Block ${u.full_name || u.email}? They will not be able to place orders. Reason:`, ''); if (reason === null) return }
    setBusyId(u.id); setActionError(null)
    try { await setUserBlocked(u.id, !u.is_blocked, reason); reload() } catch (e) { setActionError(e) } finally { setBusyId(null) }
  }
  if (loading && !data) return <Loading />
  return (
    <>
      <p className="muted small">To make someone an administrator, change their role in the Supabase table editor. It cannot be done from inside the app on purpose.</p>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {(data || []).map((u) => (
        <div className="card row-card" key={u.id}>
          <div className="grow">
            <strong>{u.full_name || 'No name'}</strong> <span className={`badge ${u.role === 'admin' ? 'badge-shipped' : u.role === 'seller' ? 'badge-confirmed' : 'badge-pending'}`}>{u.role}</span>
            {u.is_blocked && <span className="badge badge-cancelled">blocked</span>}
            <p className="small muted">{u.email} {u.phone ? `· ${u.phone}` : ''} · joined {formatDate(u.created_at)}</p>
            {u.is_blocked && u.blocked_reason && <p className="small warn">Reason: {u.blocked_reason}</p>}
          </div>
          {u.role !== 'admin' && (
            <button className={`btn btn-sm ${u.is_blocked ? 'btn-primary' : 'btn-danger'}`} disabled={busyId === u.id} onClick={() => toggleBlock(u)}>{u.is_blocked ? 'Unblock' : 'Block'}</button>
          )}
        </div>
      ))}
    </>
  )
}

export function AdminCategories() {
  const { data, loading, error, reload } = useAsync(fetchCategories, [])
  const [name, setName] = useState('')
  const [edits, setEdits] = useState({})
  const [actionError, setActionError] = useState(null)
  const [msg, setMsg] = useState('')

  const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  async function add(e) {
    e.preventDefault()
    setActionError(null); setMsg('')
    try {
      await createCategory({ name: name.trim(), slug: slugify(name), sort_order: (data?.length || 0) + 1 })
      setName(''); setMsg('Category added.'); reload()
    } catch (err) { setActionError(err) }
  }
  async function rename(c) {
    setActionError(null); setMsg('')
    try {
      await saveCategory(c.id, { name: edits[c.id].trim() })
      setEdits((s) => { const n = { ...s }; delete n[c.id]; return n })
      setMsg('Category renamed.'); reload()
    } catch (err) { setActionError(err) }
  }

  if (loading && !data) return <Loading />
  return (
    <>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      <Success>{msg}</Success>
      {(data || []).map((c) => (
        <div className="card row-card" key={c.id}>
          <input className="grow" value={edits[c.id] ?? c.name} onChange={(e) => setEdits((s) => ({ ...s, [c.id]: e.target.value }))} aria-label={`Name of ${c.name}`} />
          {edits[c.id] != null && edits[c.id].trim() && edits[c.id] !== c.name && <button className="btn btn-primary btn-sm" onClick={() => rename(c)}>Save</button>}
        </div>
      ))}
      <form className="form card" onSubmit={add}>
        <Field label="New category" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-outline">Add category</button>
      </form>
    </>
  )
}
