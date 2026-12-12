import { useEffect, useRef, useState } from 'react'
import { imageUrl, videoUrl } from '../../lib/api/catalog.js'
import { MAX_PHOTOS, MAX_VIDEOS, PHOTO_ACCEPT, VIDEO_ACCEPT, checkPhoto, checkVideo, formatBytes } from '../../lib/media.js'
import { friendlyError } from '../../lib/format.js'
import { Icon } from '../../components/Icons.jsx'

// A list of files chosen but not yet uploaded. Each has a preview, a progress value and a state.
export function useQueue(check) {
  const [items, setItems] = useState([])
  const [problems, setProblems] = useState([])
  const itemsRef = useRef(items)
  itemsRef.current = items
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.preview)), [])
  function add(fileList, room) {
    const probs = []
    const fresh = []
    for (const file of [...fileList]) {
      const c = check(file)
      if (c.error) { probs.push(c.error); continue }
      if (fresh.length + itemsRef.current.length >= room) { probs.push(`${file.name}: no room left. Remove something first.`); continue }
      fresh.push({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file), pct: 0, state: 'ready', error: null })
    }
    setProblems(probs)
    if (fresh.length) setItems((cur) => [...cur, ...fresh])
  }
  const update = (id, patch) => setItems((cur) => cur.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  const remove = (id) => setItems((cur) => { const it = cur.find((i) => i.id === id); if (it) URL.revokeObjectURL(it.preview); return cur.filter((i) => i.id !== id) })
  return { items, problems, add, update, remove, setProblems }
}

function Bar({ pct, state, error }) {
  if (state === 'ready') return null
  return (
    <div className="up-status">
      <div className="up-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} className={state === 'error' ? 'bad' : ''} /></div>
      <span className="small">{state === 'error' ? <span className="warn">{error}</span> : state === 'done' ? 'Uploaded' : `Uploading… ${pct}%`}</span>
    </div>
  )
}

function Problems({ list }) {
  if (!list.length) return null
  return <div className="alert alert-error" role="alert">{list.map((p, i) => <div key={i}>{p}</div>)}</div>
}

// One existing photo with Make main / Replace / Delete.
function ExistingPhoto({ image, isMain, busy, onMain, onReplace, onDelete }) {
  const ref = useRef(null)
  return (
    <div className="media-item">
      <div className="media-thumb">
        <img src={imageUrl(image.storage_path)} alt="" loading="lazy" />
        {isMain && <span className="main-badge">Main photo</span>}
      </div>
      <Bar pct={busy?.pct || 0} state={busy ? (busy.error ? 'error' : 'uploading') : 'ready'} error={busy?.error} />
      <div className="media-actions">
        {!isMain && <button type="button" className="link-btn" disabled={!!busy && !busy.error} onClick={onMain}>Make main</button>}
        <button type="button" className="link-btn" disabled={!!busy && !busy.error} onClick={() => ref.current?.click()}>Replace</button>
        <button type="button" className="link-btn danger" disabled={!!busy && !busy.error} onClick={onDelete}>Delete</button>
      </div>
      <input ref={ref} type="file" accept={PHOTO_ACCEPT} hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onReplace(f) }} />
    </div>
  )
}

export function PhotosCard({ images, queue, busyMap, onMain, onReplace, onDelete }) {
  const inputRef = useRef(null)
  const total = images.length + queue.items.length
  return (
    <div className="card media-card">
      <div className="between"><h3 className="h3"><Icon name="photo" size={18} /> Photos ({total}/{MAX_PHOTOS})</h3>
        <button type="button" className="btn btn-outline btn-sm" disabled={total >= MAX_PHOTOS} onClick={() => inputRef.current?.click()}>Upload Photos</button></div>
      <input ref={inputRef} type="file" accept={PHOTO_ACCEPT} multiple hidden onChange={(e) => { queue.add(e.target.files, MAX_PHOTOS - images.length); e.target.value = '' }} />
      <p className="small muted">JPG, PNG or WebP. The first photo is the main one customers see in the shop. Photos are resized automatically.</p>
      <Problems list={queue.problems} />
      <div className="media-grid">
        {images.map((im, i) => (
          <ExistingPhoto key={im.id} image={im} isMain={i === 0} busy={busyMap[im.id]}
            onMain={() => onMain(im)} onReplace={(f) => onReplace(im, f)} onDelete={() => onDelete(im)} />
        ))}
        {queue.items.map((it) => (
          <div className="media-item is-new" key={it.id}>
            <div className="media-thumb"><img src={it.preview} alt="" /><span className="new-badge">Ready to upload</span></div>
            <p className="small muted ellipsis">{it.file.name} · {formatBytes(it.file.size)}</p>
            <Bar pct={it.pct} state={it.state} error={it.error} />
            {it.state !== 'uploading' && it.state !== 'done' && <div className="media-actions"><button type="button" className="link-btn danger" onClick={() => queue.remove(it.id)}>Remove</button></div>}
          </div>
        ))}
      </div>
      {total === 0 && <p className="small muted">No photos yet. Listings with clear photos sell far better.</p>}
    </div>
  )
}

