/* ============================================================
   POST /api/verify  (Netlify Function, path: /api/verify)
   Confirms the Razorpay payment/subscription signature
   server-side using the HMAC-SHA256 of
     payment:  order_id|payment_id
     subscription: subscription_id|payment_id
   ============================================================ */
import razorpayLib from '../../lib/razorpay.js';
import ordersLib from '../../lib/orders.js';
import emailLib from '../../lib/email.js';

const { hmacHex, safeEqual } = razorpayLib;
const { getStore, STATUS } = ordersLib;
const { sendOrderEmail } = emailLib;

export const config = { path: '/api/verify' };

/* Best-effort: the webhook is the source of truth for order state.
   verify just makes the customer's redirect feel instant. */
async function markPaidBestEffort(orderId, subscriptionId, paymentId) {
    let store;
    try { store = getStore(); }
    catch (e) { return { updated: false, reason: 'db' }; }

    const order = orderId
        ? await store.findByRazorpayOrder(orderId)
        : await findBySubscription(store, subscriptionId);
    if (!order) return { updated: false, reason: 'not_found' };

    if (order.status === STATUS.PAID) return { updated: false, reason: 'already_paid', order };

    try {
        const won = await store.transition(order.ref, STATUS.PAID, { payment_id: paymentId });
        if (!won) return { updated: false, reason: 'already_paid', order };

        /* won the CAS → exactly one confirmation email */
        try {
            const res = await sendOrderEmail('confirmation', won);
            if (res.sent) await store.markEmailSent(won.ref);
        } catch (e) {
            console.error('[api/verify] confirmation email failed', e.message);
        }
        return { updated: true, order: won };
    } catch (e) {
        console.error('[api/verify] order update failed', e.message);
        return { updated: false, reason: 'error' };
    }
}

async function findBySubscription(store, subscriptionId) {
    const all = await store.listOrders(1000);
    return all.find((o) => o.subscription_id === subscriptionId) || null;
}

function json(status, payload) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
}

export default async function handler(req) {
    if (req.method !== 'POST') {
        return json(405, { error: 'Method not allowed.' });
    }

    try {
        const text = await req.text();
        let body = {};
        if (text) {
            try { body = JSON.parse(text); }
            catch (e) { return json(400, { ok: false, error: 'Invalid request body.' }); }
        }
        body = body || {};

        const { paymentId, signature, orderId, subscriptionId } = body;

        if (!paymentId || !signature || (!orderId && !subscriptionId)) {
            return json(400, { ok: false, error: 'Missing payment verification data.' });
        }

        const secret = process.env.RAZORPAY_KEY_SECRET;
        if (!secret) {
            return json(503, { ok: false, error: 'Payments are not configured.' });
        }

        const payload = `${orderId || subscriptionId}|${paymentId}`;
        const expected = hmacHex(secret, payload);

        if (!safeEqual(expected, signature)) {
            console.error('[api/verify] signature mismatch', { orderId, subscriptionId, paymentId });
            return json(400, { ok: false, error: 'Signature mismatch.' });
        }

        const result = await markPaidBestEffort(orderId, subscriptionId, paymentId);

        console.log('[api/verify] verified', {
            orderId, subscriptionId, paymentId,
            orderRef: result.order ? result.order.ref : null,
            updated: result.updated
        });
        return json(200, {
            ok: true,
            ref: (result.order && result.order.ref) || orderId || subscriptionId
        });
    } catch (err) {
        console.error('[api/verify]', err);
        return json(500, { ok: false, error: 'Verification failed.' });
    }
}
