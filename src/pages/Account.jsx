import { useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { useAsync } from '../lib/useAsync.js'
import { fetchMyApplications } from '../lib/api/applications.js'
import { useAuth } from '../context/AuthContext.jsx'
import { ErrorBox, Field, IconField, MenuRow, MenuSection, ProfileHeader, Success } from '../components/ui.jsx'
import { formatMonthYear } from '../lib/format.js'

export default function Account() {
  const { user, profile, role, rider, seller, refresh, signOut } = useAuth()
  const [panel, setPanel] = useState(null)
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

  const toggle = (k) => () => { setPanel((v) => (v === k ? null : k)); setError(null); setMsg('') }
  const ROLE_LABEL = { customer: 'Customer', seller: 'Seller', rider: 'Rider', admin: 'Administrator' }
  const joined = (profile?.created_at || user.created_at) ? `Joined ${formatMonthYear(profile?.created_at || user.created_at)}` : null

  return (
    <section className="container narrow page profile-page">
      <ProfileHeader
        name={profile?.full_name || user.email}
        line1={user.email}
        line2={joined}
        badge={<span className="badge badge-confirmed role-badge">{ROLE_LABEL[role] || role}</span>}
      />

      <MenuSection title="Shopping">
        {role === 'customer' && <MenuRow icon="truck" title="My orders" sub="Track your purchases and deliveries" to="/orders" />}
        <MenuRow icon="bell" title="Notifications" sub="Order and delivery updates" to="/notifications" />
        <MenuRow icon="cart" title="Cart" sub="Items you have saved" to="/cart" />
      </MenuSection>

      {(role === 'seller' || role === 'customer' || rider || role === 'admin') && (
        <MenuSection title="Work with BlitzMarket">
          {role === 'seller' && seller && <MenuRow icon="store" title="Seller dashboard" sub="Products, orders, payouts" to="/seller" />}
          {role === 'seller' && seller && seller.status === 'active' && <MenuRow icon="bag" title="View my public shop" sub="See your storefront" to={`/store/${seller.slug}`} />}
          {role === 'customer' && (
            <MenuRow icon="store" title="Sell on BlitzMarket"
              sub={latest?.status === 'pending' ? `Application for “${latest.shop_name}” is waiting for review` : latest?.status === 'rejected' ? 'Your last application was not approved. You can apply again.' : 'Apply to become a seller'}
              to="/sell" badge={latest?.status === 'pending' ? 'Pending approval' : undefined} />
          )}
          {rider
            ? <MenuRow icon="truck" title="Rider dashboard" sub="Deliveries, earnings and withdrawals" to="/rider" />
            : role === 'customer' && <MenuRow icon="truck" title="Deliver with BlitzLogistics" sub="Apply to become a delivery rider" to="/rider/apply" />}
          {role === 'admin' && <MenuRow icon="shield" title="Admin dashboard" sub="Manage the platform" to="/admin" />}
        </MenuSection>
      )}

      <MenuSection title="Account">
        <MenuRow icon="edit" title="Edit profile" sub="Name, phone and delivery address" onClick={toggle('details')} open={panel === 'details'} />
        {panel === 'details' && (
          <form onSubmit={saveProfile} className="form menu-panel">
            <IconField label="Full name" icon="user" value={f.full_name} onChange={set('full_name')} maxLength={100} />
            <IconField label="Phone" icon="phone" inputMode="tel" value={f.phone} onChange={set('phone')} maxLength={30} />
            <IconField label="Delivery address" icon="pin" value={f.address_line} onChange={set('address_line')} maxLength={200} hint="Used to pre-fill checkout" />
            <div className="row-2">
              <IconField label="City" icon="pin" value={f.city} onChange={set('city')} maxLength={80} />
              <IconField label="State" icon="pin" value={f.state} onChange={set('state')} maxLength={80} />
            </div>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
          </form>
        )}
        <MenuRow icon="lock" title="Change password" sub="Choose a new password" onClick={toggle('password')} open={panel === 'password'} />
        {panel === 'password' && (
          <form onSubmit={changePassword} className="form menu-panel">
            <IconField label="New password" icon="lock" type="password" minLength={8} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} hint="At least 8 characters" />
            <button className="btn btn-primary btn-block" disabled={busy || !pw}>{busy ? 'Saving…' : 'Change password'}</button>
          </form>
        )}
        <MenuRow icon="chat" title="Help and support" sub="Chat with BlitzMarket on WhatsApp" to="/support" />
      </MenuSection>

      <ErrorBox error={error} />
      <Success>{msg}</Success>

      <MenuSection>
        <MenuRow icon="logout" title="Log out" sub="Sign out from your account" onClick={signOut} danger />
      </MenuSection>
    </section>
  )
}
