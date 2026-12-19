export default function Home() {
  return (
    <main className="page home">
      <div className="wrap">
        <header className="home-head">
          <div className="brand">CafeConnect</div>
          <p className="tagline">Simple WhatsApp offers for local cafés.</p>
        </header>

        <section className="card">
          <h1>More repeat customers for your café.</h1>
          <p className="muted">
            Put one QR code on each table. Customers register, get a welcome coupon, and come back for
            birthday and win-back offers.
          </p>
          <div className="stack">
            <a className="btn" href="#/cafe">
              Café owner sign in
            </a>
            <a className="btn secondary" href="#/coupon">
              Check a coupon
            </a>
          </div>
          <p className="small muted home-note">Customer? Scan the QR code on your café table.</p>
        </section>
      </div>
    </main>
  )
}
