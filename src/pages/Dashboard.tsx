import { useCallback, useEffect, useState, type FormEvent } from 'react'
import QRCode from 'qrcode'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../supabase'
import { formatDate } from '../format'
import type { Cafe, DashboardCounts, MessageRow } from '../types'

const emptyCounts: DashboardCounts = {
  total_customers: 0,
  active_customers: 0,
  inactive_customers: 0,
  birthdays_today: 0,
  total_visits: 0,
  coupons_redeemed: 0,
  winback_recovered: 0,
}

const cafeColumns =
  'id, name, qr_token, inactive_days, welcome_discount, birthday_discount, winback_discount'

const statusText: Record<MessageRow['status'], string> = {
  pending: 'Waiting',
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Failed',
}

const kindText: Record<MessageRow['kind'], string> = {
  welcome: 'Welcome coupon',
  birthday: 'Birthday wish',
  winback: 'Win-back offer',
}

function plainFailureReason(error: string | null): string {
  if (!error) return 'WhatsApp did not accept the message.'
  const text = error.toLowerCase()

  if (text.includes('not agreed')) return 'Customer did not agree to offers.'
  if (text.includes('timed out')) return 'The send timed out after 3 tries.'
  if (text.includes('not set up')) return 'WhatsApp is not set up.'
  if (text.includes('401') || text.includes('403') || text.includes('oauth') || text.includes('access token')) {
    return 'WhatsApp sign-in failed. Check the WhatsApp token.'
  }
  if (text.includes('allowed list') || text.includes('131030')) {
    return 'This number is not allowed for the test number.'
  }
  if (text.includes('template')) return 'WhatsApp template is missing or not approved.'
  if (text.includes('404')) return 'WhatsApp could not find the phone number or template.'
  return 'WhatsApp did not accept the message. Open Supabase to see the full error.'
}

