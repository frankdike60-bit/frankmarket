import { Link } from 'react-router-dom'
import { HOME_CATEGORIES } from '../lib/config.js'
import { isSupabaseConfigured } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useAsync } from '../lib/useAsync.js'
import { fetchCategories, searchProducts } from '../lib/api/catalog.js'
import { ProductCard } from '../components/ui.jsx'

const STEPS = [
  { n: '1', title: 'Find what you need', text: 'Browse categories or search products from sellers on FrankMarket.' },
  { n: '2', title: 'Add to cart', text: 'Collect items from a shop and review your order before you send it.' },
  { n: '3', title: 'Order on WhatsApp', text: 'Send your order straight to the seller and agree delivery and payment with them.' },
]

const SELLER_POINTS = [
  'Your own shop page with your products and prices',
  'Orders arrive in your dashboard and on WhatsApp',
  'Start free, upgrade when your business grows',
]

export default function Home() {
  const { user, role } = useAuth()
  const cats = useAsync(() => (isSupabaseConfigured ? fetchCategories() : []), [])
  const latest = useAsync(() => (isSupabaseConfigured ? searchProducts({ limit: 8 }) : []), [])
  const categories = cats.data && cats.data.length
    ? cats.data.map((c) => ({ slug: c.slug, name: c.name, icon: HOME_CATEGORIES.find((h) => h.slug === c.slug)?.icon || '🏷️' }))
    : HOME_CATEGORIES
  return (
    <>
      <section className="hero">
        <div className="container hero-grid">
          <div>
            <span className="pill">Shop · Sell · Order on WhatsApp</span>
            <h1>Buy from sellers you can talk to.</h1>
            <p className="lead">
              FrankMarket connects customers with local businesses. Pick your products, build your
              cart and send the order straight to the seller on WhatsApp.
            </p>
            <div className="hero-actions">
              <Link to="/shop" className="btn btn-primary">Start shopping</Link>
              {!user && <Link to="/sell" className="btn btn-outline">Start selling</Link>}
            </div>
          </div>
          <div className="hero-card" aria-hidden="true">
            <div className="hero-card-row"><span>🛍️</span><div><strong>Browse</strong><small>Sellers and products</small></div></div>
            <div className="hero-card-row"><span>🧺</span><div><strong>Cart</strong><small>One cart, clear totals</small></div></div>
            <div className="hero-card-row"><span>💬</span><div><strong>WhatsApp</strong><small>Order sent directly to the seller</small></div></div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <h2>Shop by category</h2>
          <div className="category-grid">
            {categories.map((c) => (
              <Link to={`/shop?category=${c.slug}`} className="category-card" key={c.slug}>
                <span className="category-icon">{c.icon}</span>
                <span>{c.name}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {latest.data && latest.data.length > 0 && (
        <section className="section">
          <div className="container">
            <div className="between"><h2>Latest products</h2><Link to="/shop">See all</Link></div>
            <div className="product-grid">
              {latest.data.map((p) => <ProductCard key={p.id} product={p} />)}
            </div>
          </div>
        </section>
      )}

      <section className="section alt">
        <div className="container">
          <h2>How it works</h2>
          <div className="steps">
            {STEPS.map((s) => (
              <div className="step" key={s.n}>
                <span className="step-n">{s.n}</span>
                <h3>{s.title}</h3>
                <p className="muted">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {role !== 'seller' && role !== 'admin' && (
      <section className="section">
        <div className="container seller-cta">
          <div>
            <h2>Run a business? Sell on FrankMarket.</h2>
            <ul className="checks">
              {SELLER_POINTS.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </div>
          <Link to="/sell" className="btn btn-accent">Become a seller</Link>
        </div>
      </section>
      )}

      {!isSupabaseConfigured && (
        <div className="container">
          <p className="notice">
            Developer notice: Supabase is not connected yet. Add your project URL and anon key
            (<code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_ANON_KEY</code>) to connect accounts, products and orders.
          </p>
        </div>
      )}
    </>
  )
}
