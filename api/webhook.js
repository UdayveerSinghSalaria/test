/* ============================================================
   POST /api/webhook
   Razorpay webhook receiver. Verifies the HMAC-SHA256
   signature over the RAW request body with
   RAZORPAY_WEBHOOK_SECRET, then logs the order/subscription
   events (Razorpay Dashboard remains the source of truth).

   Configure in Razorpay Dashboard → Settings → Webhooks:
     URL:    https://<your-domain>/api/webhook
     Events: payment.captured, subscription.charged,
             subscription.cancelled, refund.processed
   ============================================================ */
'use strict';

const { hmacHex, safeEqual } = require('../lib/razorpay.js');

/* Razorpay signs the exact raw bytes. Vercel may have already
   parsed the JSON body, so: prefer the stream, fall back to a
   compact re-serialization of the parsed object. */
function getRawBody(req) {
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
    if (typeof req.body === 'string' && req.body.length) {
        return Promise.resolve(Buffer.from(req.body, 'utf8'));
    }

    const chunks = [];
    let gotData = false;

    return new Promise((resolve) => {
        const done = () => {
            if (gotData) return resolve(Buffer.concat(chunks));
            if (req.body && typeof req.body === 'object') {
                // Body already parsed by the platform — best-effort re-serialization
                return resolve(Buffer.from(JSON.stringify(req.body), 'utf8'));
            }
            resolve(Buffer.alloc(0));
        };

        if (typeof req.on !== 'function') return done();

        req.on('data', (chunk) => { gotData = true; chunks.push(chunk); });
        req.on('end', done);
        req.on('error', done);
        req.on('close', done);
        setTimeout(done, 1500); // safety net if the stream never emits
    });
}

function summarize(event, payload) {
    const p = payload || {};
    switch (event) {
        case 'payment.captured':
            return {
                payment_id: p.payment && p.payment.id,
                order_id: p.payment && p.payment.order_id,
                amount: p.payment && p.payment.amount,
                method: p.payment && p.payment.method,
                notes: p.payment && p.payment.notes
            };
        case 'subscription.charged':
            return {
                subscription_id: p.subscription && p.subscription.id,
                payment_id: p.payment && p.payment.id,
                amount: p.payment && p.payment.amount,
                current_cycle: p.subscription && p.subscription.current_cycle
            };
        case 'subscription.cancelled':
            return {
                subscription_id: p.subscription && p.subscription.id,
                cancelled_at: p.subscription && p.subscription.cancelled_at
            };
        default:
            return {};
    }
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        const raw = await getRawBody(req);
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

        if (secret) {
            const signature = req.headers['x-razorpay-signature'];
            const expected = hmacHex(secret, raw);
            if (!safeEqual(expected, signature)) {
                console.error('[api/webhook] signature verification failed');
                return res.status(401).json({ error: 'Invalid signature' });
            }
        } else {
            console.warn('[api/webhook] RAZORPAY_WEBHOOK_SECRET not set — skipping verification');
        }

        let event;
        try {
            event = JSON.parse(raw.toString('utf8'));
        } catch (e) {
            return res.status(400).json({ error: 'Invalid JSON payload' });
        }

        const name = event.event || 'unknown';
        console.log(`[api/webhook] ${name}`, JSON.stringify(summarize(name, event.payload)));

        /* Hook point for future work: order emails, CRM, inventory… */
        switch (name) {
            case 'payment.captured':
            case 'payment.failed':
            case 'subscription.charged':
            case 'subscription.cancelled':
            case 'refund.processed':
            default:
                break;
        }

        // Always acknowledge — Razorpay retries non-2xx responses.
        return res.status(200).json({ received: true });
    } catch (err) {
        console.error('[api/webhook]', err);
        return res.status(500).json({ error: 'Webhook handler failed' });
    }
};
