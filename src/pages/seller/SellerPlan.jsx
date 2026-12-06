import { useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useAsync } from '../../lib/useAsync.js'
import { fetchMyRequests, fetchMySubscription, fetchPlans, requestPlan } from '../../lib/api/seller.js'
import { PLATFORM_WHATSAPP } from '../../lib/config.js'
import { formatDate, formatMoney, whatsappLink } from '../../lib/format.js'
import { ErrorBox, Loading, Success } from '../../components/ui.jsx'

export default function SellerPlan() {
  const { seller } = useAuth()
  const { data, loading, error, reload } = useAsync(async () => {
    const [plans, requests, subs] = await Promise.all([fetchPlans(), fetchMyRequests(), fetchMySubscription(seller.id)])
    return { plans, requests, sub: subs[0] || null }
  }, [seller.id])
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [msg, setMsg] = useState('')

  if (loading && !data) return <Loading />
  if (!data) return <ErrorBox error={error} onRetry={reload} />

  const pending = data.requests.find((r) => r.status === 'pending')
  const subActive = data.sub && (!data.sub.current_period_end || new Date(data.sub.current_period_end) > new Date())
  const currentCode = subActive ? data.sub.plan.code : 'free'

  async function request(plan) {
    setBusy(plan.id); setActionError(null); setMsg('')
    try {
      await requestPlan(plan.id)
      setMsg(`Request for the ${plan.name} plan sent. FrankMarket will activate it after payment is confirmed.`)
      reload()
    } catch (e) {
      setActionError(e)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <h2 className="h3">Your plan</h2>
      <p className="muted">
        {subActive && data.sub.current_period_end
          ? `Active until ${formatDate(data.sub.current_period_end)}.`
          : 'You are on the free plan.'}
      </p>
      <ErrorBox error={actionError} />
      <Success>{msg}</Success>
      {pending && <div className="alert alert-warn">Upgrade request pending since {formatDate(pending.created_at)}.</div>}
      <div className="plan-grid">
        {data.plans.map((p) => (
          <div className={`card plan ${p.code === currentCode ? 'plan-current' : ''}`} key={p.id}>
            <h3>{p.name}</h3>
            <p className="price big-price">{Number(p.price_monthly) === 0 ? 'Free' : `${formatMoney(p.price_monthly, p.currency)}/month`}</p>
            <ul className="checks dark">
              <li>{p.max_products == null ? 'Unlimited products' : `Up to ${p.max_products} products`}</li>
              {(p.features || []).filter((x) => !/products/i.test(x)).map((x) => <li key={x}>{x}</li>)}
            </ul>
            {p.code === currentCode ? <span className="badge badge-delivered">Current plan</span>
              : Number(p.price_monthly) > 0 && (
                <button className="btn btn-primary btn-block" disabled={Boolean(pending) || busy === p.id} onClick={() => request(p)}>
                  Request this plan
                </button>
              )}
          </div>
        ))}
      </div>
      <p className="small muted">
        Card payments are not available yet. Request a plan, pay FrankMarket by bank transfer, and an administrator activates it.
        {PLATFORM_WHATSAPP && (
          <> <a href={whatsappLink(PLATFORM_WHATSAPP, `Hello FrankMarket, I am ${seller.shop_name} and I want to upgrade my plan.`)} target="_blank" rel="noopener noreferrer">Message FrankMarket on WhatsApp</a>.</>
        )}
      </p>
      {data.requests.length > 0 && (
        <>
          <h3 className="h3">Request history</h3>
          <ul className="plain small">
            {data.requests.map((r) => (
              <li key={r.id}>{formatDate(r.created_at)} · {r.plan?.name} · <strong>{r.status}</strong>{r.admin_note ? ` · ${r.admin_note}` : ''}</li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
