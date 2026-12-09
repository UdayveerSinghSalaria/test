/* ============================================================
   RAZORPAY REST HELPER (server-side only)
   Used by the Vercel functions in /api.
   ============================================================ */
'use strict';

const BASE_URL = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1';

function authHeader() {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
        const err = new Error('Payments are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.');
        err.code = 'not_configured';
        throw err;
    }
    return 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
}

/**
 * razorpay('POST', '/orders', {...}) → parsed JSON
 * Throws with .status and .description on non-2xx.
 */
async function razorpay(method, path, payload) {
    const res = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: {
            Authorization: authHeader(),
            'Content-Type': 'application/json'
        },
        body: payload !== undefined ? JSON.stringify(payload) : undefined
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const description =
            (data.error && data.error.description) || `Razorpay request failed (${res.status})`;
        const err = new Error(description);
        err.status = res.status;
        err.detail = data;
        throw err;
    }
    return data;
}

/* ------------------------------------------------------------
   Subscribe & Save plan resolution.
   Order of preference:
     1. RAZORPAY_PLAN_ID env var (set once in the dashboard)
     2. plan cached on this server instance (globalThis)
     3. search existing plans by notes → reuse (survives deploys)
     4. create a new monthly plan
   ------------------------------------------------------------ */
async function getPlanId(line, subscriptionConfig) {
    if (process.env.RAZORPAY_PLAN_ID) return process.env.RAZORPAY_PLAN_ID;

    const cacheKey = `pb_plan_${line.id}`;
    const cache = globalThis.__pbPlanCache || (globalThis.__pbPlanCache = {});
    if (cache[cacheKey]) return cache[cacheKey];

    const amountPaise = Math.round(line.lineTotal * 100);
    const matchNotes = { product: line.id, source: 'pandorah-box' };

    // Search existing plans (most recent first)
    const existing = await razorpay('GET', '/plans?count=100&sort_by=created_at&sort_desc=1');
    const found = (existing.items || []).find((plan) => {
        const notes = plan.notes || {};
        return (
            notes.product === line.id &&
            notes.source === 'pandorah-box' &&
            plan.amount === amountPaise &&
            plan.period === 'monthly' &&
            plan.interval === (subscriptionConfig.intervalCount || 1)
        );
    });

    if (found) {
        cache[cacheKey] = found.id;
        return found.id;
    }

    const plan = await razorpay('POST', '/plans', {
        period: 'monthly',
        interval: subscriptionConfig.intervalCount || 1,
        amount: amountPaise,
        currency: 'INR',
        notes: matchNotes
    });

    cache[cacheKey] = plan.id;
    return plan.id;
}

function hmacHex(secret, payload) {
    const crypto = require('crypto');
    return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqual(a, b) {
    const crypto = require('crypto');
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = { razorpay, getPlanId, hmacHex, safeEqual };
