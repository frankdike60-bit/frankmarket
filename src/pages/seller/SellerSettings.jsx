import { useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { updateShop } from '../../lib/api/seller.js'
import { isValidWhatsapp, normalizePhone } from '../../lib/format.js'
import { ErrorBox, Field, Success } from '../../components/ui.jsx'

export default function SellerSettings() {
  const { seller, refresh } = useAuth()
  const [f, setF] = useState({
    shop_name: seller.shop_name, description: seller.description || '', whatsapp_number: seller.whatsapp_number,
    city: seller.city || '', state: seller.state || '', address_line: seller.address_line || '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState('')
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  async function onSubmit(e) {
    e.preventDefault()
    setError(null); setMsg('')
    const wa = normalizePhone(f.whatsapp_number)
    if (!f.shop_name.trim()) return setError(new Error('Enter a shop name.'))
    if (!isValidWhatsapp(wa)) return setError(new Error('Enter a valid WhatsApp number, for example 08012345678.'))
    setBusy(true)
    try {
      await updateShop(seller.id, {
        shop_name: f.shop_name.trim(), description: f.description.trim() || null, whatsapp_number: wa,
        city: f.city.trim() || null, state: f.state.trim() || null, address_line: f.address_line.trim() || null,
      })
      await refresh()
      setMsg('Shop settings saved.')
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="form" onSubmit={onSubmit}>
      <h2 className="h3">Shop settings</h2>
      <Field label="Shop name" required maxLength={80} value={f.shop_name} onChange={set('shop_name')} />
      <Field label="About your shop">
        <textarea rows={3} maxLength={500} value={f.description} onChange={set('description')} />
      </Field>
      <Field label="Shop WhatsApp number" required inputMode="tel" value={f.whatsapp_number} onChange={set('whatsapp_number')}
        hint="Customers' orders are sent to this number" />
      <Field label="Address" maxLength={200} value={f.address_line} onChange={set('address_line')} />
      <div className="row-2">
        <Field label="City" maxLength={80} value={f.city} onChange={set('city')} />
        <Field label="State" maxLength={80} value={f.state} onChange={set('state')} />
      </div>
      <ErrorBox error={error} />
      <Success>{msg}</Success>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
    </form>
  )
}
