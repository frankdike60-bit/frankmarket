import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { fetchCategories, fetchProductVideos } from '../../lib/api/catalog.js'
import {
  addProductImage, addProductVideo, createProduct, fetchMyProduct, removeProductImage, removeProductVideo,
  replaceProductImage, replaceProductVideo, setMainImage, updateProduct, updateVideoCaption,
} from '../../lib/api/seller.js'
import { checkPhoto, checkVideo } from '../../lib/media.js'
import { friendlyError } from '../../lib/format.js'
import { ErrorBox, Field, Loading, Success } from '../../components/ui.jsx'
import { PhotosCard, VideosCard, useQueue } from './ProductMedia.jsx'

export default function ProductForm() {
  const { id } = useParams()
  const editing = Boolean(id)
  const { user, seller } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const cats = useAsync(fetchCategories, [])
  const existing = useAsync(() => (editing ? fetchMyProduct(id) : null), [id])
  const [f, setF] = useState({ name: '', description: '', price: '', stock: '', category_id: '', is_active: true })
  const photoQ = useQueue(checkPhoto)
  const videoQ = useQueue(checkVideo)
  const videosData = useAsync(() => (editing ? fetchProductVideos(id) : []), [id])
  const [busyMap, setBusyMap] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState('')
  const notice = location.state?.notice
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  useEffect(() => {
    const p = existing.data
    if (p) {
      setF({
        name: p.name, description: p.description || '', price: String(p.price),
        stock: p.stock == null ? '' : String(p.stock), category_id: p.category_id || '', is_active: p.is_active,
      })
    }
  }, [existing.data])

  if (editing && existing.loading && !existing.data) return <Loading />
  if (editing && !existing.loading && !existing.data) return <ErrorBox error={existing.error || new Error('Product not found.')} />

  const images = [...(existing.data?.product_images || [])].sort((a, b) => a.sort_order - b.sort_order)
  const videos = videosData.data || []

  // Upload every queued file one after another, with live progress. Failed files stay queued with their error.
  async function uploadQueue(q, productId, existingCount, fn) {
    let failed = 0
    const todo = [...q.items]
    for (let i = 0; i < todo.length; i++) {
      const it = todo[i]
      q.update(it.id, { state: 'uploading', pct: 0, error: null })
      try {
        await fn(user.id, productId, it.file, existingCount + i, (pct) => q.update(it.id, { pct }))
        q.remove(it.id)
      } catch (err) {
        failed++
        q.update(it.id, { state: 'error', error: friendlyError(err) })
      }
    }
    return failed
  }

  async function onSubmit(e) {
    e.preventDefault()
    setError(null)
    setMsg('')
    const price = Number(f.price)
    if (!f.name.trim()) return setError(new Error('Enter a product name.'))
    if (!Number.isFinite(price) || price < 0) return setError(new Error('Enter a valid price.'))
    if (f.stock !== '' && (!Number.isInteger(Number(f.stock)) || Number(f.stock) < 0)) {
      return setError(new Error('Stock must be a whole number, or leave it empty if you do not track stock.'))
    }
    const values = {
      name: f.name.trim(), description: f.description.trim() || null, price,
      stock: f.stock === '' ? null : Number(f.stock), category_id: f.category_id || null, is_active: f.is_active,
    }
    setBusy(true)
    let productId = id
    try {
      if (editing) await updateProduct(id, values)
      else productId = (await createProduct({ ...values, seller_id: seller.id })).id
    } catch (err) {
      setBusy(false)
      return setError(err)
    }
    const failedPhotos = await uploadQueue(photoQ, productId, images.length, addProductImage)
    const failedVideos = await uploadQueue(videoQ, productId, videos.length, addProductVideo)
    setBusy(false)
    if (!editing && (failedPhotos || failedVideos)) {
      // The product exists now. Continue on its edit page so nothing is created twice.
      navigate(`/seller/products/${productId}/edit`, { replace: true, state: { notice: 'Your product was saved, but some photos or videos did not upload. Add them again below.' } })
      return
    }
    if (failedPhotos || failedVideos) {
      setError(new Error('Your product was saved, but some files did not upload. See the messages under each file and tap Save changes to try again.'))
      existing.reload(); videosData.reload()
      return
    }
    if (editing) {
      setMsg('Saved.')
      existing.reload(); videosData.reload()
    } else {
      navigate('/seller/products', { replace: true })
    }
  }

  // Immediate actions on media that is already saved.
  async function act(key, fn, { progress = false } = {}) {
    setError(null); setMsg('')
    setBusyMap((m) => ({ ...m, [key]: { pct: 0 } }))
    try {
      await fn(progress ? (pct) => setBusyMap((m) => ({ ...m, [key]: { pct } })) : undefined)
      setBusyMap((m) => { const n = { ...m }; delete n[key]; return n })
      existing.reload(); videosData.reload()
    } catch (err) {
      setBusyMap((m) => ({ ...m, [key]: { pct: 0, error: friendlyError(err) } }))
    }
  }
  const replacePhoto = (im, file) => {
    const c = checkPhoto(file)
    if (c.error) return setBusyMap((m) => ({ ...m, [im.id]: { pct: 0, error: c.error } }))
    return act(im.id, (cb) => replaceProductImage(user.id, id, im, file, cb), { progress: true })
  }
  const replaceVideo = (v, file) => {
    const c = checkVideo(file)
    if (c.error) return setBusyMap((m) => ({ ...m, [v.id]: { pct: 0, error: c.error } }))
    return act(v.id, (cb) => replaceProductVideo(user.id, id, v, file, cb), { progress: true })
  }
  const deletePhoto = (im) => window.confirm('Delete this photo?') && act(im.id, () => removeProductImage(im))
  const deleteVideo = (v) => window.confirm('Delete this video?') && act(v.id, () => removeProductVideo(v))
  const makeMain = (im) => act(im.id, () => setMainImage(im.id))
  const saveCaption = async (v, caption) => {
    try { await updateVideoCaption(v.id, caption); videosData.reload() } catch (err) { setError(err) }
  }

  async function removeImage(img) {
    setError(null)
    try {
      await removeProductImage(img)
      existing.reload()
    } catch (err) {
      setError(err)
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <h2 className="h3">{editing ? 'Edit product' : 'New product'}</h2>
      <Field label="Product name" required maxLength={120} value={f.name} onChange={set('name')} />
      <Field label="Description">
        <textarea rows={4} maxLength={2000} value={f.description} onChange={set('description')} />
      </Field>
      <div className="row-2">
        <Field label="Price (NGN)" required inputMode="decimal" value={f.price} onChange={set('price')} />
        <Field label="Stock" inputMode="numeric" value={f.stock} onChange={set('stock')} hint="Leave empty if you do not track stock" />
      </div>
      <Field label="Category">
        <select value={f.category_id} onChange={set('category_id')}>
          <option value="">Choose a category</option>
          {(cats.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <label className="radio">
        <input type="checkbox" checked={f.is_active} onChange={(e) => setF((s) => ({ ...s, is_active: e.target.checked }))} />
        <span>Show this product in my shop</span>
      </label>

      {!editing && <p className="small muted">Choose photos and videos below. They upload when you tap Create product.</p>}
      <PhotosCard images={images} queue={photoQ} busyMap={busyMap} onMain={makeMain} onReplace={replacePhoto} onDelete={deletePhoto} />
      <VideosCard videos={videos} queue={videoQ} busyMap={busyMap} onReplace={replaceVideo} onDelete={deleteVideo} onCaption={saveCaption} />

      {notice && !error && <div className="alert alert-warn" role="alert">{notice}</div>}
      <ErrorBox error={error} />
      <Success>{msg}</Success>
      <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving and uploading…' : editing ? 'Save changes' : 'Create product'}</button>
    </form>
  )
}
