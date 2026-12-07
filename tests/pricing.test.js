/* Pricing logic smoke test — run: node tests/pricing.test.js */
'use strict';
const assert = require('assert');
const pricing = require('../js/pricing.js');
const catalog = require('../js/catalog.js');
const { priceCart, formatINR } = pricing;

let passed = 0;
function ok(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.error('  ✗ ' + name + ' → ' + e.message); process.exitCode = 1; }
}

console.log('Pricing tests:');

ok('empty cart is invalid', () => {
    assert.strictEqual(priceCart([], {}).valid, false);
});

ok('unknown product rejected', () => {
    assert.strictEqual(priceCart([{ id: 'nope', qty: 1 }], {}).valid, false);
});

ok('qty 0 and qty 11 rejected', () => {
    assert.strictEqual(priceCart([{ id: 'choice', qty: 0 }], {}).valid, false);
    assert.strictEqual(priceCart([{ id: 'choice', qty: 11 }], {}).valid, false);
});

ok('single choice = 799, no discounts', () => {
    const r = priceCart([{ id: 'choice', qty: 1 }], {});
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.mode, 'payment');
    assert.strictEqual(r.total, 799);
    assert.strictEqual(r.bundleSavings, 0);
});

ok('qty pricing: 2× consequence = 2998', () => {
    const r = priceCart([{ id: 'consequence', qty: 2 }], {});
    assert.strictEqual(r.total, 2998);
});

ok('both products → bundle price 2199 (save 99)', () => {
    const r = priceCart([
        { id: 'choice', qty: 1 },
        { id: 'consequence', qty: 1 }
    ], {});
    assert.strictEqual(r.subtotal, 2298);
    assert.strictEqual(r.bundleSavings, 99);
    assert.strictEqual(r.total, 2199);
});

ok('bundle applies per pair (2+2 = 2×2199)', () => {
    const r = priceCart([
        { id: 'choice', qty: 2 },
        { id: 'consequence', qty: 2 }
    ], {});
    assert.strictEqual(r.total, 2199 * 2);
});

ok('bundle uses min qty (2 choice + 1 conseq)', () => {
    const r = priceCart([
        { id: 'choice', qty: 2 },
        { id: 'consequence', qty: 1 }
    ], {});
    // 1 pair at bundle rate + 1 extra choice
    assert.strictEqual(r.total, 2199 + 799);
});

ok('coupon HOPE10 → 10% off (799 → 719)', () => {
    const r = priceCart([{ id: 'choice', qty: 1 }], { coupon: 'hope10' });
    assert.strictEqual(r.couponApplied, true);
    assert.strictEqual(r.couponCode, 'HOPE10');
    assert.strictEqual(r.couponSavings, 80);      // round(799*0.1)=80
    assert.strictEqual(r.total, 719);
});

ok('coupon applies AFTER bundle discount', () => {
    const r = priceCart([
        { id: 'choice', qty: 1 },
        { id: 'consequence', qty: 1 }
    ], { coupon: 'HOPE10' });
    assert.strictEqual(r.bundleSavings, 99);
    assert.strictEqual(r.couponSavings, 220);     // round(2199*0.1)=220
    assert.strictEqual(r.total, 1979);
});

ok('invalid coupon is not fatal', () => {
    const r = priceCart([{ id: 'choice', qty: 1 }], { coupon: 'WRONG' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.total, 799);
    assert.strictEqual(r.couponApplied, false);
    assert.ok(r.couponError);
});

ok('subscription: 10% off one-time price', () => {
    const r = priceCart([{ id: 'choice', qty: 1, subscription: true }], {});
    assert.strictEqual(r.mode, 'subscription');
    assert.strictEqual(r.total, 719);             // round(799*0.9)
    assert.strictEqual(r.subscriptionSavings, 80);
    const r2 = priceCart([{ id: 'consequence', qty: 1, subscription: true }], {});
    assert.strictEqual(r2.total, 1349);           // round(1499*0.9)
});

ok('subscription rejects multi-line carts', () => {
    const r = priceCart([
        { id: 'choice', qty: 1, subscription: true },
        { id: 'consequence', qty: 1 }
    ], {});
    assert.strictEqual(r.valid, false);
});

ok('subscription rejects qty > 1', () => {
    const r = priceCart([{ id: 'choice', qty: 2, subscription: true }], {});
    assert.strictEqual(r.valid, false);
});

ok('subscription ignores coupon', () => {
    const r = priceCart([{ id: 'choice', qty: 1, subscription: true }], { coupon: 'HOPE10' });
    assert.strictEqual(r.valid, true);
    assert.strictEqual(r.total, 719);
    assert.strictEqual(r.couponApplied, false);
    assert.ok(r.couponError);
});

ok('duplicate same-product lines rejected', () => {
    const r = priceCart([
        { id: 'choice', qty: 1 },
        { id: 'choice', qty: 1 }
    ], {});
    assert.strictEqual(r.valid, false);
});

ok('catalog consistency: bundle < sum of parts', () => {
    assert.ok(catalog.CONFIG.bundle.price < 2298);
    assert.strictEqual(catalog.bundleSavingsPerPair(), 99);
});

ok('formatINR renders en-IN grouping', () => {
    assert.strictEqual(formatINR(2199), '₹2,199');
});

console.log('\n' + passed + ' passed' + (process.exitCode ? ' (with failures)' : ''));
