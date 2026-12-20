# CafeConnect

CafeConnect helps local cafes in India turn table QR scans into repeat customers.

- A customer scans the table QR, registers with name, mobile and date of birth, and gets a welcome coupon.
- The WhatsApp offers box is separate, optional and starts unticked. The app never sends an offer without consent.
- A daily Supabase job at 9:00 AM India time adds birthday and win-back messages with coupons to a queue. A worker sends from the queue every 2 minutes.
- The owner picks 15 or 20 days for win-back. A recorded visit resets the count.
- The owner dashboard shows seven counts, the table QR, settings and the message queue.

Stack: Supabase (Postgres, Auth, Edge Functions, pg_cron, pg_net, Vault) and React + Vite + TypeScript. No Razorpay, no Stripe. Live Supabase project: `cafeconnect`, ref `fyypvnspbbzpingmsvnu`, region `ap-south-1` (Mumbai).

## Run the app

1. Install Node.js 20 or newer.
2. In this folder run `npm install`.
3. Copy `.env.example` to `.env.local` and fill in:
   - `VITE_SUPABASE_URL` - Supabase Dashboard > Project Settings > Data API > Project URL.
   - `VITE_SUPABASE_PUBLISHABLE_KEY` - Project Settings > API Keys > Publishable key (`sb_publishable_...`).
   Never put a secret key in `.env.local` or in frontend code.
4. Run `npm run dev` and open `http://localhost:3000`.
5. For a production build run `npm run build` and host the `dist/` folder on any static host. See **Host the frontend on GitHub Pages (free)** below.

## Pages

Hash routes, so no server rewrite is needed:

| Page | Address |
| --- | --- |
| Home | `/#/` |
| Customer registration from QR | `/#/join/<qr_token>` |
| Owner sign in and dashboard | `/#/cafe` |
| Record a visit (owner only) | `/#/visit` |
| Check or redeem a coupon | `/#/coupon` |

On the first sign in, the owner creates the cafe. The dashboard then shows the table QR. Download the QR only after the app is on its public website address, because the QR contains that address.

## Host the frontend on GitHub Pages (free)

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

## Print the table QR

1. Open the public site address and add `#/cafe`, for example `https://paresh8310.github.io/cafeconnect/#/cafe`.
2. Sign in with the owner email and password. On the first sign in, enter the cafe name to create the cafe.
3. Find the **Table QR** card, headed **Put this on every table**. Check that the QR image is shown.
4. Read the small line under **Download QR**. It must show your public host, `paresh8310.github.io`. If it shows `localhost:3000` or another address, open the dashboard from the public site address and download the QR again.
5. Click **Download QR**. The PNG file downloads to your computer.
6. Print the PNG on paper or a table card. Use one QR per table. Print the QR at least 4 cm wide so phone cameras can read it easily. Add a short line above it, for example: `Scan to register and get a welcome coupon.`
7. Place the card on the table and test it with a phone camera. It must open the registration page for your cafe at `/#/join/<token>`. If it opens another site address, repeat step 4 and print the new QR.
8. If you later change the public website address, download and print the QR again. The QR contains the website address that was active when you downloaded it.

## Database

Migrations are in `supabase/migrations/`. For a new Supabase project, run all four in order with `supabase db push`, or paste them into SQL Editor:

- `20261219000000_cafeconnect.sql` - schema: `cafes`, `customers`, `visits`, `coupons`, old `messages_log`, indexes, RLS, RPCs and permissions.
- `20261219000100_schedule_daily_messages.sql` - enables `pg_cron` and `pg_net` and schedules the old daily job. If `pg_cron` or `pg_net` is unavailable, enable both in Dashboard > Database > Extensions, then run the `cron.schedule(...)` statement again.
- `20261220000000_message_queue.sql` - drops `messages_log` and old functions, creates the `messages` queue table with RLS and indexes, adds queue, consent and dashboard functions.
- `20261220000100_schedule_queue_jobs.sql` - removes the old daily job and schedules the two new jobs.

RLS is on for all five tables (`cafes`, `customers`, `visits`, `coupons`, `messages`). An owner reads only their own cafe's rows. The public key cannot read tables directly; registration, visit recording, coupon check and redeem use `security definer` RPCs. Service-only RPCs: `daily_audience`, `enqueue_daily_messages`, `recover_stuck_messages`, `note_whatsapp_not_setup`, `claim_message_batch(integer)` and `get_welcome_coupon`. `get_dashboard(uuid)` and `record_visit` require a signed-in owner. Queue key `(customer_id, kind, cycle_key)` stops duplicates. The enqueue job creates the row and its coupon together. Birthday cycle key is the year; win-back cycle key is the last visit (or registration) date, so a new visit allows one new win-back after a later lapse; welcome cycle key is the coupon code.

## Message queue and jobs

