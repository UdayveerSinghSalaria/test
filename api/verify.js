/* ============================================================
   POST /api/verify
   Confirms the Razorpay payment/subscription signature
   server-side using the HMAC-SHA256 of
     payment:  order_id|payment_id
     subscription: subscription_id|payment_id
   ============================================================ */
'use strict';

const { hmacHex, safeEqual } = require('../lib/razorpay.js');

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        let body = req.body;
        if (typeof body === 'string') {
            try { body = JSON.parse(body); }
            catch (e) { return res.status(400).json({ ok: false, error: 'Invalid request body.' }); }
        }
        body = body || {};

        const { paymentId, signature, orderId, subscriptionId } = body;

        if (!paymentId || !signature || (!orderId && !subscriptionId)) {
            return res.status(400).json({ ok: false, error: 'Missing payment verification data.' });
        }

        const secret = process.env.RAZORPAY_KEY_SECRET;
        if (!secret) {
            return res.status(503).json({ ok: false, error: 'Payments are not configured.' });
        }

        const payload = `${orderId || subscriptionId}|${paymentId}`;
        const expected = hmacHex(secret, payload);

        if (!safeEqual(expected, signature)) {
            console.error('[api/verify] signature mismatch', { orderId, subscriptionId, paymentId });
            return res.status(400).json({ ok: false, error: 'Signature mismatch.' });
        }

        console.log('[api/verify] verified', { orderId, subscriptionId, paymentId });
        return res.status(200).json({ ok: true, ref: orderId || subscriptionId });
    } catch (err) {
        console.error('[api/verify]', err);
        return res.status(500).json({ ok: false, error: 'Verification failed.' });
    }
};
