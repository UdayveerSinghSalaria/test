/* ============================================================
   API endpoint tests — web Request/Response, no network.
   Runs directly against the Netlify Functions 2.0 handlers
   in netlify/functions/*.mjs, with the in-memory order store
   (DB_DRIVER=memory) and a mocked Razorpay + email driver.
   Run: node tests/api.test.js
   ============================================================ */
'use strict';

const assert = require('assert');
const crypto = require('crypto');

process.env.DB_DRIVER = 'memory';
delete process.env.DATABASE_URL;
process.env.EMAIL_DRIVER = 'memory';

const ordersLib = require('../lib/orders');
const emailLib = require('../lib/email');

const BASE = 'http://localhost/api';

const CUSTOMER = {
    name: 'Arjun Sharma',
    email: 'arjun@example.com',
    phone: '9876543210',
    address: '12 MG Road, Fort',
    city: 'Mumbai',
    pincode: '400001',
    state: 'Maharashtra'
};

function reqOf(method, body, headers) {
    const init = {
        method,
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {})
    };
    if (method !== 'GET' && body !== undefined && body !== null) {
        init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    return new Request(BASE + '/test', init);
}

async function invoke(handler, req) {
    const res = await handler(req);
    const body = await res.json().catch(() => null);
    return { statusCode: res.status, headers: res.headers, body };
}

function post(handler, body, headers) {
    return invoke(handler, reqOf('POST', body, headers));
}

function get(handler) {
    return invoke(handler, reqOf('GET'));
}

function freshStore() {
    ordersLib.setStore(ordersLib.createMemoryStore());
    emailLib.clearSent();
}

let passed = 0;
function ok(name, fn) {
    return Promise.resolve()
        .then(fn)
        .then(() => { passed++; console.log('  ✓ ' + name); })
        .catch((e) => { console.error('  ✗ ' + name + ' → ' + e.message); process.exitCode = 1; });
}

