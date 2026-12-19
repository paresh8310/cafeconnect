import { useState, type FormEvent } from 'react'
import { supabase } from '../supabase'
import { formatDate } from '../format'

type CouponInfo = {
  status: 'valid' | 'redeemed' | 'expired' | 'not_found'
  code?: string
  kind?: 'welcome' | 'birthday' | 'winback'
  discount_percent?: number
  expires_at?: string
  redeemed_at?: string | null
  cafe_name?: string
  customer_name?: string
}

const kindLabels: Record<string, string> = {
  welcome: 'Welcome coupon',
  birthday: 'Birthday coupon',
  winback: 'Win-back coupon',
}

export default function Coupon() {
  const [code, setCode] = useState('')
  const [result, setResult] = useState<CouponInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function check(event: FormEvent) {
    event.preventDefault()
    const cleanCode = code.trim().toUpperCase()
    if (!cleanCode) {
      setError('Enter a coupon code.')
      return
    }

    setBusy(true)
    setError(null)
    setResult(null)
    const { data, error: rpcError } = await supabase.rpc('get_coupon', { p_code: cleanCode })
    setBusy(false)

    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setCode(cleanCode)
    setResult(data as CouponInfo)
  }

  async function markUsed() {
    if (!result || result.status !== 'valid') return
    if (!window.confirm('Mark this coupon as used? This cannot be undone.')) return

    setBusy(true)
    setError(null)
    const { data, error: rpcError } = await supabase.rpc('redeem_coupon', { p_code: result.code })
    setBusy(false)

    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setResult(data as CouponInfo)
  }

  function checkAnother() {
    setCode('')
    setResult(null)
    setError(null)
  }

  return (
    <main className="page">
      <div className="wrap">
        <header className="topbar">
          <a className="brand brand-link" href="#/">
            CafeConnect
          </a>
          <a className="small muted" href="#/cafe">
            Café owner
          </a>
        </header>

        <section className="card">
          <p className="eyebrow">For café staff</p>
          <h1>Check a coupon</h1>
          <p className="muted">Enter the code shown by the customer. Check it before you give the discount.</p>

          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}

          <form onSubmit={check}>
            <div className="field">
              <label htmlFor="coupon-code">Coupon code</label>
              <input
                id="coupon-code"
                className="code-input"
                type="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                maxLength={12}
                placeholder="e.g. 7K2M9QAX"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
            </div>
            <button className="btn" type="submit" disabled={busy}>
              {busy ? 'Please wait...' : 'Check coupon'}
            </button>
          </form>

          {result && (
            <div className="coupon-result" aria-live="polite">
              {result.status === 'valid' && (
                <>
                  <div className="coupon">
                    <p className="coupon-label">{kindLabels[result.kind ?? ''] ?? 'Coupon'}</p>
                    <p className="coupon-offer">{result.discount_percent}% off</p>
                    <p className="coupon-code">{result.code}</p>
                    <p className="coupon-meta">
                      {result.cafe_name} · {result.customer_name}
                      <br />
                      Valid till {formatDate(result.expires_at ?? '')}.
                    </p>
                  </div>
                  <p className="small muted">
                    Mark it used only when the customer is at the counter. This also records the visit.
                  </p>
                  <button className="btn" type="button" onClick={() => void markUsed()} disabled={busy}>
                    {busy ? 'Please wait...' : 'Mark as used'}
                  </button>
                </>
              )}

              {result.status === 'redeemed' && (
                <>
                  <p className="alert ok">
                    This coupon is already used
                    {result.redeemed_at ? ` on ${formatDate(result.redeemed_at, true)}` : ''}.
                  </p>
                  <button className="btn secondary" type="button" onClick={checkAnother}>
                    Check another coupon
                  </button>
                </>
              )}

              {result.status === 'expired' && (
                <>
                  <p className="alert error">
                    This coupon expired{result.expires_at ? ` on ${formatDate(result.expires_at)}` : ''}.
                    Do not give the discount.
                  </p>
                  <button className="btn secondary" type="button" onClick={checkAnother}>
                    Check another coupon
                  </button>
                </>
              )}

              {result.status === 'not_found' && (
                <>
                  <p className="alert error">No coupon found with this code. Check the code and try again.</p>
                  <button className="btn secondary" type="button" onClick={checkAnother}>
                    Try again
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}
