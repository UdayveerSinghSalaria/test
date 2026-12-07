# 🚀 Launch Checklist — Pandorah Box Store

The ecommerce build is complete and tested (`node tests/pricing.test.js`).
Follow these steps to take it live with Razorpay (INR).

## 1. Create a Razorpay account

1. Sign up at https://dashboard.razorpay.com
2. Complete **KYC** (required before live payments; test mode works sooner)
3. Note your keys: **Settings → API Keys → Generate Key**
   - `Key ID` → `rzp_test_xxxxxxxx`
   - `Key Secret` → shown once, save it

## 2. Deploy to Vercel

```bash
npm i -g vercel        # once
vercel                 # first deploy (link project)
vercel --prod          # production deploy
```

Or connect the GitHub repo at https://vercel.com/new — the `vercel.json`
in this repo provides clean URLs automatically.

## 3. Set environment variables

Vercel → Project → Settings → Environment Variables:

| Variable | Value | Required |
|---|---|---|
| `RAZORPAY_KEY_ID` | your key id | ✅ |
| `RAZORPAY_KEY_SECRET` | your key secret | ✅ |
| `RAZORPAY_WEBHOOK_SECRET` | from step 4 | ✅ (for webhooks) |
| `RAZORPAY_PLAN_ID` | optional — created automatically if empty | optional |

Redeploy after adding variables (`vercel --prod`).

## 4. Configure the webhook

Razorpay Dashboard → **Settings → Webhooks → Add New Webhook**:

- **URL:** `https://<your-domain>/api/webhook`
- **Secret:** generate one → put it in `RAZORPAY_WEBHOOK_SECRET`
- **Events:** `payment.captured`, `payment.failed`,
  `subscription.charged`, `subscription.cancelled`, `refund.processed`

The webhook logs every event to Vercel → Deployments → Functions → Logs.
Razorpay Dashboard remains the source of truth for all orders.

## 5. Test end-to-end (test mode)

1. Keep `RAZORPAY_KEY_ID` / `KEY_SECRET` as **test** keys
2. Open the site → add products → checkout
3. Razorpay test card: `4111 1111 1111 1111`, any future expiry, any CVV
   - or UPI test ID: `success@razorpay`
4. Verify: order success page, Vercel function logs, webhook delivery
   (Razorpay Dashboard → Webhooks → Recent Deliveries)
5. Run the pricing suite: `npm test`

## 6. Go live

1. Razorpay Dashboard → Settings → API Keys → **Generate Live Keys**
2. Swap `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` in Vercel to the live values
3. Redeploy: `vercel --prod`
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
- Local dev: `vercel dev` serves the site **and** the `/api`
  functions with `.env` file support.