All outgoing messages go through `public.messages`. One row is one message for one customer and one campaign. Columns: `cafe_id`, `customer_id`, `kind` (`welcome`, `birthday` or `winback`), `mobile`, `template_vars` (customer name, cafe name, discount percent, coupon code), `status` (`pending` = waiting, `sending`, `sent` or `failed`), `attempts`, `next_try_at`, `sending_at`, `sent_at`, `error` (last raw error from WhatsApp or the worker), `cycle_key`, `coupon_id`, `created_at`, `updated_at`.

Two `pg_cron` jobs use `pg_net` to call two Edge Functions. No laptop, external server or n8n is needed. The old `cafeconnect-daily-messages` job and `daily-messages` function are removed.

| Job | Schedule | Edge Function | What it does |
| --- | --- | --- | --- |
| `cafeconnect-enqueue-daily` | `30 3 * * *` UTC = 9:00 AM India time | `daily-enqueue` | Calls `enqueue_daily_messages`. Adds pending rows and coupons for today's consented birthdays and consented customers inactive past the cafe's setting. Sends nothing. A second run adds no duplicates. |
| `cafeconnect-message-worker` | `*/2 * * * *` every 2 minutes | `message-worker` | Calls `recover_stuck_messages`: rows in `sending` over 10 minutes go back to `pending`. Claims up to 20 due `pending` rows (`next_try_at <= now()`) and sends each through WhatsApp Cloud API. Success marks `sent`. A failed try waits 5 minutes after try 1, 30 minutes after try 2; after try 3 the row is `failed`. Consent is checked again before every send; no consent means no WhatsApp call. |

If `WHATSAPP_ACCESS_TOKEN` or `WHATSAPP_PHONE_NUMBER_ID` is missing, the worker does not claim or fail rows. It sets `error = 'WhatsApp not set up'` on pending rows, keeps `attempts` at 0 and leaves them pending. The dashboard shows **Waiting** with **WhatsApp not set up. It will send when it is set up.** When the secrets are added, the next worker run sends them. A welcome row from the optional n8n workflow is inserted directly as `sent`.

The Edge Functions read the project URL and secret key from Supabase Vault through the cron jobs. Store them once per project:

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'cafeconnect_project_url');
select vault.create_secret('<SECRET_KEY>', 'cafeconnect_secret_key');
```

`<SECRET_KEY>` is the `default` secret key (`sb_secret_...`) from Project Settings > API Keys. These two Vault secrets are already set on the live project. Deploy both functions (for a new project, run `npx supabase login` and `npx supabase link --project-ref <project-ref>` first, or deploy both folders from the Supabase Dashboard):

```bash
npx supabase functions deploy daily-enqueue --no-verify-jwt
npx supabase functions deploy message-worker --no-verify-jwt
```

`supabase/config.toml` sets `verify_jwt = false` for both because each function checks the secret key itself through `@supabase/server` (`auth: 'secret'`). Without the secret key either function returns 401. Run them by hand:

```bash
curl -X POST 'https://fyypvnspbbzpingmsvnu.supabase.co/functions/v1/daily-enqueue' \
  -H 'apikey: <SECRET_KEY>' -H 'Content-Type: application/json' -d '{}'
curl -X POST 'https://fyypvnspbbzpingmsvnu.supabase.co/functions/v1/message-worker' \
  -H 'apikey: <SECRET_KEY>' -H 'Content-Type: application/json' -d '{}'
```

## WhatsApp Cloud API

The `message-worker` Edge Function calls `POST https://graph.facebook.com/<version>/<phone-number-id>/messages` with an approved template. Set these Edge Function secrets in Supabase Dashboard > Edge Functions > Secrets, or with `npx supabase secrets set NAME=value`:

| Secret name | Required | Meaning |
| --- | --- | --- |
| `WHATSAPP_ACCESS_TOKEN` | Yes | Meta access token with WhatsApp messaging permission |
| `WHATSAPP_PHONE_NUMBER_ID` | Yes | Phone number ID of the cafe's WhatsApp sender |
| `WHATSAPP_API_VERSION` | No | Graph API version, default `v27.0` |
| `WHATSAPP_TEMPLATE_LANGUAGE` | No | Template language code, default `en` |
| `WHATSAPP_BIRTHDAY_TEMPLATE` | No | Birthday template name, default `cafeconnect_birthday` |
| `WHATSAPP_WINBACK_TEMPLATE` | No | Win-back template name, default `cafeconnect_winback` |

Where the owner gets the two required values:

