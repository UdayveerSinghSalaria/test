/* ============================================================
   API endpoint tests — web Request/Response, no network.
   Runs directly against the Netlify Functions 2.0 handlers
   in netlify/functions/*.mjs.
   Run: node tests/api.test.js
   ============================================================ */
'use strict';

const assert = require('assert');
const crypto = require('crypto');

const BASE = 'http://localhost/api';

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

    /* ---------- checkout ---------- */
    console.log('api/checkout:');

    await ok('rejects non-POST', async () => {
        const res = await get(checkout);
        assert.strictEqual(res.statusCode, 405);
        assert.strictEqual(res.headers.get('Allow'), 'POST');
    });

    await ok('rejects empty cart with 400', async () => {
        const res = await post(checkout, { items: [] });
        assert.strictEqual(res.statusCode, 400);
        assert.ok(res.body.error);
    });

    await ok('rejects malformed JSON string with 400', async () => {
        const res = await post(checkout, 'not-json');
        assert.strictEqual(res.statusCode, 400);
    });

    await ok('rejects tampered price attempts — server prices from catalog', async () => {
        // client lies about price field; server only reads id + qty
        const res = await post(checkout, { items: [{ id: 'choice', qty: 1, price: 1 }] });
        // no keys configured in test env → 503, but it passed pricing validation
        assert.ok([503, 500].includes(res.statusCode), 'got ' + res.statusCode);
        assert.ok(!/Unknown product/.test(res.body.error || ''));
    });

    await ok('reports missing configuration clearly', async () => {
        const saved = { id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET };
        delete process.env.RAZORPAY_KEY_ID;
        delete process.env.RAZORPAY_KEY_SECRET;
        try {
            const res = await post(checkout, { items: [{ id: 'choice', qty: 1 }] });
            assert.strictEqual(res.statusCode, 503);
            assert.ok(/RAZORPAY_KEY_ID/.test(res.body.error));
        } finally {
            if (saved.id) process.env.RAZORPAY_KEY_ID = saved.id;
            if (saved.secret) process.env.RAZORPAY_KEY_SECRET = saved.secret;
        }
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
        assert.deepStrictEqual(res.body, { received: true });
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
            assert.deepStrictEqual(res.body, { received: true });
        } finally {
            if (saved) process.env.RAZORPAY_WEBHOOK_SECRET = saved;
        }
    });

    /* ---------- checkout success path (mocked Razorpay) ---------- */
    console.log('api/checkout → Razorpay (mocked):');

    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
        const body = opts && opts.body ? JSON.parse(opts.body) : null;
        calls.push({ url: String(url), method: opts && opts.method, body });

        if (String(url).endsWith('/orders')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ id: 'order_mock_1', amount: body.amount, currency: 'INR' })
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

    await ok('creates an order for bundle + coupon at ₹1,979 → 197900 paise', async () => {
        calls.length = 0;
        const res = await post(checkout, {
            items: [
                { id: 'choice', qty: 1 },
                { id: 'consequence', qty: 1 }
            ],
            coupon: 'HOPE10'
        });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(res.body.type, 'payment');
        assert.strictEqual(res.body.orderId, 'order_mock_1');
        assert.strictEqual(res.body.amount, 197900);
        assert.strictEqual(res.body.keyId, 'rzp_test_mock');

        const orderCall = calls.find((c) => c.url.endsWith('/orders'));
        assert.ok(orderCall, 'orders API not called');
        assert.strictEqual(orderCall.body.amount, 197900);
        assert.strictEqual(orderCall.body.currency, 'INR');
        assert.strictEqual(orderCall.body.notes.coupon, 'HOPE10');
        assert.strictEqual(orderCall.body.notes.bundle, 'yes');
    });

    await ok('prices one-time cart without discounts → 79900 paise', async () => {
        const res = await post(checkout, { items: [{ id: 'choice', qty: 1 }] });
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(res.body.amount, 79900);
    });

    await ok('creates plan + subscription at ₹719 → 71900 paise', async () => {
        calls.length = 0;
        globalThis.__pbPlanCache = {};
        const res = await post(checkout, {
            items: [{ id: 'choice', qty: 1, subscription: true }]
        });
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(res.body.type, 'subscription');
        assert.strictEqual(res.body.subscriptionId, 'sub_mock_1');
        assert.strictEqual(res.body.amount, 71900);

        const planCall = calls.find((c) => c.url.endsWith('/plans') && c.method === 'POST');
        assert.ok(planCall, 'plan not created');
        assert.strictEqual(planCall.body.amount, 71900);
        assert.strictEqual(planCall.body.period, 'monthly');
        assert.strictEqual(planCall.body.notes.source, 'pandorah-box');

        const subCall = calls.find((c) => c.url.endsWith('/subscriptions'));
        assert.ok(subCall, 'subscription not created');
        assert.strictEqual(subCall.body.plan_id, 'plan_mock_1');
        assert.strictEqual(subCall.body.total_count, 12);
    });

    await ok('reuses RAZORPAY_PLAN_ID when set', async () => {
        process.env.RAZORPAY_PLAN_ID = 'plan_env_1';
        try {
            calls.length = 0;
            const res = await post(checkout, {
                items: [{ id: 'consequence', qty: 1, subscription: true }]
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
            ]
        });
        assert.strictEqual(res.statusCode, 400);
    });

    globalThis.fetch = realFetch;

    console.log('\n' + passed + ' passed' + (process.exitCode ? ' (with failures)' : ''));
}

run().catch((e) => {
    console.error('FATAL:', e);
    process.exit(1);
});
