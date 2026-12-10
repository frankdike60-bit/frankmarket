import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAsync } from '../lib/useAsync.js'
import { fetchMyApplications } from '../lib/api/applications.js'
import { useAuth } from '../context/AuthContext.jsx'
import { ErrorBox, Field, Success } from '../components/ui.jsx'

export default function Account() {
  const { user, profile, role, rider, refresh, signOut } = useAuth()
  const [f, setF] = useState({
    full_name: profile?.full_name || '', phone: profile?.phone || '',
    address_line: profile?.address_line || '', city: profile?.city || '', state: profile?.state || '',
  })
  const apps = useAsync(() => (role === 'customer' ? fetchMyApplications() : []), [role])
  const latest = apps.data && apps.data[0]
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState('')
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }))

  async function saveProfile(e) {
    e.preventDefault()
    setBusy(true); setError(null); setMsg('')
    const clean = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]))
    const { error: err } = await supabase.from('profiles').update(clean).eq('id', user.id)
    setBusy(false)
    if (err) return setError(err)
    await refresh()
    setMsg('Profile saved.')
  }

  async function changePassword(e) {
    e.preventDefault()
    if (pw.length < 8) return setError(new Error('Password should be at least 8 characters.'))
    setBusy(true); setError(null); setMsg('')
    const { error: err } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (err) return setError(err)
    setPw('')
    setMsg('Password changed.')
  }

  return (
    <section className="container narrow page">
      <h1>My account</h1>
      <p className="muted">{user.email} · {role}</p>
      {role === 'customer' && (
        <div className="card">
          <h2 className="h3">Sell on BlitzMarket</h2>
          {latest?.status === 'pending' ? (
            <p className="small muted"><span className="badge badge-pending">Pending approval</span> Your seller application for “{latest.shop_name}” is waiting for BlitzMarket to review it.</p>
          ) : (
            <p className="small muted">{latest?.status === 'rejected' ? 'Your last application was not approved. You can apply again.' : 'Own a business? Apply to become a seller. BlitzMarket approves every seller.'}</p>
          )}
          <Link to="/sell" className="btn btn-outline btn-sm">{latest?.status === 'pending' ? 'View application' : 'Become a seller'}</Link>
        </div>
      )}
      {role === 'customer' && !rider && (
        <div className="card">
          <h2 className="h3">Deliver with BlitzLogistics</h2>
          <p className="small muted">Apply to become a delivery rider. BlitzMarket verifies every rider and pays you for each confirmed delivery.</p>
          <Link to="/rider/apply" className="btn btn-outline btn-sm">Become a rider</Link>
        </div>
      )}
      <form onSubmit={saveProfile} className="form card">
        <h2 className="h3">Your details</h2>
        <Field label="Full name" value={f.full_name} onChange={set('full_name')} maxLength={100} />
        <Field label="Phone" inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={30} />
        <Field label="Delivery address" value={f.address_line} onChange={set('address_line')} maxLength={200} hint="Used to pre-fill checkout" />
        <div className="row-2">
          <Field label="City" value={f.city} onChange={set('city')} maxLength={80} />
          <Field label="State" value={f.state} onChange={set('state')} maxLength={80} />
        </div>
        <button className="btn btn-primary" disabled={busy}>Save details</button>
      </form>

      <form onSubmit={changePassword} className="form card">
        <h2 className="h3">Change password</h2>
        <Field label="New password" type="password" minLength={8} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <button className="btn btn-outline" disabled={busy || !pw}>Change password</button>
      </form>

      <ErrorBox error={error} />
      <Success>{msg}</Success>

      <p>
        {role === 'customer' && <Link to="/orders" className="btn btn-outline">My orders</Link>}{' '}
        <button className="btn btn-outline" onClick={signOut}>Log out</button>
      </p>
    </section>
  )
}
