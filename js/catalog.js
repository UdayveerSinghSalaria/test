/* ============================================================
   PANDORAH BOX — PRODUCT CATALOG & STORE CONFIG
   Shared between the browser (window.PB_CATALOG) and the
   Vercel serverless functions (require). Keep prices here ONLY;
   the server re-prices every cart from this file.
   ============================================================ */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PB_CATALOG = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var PRODUCTS = {
        choice: {
            id: 'choice',
            name: 'The Choice',
            chapter: 'CHAPTER I',
            tagline: 'The moment before.',
            description: 'You are standing in front of the box. You know what is inside. You still reach for the lid.',
            price: 799,
            servings: 30,
            weight: '360 G',
            servingSize: '12 G / SERVING',
            flavor: 'Tamarind',
            theme: 'gray',
            imageHero: 'theChoice_hero.png',
            imageThumb: 'theChoice_thumbnail.png',
            path: 'product/choice.html',
            headline: 'The moment before.'
        },
        consequence: {
            id: 'consequence',
            name: 'The Consequences',
            chapter: 'CHAPTER II',
            tagline: 'You opened it. Now face it.',
            description: 'The choice is already made. The box is open. What follows is yours to earn.',
            price: 1499,
            servings: 30,
            weight: '600 G',
            servingSize: '20 G / SERVING',
            flavor: 'Tamarind',
            theme: 'wine',
            imageHero: 'theConsequences_hero.png',
            imageThumb: 'theConsequences_thumbnail.png',
            path: 'product/consequence.html',
            headline: 'You opened it. Now face it.'
        }
    };

    var CONFIG = {
        currency: 'INR',
        currencySymbol: '₹',

        /* Buy-both bundle: when a one-time cart contains BOTH products,
           the pair is charged at this price instead of the sum. */
        bundle: {
            price: 2199,
            includes: ['choice', 'consequence']
        },

        /* Server-validated coupon codes. */
        coupons: [
            { code: 'HOPE10', percent: 10, label: '10% off' }
        ],

        /* Subscribe & Save via Razorpay Subscriptions. */
        subscription: {
            percent: 10,
            interval: 'monthly',
            intervalCount: 1,
            totalCount: 12,       // 12 renewals = 1 year of deliveries
            minIntervalDays: 30
        },

        /* Shipping rule — single source of truth for cart display AND
           the server-side charge. flat: 0 + freeOver: 0 = always free
           (matches the "Free shipping across India" promise). */
        shipping: {
            flat: 0,
            freeOver: 0
        },

        maxQtyPerLine: 10
    };

    function getProduct(id) {
        return Object.prototype.hasOwnProperty.call(PRODUCTS, id) ? PRODUCTS[id] : null;
    }

    function bundleSavingsPerPair() {
        var sum = CONFIG.bundle.includes.reduce(function (acc, id) {
            return acc + (getProduct(id) ? getProduct(id).price : 0);
        }, 0);
        return sum - CONFIG.bundle.price;
    }

    return {
        PRODUCTS: PRODUCTS,
        CONFIG: CONFIG,
        getProduct: getProduct,
        bundleSavingsPerPair: bundleSavingsPerPair
    };
});