export default function Dashboard({ session }: { session: Session }) {
  const [cafe, setCafe] = useState<Cafe | null>(null)
  const [counts, setCounts] = useState<DashboardCounts>(emptyCounts)
  const [messages, setMessages] = useState<MessageRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [setupName, setSetupName] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)
  const [settings, setSettings] = useState({
    inactive_days: 20,
    welcome_discount: 10,
    birthday_discount: 20,
    winback_discount: 15,
  })
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [copied, setCopied] = useState(false)

  const loadStats = useCallback(async (cafeId: string) => {
    setError(null)
    const [countsResult, messagesResult] = await Promise.all([
      supabase.rpc('get_dashboard', { p_cafe_id: cafeId }),
      supabase
        .from('messages')
        .select('id, kind, status, error, created_at, sent_at, customers(name)')
        .eq('cafe_id', cafeId)
        .order('created_at', { ascending: false })
        .limit(12),
    ])

    if (countsResult.error) {
      setError(countsResult.error.message)
      return
    }
    if (messagesResult.error) {
      setError(messagesResult.error.message)
      return
    }
    setCounts(countsResult.data as DashboardCounts)
    setMessages((messagesResult.data ?? []) as unknown as MessageRow[])
  }, [])

  useEffect(() => {
    let active = true
    void supabase
      .from('cafes')
      .select(cafeColumns)
      .maybeSingle()
      .then(({ data, error: cafeError }) => {
        if (!active) return
        if (cafeError) {
          setError(cafeError.message)
        } else {
          setCafe(data as Cafe | null)
        }
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!cafe) return
    setSettings({
      inactive_days: cafe.inactive_days,
      welcome_discount: cafe.welcome_discount,
      birthday_discount: cafe.birthday_discount,
      winback_discount: cafe.winback_discount,
    })
    void loadStats(cafe.id)
  }, [cafe, loadStats])

  useEffect(() => {
    if (!cafe) return
    let active = true
    const link = `${window.location.origin}${window.location.pathname}#/join/${cafe.qr_token}`
    void QRCode.toDataURL(link, {
      width: 640,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#2b1b12', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url)
      })
      .catch(() => {
        if (active) setQrDataUrl('')
      })
    return () => {
      active = false
    }
  }, [cafe])

  async function createCafe(event: FormEvent) {
    event.preventDefault()
    const name = setupName.trim()
    if (name.length < 2) {
      setError('Please enter your café name.')
      return
    }

    setBusy(true)
    setError(null)
    const { data, error: insertError } = await supabase
      .from('cafes')
      .insert({ name, owner_id: session.user.id })
      .select(cafeColumns)
      .single()
    setBusy(false)

    if (insertError) {
      setError(insertError.message)
      return
    }
    setSetupName('')
    setCafe(data as Cafe)
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault()
    if (!cafe) return
    setError(null)
    setSaveMsg(null)

    const values = {
      inactive_days: Number(settings.inactive_days),
      welcome_discount: Number(settings.welcome_discount),
      birthday_discount: Number(settings.birthday_discount),
      winback_discount: Number(settings.winback_discount),
    }
    const discounts = [values.welcome_discount, values.birthday_discount, values.winback_discount]
    if (discounts.some((value) => !Number.isInteger(value) || value < 1 || value > 100)) {
      setError('Discounts must be whole numbers from 1 to 100.')
      return
    }

    setBusy(true)
    const { data, error: updateError } = await supabase
      .from('cafes')
      .update(values)
      .eq('id', cafe.id)
      .select(cafeColumns)
      .single()
    setBusy(false)

    if (updateError) {
      setError(updateError.message)
      return
    }
    setCafe(data as Cafe)
    setSaveMsg('Settings saved.')
  }

  async function copyLink() {
    if (!cafe) return
    const link = `${window.location.origin}${window.location.pathname}#/join/${cafe.qr_token}`
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Could not copy the link. Please copy it from the address bar instead.')
    }
  }

  if (loading) {
    return (
      <main className="page">
        <div className="wrap">
          <div className="brand">CafeConnect</div>
          <p className="muted">Loading your café...</p>
        </div>
      </main>
    )
  }

  if (!cafe) {
    return (
      <main className="page">
        <div className="wrap">
          <header className="topbar">
            <div className="brand">CafeConnect</div>
            <button className="btn ghost small" type="button" onClick={() => void supabase.auth.signOut()}>
              Sign out
            </button>
          </header>

          <section className="card">
            <p className="eyebrow">Step 1</p>
            <h1>Set up your café</h1>
            <p className="muted">Enter your café name. We will make your table QR code next.</p>

            {error && (
              <p className="alert error" role="alert">
                {error}
              </p>
            )}

            <form onSubmit={createCafe}>
              <div className="field">
                <label htmlFor="cafe-name">Café name</label>
                <input
                  id="cafe-name"
                  type="text"
                  maxLength={80}
                  required
                  placeholder="e.g. Chai Point, Indiranagar"
                  value={setupName}
                  onChange={(event) => setSetupName(event.target.value)}
                />
              </div>
              <button className="btn" type="submit" disabled={busy}>
                {busy ? 'Please wait...' : 'Create my café'}
              </button>
            </form>
          </section>
        </div>
      </main>
    )
  }

  const joinUrl = `${window.location.origin}${window.location.pathname}#/join/${cafe.qr_token}`
  const qrFileName = `cafeconnect-qr-${cafe.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`

  return (
    <main className="page">
      <div className="wrap wide">
        <header className="topbar">
          <div>
            <div className="brand">CafeConnect</div>
            <p className="muted small topbar-sub">{cafe.name}</p>
          </div>
          <button className="btn ghost small" type="button" onClick={() => void supabase.auth.signOut()}>
            Sign out
          </button>
        </header>

        <nav className="tabs" aria-label="Café pages">
          <a className="tab active" href="#/cafe">
            Dashboard
          </a>
          <a className="tab" href="#/visit">
            Record a visit
          </a>
          <a className="tab" href="#/coupon">
            Check a coupon
          </a>
        </nav>

        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}

        <section className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Today</p>
              <h1>At a glance</h1>
            </div>
            <button className="btn ghost small" type="button" onClick={() => void loadStats(cafe.id)}>
              Refresh
            </button>
          </div>

          <div className="stats">
            <div className="stat">
              <span>Total customers</span>
              <strong>{counts.total_customers}</strong>
            </div>
            <div className="stat">
              <span>Active</span>
              <strong>{counts.active_customers}</strong>
              <small>Visited in the last {cafe.inactive_days} days</small>
            </div>
            <div className="stat">
              <span>Inactive</span>
              <strong>{counts.inactive_customers}</strong>
              <small>No visit for {cafe.inactive_days} days</small>
            </div>
            <div className="stat">
              <span>Birthdays today</span>
              <strong>{counts.birthdays_today}</strong>
            </div>
            <div className="stat">
              <span>Total visits</span>
              <strong>{counts.total_visits}</strong>
            </div>
            <div className="stat">
              <span>Coupons used</span>
              <strong>{counts.coupons_redeemed}</strong>
            </div>
            <div className="stat highlight">
              <span>Won back</span>
              <strong>{counts.winback_recovered}</strong>
              <small>Visited again after a win-back message</small>
            </div>
          </div>

          <p className="small muted">
            At 9:00 AM India time, a daily job adds birthday and win-back messages to the queue. A worker
            sends up to 20 every 2 minutes. Failed sends are tried 3 times. If WhatsApp is not set up,
            messages wait in the queue.
          </p>
        </section>

        <section className="card">
          <div className="qr-layout">
            <div className="qr-box">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt={`QR code to register at ${cafe.name}`} />
              ) : (
                <p className="muted small">Making QR code...</p>
              )}
            </div>
            <div>
              <p className="eyebrow">Table QR</p>
              <h2>Put this on every table</h2>
              <p className="muted">
                Customers scan this code, register with name, mobile and date of birth, and get a welcome
                coupon. The WhatsApp offers box is optional and starts unticked.
              </p>
              <div className="qr-actions">
                {qrDataUrl && (
                  <a className="btn" href={qrDataUrl} download={qrFileName}>
                    Download QR
                  </a>
                )}
                <button className="btn secondary" type="button" onClick={() => void copyLink()}>
                  {copied ? 'Link copied' : 'Copy link'}
                </button>
              </div>
              <p className="small muted">
                This QR opens <strong>{window.location.host}</strong>. When you put the app on a public
                website, open the dashboard there and download the QR again.
              </p>
            </div>
          </div>
        </section>

        <section className="card">
          <p className="eyebrow">Settings</p>
          <h2>Offers and win-back</h2>
          <p className="muted">
            Win-back messages go to customers who agreed to offers and have not visited for the number of
            days you pick. Existing coupons keep the discount they were made with.
          </p>

          <form className="settings" onSubmit={saveSettings}>
            <div className="field">
              <label htmlFor="inactive-days">Win-back after no visit for</label>
              <select
                id="inactive-days"
                value={settings.inactive_days}
                onChange={(event) => setSettings({ ...settings, inactive_days: Number(event.target.value) })}
              >
                <option value={15}>15 days</option>
                <option value={20}>20 days</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="welcome-discount">Welcome coupon discount (%)</label>
              <input
                id="welcome-discount"
                type="number"
                min={1}
                max={100}
                step={1}
                required
                value={settings.welcome_discount}
                onChange={(event) => setSettings({ ...settings, welcome_discount: Number(event.target.value) })}
              />
              <span className="field-hint">Valid for 30 days.</span>
            </div>

            <div className="field">
              <label htmlFor="birthday-discount">Birthday coupon discount (%)</label>
              <input
                id="birthday-discount"
                type="number"
                min={1}
                max={100}
                step={1}
                required
                value={settings.birthday_discount}
                onChange={(event) => setSettings({ ...settings, birthday_discount: Number(event.target.value) })}
              />
              <span className="field-hint">Valid for 7 days. Sent on the birthday.</span>
            </div>

            <div className="field">
              <label htmlFor="winback-discount">Win-back coupon discount (%)</label>
              <input
                id="winback-discount"
                type="number"
                min={1}
                max={100}
                step={1}
                required
                value={settings.winback_discount}
                onChange={(event) => setSettings({ ...settings, winback_discount: Number(event.target.value) })}
              />
              <span className="field-hint">Valid for 14 days.</span>
            </div>

            <div className="settings-actions">
              <button className="btn" type="submit" disabled={busy}>
                {busy ? 'Saving...' : 'Save settings'}
              </button>
              {saveMsg && (
                <span className="alert ok inline-alert" role="status">
                  {saveMsg}
                </span>
              )}
            </div>
          </form>
        </section>

        <section className="card">
          <p className="eyebrow">            Message queue</p>
          <h2>Recent WhatsApp messages</h2>

          {messages.length === 0 ? (
            <p className="muted">
              No messages yet. The daily job adds birthday and win-back messages to the queue at 9:00 AM
              India time.
            </p>
          ) : (
            <ul className="message-list">
              {messages.map((message) => (
                <li key={message.id}>
                  <div>
                    <strong>{kindText[message.kind]}</strong>
                    <span className="muted small"> to {message.customers?.name ?? 'Customer'}</span>
                  </div>
                  <div className="message-meta">
                    <span className={`pill ${message.status}`}>{statusText[message.status]}</span>
                    <span className="small muted">{formatDate(message.created_at, true)}</span>
                  </div>
                  {message.status === 'failed' && (
                    <p className="small error-text">{plainFailureReason(message.error)}</p>
                  )}
                  {message.status === 'pending' && message.error === 'WhatsApp not set up' && (
                    <p className="small waiting-note">WhatsApp not set up. It will send when it is set up.</p>
                  )}
                  {message.status === 'pending' && message.error && message.error !== 'WhatsApp not set up' && (
                    <p className="small muted">Last try failed. It will try again.</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  )
}
