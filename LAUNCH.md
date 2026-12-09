# Launch Checklist — Pandorah Box Store

The ecommerce build is complete and tested (`npm test`).
The site is a static storefront + **Netlify Functions** API
(`netlify/functions/*.mjs`, routed to `/api/*` by `netlify.toml`).
Follow these steps to take it live with Razorpay (INR).

## 1. Create a Razorpay account

1. Sign up at https://dashboard.razorpay.com
2. Complete **KYC** (required before live payments; test mode works sooner)
3. Note your keys: **Settings → API Keys → Generate Key**
   - `Key ID` → `rzp_test_xxxxxxxx`
   - `Key Secret` → shown once, save it

## 2. Deploy to Netlify

```bash
npx netlify-cli login      # once — opens the browser
npx netlify-cli init       # link this repo to a new Netlify site
npx netlify-cli deploy --build   # preview deploy
npx netlify-cli deploy --prod --build   # production deploy
```

Or connect the GitHub repo at https://app.netlify.com — the
`netlify.toml` in this repo provides the build command
(`npm test`), the publish directory, and the functions config.
Every push to `main` auto-deploys.

## 3. Set environment variables

Netlify → **Site configuration → Environment variables**:

| Variable | Value | Required |
|---|---|---|
| `DATABASE_URL` | Neon pooled connection string (step 4) | ✅ |
| `RAZORPAY_KEY_ID` | your key id | ✅ |
| `RAZORPAY_KEY_SECRET` | your key secret | ✅ |
| `RAZORPAY_WEBHOOK_SECRET` | from step 5 | ✅ (for webhooks) |
| `RAZORPAY_PLAN_ID` | optional — created automatically if empty | optional |
| `RESEND_API_KEY` | Resend API key (step 6) | optional |

Redeploy after adding variables.

## 4. Create the order database (Neon)

Orders are stored in Postgres so verify/webhook can mark them paid,
send exactly one confirmation email, and (Phase 2) power the admin.

1. Create a free database at https://neon.tech
2. Copy the **pooled** connection string (`postgresql://…-pooler`)
3. Apply the schema — either paste `db/schema.sql` into the Neon SQL
   Editor, or run `psql "$DATABASE_URL" -f db/schema.sql`
   (idempotent — safe to re-run)
4. Add `DATABASE_URL` to the Netlify env vars → redeploy

Without it, `/api/checkout` answers `503` and the site keeps
working as a catalog only.

## 5. Configure the webhook

Razorpay Dashboard → **Settings → Webhooks → Add New Webhook**:

- **URL:** `https://<your-domain>/api/webhook`
- **Secret:** generate one → put it in `RAZORPAY_WEBHOOK_SECRET`
- **Events:** `payment.captured`, `payment.failed`,
  `subscription.charged`, `subscription.cancelled`, `refund.processed`

Function logs: Netlify → **Site configuration → Functions →
Logs** (or `npx netlify-cli logs`). The webhook is the **source of
truth** for order state (idempotent — retries and double deliveries
are no-ops).

## 6. Order confirmation emails (optional, Resend)

1. Create an account at https://resend.com + verify your domain
2. Add `RESEND_API_KEY` (and optionally `EMAIL_FROM`, default
   `Pandorah Box <orders@pandorahbox.com>`) to the Netlify env vars
3. Redeploy — the buyer who wins the `pending → paid` transition
   gets exactly one confirmation email; the admin can resend in Phase 2

Without the key, emails are skipped silently and orders still work.

## 7. Test end-to-end (test mode)

1. Keep `RAZORPAY_KEY_ID` / `KEY_SECRET` as **test** keys
2. Open the site → add products → checkout
3. Razorpay test card: `4111 1111 1111 1111`, any future expiry, any CVV
   - or UPI test ID: `success@razorpay`
4. Verify: order success page, function logs, webhook delivery
   (Razorpay Dashboard → Webhooks → Recent Deliveries)
5. Run the suite: `npm test`

## 8. Go live

1. Razorpay Dashboard → Settings → API Keys → **Generate Live Keys**
2. Swap `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` in Netlify to the live values
3. Redeploy (`npx netlify-cli deploy --prod --build`)
4. Place a real low-value order end-to-end
5. Refund it from the Razorpay Dashboard to confirm the loop

## Store configuration

All prices, the bundle price, coupon codes and the subscription
discount live in **`js/catalog.js`** (one file, used by both the
browser and the server):

```js
price: 799,                 // The Choice
price: 1499,                // The Consequences
bundle: { price: 2199 }     // both-in-cart price
coupons: [{ code: 'HOPE10', percent: 10 }]
subscription: { percent: 10, interval: 'monthly', totalCount: 12 }
```

Change a price there → both the storefront and the charged amount
update together (the server re-prices every cart).

## Notes

- **GST:** prices are currently displayed and charged inclusive with
  free shipping. If you need GST invoicing later, add a tax config to
  `js/catalog.js` and price it in `js/pricing.js`.
- **Subscription carts** are single-product, qty 1 (Razorpay
  subscriptions charge one recurring plan per checkout).
- **Coupons** don't stack with Subscribe & Save (the plan amount is
  fixed at creation).
- **Checkout flow:** every "checkout" button leads to
  `checkout.html` (shipping form + live order summary) → Razorpay
  modal → `order-success.html`. The server validates the customer,
  re-prices the cart, and writes a `pending` order **before** the
  Razorpay call.
- **Order states:** `pending → paid → fulfilled → refunded`
  (or `failed` / `cancelled`) — enforced by `lib/order-state.js`,
  driven by `/api/verify` and `/api/webhook` with a compare-and-set,
  so the confirmation email fires exactly once.
- Local dev: `npx netlify-cli dev` serves the site **and** the `/api`
  functions with `.env` file support (create `.env` locally; it is
  git-ignored). Without `DATABASE_URL`, set `DB_DRIVER=memory` to use
  a file-backed dev store at `.netlify/pb-dev-store.json` (gitignored,
  delete to reset); `EMAIL_DRIVER=memory` records emails instead of
  sending. Optional `RAZORPAY_API_BASE` points the Razorpay helper at
  a mock for offline E2E runs.
- The build runs `npm test` on every deploy — a failing suite blocks
  the deploy.
