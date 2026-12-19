import { useState, type FormEvent } from 'react'
import { supabase } from '../supabase'

export default function Login() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)

    if (password.length < 6) {
      setError('Use a password with at least 6 characters.')
      return
    }

    setBusy(true)
    if (mode === 'signin') {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })
      setBusy(false)
      if (signInError) {
        setError(signInError.message)
      }
      return
    }

    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}${window.location.pathname}#/cafe`,
      },
    })
    setBusy(false)

    if (signUpError) {
      setError(signUpError.message)
      return
    }

    if (!data.session) {
      setMode('signin')
      setPassword('')
      setNotice('Account created. Open the confirmation email, then sign in here.')
    }
  }

  function switchMode(nextMode: 'signin' | 'signup') {
    setMode(nextMode)
    setError(null)
    setNotice(null)
  }

  return (
    <main className="page">
      <div className="wrap">
        <header className="topbar">
          <a className="brand brand-link" href="#/">
            CafeConnect
          </a>
        </header>

        <section className="card">
          <p className="eyebrow">For café owners</p>
          <h1>{mode === 'signin' ? 'Sign in to your café' : 'Create your owner account'}</h1>
          <p className="muted">
            Use your email and a password of at least 6 characters. One account manages one café.
          </p>

          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="alert ok" role="status">
              {notice}
            </p>
          )}

          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="owner-email">Email</label>
              <input
                id="owner-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="owner-password">Password</label>
              <input
                id="owner-password"
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                minLength={6}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <button className="btn" type="submit" disabled={busy}>
              {busy ? 'Please wait...' : mode === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className="small muted switch-line">
            {mode === 'signin' ? 'New to CafeConnect?' : 'Already have an account?'}{' '}
            <button
              className="text-button"
              type="button"
              onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
            >
              {mode === 'signin' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </section>
      </div>
    </main>
  )
}
