import { useRef, useState } from 'react'
import { imageUrl, videoUrl } from '../lib/api/catalog.js'
import { Icon } from './Icons.jsx'

// Customer-facing gallery: photos and videos in one swipeable strip.
// A video is only downloaded after the customer taps play, so product pages stay fast on mobile data.
export default function MediaGallery({ name, images, videos }) {
  const items = [
    ...images.map((im) => ({ key: `i${im.id}`, kind: 'photo', src: imageUrl(im.storage_path) })),
    ...videos.map((v) => ({ key: `v${v.id}`, kind: 'video', src: videoUrl(v.storage_path), poster: imageUrl(v.poster_path), caption: v.caption })),
  ]
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(null)   // key of the video that was tapped
  const [failed, setFailed] = useState({})
  const touch = useRef(null)
  if (!items.length) return <div className="product-img placeholder big" aria-hidden="true">🛍️</div>
  const cur = items[Math.min(i, items.length - 1)]
  const go = (n) => { setPlaying(null); setI((n + items.length) % items.length) }

  return (
    <div className="mg" aria-label="Product photos and videos">
      <div className="mg-stage"
        onTouchStart={(e) => { touch.current = e.touches[0].clientX }}
        onTouchEnd={(e) => {
          if (touch.current == null || items.length < 2) return
          const dx = e.changedTouches[0].clientX - touch.current
          touch.current = null
          if (Math.abs(dx) > 50) go(i + (dx < 0 ? 1 : -1))
        }}>
        {cur.kind === 'photo' && <img className="product-img big" src={cur.src} alt={name} />}
        {cur.kind === 'video' && playing === cur.key && !failed[cur.key] && (
          <video className="mg-video" src={cur.src} poster={cur.poster || undefined} controls autoPlay playsInline preload="auto"
            onError={() => setFailed((f) => ({ ...f, [cur.key]: true }))} />
        )}
        {cur.kind === 'video' && failed[cur.key] && (
          <div className="mg-fail" role="alert">
            <p>This video cannot be played on your device.</p>
            <a className="btn btn-outline btn-sm" href={cur.src} target="_blank" rel="noreferrer">Open video in a new tab</a>
          </div>
        )}
        {cur.kind === 'video' && playing !== cur.key && !failed[cur.key] && (
          <button type="button" className="mg-facade" onClick={() => setPlaying(cur.key)} aria-label={`Play video ${cur.caption || ''}`.trim()}>
            {cur.poster ? <img className="product-img big" src={cur.poster} alt="" /> : <span className="product-img big mg-noposter" />}
            <span className="mg-play"><Icon name="play" size={30} /></span>
            {cur.caption && <span className="mg-caption">{cur.caption}</span>}
          </button>
        )}
        {items.length > 1 && (
          <>
            <button type="button" className="mg-arrow mg-prev" onClick={() => go(i - 1)} aria-label="Previous">‹</button>
            <button type="button" className="mg-arrow mg-next" onClick={() => go(i + 1)} aria-label="Next">›</button>
            <span className="mg-count">{Math.min(i, items.length - 1) + 1} / {items.length}</span>
          </>
        )}
      </div>
      {items.length > 1 && (
        <div className="thumbs">
          {items.map((it, n) => (
            <button key={it.key} type="button" className={`thumb ${n === i ? 'thumb-on' : ''}`} onClick={() => go(n)}
              aria-label={it.kind === 'video' ? `Video ${n + 1}` : `Photo ${n + 1}`}>
              {it.kind === 'photo' ? <img src={it.src} alt="" loading="lazy" /> : (
                <>{it.poster ? <img src={it.poster} alt="" loading="lazy" /> : <span className="mg-thumb-blank" />}<span className="mg-badge"><Icon name="play" size={16} /></span></>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
