from pathlib import Path

p = Path('README.md')
s = p.read_text()
s = s.replace('See **Host the frontend for free** below.', 'See **Host the frontend on GitHub Pages (free)** below.')
start = s.index('## Host the frontend for free')
end = s.index('## Print the table QR')
new = """## Host the frontend on GitHub Pages (free)

The frontend is a static site. GitHub Pages hosts it for free with HTTPS. Live URL: `https://paresh8310.github.io/cafeconnect/`. Repository: `https://github.com/paresh8310/cafeconnect`.

The repo has a workflow, `.github/workflows/deploy-pages.yml`. On every push to `main`, GitHub Actions builds the app and deploys `dist/` to GitHub Pages. `vite.config.ts` sets `base: '/cafeconnect/'` for the subpath. The workflow copies `dist/index.html` to `dist/404.html` and adds `.nojekyll`.

Setup steps (done once, already done for this repo):

1. Open the repo on GitHub, then **Settings > Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**.
2. Open the **Actions** tab and wait for **Deploy to GitHub Pages** to finish (green tick).
3. Open `https://paresh8310.github.io/cafeconnect/` to check the home page.

Workflow build values: `VITE_SUPABASE_URL` (`https://fyypvnspbbzpingmsvnu.supabase.co`) and `VITE_SUPABASE_PUBLISHABLE_KEY` are set in the workflow `Build` step. They are public frontend values. Never put a secret or service-role key in the workflow, `.env.local` or frontend code.

Pages:

- Home: `https://paresh8310.github.io/cafeconnect/`
- Owner sign in and dashboard: `https://paresh8310.github.io/cafeconnect/#/cafe`
- Record a visit: `https://paresh8310.github.io/cafeconnect/#/visit`
- Check a coupon: `https://paresh8310.github.io/cafeconnect/#/coupon`
- Customer join page: `https://paresh8310.github.io/cafeconnect/#/join/<qr_token>`

All routes use hash routing, so every page opens and refreshes from a direct link. The `404.html` copy is a fallback for any other path.

To publish a later change: push to `main`, or open **Actions > Deploy to GitHub Pages > Run workflow**. Wait for the green tick. For local builds: `npm install`, then `npm run build` with `.env.local` values set.

"""
s = s[:start] + new + s[end:]
s = s.replace(
    '1. Open the public site address from the hosting step above and add `#/cafe`, for example `https://cafeconnect-paresh.netlify.app/#/cafe`.',
    '1. Open the public site address and add `#/cafe`, for example `https://paresh8310.github.io/cafeconnect/#/cafe`.',
)
s = s.replace(
    'It must show your public host, for example `cafeconnect-paresh.netlify.app`. If it shows `localhost:3000` or a temporary preview address, open the dashboard from the public site address and download the QR again.',
    'It must show your public host, `paresh8310.github.io`. If it shows `localhost:3000` or another address, open the dashboard from the public site address and download the QR again.',
)
assert 'netlify' not in s.lower(), 'netlify text left'
assert 'paresh8310.github.io/cafeconnect' in s
p.write_text(s)
print('README bytes:', len(s.encode()))
