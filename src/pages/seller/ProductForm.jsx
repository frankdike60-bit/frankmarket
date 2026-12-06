import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { fetchCategories, imageUrl } from '../../lib/api/catalog.js'
import { addProductImages, createProduct, fetchMyProduct, removeProductImage, updateProduct } from '../../lib/api/seller.js'
import { ErrorBox, Field, Loading, Success } from '../../components/ui.jsx'

const MAX_IMAGES = 6

export default function ProductForm() {
  const { id } = useParams()
  const editing = Boolean(id)
  const { user, seller } = useAuth()
  const navigate = useNavigate()
  const fileRef = useRef(null)
  const cats = useAsync(fetchCategories, [])
  const existing = useAsync(() => (editing ? fetchMyProduct(id) : null), [id])
  const [f, setF] = useState({ name: '', description: '', price: '', stock: '', category_id: '', is_active: true })
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState('')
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
  const room = MAX_IMAGES - images.length

  function pickFiles(e) {
    const picked = [...e.target.files]
    setFiles((cur) => [...cur, ...picked].slice(0, Math.max(room, 0)))
    e.target.value = ''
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
      if (files.length) await addProductImages(user.id, productId, files, images.length)
    } catch (err) {
      setBusy(false)
      // A product created before an image failed still exists: take the seller to its edit page to retry.
      if (!editing && productId && productId !== id) navigate(`/seller/products/${productId}/edit`, { replace: true })
      return setError(err)
    }
    setBusy(false)
    if (editing) {
      setFiles([])
      setMsg('Saved.')
      existing.reload()
    } else {
      navigate('/seller/products', { replace: true })
    }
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

      <div className="card">
        <h3 className="h3">Photos ({images.length + files.length}/{MAX_IMAGES})</h3>
        {images.length > 0 && (
          <div className="thumbs">
            {images.map((im) => (
              <div className="thumb-wrap" key={im.id}>
                <img className="thumb-img" src={imageUrl(im.storage_path)} alt="" />
                <button type="button" className="link-btn" onClick={() => removeImage(im)}>Remove</button>
              </div>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <ul className="plain small">
            {files.map((file, i) => (
              <li key={i} className="between"><span>{file.name}</span>
                <button type="button" className="link-btn" onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>Remove</button></li>
            ))}
          </ul>
        )}
        {room - files.length > 0 ? (
          <>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={pickFiles} />
            <button type="button" className="btn btn-outline" onClick={() => fileRef.current?.click()}>Add photos</button>
            <p className="small muted">Choose from your photo library or take a picture. Photos are resized automatically.</p>
          </>
        ) : <p className="small muted">You have reached the photo limit for this product.</p>}
      </div>

      <ErrorBox error={error} />
      <Success>{msg}</Success>
      <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create product'}</button>
    </form>
  )
}