function ExistingVideo({ video, busy, onReplace, onDelete, onCaption }) {
  const ref = useRef(null)
  const [caption, setCaption] = useState(video.caption || '')
  const [saved, setSaved] = useState(false)
  return (
    <div className="media-item media-video">
      <video className="media-player" src={videoUrl(video.storage_path)} poster={imageUrl(video.poster_path) || undefined} controls playsInline preload="metadata" />
      <p className="small muted">{video.content_type === 'video/quicktime' ? 'MOV' : 'MP4'}{video.size_bytes ? ` · ${formatBytes(video.size_bytes)}` : ''}</p>
      <label className="field"><span className="field-label">Caption (optional)</span>
        <input value={caption} maxLength={80} onChange={(e) => { setCaption(e.target.value); setSaved(false) }} placeholder="For example: Front and back view" />
      </label>
      <Bar pct={busy?.pct || 0} state={busy ? (busy.error ? 'error' : 'uploading') : 'ready'} error={busy?.error} />
      <div className="media-actions">
        <button type="button" className="link-btn" disabled={caption === (video.caption || '')} onClick={async () => { await onCaption(video, caption); setSaved(true) }}>{saved ? 'Caption saved' : 'Save caption'}</button>
        <button type="button" className="link-btn" disabled={!!busy && !busy.error} onClick={() => ref.current?.click()}>Replace</button>
        <button type="button" className="link-btn danger" disabled={!!busy && !busy.error} onClick={onDelete}>Delete</button>
      </div>
      <input ref={ref} type="file" accept={VIDEO_ACCEPT} hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onReplace(f) }} />
    </div>
  )
}

export function VideosCard({ videos, queue, busyMap, onReplace, onDelete, onCaption }) {
  const inputRef = useRef(null)
  const total = videos.length + queue.items.length
  return (
    <div className="card media-card">
      <div className="between"><h3 className="h3"><Icon name="video" size={18} /> Videos ({total}/{MAX_VIDEOS})</h3>
        <button type="button" className="btn btn-outline btn-sm" disabled={total >= MAX_VIDEOS} onClick={() => inputRef.current?.click()}>Upload Videos</button></div>
      <input ref={inputRef} type="file" accept={VIDEO_ACCEPT} multiple hidden onChange={(e) => { queue.add(e.target.files, MAX_VIDEOS - videos.length); e.target.value = '' }} />
      <p className="small muted">MP4 or MOV, up to 50 MB each (a 15 to 30 second clip is ideal). Choose from your phone’s library or record a new one.
        <strong> iPhone tip:</strong> in Settings → Camera → Formats choose “Most Compatible” so every customer’s phone can play your videos.</p>
      <Problems list={queue.problems} />
      <div className="media-grid media-grid-video">
        {videos.map((v) => (
          <ExistingVideo key={v.id} video={v} busy={busyMap[v.id]} onReplace={(f) => onReplace(v, f)} onDelete={() => onDelete(v)} onCaption={onCaption} />
        ))}
        {queue.items.map((it) => (
          <div className="media-item media-video is-new" key={it.id}>
            <video className="media-player" src={it.preview} controls playsInline preload="metadata" />
            <p className="small muted ellipsis"><span className="new-badge inline">Ready to upload</span> {it.file.name} · {formatBytes(it.file.size)}</p>
            <Bar pct={it.pct} state={it.state} error={it.error} />
            {it.state !== 'uploading' && it.state !== 'done' && <div className="media-actions"><button type="button" className="link-btn danger" onClick={() => queue.remove(it.id)}>Remove</button></div>}
          </div>
        ))}
      </div>
    </div>
  )
}

export { checkPhoto, checkVideo, friendlyError }
