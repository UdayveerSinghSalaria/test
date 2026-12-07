/* ============================================================
   POST /api/checkout
   Re-prices the cart server-side (never trusts the client),
   then creates either:
     - a Razorpay Order        (one-time payment), or
     - a Razorpay Subscription (Subscribe & Save)
   ============================================================ */
'use strict';

const pricing = require('../js/pricing.js');
const catalog = require('../js/catalog.js');
const { razorpay, getPlanId } = require('../lib/razorpay.js');

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        let body = req.body;
        if (typeof body === 'string') {
            try { body = JSON.parse(body); }
            catch (e) { return res.status(400).json({ error: 'Invalid request body.' }); }
        }
        body = body || {};

        const result = pricing.priceCart(body.items, {
            coupon: body.coupon,
            catalog
        });

        if (!result.valid) {
            return res.status(400).json({ error: result.error });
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

            return res.status(200).json({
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

        return res.status(200).json({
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
            return res.status(503).json({ error: err.message });
        }
        return res.status(500).json({ error: err.message || 'Unable to start checkout.' });
    }
};