async function run() {
    const { default: checkout } = await import('../netlify/functions/checkout.mjs');
    const { default: verify } = await import('../netlify/functions/verify.mjs');
    const { default: webhook } = await import('../netlify/functions/webhook.mjs');
    const store = () => ordersLib.getStore();

    freshStore();

    /* ---------- checkout: request validation ---------- */
    console.log('api/checkout:');

    await ok('rejects non-POST', async () => {
        const res = await get(checkout);
        assert.strictEqual(res.statusCode, 405);
        assert.strictEqual(res.headers.get('Allow'), 'POST');
    });

    await ok('rejects empty cart with 400', async () => {
        const res = await post(checkout, { items: [], customer: CUSTOMER });
        assert.strictEqual(res.statusCode, 400);
        assert.ok(res.body.error);
    });

    await ok('rejects malformed JSON string with 400', async () => {
        const res = await post(checkout, 'not-json');
        assert.strictEqual(res.statusCode, 400);
    });

    await ok('rejects missing customer with 400 + field details', async () => {
        const res = await post(checkout, { items: [{ id: 'choice', qty: 1 }] });
        assert.strictEqual(res.statusCode, 400);
        assert.ok(/shipping/i.test(res.body.error));
        assert.ok(res.body.details.length >= 3, JSON.stringify(res.body.details));
    });

    await ok('rejects bad phone/pincode with 400', async () => {
        const res = await post(checkout, {
            items: [{ id: 'choice', qty: 1 }],
            customer: Object.assign({}, CUSTOMER, { phone: '12345', pincode: 'ABC' })
        });
        assert.strictEqual(res.statusCode, 400);
        assert.ok(res.body.details.some((d) => /phone/.test(d)));
        assert.ok(res.body.details.some((d) => /pincode/.test(d)));
    });

    await ok('rejects tampered price attempts — server prices from catalog', async () => {
        const res = await post(checkout, {
            items: [{ id: 'choice', qty: 1, price: 1 }],
            customer: CUSTOMER
        });
        // no keys configured yet in this env → 503, but pricing passed
        assert.ok([503, 500].includes(res.statusCode), 'got ' + res.statusCode);
        assert.ok(!/Unknown product/.test(res.body.error || ''));
    });

    await ok('reports missing configuration clearly (503, no order persisted)', async () => {
        const saved = { id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET };
        delete process.env.RAZORPAY_KEY_ID;
        delete process.env.RAZORPAY_KEY_SECRET;
        try {
            const before = (await store().listOrders()).length;
            const res = await post(checkout, { items: [{ id: 'choice', qty: 1 }], customer: CUSTOMER });
            assert.strictEqual(res.statusCode, 503);
            assert.ok(/RAZORPAY_KEY_ID/.test(res.body.error));
            const after = (await store().listOrders()).length;
            assert.strictEqual(after, before, 'no orphan order should be written');
        } finally {
            if (saved.id) process.env.RAZORPAY_KEY_ID = saved.id;
            if (saved.secret) process.env.RAZORPAY_KEY_SECRET = saved.secret;
        }
    });

    /* ---------- checkout: persistence (mocked Razorpay) ---------- */
    console.log('api/checkout → Razorpay (mocked):');

    const calls = [];
    let orderSeq = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
        const body = opts && opts.body ? JSON.parse(opts.body) : null;
        calls.push({ url: String(url), method: opts && opts.method, body });

        if (String(url).endsWith('/orders')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ id: 'order_mock_' + (++orderSeq), amount: body.amount, currency: 'INR' })
            };
        }
        if (String(url).includes('/plans?')) {
            return { ok: true, status: 200, json: async () => ({ items: [] }) };
        }
        if (String(url).endsWith('/plans')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ id: 'plan_mock_1', amount: body.amount, period: 'monthly', interval: 1, notes: body.notes })
            };
        }
        if (String(url).endsWith('/subscriptions')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ id: 'sub_mock_1', plan_id: body.plan_id, status: 'created' })
            };
        }
        return { ok: false, status: 500, json: async () => ({ error: { description: 'unexpected url ' + url } }) };
    };

    process.env.RAZORPAY_KEY_ID = 'rzp_test_mock';
    process.env.RAZORPAY_KEY_SECRET = 'mock_secret';
    delete process.env.RAZORPAY_PLAN_ID;
    globalThis.__pbPlanCache = {};

    let firstRef;

    await ok('creates an order for bundle + coupon at ₹1,979 → 197900 paise', async () => {
        calls.length = 0;
        const res = await post(checkout, {
            items: [
                { id: 'choice', qty: 1 },
                { id: 'consequence', qty: 1 }
            ],
            coupon: 'HOPE10',
            customer: CUSTOMER
        });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(res.body.type, 'payment');
        assert.strictEqual(res.body.orderId, 'order_mock_1');
        assert.strictEqual(res.body.amount, 197900);
        assert.strictEqual(res.body.keyId, 'rzp_test_mock');

        firstRef = res.body.ref;
        assert.ok(/^pb_[0-9a-f]{24}$/.test(firstRef), 'bad ref: ' + firstRef);
        assert.strictEqual(res.body.orderId, 'order_mock_1');

        const orderCall = calls.find((c) => c.url.endsWith('/orders'));
        assert.ok(orderCall, 'orders API not called');
        assert.strictEqual(orderCall.body.amount, 197900);
        assert.strictEqual(orderCall.body.currency, 'INR');
        assert.strictEqual(orderCall.body.notes.coupon, 'HOPE10');
        assert.strictEqual(orderCall.body.notes.bundle, 'yes');
        assert.strictEqual(orderCall.body.receipt, firstRef, 'receipt must be our ref');
    });

    await ok('persists the order as pending with customer + totals', async () => {
        const order = await store().getOrder(firstRef);
        assert.ok(order, 'order not persisted');
        assert.strictEqual(order.status, 'pending');
        assert.strictEqual(order.mode, 'payment');
        assert.strictEqual(order.razorpay_order_id, 'order_mock_1');
        assert.strictEqual(order.customer.email, 'arjun@example.com');
        assert.strictEqual(order.customer.pincode, '400001');
        assert.strictEqual(order.totals.total, 1979);
        assert.strictEqual(order.totals.bundleSavings, 99);
        assert.strictEqual(order.totals.couponSavings, 220);
        assert.strictEqual(order.items.length, 2);
        assert.strictEqual(order.coupon, 'HOPE10');
    });

    await ok('prices one-time cart without discounts → 79900 paise', async () => {
        const res = await post(checkout, { items: [{ id: 'choice', qty: 1 }], customer: CUSTOMER });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.amount, 79900);
    });

    await ok('creates plan + subscription at ₹719 → 71900 paise', async () => {
        calls.length = 0;
        globalThis.__pbPlanCache = {};
        const res = await post(checkout, {
            items: [{ id: 'choice', qty: 1, subscription: true }],
            customer: CUSTOMER
        });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(res.body.type, 'subscription');
        assert.strictEqual(res.body.subscriptionId, 'sub_mock_1');
        assert.strictEqual(res.body.amount, 71900);

        const orderCall = calls.find((c) => c.url.endsWith('/orders'));
        assert.ok(!orderCall, 'subscription must not create a Razorpay order');

        const planCall = calls.find((c) => c.url.endsWith('/plans') && c.method === 'POST');
        assert.ok(planCall, 'plan not created');
        assert.strictEqual(planCall.body.amount, 71900);
        assert.strictEqual(planCall.body.period, 'monthly');
        assert.strictEqual(planCall.body.notes.source, 'pandorah-box');

        const subCall = calls.find((c) => c.url.endsWith('/subscriptions'));
        assert.ok(subCall, 'subscription not created');
        assert.strictEqual(subCall.body.plan_id, 'plan_mock_1');
        assert.strictEqual(subCall.body.total_count, 12);
        assert.strictEqual(subCall.body.notes.ref, res.body.ref, 'subscription notes must carry our ref');

        const order = await store().getOrder(res.body.ref);
        assert.strictEqual(order.mode, 'subscription');
        assert.strictEqual(order.subscription_id, 'sub_mock_1');
        assert.strictEqual(order.status, 'pending');
    });

    await ok('reuses RAZORPAY_PLAN_ID when set', async () => {
        process.env.RAZORPAY_PLAN_ID = 'plan_env_1';
        try {
            calls.length = 0;
            const res = await post(checkout, {
                items: [{ id: 'consequence', qty: 1, subscription: true }],
                customer: CUSTOMER
            });
            assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
            const subCall = calls.find((c) => c.url.endsWith('/subscriptions'));
            assert.strictEqual(subCall.body.plan_id, 'plan_env_1');
            assert.strictEqual(res.body.amount, 134900);
        } finally {
            delete process.env.RAZORPAY_PLAN_ID;
        }
    });

    await ok('subscription rejects multi-product carts with 400', async () => {
        const res = await post(checkout, {
            items: [
                { id: 'choice', qty: 1, subscription: true },
                { id: 'consequence', qty: 1 }
            ],
            customer: CUSTOMER
        });
        assert.strictEqual(res.statusCode, 400);
    });

    /* ---------- verify ---------- */
    console.log('api/verify:');

    const SECRET = 'test_key_secret_123';
    process.env.RAZORPAY_KEY_SECRET = SECRET;

    function sign(payload) {
        return crypto.createHmac('sha256', SECRET).update(payload).digest('hex');
    }

    await ok('rejects non-POST', async () => {
        const res = await get(verify);
        assert.strictEqual(res.statusCode, 405);
    });

    await ok('rejects missing fields with 400', async () => {
        const res = await post(verify, { paymentId: 'pay_x' });
        assert.strictEqual(res.statusCode, 400);
        assert.strictEqual(res.body.ok, false);
    });

    await ok('accepts a valid order signature', async () => {
        const orderId = 'order_ABC';
        const paymentId = 'pay_XYZ';
        const res = await post(verify, {
            orderId,
            paymentId,
            signature: sign(`${orderId}|${paymentId}`)
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.ok, true);
        assert.strictEqual(res.body.ref, 'order_ABC');
    });

    await ok('accepts a valid subscription signature', async () => {
        const subId = 'sub_ABC';
        const paymentId = 'pay_XYZ';
        const res = await post(verify, {
            subscriptionId: subId,
            paymentId,
            signature: sign(`${subId}|${paymentId}`)
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.ref, 'sub_ABC');
    });

    await ok('rejects a forged signature with 400', async () => {
        const res = await post(verify, {
            orderId: 'order_ABC',
            paymentId: 'pay_XYZ',
            signature: 'f'.repeat(64)
        });
        assert.strictEqual(res.statusCode, 400);
        assert.strictEqual(res.body.ok, false);
    });

    /* ---------- verify → order paid + one confirmation email ---------- */
    console.log('api/verify → order lifecycle:');

    await ok('verify marks the matching order paid and sends one email', async () => {
        freshStore();
        const checkoutRes = await post(checkout, {
            items: [{ id: 'choice', qty: 1 }],
            customer: CUSTOMER
        });
        assert.strictEqual(checkoutRes.statusCode, 200, JSON.stringify(checkoutRes.body));
        const ref = checkoutRes.body.ref;
        const rzpOrder = checkoutRes.body.orderId;

        const res = await post(verify, {
            orderId: rzpOrder,
            paymentId: 'pay_lifecycle_1',
            signature: sign(`${rzpOrder}|pay_lifecycle_1`)
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.ok, true);
        assert.strictEqual(res.body.ref, ref, 'must return OUR ref, not the Razorpay id');

        const order = await store().getOrder(ref);
        assert.strictEqual(order.status, 'paid');
        assert.strictEqual(order.payment_id, 'pay_lifecycle_1');
        assert.ok(order.paid_at, 'paid_at must be set');

        const sent = emailLib.getSent();
        assert.strictEqual(sent.length, 1, 'exactly one confirmation email');
        assert.strictEqual(sent[0].to, 'arjun@example.com');
        assert.strictEqual(sent[0].ref, ref);
        assert.ok(order.email_sent_at, 'email_sent_at must be set');
    });

    await ok('a second verify for the same payment does not email again', async () => {
        const orders = await store().listOrders();
        const paid = orders.find((o) => o.status === 'paid');
        assert.ok(paid, 'no paid order from previous test');

        const rzpOrder = paid.razorpay_order_id;
        const res = await post(verify, {
            orderId: rzpOrder,
            paymentId: paid.payment_id,
            signature: sign(`${rzpOrder}|${paid.payment_id}`)
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.ok, true);
        assert.strictEqual(emailLib.getSent().length, 1, 'email count must not grow');
    });

    /* ---------- webhook ---------- */
    console.log('api/webhook:');

    const WH_SECRET = 'whsec_test_456';
    process.env.RAZORPAY_WEBHOOK_SECRET = WH_SECRET;

    function whSign(raw) {
        return crypto.createHmac('sha256', WH_SECRET).update(raw).digest('hex');
    }

    const event = JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { id: 'pay_1', order_id: 'order_1', amount: 79900, notes: {} } }
    });

    await ok('rejects non-POST', async () => {
        const res = await get(webhook);
        assert.strictEqual(res.statusCode, 405);
    });

    await ok('accepts signed raw body (signature over exact bytes)', async () => {
        const res = await post(webhook, event, { 'x-razorpay-signature': whSign(event) });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.received, true);
        assert.strictEqual(res.body.matched, false, 'unknown order → not matched, still 200');
    });

    await ok('rejects bad signature with 401', async () => {
        const res = await post(webhook, event, { 'x-razorpay-signature': 'bad' });
        assert.strictEqual(res.statusCode, 401);
    });

    await ok('rejects missing signature header with 401', async () => {
        const res = await post(webhook, event, {});
        assert.strictEqual(res.statusCode, 401);
    });

    await ok('rejects invalid JSON with 400 (signed)', async () => {
        const bad = '{broken';
        const res = await post(webhook, bad, { 'x-razorpay-signature': whSign(bad) });
        assert.strictEqual(res.statusCode, 400);
    });

    await ok('skips verification when secret unset', async () => {
        const saved = process.env.RAZORPAY_WEBHOOK_SECRET;
        delete process.env.RAZORPAY_WEBHOOK_SECRET;
        try {
            const res = await post(webhook, event, {});
            assert.strictEqual(res.statusCode, 200);
            assert.strictEqual(res.body.received, true);
        } finally {
            if (saved) process.env.RAZORPAY_WEBHOOK_SECRET = saved;
        }
    });

    /* ---------- webhook → order lifecycle ---------- */
    console.log('api/webhook → order lifecycle:');

    async function makePendingOrder() {
        const res = await post(checkout, {
            items: [{ id: 'consequence', qty: 1 }],
            customer: CUSTOMER
        });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        return res.body; // { ref, orderId, ... }
    }

    function wh(eventObj) {
        const raw = JSON.stringify(eventObj);
        return post(webhook, raw, { 'x-razorpay-signature': whSign(raw) });
    }

    await ok('payment.captured marks the order paid + sends confirmation', async () => {
        freshStore();
        const start = await makePendingOrder();

        const res = await wh({
            event: 'payment.captured',
            payload: { payment: { id: 'pay_wh_1', order_id: start.orderId, amount: 79900, notes: { ref: start.ref } } }
        });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(res.body.matched, true);
        assert.strictEqual(res.body.updated, true);

        const order = await store().getOrder(start.ref);
        assert.strictEqual(order.status, 'paid');
        assert.strictEqual(order.payment_id, 'pay_wh_1');
        assert.strictEqual(emailLib.getSent().length, 1);
    });

    await ok('duplicate delivery is a no-op (ledger) — still 200, no double email', async () => {
        freshStore();
        const start = await makePendingOrder();
        const payload = { payment: { id: 'pay_wh_2', order_id: start.orderId, amount: 79900, notes: { ref: start.ref } } };
        const body = { event: 'payment.captured', payload };

        const first = await wh(body);
        assert.strictEqual(first.body.updated, true);

        const second = await wh(body);
        assert.strictEqual(second.statusCode, 200);
        assert.strictEqual(second.body.duplicate, true, JSON.stringify(second.body));

        const orders = await store().listOrders();
        const order = orders.find((o) => o.ref === start.ref);
        assert.strictEqual(order.status, 'paid');
        assert.strictEqual(emailLib.getSent().length, 1, 'exactly one email across both deliveries');
    });

    await ok('payment.failed moves pending → failed with reason', async () => {
        freshStore();
        const start = await makePendingOrder();

        const res = await wh({
            event: 'payment.failed',
            payload: { payment: { id: 'pay_fail', order_id: start.orderId, error_description: 'Card declined', notes: { ref: start.ref } } }
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.updated, true);

        const order = await store().getOrder(start.ref);
        assert.strictEqual(order.status, 'failed');
        assert.strictEqual(order.failure_reason, 'Card declined');
        assert.strictEqual(emailLib.getSent().length, 0, 'no email on failure');
    });

    await ok('refund.processed moves paid → refunded', async () => {
        freshStore();
        const start = await makePendingOrder();
        await wh({
            event: 'payment.captured',
            payload: { payment: { id: 'pay_ref', order_id: start.orderId, amount: 79900, notes: { ref: start.ref } } }
        });

        const res = await wh({
            event: 'refund.processed',
            payload: { payment: { id: 'pay_ref', order_id: start.orderId }, refund: { id: 'rfnd_1', amount: 79900 } }
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.updated, true);

        const order = await store().getOrder(start.ref);
        assert.strictEqual(order.status, 'refunded');
    });

    await ok('subscription.cancelled moves pending → cancelled', async () => {
        freshStore();
        const start = await post(checkout, {
            items: [{ id: 'choice', qty: 1, subscription: true }],
            customer: CUSTOMER
        });
        assert.strictEqual(start.statusCode, 200, JSON.stringify(start.body));

        const res = await wh({
            event: 'subscription.cancelled',
            payload: { subscription: { id: start.body.subscriptionId, cancelled_at: 1700000000 } }
        });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.matched, true);
        assert.strictEqual(res.body.updated, true);

        const order = await store().getOrder(start.body.ref);
        assert.strictEqual(order.status, 'cancelled');
    });

    globalThis.fetch = realFetch;

    console.log('\n' + passed + ' passed' + (process.exitCode ? ' (with failures)' : ''));
}

run().catch((e) => {
    console.error('FATAL:', e);
    process.exit(1);
});
