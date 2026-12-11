import { Link } from 'react-router-dom'
import { HOME_CATEGORIES } from '../lib/config.js'
import { isSupabaseConfigured } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useAsync } from '../lib/useAsync.js'
import { fetchCategories, searchProducts } from '../lib/api/catalog.js'
import { Icon, CATEGORY_ICON_NAME } from '../components/Icons.jsx'
import { ProductCard } from '../components/ui.jsx'

const STEPS = [
  { n: '1', title: 'Find what you need', text: 'Browse categories or search products from sellers on BlitzMarket.' },
  { n: '2', title: 'Add to cart', text: 'Collect items from a shop and review your order before you pay.' },
  { n: '3', title: 'Pay securely and track it', text: 'Pay by card or bank transfer, then follow your order from your account.' },
]

const SELLER_POINTS = [
  'Your own shop page with your products and prices',
  'Orders and card payments arrive in your dashboard',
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
            <span className="pill">Secure shopping · Fast delivery · Great deals</span>
            <h1>From seller to your doorstep.</h1>
            <p className="lead">
              BlitzMarket connects customers with local businesses. Pick your products, build your
              cart and pay securely by card or bank transfer.
            </p>
            <div className="hero-actions">
              <Link to="/shop" className="btn btn-primary">Start shopping</Link>
              {role !== 'seller' && role !== 'admin' && <Link to="/sell" className="btn btn-outline">Become a seller</Link>}
            </div>
          </div>
          <div className="hero-banner">
            <img src="/banner.jpg" alt="BlitzMarket – From Seller to Your Doorstep. Secure shopping, fast delivery, great deals." width="1280" height="720" fetchPriority="high" />
          </div>
        </div>
      </section>

      <section className="services">
        <div className="container services-row">
          <div className="svc"><span className="hc-ic"><Icon name="store" /></span><div><strong>BlitzShop</strong><small>Buying and selling</small></div></div>
          <div className="svc"><span className="hc-ic"><Icon name="truck" /></span><div><strong>BlitzLogistics</strong><small>Delivery and transportation</small></div></div>
          <div className="svc"><span className="hc-ic"><Icon name="card" /></span><div><strong>BlitzPay</strong><small>Card or bank transfer</small></div></div>
        </div>
      </section>

      <section className="trust">
        <div className="container trust-row">
          <div><Icon name="shield" /><span><strong>Secure payments</strong><small>Card payments by Paystack</small></span></div>
          <div><Icon name="store" /><span><strong>Local sellers</strong><small>Real shops, real products</small></span></div>
          <div><Icon name="bank" /><span><strong>Bank transfer</strong><small>Pay by transfer through Paystack</small></span></div>
          <div><Icon name="box" /><span><strong>Track orders</strong><small>Follow every order online</small></span></div>
        </div>
      </section>

      <section className="section how">
        <div className="container">
          <h2>How it works</h2>
          <div className="how-grid">
            <div className="how-step"><span className="how-num">1</span><div><strong>Choose and order</strong><p>Browse local sellers, add products to your cart and check out with your delivery address.</p></div></div>
            <div className="how-step"><span className="how-num">2</span><div><strong>Pay securely</strong><p>Pay by card or bank transfer through Paystack. One payment covers the products, delivery and Buyer Protection.</p></div></div>
            <div className="how-step"><span className="how-num">3</span><div><strong>Delivered to you</strong><p>A BlitzLogistics rider brings it to your door. Give the rider your delivery code only when you have your parcel, then rate the shop.</p></div></div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <h2>Shop by category</h2>
          <div className="category-grid">
            {categories.map((c) => (
              <Link to={`/shop?category=${c.slug}`} className="category-card" key={c.slug}>
                <span className="category-icon"><Icon name={CATEGORY_ICON_NAME[c.slug] || 'tag'} size={26} /></span>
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
            <h2>Run a business? Sell on BlitzMarket.</h2>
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