1. Open `https://developers.facebook.com/apps`, choose the Meta app, then open **WhatsApp > API Setup**.
2. `WHATSAPP_PHONE_NUMBER_ID` is the **Phone number ID** shown under the sender number.
3. `WHATSAPP_ACCESS_TOKEN` can be the temporary token on that page for a quick test (expires in about 24 hours). For regular use, create a System User in Meta Business Settings > Users > System users, give it the app and the WhatsApp Business Account, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`.

If either required secret is missing, the worker does not crash or fail a message. It leaves rows `pending` with error `WhatsApp not set up` and `attempts` at 0. The dashboard shows **Waiting** with **WhatsApp not set up. It will send when it is set up.** Add the secrets at any time; the worker sends waiting rows on its next run.

Templates: WhatsApp requires an approved template for business-initiated messages. In WhatsApp Manager > Message templates, create three templates in category **Marketing**, language **English (`en`)**, with these exact bodies and four body variables in this order:

| Template name | Body |
| --- | --- |
| `cafeconnect_birthday` | `Hi {{1}}, happy birthday from {{2}}! Enjoy {{3}}% off your next visit. Show coupon code {{4}} at the counter. Valid for 7 days. To stop offers, scan our table QR again and leave the offers box empty.` |
| `cafeconnect_winback` | `Hi {{1}}, we miss you at {{2}}! Enjoy {{3}}% off your next visit. Show coupon code {{4}} at the counter. Valid for 14 days. To stop offers, scan our table QR again and leave the offers box empty.` |
| `cafeconnect_welcome` | `Hi {{1}}, welcome to {{2}}! Here is your welcome coupon: {{3}}% off your next visit. Show coupon code {{4}} at the counter. Valid for 30 days. To stop offers, scan our table QR again and leave the offers box empty.` |

Variables are always: `1` customer name, `2` cafe name, `3` discount percent (number only), `4` coupon code. Sample values for Meta review: `Asha`, `Chai Point Indiranagar`, `20`, `7K2M9QAX`. If you use different template names, set the matching optional secrets above.

Cost note: the app uses only free plans and no paid service. Meta does not charge a monthly fee for Cloud API, but it charges per delivered marketing message in India (about Rs. 0.86 per message on Meta's October 2026 rate card). The free test number can message only a few verified numbers. Check Meta's current rate card before sending.

## Optional n8n workflows

The app works fully without n8n. Two ready-to-import workflows are in `supabase/n8n/`:

- `daily-check.json` runs daily at 9:00 AM India time, calls `daily_audience`, and outputs consented birthday and win-back customers still due today. It only reads and summarises. The built-in enqueue job does the insert, so no double sends.
- `new-registration-welcome.json` is a webhook for Supabase Database Webhooks. On a new `customers` insert with consent, it gets the welcome coupon, sends the welcome template, then inserts a `sent` welcome row into `messages`.

Use a self-hosted n8n instance. Add these environment variables to n8n and restart it: `CAFECONNECT_SUPABASE_URL` (`https://fyypvnspbbzpingmsvnu.supabase.co`), `CAFECONNECT_SUPABASE_SERVICE_KEY` (Supabase secret key, `sb_secret_...`), `CAFECONNECT_WEBHOOK_SECRET` (any long random text), `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and optionally `WHATSAPP_API_VERSION` (`v27.0`), `WHATSAPP_TEMPLATE_LANGUAGE` (`en`), `WHATSAPP_WELCOME_TEMPLATE` (`cafeconnect_welcome`).

Then: import both JSON files; open `daily-check.json`, check the schedule and activate it if wanted; open `new-registration-welcome.json`, activate it and copy its production webhook URL (like `https://<your-n8n-host>/webhook/cafeconnect-new-registration`); in Supabase Dashboard > Database > Webhooks create a webhook for table `public.customers`, event `Insert`, method `POST`, that URL, header `x-webhook-secret` with the same value as `CAFECONNECT_WEBHOOK_SECRET`. Make sure the `cafeconnect_welcome` template is approved before activating the welcome workflow. n8n Cloud blocks `$env` access in nodes, so these JSON files target self-hosted n8n.

## Tests run on 19-20 December 2026

On the live project with temporary test data (deleted afterwards): registration, dashboard counts, the 15/20-day setting, coupon check/redeem, record visit and the dashboard counts worked. A queue test with consented and non-consented birthday, 25-day and 17-day customers added exactly one consented birthday and one consented win-back with coupons; repeated enqueue runs added no duplicates. Missing WhatsApp secrets left rows `pending` with `attempts = 0` and error `WhatsApp not set up`; stuck rows recovered after 10 minutes; invalid WhatsApp keys gave waits of 5 and 30 minutes, then `failed` after 3 tries; a consent withdrawal before send was skipped without a WhatsApp call. Only `cafeconnect-enqueue-daily` and `cafeconnect-message-worker` are active; calls without the secret key returned 401. Temporary test data and secrets were deleted. `tsc --noEmit`, `npm run build` and JSON syntax checks passed. Not tested: a real WhatsApp delivery (needs an approved template and token), and running the n8n workflows in a real n8n instance.

## Known limits

- One owner login manages one cafe. Staff use the owner login or the public coupon page.
- A customer stops offers by scanning the table QR again and leaving the offers box empty. Registration updates consent to false and records that visit.
- Coupon check and redeem use the coupon code as the secret. Anyone who knows a valid code can mark it used; staff should mark it used only at the counter.
- Email sign-up uses Supabase's built-in email confirmation. For easy testing, turn off **Confirm email** in Authentication > Providers > Email.
- No app-level rate limit on public RPCs. Supabase's built-in limits apply.
