import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../supabase'
import { cleanMobile, formatDate, todayInIndia } from '../format'
import type { Coupon } from '../types'

type JoinResult = {
  cafe_name: string
  customer_name: string
  is_new: boolean
  coupon: Coupon | null
}

export default function Join({ token }: { token: string }) {
  const [cafeName, setCafeName] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [name, setName] = useState('')
  const [mobile, setMobile] = useState('')
  const [dob, setDob] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<JoinResult | null>(null)
  const maxDob = todayInIndia()

  useEffect(() => {
    let active = true
    void supabase.rpc('get_cafe_name', { p_qr_token: token }).then(({ data }) => {
      if (!active) return
      setCafeName(typeof data === 'string' && data.length > 0 ? data : null)
      setChecking(false)
    })
    return () => {
      active = false
    }
  }, [token])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)

    const cleanName = name.trim()
    if (cleanName.length < 2) {
      setError('Please enter your name.')
      return
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setError('Enter a valid 10-digit mobile number.')
      return
    }
    if (!dob) {
      setError('Please enter your date of birth.')
      return
    }
    if (dob > maxDob) {
      setError('Date of birth cannot be in the future.')
      return
    }

    setBusy(true)
    const { data, error: rpcError } = await supabase.rpc('register_customer', {
      p_qr_token: token,
      p_name: cleanName,
      p_mobile: mobile,
      p_dob: dob,
      p_marketing_consent: consent,
    })
    setBusy(false)

    if (rpcError) {
      setError(rpcError.message)
      return
    }

    setResult(data as JoinResult)
  }

  function registerAnother() {
    setResult(null)
    setName('')
    setMobile('')
    setDob('')
    setConsent(false)
    setError(null)
  }

  if (checking) {
    return (
      <main className="page">
        <div className="wrap">
          <div className="brand">CafeConnect</div>
          <p className="muted">Checking this QR code...</p>
        </div>
      </main>
    )
  }

  if (!cafeName) {
    return (
      <main className="page">
        <div className="wrap">
          <div className="brand">CafeConnect</div>
          <section className="card">
            <h1>This QR code is not valid.</h1>
            <p className="muted">Please ask the café staff for the correct QR code.</p>
          </section>
        </div>
      </main>
    )
  }

  if (result) {
    const coupon = result.coupon
    return (
      <main className="page">
        <div className="wrap">
          <div className="brand">CafeConnect</div>
          <section className="card">
            <p className="eyebrow">{result.cafe_name}</p>
            <h1>
              {result.is_new ? `Welcome, ${result.customer_name}!` : `Welcome back, ${result.customer_name}!`}
            </h1>

            {coupon ? (
              <>
                <p className="muted">
                  {result.is_new
                    ? 'Your welcome coupon is ready.'
                    : 'You are already registered. Your visit today is recorded. This welcome coupon is still unused.'}
                </p>
                <div className="coupon">
                  <p className="coupon-label">Welcome coupon</p>
                  <p className="coupon-offer">{coupon.discount_percent}% off</p>
                  <p className="coupon-code">{coupon.code}</p>
                  <p className="coupon-meta">
                    Show this code at the counter. Valid till {formatDate(coupon.expires_at)}.
                  </p>
                </div>
              </>
            ) : (
              <p className="alert ok">
                You are already registered. Your visit today is recorded. Please ask the counter for
                current offers.
              </p>
            )}

            <p className="small muted">
              Your visit today is saved. Your next win-back count starts again from today.
            </p>
            <button className="btn secondary" type="button" onClick={registerAnother}>
              Register another person
            </button>
          </section>
        </div>
      </main>
    )
  }

  return (
    <main className="page">
      <div className="wrap">
        <div className="brand">CafeConnect</div>
        <section className="card">
          <p className="eyebrow">{cafeName}</p>
          <h1>Get your welcome coupon</h1>
          <p className="muted">Enter your details. It takes less than a minute.</p>

          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}

          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="customer-name">Your name</label>
              <input
                id="customer-name"
                type="text"
                autoComplete="name"
                maxLength={80}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="customer-mobile">Mobile number</label>
              <div className="mobile-input">
                <span>+91</span>
                <input
                  id="customer-mobile"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="98765 43210"
                  maxLength={10}
                  required
                  value={mobile}
                  onChange={(event) => setMobile(cleanMobile(event.target.value))}
                />
              </div>
              <span className="field-hint">Enter 10 digits. We use this number to find your visits.</span>
            </div>

            <div className="field">
              <label htmlFor="customer-dob">Date of birth</label>
              <input
                id="customer-dob"
                type="date"
                autoComplete="bday"
                max={maxDob}
                required
                value={dob}
                onChange={(event) => setDob(event.target.value)}
              />
              <span className="field-hint">We use this only for a birthday wish and offer.</span>
            </div>

            <label className="consent-box" htmlFor="customer-consent">
              <input
                id="customer-consent"
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>
                <strong>Send me offers on WhatsApp</strong>
                <span className="muted consent-text">
                  Birthday wishes and win-back offers. This is optional. You get your welcome coupon
                  even if you say no. Already registered? Leave this box empty to stop offers.
                </span>
              </span>
            </label>

            <button className="btn" type="submit" disabled={busy}>
              {busy ? 'Please wait...' : 'Get my coupon'}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}
