/* ============================================================
   POST /api/checkout  (Netlify Function, path: /api/checkout)
   Re-prices the cart server-side (never trusts the client),
   then creates either:
     - a Razorpay Order        (one-time payment), or
     - a Razorpay Subscription (Subscribe & Save)
   ============================================================ */
import pricing from '../../js/pricing.js';
import catalog from '../../js/catalog.js';
import razorpayLib from '../../lib/razorpay.js';

const { razorpay, getPlanId } = razorpayLib;

export const config = { path: '/api/checkout' };

function json(status, payload, headers) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
    });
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

        const result = pricing.priceCart(body.items, {
            coupon: body.coupon,
            catalog
        });

        if (!result.valid) {
            return json(400, { error: result.error });
        }

        const keyId = process.env.RAZORPAY_KEY_ID;

        /* ---------- Subscribe & Save ---------- */
        if (result.mode === 'subscription') {
            const line = result.lines[0];
            const planId = await getPlanId(line, catalog.CONFIG.subscription);

            const subscription = await razorpay('POST', '/subscriptions', {
                plan_id: planId,
                quantity: 1,
                total_count: catalog.CONFIG.subscription.totalCount,
                customer_notify: 1,
                notes: {
                    product: line.id,
                    source: 'pandorah-box',
                    type: 'subscribe-and-save'
                }
            });

            return json(200, {
                type: 'subscription',
                subscriptionId: subscription.id,
                amount: result.total * 100,
                keyId,
                notes: { product: line.id }
            });
        }

        /* ---------- One-time payment ---------- */
        const itemSummary = result.lines
            .map((l) => `${l.id}x${l.qty}`)
            .join(',');

        const order = await razorpay('POST', '/orders', {
            amount: result.total * 100, // paise
            currency: 'INR',
            receipt: `pb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
            notes: {
                items: itemSummary,
                coupon: result.couponApplied ? result.couponCode : '',
                bundle: result.bundleSavings > 0 ? 'yes' : '',
                source: 'pandorah-box'
            }
        });

        return json(200, {
            type: 'payment',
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
