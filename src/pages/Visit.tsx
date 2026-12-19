import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../supabase'
import { cleanMobile, formatDate } from '../format'

type VisitCafe = { id: string; name: string }
type VisitResult = { customer_name: string; visited_at: string; visit_count: number }

export default function Visit() {
  const [cafe, setCafe] = useState<VisitCafe | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mobile, setMobile] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recorded, setRecorded] = useState<VisitResult | null>(null)

  useEffect(() => {
    let active = true
    void supabase
      .from('cafes')
      .select('id, name')
      .maybeSingle()
      .then(({ data, error: cafeError }) => {
        if (!active) return
        if (cafeError) {
          setLoadError(cafeError.message)
        } else {
          setCafe(data as VisitCafe | null)
        }
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!cafe) return
    setError(null)
    setRecorded(null)

    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setError('Enter a valid 10-digit mobile number.')
      return
    }

    setBusy(true)
    const { data, error: rpcError } = await supabase.rpc('record_visit', {
      p_cafe_id: cafe.id,
      p_mobile: mobile,
    })
    setBusy(false)

    if (rpcError) {
      setError(rpcError.message)
      return
    }
    setRecorded(data as VisitResult)
    setMobile('')
  }

  return (
    <main className="page">
      <div className="wrap">
        <header className="topbar">
          <a className="brand brand-link" href="#/cafe">
            CafeConnect
          </a>
          <button className="btn ghost small" type="button" onClick={() => void supabase.auth.signOut()}>
            Sign out
          </button>
        </header>

        <nav className="tabs" aria-label="Café pages">
          <a className="tab" href="#/cafe">
            Dashboard
          </a>
          <a className="tab active" href="#/visit">
            Record a visit
          </a>
          <a className="tab" href="#/coupon">
            Check a coupon
          </a>
        </nav>

        <section className="card">
          <p className="eyebrow">For café staff</p>
          <h1>Record a visit</h1>

          {loading && <p className="muted">Loading...</p>}

          {!loading && loadError && (
            <p className="alert error" role="alert">
              {loadError}
            </p>
          )}

          {!loading && !loadError && !cafe && (
            <>
              <p className="muted">Set up your café first. Then you can record visits here.</p>
              <a className="btn" href="#/cafe">
                Go to dashboard
              </a>
            </>
          )}

          {cafe && (
            <>
              <p className="muted">
                Enter the customer&apos;s mobile number. This resets the win-back count from today.
              </p>

              {error && (
                <p className="alert error" role="alert">
                  {error}
                </p>
              )}

              {recorded && (
                <div className="alert ok" aria-live="polite">
                  <strong>Visit recorded for {recorded.customer_name}.</strong>
                  <br />
                  {formatDate(recorded.visited_at, true)} · Total visits: {recorded.visit_count}
                </div>
              )}

              <form onSubmit={submit}>
                <div className="field">
                  <label htmlFor="visit-mobile">Customer mobile number</label>
                  <div className="mobile-input">
                    <span>+91</span>
                    <input
                      id="visit-mobile"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="98765 43210"
                      maxLength={10}
                      required
                      value={mobile}
                      onChange={(event) => setMobile(cleanMobile(event.target.value))}
                    />
                  </div>
                </div>
                <button className="btn" type="submit" disabled={busy}>
                  {busy ? 'Please wait...' : 'Record visit'}
                </button>
              </form>

              <p className="small muted">New customer? Ask them to scan the QR code on the table and register first.</p>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
