import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

// Original illustrations, one per category slug. Unknown categories get a generic tag.
const N = '#0a1f5c', G = '#0b6b4f', O = '#f5a524', W = '#ffffff'
const ART = {
  fashion: (<><path d="M30 28l14-8c3 7 17 7 20 0l14 8 10 14-14 8v38H34V50l-14-8z" fill={W} /><path d="M44 20c3 7 17 7 20 0" stroke={N} strokeWidth="3" fill="none" /><rect x="34" y="62" width="40" height="6" fill={O} opacity=".9" /></>),
  'phones-gadgets': (<><rect x="34" y="14" width="40" height="80" rx="8" fill={N} /><rect x="38" y="22" width="32" height="60" rx="3" fill={W} /><circle cx="54" cy="88" r="3" fill={W} /><rect x="42" y="28" width="24" height="14" rx="3" fill={O} /><rect x="42" y="48" width="24" height="4" rx="2" fill={G} /><rect x="42" y="56" width="16" height="4" rx="2" fill={G} /></>),
  electronics: (<><rect x="16" y="26" width="76" height="48" rx="6" fill={N} /><rect x="21" y="31" width="66" height="38" rx="3" fill={W} /><path d="M30 60l14-14 10 10 8-8 14 12" stroke={G} strokeWidth="4" fill="none" strokeLinecap="round" /><circle cx="70" cy="42" r="5" fill={O} /><rect x="40" y="78" width="28" height="5" rx="2" fill={N} /></>),
  'food-groceries': (<><path d="M24 48h60l-6 40H30z" fill={O} /><path d="M36 48c0-16 8-26 18-26s18 10 18 26" stroke={N} strokeWidth="4" fill="none" /><circle cx="44" cy="40" r="9" fill="#d94b3a" /><circle cx="62" cy="38" r="8" fill={G} /><rect x="40" y="62" width="28" height="4" rx="2" fill={W} /></>),
  'beauty-health': (<><rect x="44" y="52" width="20" height="42" rx="3" fill={N} /><rect x="44" y="40" width="20" height="14" fill={O} /><path d="M46 40V22c0-4 16-4 16 0v18z" fill="#d94b3a" /><path d="M82 30c0-6-9-6-9 0 0-6-9-6-9 0 0 7 9 13 9 13s9-6 9-13z" transform="translate(-6 -4)" fill={G} /></>),
  'home-living': (<><rect x="20" y="52" width="68" height="28" rx="8" fill={G} /><rect x="14" y="44" width="16" height="38" rx="7" fill={N} /><rect x="78" y="44" width="16" height="38" rx="7" fill={N} /><rect x="30" y="38" width="48" height="22" rx="7" fill={O} /><rect x="26" y="80" width="6" height="10" fill={N} /><rect x="76" y="80" width="6" height="10" fill={N} /></>),
  services: (<><path d="M70 22a18 18 0 00-20 24L22 74a8 8 0 0012 12l28-28a18 18 0 0024-20l-12 12-10-4-4-10z" fill={N} /><circle cx="30" cy="80" r="4" fill={O} /></>),
}
const FALLBACK = (<><path d="M20 54l34-34h34v34L54 88z" fill={N} /><circle cx="72" cy="36" r="6" fill={O} /></>)
const TONES = ['#e6f4ee', '#fff3d6', '#e4ebfb', '#fde8e4', '#eaf5e1', '#efe9fb', '#e1f3f7']

export default function CategoryShowcase({ categories }) {
  const ref = useRef(null)
  // Gentle auto-scroll that stops as soon as the visitor touches or hovers, and never runs for reduced-motion users.
  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let paused = false, dir = 1, raf, last = 0
    const stop = () => { paused = true }
    const resume = () => { setTimeout(() => { paused = false }, 3000) }
    el.addEventListener('touchstart', stop, { passive: true }); el.addEventListener('touchend', resume)
    el.addEventListener('mouseenter', stop); el.addEventListener('mouseleave', resume)
    el.addEventListener('wheel', stop, { passive: true })
    const tick = (t) => {
      if (!paused && el.scrollWidth > el.clientWidth && t - last > 30) {
        last = t
        el.scrollLeft += dir * 1
        if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 1) dir = -1
        if (el.scrollLeft <= 0) dir = 1
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [categories.length])

  return (
    <div className="cs-track" ref={ref} role="list">
      {categories.map((c, i) => (
        <Link role="listitem" to={`/shop?category=${c.slug}`} className="cs-card" key={c.slug} style={{ background: TONES[i % TONES.length] }}>
          <svg viewBox="0 0 108 108" className="cs-art" aria-hidden="true">{ART[c.slug] || FALLBACK}</svg>
          <span className="cs-name">{c.name}</span>
          <span className="cs-cta">Shop now ›</span>
        </Link>
      ))}
    </div>
  )
}
