/* ============================================================
   POST /api/webhook  (Netlify Function, path: /api/webhook)
   Razorpay webhook receiver — SOURCE OF TRUTH for order state.

   1. Verifies HMAC-SHA256 over the RAW request bytes
      (req.arrayBuffer()) with RAZORPAY_WEBHOOK_SECRET.
   2. Deduplicates via the webhook_events ledger (event retries
      and double-deliveries are no-ops).
   3. Moves the order through lib/order-state.js with a
      compare-and-set — whoever wins the transition to `paid`
      sends the confirmation email (exactly once).

   Configure in Razorpay Dashboard → Settings → Webhooks:
      URL:    https://<your-domain>/api/webhook
      Events: payment.captured, payment.failed,
              subscription.charged, subscription.cancelled,
              refund.processed
   ============================================================ */
import razorpayLib from '../../lib/razorpay.js';
import ordersLib from '../../lib/orders.js';
import emailLib from '../../lib/email.js';

const { hmacHex, safeEqual } = razorpayLib;
const { getStore, STATUS } = ordersLib;
const { sendOrderEmail } = emailLib;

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
        case 'payment.failed':
            return {
                payment_id: p.payment && p.payment.id,
                order_id: p.payment && p.payment.order_id,
                amount: p.payment && p.payment.amount,
                method: p.payment && p.payment.method,
                error: p.payment && p.payment.error_description,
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
        case 'refund.processed':
            return {
                payment_id: p.payment && p.payment.id,
                refund_id: p.refund && p.refund.id,
                amount: p.refund && p.refund.amount
            };
        default:
            return {};
    }
}

/* Stable id for the dedupe ledger: one entity can legitimately
   produce payment.captured twice in pathological retries — the
   event id / entity id keeps each delivery unique-once. */
function eventKey(name, payload) {
    const p = payload || {};
    const entity =
        (p.payment && p.payment.id) ||
        (p.subscription && p.subscription.id) ||
        (p.refund && p.refund.id) ||
        (p.payment && p.payment.order_id) ||
        'unknown';
    return name + ':' + entity;
}

async function findByRazorpayEvent(store, name, payload) {
    const p = payload || {};
    if (p.payment && p.payment.order_id) {
        const byOrder = await store.findByRazorpayOrder(p.payment.order_id);
        if (byOrder) return byOrder;
    }
    if (p.subscription && p.subscription.id) {
        const all = await store.listOrders(1000);
        const bySub = all.find((o) => o.subscription_id === p.subscription.id);
        if (bySub) return bySub;
    }
    if (p.payment && p.payment.notes && p.payment.notes.ref) {
        const byRef = await store.getOrder(p.payment.notes.ref);
        if (byRef) return byRef;
    }
    if (p.payment && p.payment.id) {
        return store.findByPayment(p.payment.id);
    }
    return null;
}

async function sendOnce(store, order, kind) {
    if (order.email_sent_at) return;
    try {
        const res = await sendOrderEmail(kind, order);
        if (res.sent) await store.markEmailSent(order.ref);
        else console.warn('[api/webhook] email skipped:', res.skipped);
    } catch (e) {
        /* email failure never fails the webhook — Razorpay retries
           would otherwise loop; the admin can resend in Phase 2 */
        console.error('[api/webhook] email failed', e.message);
    }
}

async function processEvent(store, name, payload) {
    const order = await findByRazorpayEvent(store, name, payload);
    const p = payload || {};

    if (!order) {
        console.warn(`[api/webhook] ${name}: no matching order`);
        return { matched: false };
    }

    switch (name) {
        case 'payment.captured':
        case 'subscription.charged': {
            if (order.status === STATUS.PAID) return { matched: true, updated: false };
            const won = await store.transition(order.ref, STATUS.PAID, {
                payment_id: (p.payment && p.payment.id) || null
            });
            if (won) await sendOnce(store, won, 'confirmation');
            return { matched: true, updated: !!won };
        }
        case 'payment.failed': {
            if (order.status !== STATUS.PENDING) return { matched: true, updated: false };
            const won = await store.transition(order.ref, STATUS.FAILED, {
                failure_reason: (p.payment && p.payment.error_description) || 'payment failed'
            });
            return { matched: true, updated: !!won };
        }
        case 'subscription.cancelled': {
            if (order.status !== STATUS.PENDING && order.status !== STATUS.PAID) {
                return { matched: true, updated: false };
            }
            if (order.status === STATUS.PAID) return { matched: true, updated: false };
            const won = await store.transition(order.ref, STATUS.CANCELLED, {});
            return { matched: true, updated: !!won };
        }
        case 'refund.processed': {
            const won = await store.transition(order.ref, STATUS.REFUNDED, {});
            return { matched: true, updated: !!won };
        }
        default:
            return { matched: true, updated: false };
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

        let store = null;
        try {
            store = getStore();
        } catch (e) {
            /* Config problem — retries won't fix it, acknowledge to
               stop Razorpay's retry storm; orders land in `pending`. */
            console.warn('[api/webhook] DB not configured — event logged only:', name);
            return json(200, { received: true, stored: false });
        }

        /* Idempotency ledger — first delivery processes, repeats no-op */
        const key = eventKey(name, event.payload);
        const first = await store.recordEvent(key, name, event.payload);
        if (!first) {
            console.log(`[api/webhook] duplicate ignored: ${key}`);
            return json(200, { received: true, duplicate: true });
        }

        const outcome = await processEvent(store, name, event.payload);
        return json(200, {
            received: true,
            matched: outcome.matched,
            updated: outcome.updated
        });
    } catch (err) {
        /* Transient DB failure → 500 so Razorpay retries */
        console.error('[api/webhook]', err);
        return json(500, { error: 'Webhook handler failed' });
    }
}
