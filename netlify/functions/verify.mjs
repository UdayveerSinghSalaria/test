/* ============================================================
   POST /api/verify  (Netlify Function, path: /api/verify)
   Confirms the Razorpay payment/subscription signature
   server-side using the HMAC-SHA256 of
     payment:  order_id|payment_id
     subscription: subscription_id|payment_id
   ============================================================ */
import razorpayLib from '../../lib/razorpay.js';

const { hmacHex, safeEqual } = razorpayLib;

export const config = { path: '/api/verify' };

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

        console.log('[api/verify] verified', { orderId, subscriptionId, paymentId });
        return json(200, { ok: true, ref: orderId || subscriptionId });
    } catch (err) {
        console.error('[api/verify]', err);
        return json(500, { ok: false, error: 'Verification failed.' });
    }
}
