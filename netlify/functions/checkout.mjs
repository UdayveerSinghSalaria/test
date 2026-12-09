/* ============================================================
   POST /api/checkout  (Netlify Function, path: /api/checkout)
   1. Validates the customer (server-side rules).
   2. Re-prices the cart server-side (never trusts the client).
   3. Persists a `pending` order in Neon (our ref = source of truth).
   4. Creates either a Razorpay Order (one-time payment) or a
      Razorpay Subscription (Subscribe & Save) and links it back.
   ============================================================ */
import pricing from '../../js/pricing.js';
import catalog from '../../js/catalog.js';
import razorpayLib from '../../lib/razorpay.js';
import ordersLib from '../../lib/orders.js';
import customerLib from '../../lib/validate-customer.js';

const { razorpay, getPlanId } = razorpayLib;
const { getStore, STATUS } = ordersLib;
const { validateCustomer } = customerLib;

export const config = { path: '/api/checkout' };

function json(status, payload, headers) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
    });
}

function newRef() {
    return 'pb_' + Array.from({ length: 24 }, () =>
        Math.floor(Math.random() * 16).toString(16)).join('');
}

export default async function handler(req) {
    if (req.method !== 'POST') {
        return json(405, { error: 'Method not allowed.' }, { Allow: 'POST' });
    }

    try {
        const text = await req.text();
        let body = {};
        if (text) {
            try { body = JSON.parse(text); }
            catch (e) { return json(400, { error: 'Invalid request body.' }); }
        }
        body = body || {};

        /* ---------- customer ---------- */
        const cust = validateCustomer(body.customer);
        if (!cust.ok) {
            return json(400, { error: 'Invalid shipping details.', details: cust.errors });
        }

        /* ---------- pricing ---------- */
        const result = pricing.priceCart(body.items, {
            coupon: body.coupon,
            catalog
        });

        if (!result.valid) {
            return json(400, { error: result.error });
        }

        const keyId = process.env.RAZORPAY_KEY_ID;
        if (!keyId || !process.env.RAZORPAY_KEY_SECRET) {
            const err = new Error(
                'Payments are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
            );
            err.code = 'not_configured';
            throw err;                                  // 503, before we persist anything
        }

        const store = getStore();                       // 503 when DATABASE_URL absent
        const ref = newRef();

        const totals = {
            subtotal: result.subtotal,
            bundleSavings: result.bundleSavings,
            couponSavings: result.couponSavings,
            subscriptionSavings: result.subscriptionSavings,
            shipping: result.shipping,
            total: result.total
        };

        /* ---------- persist pending order FIRST ---------- */
        const orderRecord = {
            ref,
            status: STATUS.PENDING,
            mode: result.mode,
            items: result.lines,
            customer: cust.customer,
            totals,
            coupon: result.couponApplied ? result.couponCode : null
        };

        const items = result.lines;
        const itemSummary = items.map((l) => `${l.id}x${l.qty}`).join(',');

        /* ---------- Subscribe & Save ---------- */
        if (result.mode === 'subscription') {
            const line = items[0];
            const planId = await getPlanId(line, catalog.CONFIG.subscription);

            await store.createOrder(orderRecord);

            const subscription = await razorpay('POST', '/subscriptions', {
                plan_id: planId,
                quantity: 1,
                total_count: catalog.CONFIG.subscription.totalCount,
                customer_notify: 1,
                notes: {
                    ref,
                    product: line.id,
                    source: 'pandorah-box',
                    type: 'subscribe-and-save'
                }
            });

            await store.attach(ref, { subscription_id: subscription.id });

            return json(200, {
                type: 'subscription',
                ref,
                subscriptionId: subscription.id,
                amount: result.total * 100,
                keyId,
                notes: { product: line.id }
            });
        }

        /* ---------- One-time payment ---------- */
        await store.createOrder(orderRecord);

        const order = await razorpay('POST', '/orders', {
            amount: result.total * 100, // paise
            currency: 'INR',
            receipt: ref,                       // our ref ties Razorpay back to us
            notes: {
                ref,
                items: itemSummary,
                coupon: result.couponApplied ? result.couponCode : '',
                bundle: result.bundleSavings > 0 ? 'yes' : '',
                source: 'pandorah-box'
            }
        });

        await store.attach(ref, { razorpay_order_id: order.id });

        return json(200, {
            type: 'payment',
            ref,
            orderId: order.id,
            amount: order.amount,
            keyId,
            notes: {
                items: itemSummary,
                coupon: result.couponApplied ? result.couponCode : ''
            }
        });
    } catch (err) {
        console.error('[api/checkout]', err.message, err.detail || '');
        if (err.code === 'not_configured') {
            return json(503, { error: err.message });
        }
        return json(500, { error: err.message || 'Unable to start checkout.' });
    }
}
