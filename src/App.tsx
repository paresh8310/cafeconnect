import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import Home from './pages/Home'
import Join from './pages/Join'
import Coupon from './pages/Coupon'
import Dashboard from './pages/Dashboard'
import Visit from './pages/Visit'
import Login from './pages/Login'

function currentRoute(): string {
  return window.location.hash.replace(/^#/, '') || '/'
}

export default function App() {
  const [route, setRoute] = useState(currentRoute)
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const onHashChange = () => setRoute(currentRoute())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => {
    let active = true
    void supabase.auth.getSession().then(({ data }) => {
      if (active) {
        setSession(data.session)
        setReady(true)
      }
    })
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [route])

  if (route.startsWith('/join/')) {
    const token = route.slice('/join/'.length).split(/[/?#]/)[0]
    return <Join token={token} />
  }

  if (route === '/coupon') {
    return <Coupon />
  }

  if (route === '/cafe' || route === '/visit') {
    if (!ready) {
      return (
        <main className="page">
          <div className="wrap">
            <p className="muted">Loading...</p>
          </div>
        </main>
      )
    }
    if (!session) {
      return <Login />
    }
    return route === '/cafe' ? <Dashboard session={session} /> : <Visit />
  }

  return <Home />
}
