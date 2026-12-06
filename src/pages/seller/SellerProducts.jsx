import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { deleteProduct, fetchMyProducts, setProductActive } from '../../lib/api/seller.js'
import { formatMoney } from '../../lib/format.js'
import { EmptyState, ErrorBox, Loading, ProductImage } from '../../components/ui.jsx'

export default function SellerProducts() {
  const { seller } = useAuth()
  const { data, loading, error, reload } = useAsync(() => fetchMyProducts(seller.id), [seller.id])
  const [actionError, setActionError] = useState(null)
  const [busy, setBusy] = useState(null)

  async function run(id, fn) {
    setBusy(id)
    setActionError(null)
    try { await fn(); reload() } catch (e) { setActionError(e) } finally { setBusy(null) }
  }

  const canAdd = seller.status === 'active'
  if (loading && !data) return <Loading />

  return (
    <>
      <div className="between">
        <h2 className="h3">Products</h2>
        {canAdd
          ? <Link className="btn btn-primary btn-sm" to="/seller/products/new">Add product</Link>
          : <button className="btn btn-primary btn-sm" disabled title="Available after your shop is approved">Add product</button>}
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />
      {data && data.length === 0 && (
        <EmptyState title="No products yet">{canAdd ? 'Add your first product with photos and a price.' : 'You can add products once your shop is approved.'}</EmptyState>
      )}
      {(data || []).map((p) => {
        const img = [...p.product_images].sort((a, b) => a.sort_order - b.sort_order)[0]?.storage_path
        return (
          <div className="card row-card" key={p.id}>
            <ProductImage path={img} alt={p.name} className="thumb-img" />
            <div className="grow">
              <strong>{p.name}</strong>
              <p className="small muted">
                {formatMoney(p.price, p.currency)} · {p.stock == null ? 'stock not tracked' : `${p.stock} in stock`} · {p.category?.name || 'No category'}
              </p>
              <span className={`badge ${p.is_active ? 'badge-delivered' : 'badge-cancelled'}`}>{p.is_active ? 'Live' : 'Hidden'}</span>
              <div className="actions">
                <Link className="btn btn-outline btn-sm" to={`/seller/products/${p.id}/edit`}>Edit</Link>
                <button className="btn btn-outline btn-sm" disabled={busy === p.id} onClick={() => run(p.id, () => setProductActive(p.id, !p.is_active))}>
                  {p.is_active ? 'Hide' : 'Show'}
                </button>
                <button className="btn btn-danger btn-sm" disabled={busy === p.id}
                  onClick={() => window.confirm(`Delete "${p.name}"? This cannot be undone.`) && run(p.id, () => deleteProduct(p))}>
                  Delete
                </button>
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
