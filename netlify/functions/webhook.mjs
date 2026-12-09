/* ============================================================
   POST /api/webhook  (Netlify Function, path: /api/webhook)
   Razorpay webhook receiver. Verifies the HMAC-SHA256
   signature over the RAW request bytes (req.arrayBuffer())
   with RAZORPAY_WEBHOOK_SECRET, then logs the
   order/subscription events (Razorpay Dashboard remains the
   source of truth).

   Configure in Razorpay Dashboard → Settings → Webhooks:
     URL:    https://<your-domain>/api/webhook
     Events: payment.captured, subscription.charged,
             subscription.cancelled, refund.processed
   ============================================================ */
import razorpayLib from '../../lib/razorpay.js';

const { hmacHex, safeEqual } = razorpayLib;

export const config = { path: '/api/webhook' };

function json(status, payload) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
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

export default async function handler(req) {
    if (req.method !== 'POST') {
        return json(405, { error: 'Method not allowed.' });
    }

    try {
        const raw = Buffer.from(await req.arrayBuffer());
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

        if (secret) {
            const signature = req.headers.get('x-razorpay-signature');
            const expected = hmacHex(secret, raw);
            if (!safeEqual(expected, signature)) {
                console.error('[api/webhook] signature verification failed');
                return json(401, { error: 'Invalid signature' });
            }
        } else {
            console.warn('[api/webhook] RAZORPAY_WEBHOOK_SECRET not set — skipping verification');
        }

        let event;
        try {
            event = JSON.parse(raw.toString('utf8'));
        } catch (e) {
            return json(400, { error: 'Invalid JSON payload' });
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
        return json(200, { received: true });
    } catch (err) {
        console.error('[api/webhook]', err);
        return json(500, { error: 'Webhook handler failed' });
    }
}
