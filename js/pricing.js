/* ============================================================
   PANDORAH BOX — CART PRICING (single source of truth)
   Used by the cart drawer for display AND by the Vercel
   functions to compute the real charge. Never diverge.
   ============================================================ */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PB_PRICING = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var catalog = null;
    function getCatalog(explicit) {
        if (explicit) return explicit;
        if (catalog) return catalog;
        if (typeof require === 'function') {
            try { catalog = require('./catalog.js'); return catalog; } catch (e) { /* browser */ }
        }
        catalog = (typeof globalThis !== 'undefined' && globalThis.PB_CATALOG) || null;
        return catalog;
    }

    /**
     * priceCart(lines, opts)
     * lines: [{ id, qty, subscription? }]  opts: { coupon, catalog }
     *
     * Rules:
     *  - structural problems  -> { valid:false, error }
     *  - subscription carts   -> exactly one line, qty 1, percent off, no coupon/bundle
     *  - one-time carts       -> bundle auto-discount (both products present),
     *                            then server-validated coupon on the remainder
     *  - invalid coupon       -> NOT fatal: couponSavings 0 + couponError message
     */
    function priceCart(lines, opts) {
        opts = opts || {};
        var cat = getCatalog(opts.catalog);
        if (!cat) return { valid: false, error: 'Catalog unavailable' };

        var PRODUCTS = cat.PRODUCTS;
        var CONFIG = cat.CONFIG;

        if (!Array.isArray(lines) || lines.length === 0) {
            return { valid: false, error: 'Your box is empty.' };
        }

        var priced = [];
        var seen = {};
        var hasSubscription = false;

        for (var i = 0; i < lines.length; i++) {
            var line = lines[i] || {};
            var product = cat.getProduct(String(line.id));
            if (!product) return { valid: false, error: 'Unknown product in cart.' };

            var qty = Number(line.qty);
            if (!Number.isInteger(qty) || qty < 1 || qty > CONFIG.maxQtyPerLine) {
                return { valid: false, error: 'Invalid quantity for ' + product.name + '.' };
            }

            var subscription = !!line.subscription;
            if (subscription) hasSubscription = true;

            var key = product.id + (subscription ? ':sub' : '');
            if (seen[key]) return { valid: false, error: 'Duplicate cart line for ' + product.name + '.' };
            seen[key] = true;

            priced.push({
                id: product.id,
                name: product.name,
                price: product.price,
                qty: qty,
                subscription: subscription,
                lineTotal: product.price * qty
            });
        }

        /* ---------- Subscription mode ---------- */
        if (hasSubscription) {
            if (priced.length !== 1) {
                return { valid: false, error: 'Subscribe & Save works on a single product per order.' };
            }
            if (priced[0].qty !== 1) {
                return { valid: false, error: 'Subscribe & Save is for one tub per delivery.' };
            }
            var subLine = priced[0];
            var subPercent = CONFIG.subscription.percent;
            var subTotal = Math.round(subLine.price * (100 - subPercent) / 100);
            subLine.lineTotal = subTotal;
            var subShipping = shippingFor(subTotal, cat);

            return {
                valid: true,
                mode: 'subscription',
                lines: priced,
                subtotal: subLine.price,
                bundleSavings: 0,
                couponSavings: 0,
                subscriptionSavings: subLine.price - subTotal,
                shipping: subShipping,
                total: subTotal + subShipping,
                couponApplied: false,
                couponCode: null,
                couponError: opts.coupon ? 'Coupons do not apply to Subscribe & Save.' : null
            };
        }

        /* ---------- One-time mode ---------- */
        var subtotal = 0;
        priced.forEach(function (l) { subtotal += l.lineTotal; });

        /* Bundle auto-discount: full pairs only (min qty of each required product). */
        var bundleSavings = 0;
        var qtyById = {};
        priced.forEach(function (l) { qtyById[l.id] = l.qty; });
        var required = CONFIG.bundle.includes;
        var pairs = Math.min.apply(null, required.map(function (id) { return qtyById[id] || 0; }));
        if (pairs > 0) bundleSavings = cat.bundleSavingsPerPair() * pairs;

        /* Coupon (validated against config; invalid codes are ignored, not fatal). */
        var couponSavings = 0;
        var couponApplied = false;
        var couponCode = null;
        var couponError = null;
        var rawCode = typeof opts.coupon === 'string' ? opts.coupon.trim() : '';

        if (rawCode) {
            var match = null;
            for (var c = 0; c < CONFIG.coupons.length; c++) {
                if (CONFIG.coupons[c].code.toUpperCase() === rawCode.toUpperCase()) {
                    match = CONFIG.coupons[c];
                    break;
                }
            }
            if (match) {
                couponApplied = true;
                couponCode = match.code;
                couponSavings = Math.round((subtotal - bundleSavings) * match.percent / 100);
            } else {
                couponError = 'That code didn’t open the box. Try again.';
            }
        }

        var total = Math.max(0, subtotal - bundleSavings - couponSavings);
        var shipping = shippingFor(total, cat);
        total += shipping;

        return {
            valid: true,
            mode: 'payment',
            lines: priced,
            subtotal: subtotal,
            bundleSavings: bundleSavings,
            couponSavings: couponSavings,
            subscriptionSavings: 0,
            shipping: shipping,
            total: total,
            couponApplied: couponApplied,
            couponCode: couponCode,
            couponError: couponError
        };
    }

    function formatINR(amount) {
        return '₹' + Number(amount).toLocaleString('en-IN');
    }

    /* Shipping for a cart after discounts: free when the discounted
       subtotal reaches freeOver (0 threshold = always free), otherwise
       the flat rate. Mirrored by CONFIG.shipping in js/catalog.js. */
    function shippingFor(discountedSubtotal, cat) {
        var cfg = (cat || getCatalog()).CONFIG.shipping || { flat: 0, freeOver: 0 };
        var threshold = Number(cfg.freeOver) || 0;
        var flat = Number(cfg.flat) || 0;
        if (flat <= 0) return 0;
        return discountedSubtotal >= threshold ? 0 : flat;
    }

    return { priceCart: priceCart, formatINR: formatINR, shippingFor: shippingFor };
});
