import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAsync } from '../lib/useAsync.js'
import { fetchMyApplications } from '../lib/api/applications.js'
import { deleteMyAccount, fetchSellerEarnings } from '../lib/api/account.js'
import { sellerCounts } from '../lib/api/seller.js'
import { useCart } from '../context/CartContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { ErrorBox, IconField, MenuRow, MenuSection, ProfileHeader, Success } from '../components/ui.jsx'
import { formatMoney, formatMonthYear, friendlyError } from '../lib/format.js'

export default function Account() {
  const { user, profile, role, rider, seller, refresh, signOut } = useAuth()
  const [panel, setPanel] = useState(null)
  const navigate = useNavigate()
  const { count } = useCart()
  const [confirmText, setConfirmText] = useState('')
  const counts = useAsync(() => (seller ? sellerCounts(seller.id) : null), [seller?.id])
  const earn = useAsync(() => (seller ? fetchSellerEarnings(seller.id) : null), [seller?.id])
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
  const joined = (profile?.created_at || user.created_at) ? `Joined since ${formatMonthYear(profile?.created_at || user.created_at)}` : null
  const isSeller = role === 'seller' && seller

  async function deleteAccount(e) {
    e.preventDefault()
    setBusy(true); setError(null); setMsg('')
    try {
      await deleteMyAccount()
      await signOut()
      navigate('/', { replace: true })
    } catch (err) {
      setError(new Error(friendlyError(err)))
      setBusy(false)
    }
  }

  return (
    <section className="container narrow page profile-page">
      <ProfileHeader
        name={profile?.full_name || user.email}
        line1={user.email}
        line2={joined}
        badge={<span className="badge badge-confirmed role-badge">{ROLE_LABEL[role] || role}</span>}
      />

      <div className="menu-list">
        {isSeller && seller.status === 'active' && <MenuRow icon="store" title="View Shop" sub="See your public storefront" to={`/store/${seller.slug}`} />}
        <MenuRow icon="edit" title="Edit Profile" sub="Update your details and delivery address" onClick={toggle('details')} open={panel === 'details'} />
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
        <MenuRow icon="cart" title="Cart" sub="Items you have saved" to="/cart" badge={count} />
        {role === 'customer' && <MenuRow icon="truck" title="Orders & Deliveries" sub="Track your purchases and deliveries" to="/orders" />}
        {isSeller && <MenuRow icon="truck" title="Orders & Deliveries" sub="Track your sales and deliveries" to="/seller/orders" badge={counts.data ? counts.data.allOrders : undefined} />}
        {rider && <MenuRow icon="truck" title="Rider Deliveries" sub="Your deliveries and delivery codes" to="/rider" />}
        {isSeller && <MenuRow icon="wallet" title="Wallet & Payouts" sub="Manage your payout bank account" to="/seller/payout" badge={earn.data ? formatMoney(earn.data.earned, 'NGN') : undefined} />}
        {isSeller && <MenuRow icon="star" title="Earnings" sub="Your sales, commission and what you earned" to="/seller/earnings" />}
        {rider && <MenuRow icon="wallet" title="Wallet & Payouts" sub="Manage your earnings and withdrawals" to="/rider" />}
        {isSeller && <MenuRow icon="box" title="Seller Dashboard" sub="Products, shop settings and plan" to="/seller" />}
        {role === 'customer' && (
          <MenuRow icon="store" title="Sell on BlitzMarket"
            sub={latest?.status === 'pending' ? `Application for “${latest.shop_name}” is waiting for review` : latest?.status === 'rejected' ? 'Your last application was not approved. You can apply again.' : 'Apply to become a seller'}
            to="/sell" badge={latest?.status === 'pending' ? 'Pending approval' : undefined} />
        )}
        {role === 'customer' && !rider && <MenuRow icon="truck" title="Deliver with BlitzLogistics" sub="Apply to become a delivery rider" to="/rider/apply" />}
        {role === 'admin' && <MenuRow icon="shield" title="Admin Dashboard" sub="Manage the platform" to="/admin" />}
        <MenuRow icon="bell" title="Notifications" sub="Order and delivery updates" to="/notifications" />
        <MenuRow icon="lock" title="Change Password" sub="Choose a new password" onClick={toggle('password')} open={panel === 'password'} />
        {panel === 'password' && (
          <form onSubmit={changePassword} className="form menu-panel">
            <IconField label="New password" icon="lock" type="password" minLength={8} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} hint="At least 8 characters" />
            <button className="btn btn-primary btn-block" disabled={busy || !pw}>{busy ? 'Saving…' : 'Change password'}</button>
          </form>
        )}
        <MenuRow icon="chat" title="Help & Support" sub="Chat with BlitzMarket on WhatsApp" to="/support" />
      </div>

      <ErrorBox error={error} />
      <Success>{msg}</Success>

      <MenuSection title="Account">
        <MenuRow icon="logout" title="Logout" sub="Sign out from your account" onClick={signOut} danger />
        {role !== 'admin' && <MenuRow icon="trash" title="Delete Account" sub="Permanently remove your account" onClick={toggle('delete')} danger open={panel === 'delete'} />}
        {panel === 'delete' && (
          <form onSubmit={deleteAccount} className="form menu-panel danger-panel">
            <p><strong>This cannot be undone.</strong> Your name, phone, address and saved bank details are removed and you can never log in to this account again.</p>
            <p className="small muted">Your past orders and payments stay on record for accounting, without your personal details. {isSeller ? 'Your shop will be closed and your products hidden. ' : ''}You cannot delete while an order, delivery or withdrawal is still in progress.</p>
            <IconField label='Type DELETE to confirm' icon="trash" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" autoCapitalize="characters" />
            <button className="btn btn-danger btn-block" disabled={busy || confirmText.trim().toUpperCase() !== 'DELETE'}>{busy ? 'Deleting…' : 'Delete my account forever'}</button>
          </form>
        )}
      </MenuSection>
    </section>
  )
}
