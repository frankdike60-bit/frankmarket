import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useAsync } from '../lib/useAsync.js'
import { fetchCategories, fetchShopBySlug, searchProducts } from '../lib/api/catalog.js'
import { RatingLine, ShopReviews } from '../components/Reviews.jsx'
import { EmptyState, ErrorBox, Loading, NotConnected, ProductCard } from '../components/ui.jsx'

const PAGE = 24

// Used for /shop (all products) and /store/:slug (one seller's shop).
export default function Shop() {
  const { configured } = useAuth()
  const { slug } = useParams()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') || ''
  const category = params.get('category') || ''
  const [text, setText] = useState(q)
  const [extra, setExtra] = useState([])
  const [more, setMore] = useState(false)
  const [moreError, setMoreError] = useState(null)

  useEffect(() => setText(q), [q])

  const cats = useAsync(() => (configured ? fetchCategories() : []), [configured])
  const shop = useAsync(() => (configured && slug ? fetchShopBySlug(slug) : null), [configured, slug])
  const list = useAsync(
    () => (configured ? searchProducts({ query: q, category, seller: slug, limit: PAGE }) : []),
    [configured, q, category, slug],
  )

  useEffect(() => setExtra([]), [q, category, slug])

  if (!configured) return <NotConnected />

  const products = [...(list.data || []), ...extra]
  const canLoadMore = (list.data?.length || 0) === PAGE && (extra.length % PAGE === 0)

  function update(next) {
    const p = new URLSearchParams(params)
    Object.entries(next).forEach(([k, v]) => (v ? p.set(k, v) : p.delete(k)))
    setParams(p)
  }

  async function loadMore() {
    setMore(true)
    setMoreError(null)
    try {
      const rows = await searchProducts({ query: q, category, seller: slug, limit: PAGE, offset: products.length })
      setExtra((e) => [...e, ...rows])
    } catch (e) {
      setMoreError(e)
    } finally {
      setMore(false)
    }
  }

  return (
    <section className="container page">
      {slug && (
        shop.loading ? <Loading /> : shop.data ? (
          <div className="shop-head card">
            <h1>{shop.data.shop_name}</h1>
            {shop.data.description && <p>{shop.data.description}</p>}
            <p className="small muted">{[shop.data.city, shop.data.state].filter(Boolean).join(', ')}</p>
            <RatingLine sellerId={shop.data.id} />
          </div>
        ) : <EmptyState title="Shop not found">This shop does not exist or is not open yet.</EmptyState>
      )}
      {!slug && <h1>Shop</h1>}

      <form className="search-bar" role="search" onSubmit={(e) => { e.preventDefault(); update({ q: text.trim() }) }}>
        <input type="search" placeholder="Search products" aria-label="Search products" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary">Search</button>
      </form>

      <div className="chips" role="tablist" aria-label="Categories">
        <button className={`chip ${!category ? 'chip-on' : ''}`} onClick={() => update({ category: '' })}>All</button>
        {(cats.data || []).map((c) => (
          <button key={c.id} className={`chip ${category === c.slug ? 'chip-on' : ''}`} onClick={() => update({ category: c.slug })}>
            {c.name}
          </button>
        ))}
      </div>

      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data ? <Loading /> : products.length === 0 && !list.error ? (
        <EmptyState title="No products found">
          {q || category ? 'Try a different search or category.' : 'No products have been listed yet. Check back soon.'}
        </EmptyState>
      ) : (
        <div className="product-grid">
          {products.map((p) => <ProductCard key={p.id} product={p} />)}
        </div>
      )}

      <ErrorBox error={moreError} />
      {canLoadMore && products.length > 0 && (
        <p className="center-text"><button className="btn btn-outline" onClick={loadMore} disabled={more}>{more ? 'Loading…' : 'Load more'}</button></p>
      )}

      {slug && shop.data && <ShopReviews sellerId={shop.data.id} />}
    </section>
  )
}
