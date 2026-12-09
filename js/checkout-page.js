/* ============================================================
   PANDORAH BOX — CHECKOUT PAGE
   Renders the live order summary from the cart, validates the
   shipping form (shared rules in lib/validate-customer.js),
   remembers the last-used details, then hands off to
   PB_CHECKOUT.start(customer) → Razorpay.
   ============================================================ */
(function () {
    'use strict';

    var CATALOG = window.PB_CATALOG;
    var PRICING = window.PB_PRICING;
    var CART = window.PB_CART;
    var VALIDATE = window.PB_VALIDATE;
    if (!CATALOG || !PRICING || !CART || !VALIDATE) return;

    var CUSTOMER_KEY = 'pb_customer_v1';

    var form = document.getElementById('co-form');
    var emptyBox = document.getElementById('co-empty');
    var linesEl = document.getElementById('co-lines');
    var totalsEl = document.getElementById('co-totals');
    var payBtn = document.getElementById('co-pay');
    var secureEl = document.getElementById('co-secure');
    var formError = document.getElementById('co-form-error');
    if (!form) return;

    var FIELDS = ['email', 'name', 'phone', 'address', 'city', 'state', 'pincode'];

    /* ---------- summary ---------- */

    function currentPrice() {
        var cart = CART.get();
        return PRICING.priceCart(cart.lines, { coupon: cart.coupon });
    }

    function renderSummary() {
        var cart = CART.get();
        var priced = currentPrice();

        if (!priced.valid || !cart.lines.length) {
            emptyBox.hidden = false;
            form.hidden = true;
            payBtn.hidden = true;
            secureEl.hidden = true;
            linesEl.innerHTML = '';
            totalsEl.innerHTML = '';
            return false;
        }

        emptyBox.hidden = true;
        form.hidden = false;
        payBtn.hidden = false;
        secureEl.hidden = false;

        linesEl.innerHTML = priced.lines.map(function (l) {
            var meta = [];
            if (l.qty > 1) meta.push('Qty ' + l.qty);
            if (l.subscription) meta.push('Subscribe &amp; Save');
            return '<li class="co-line">' +
                '<span class="co-line-info">' +
                '<strong>' + l.name + '</strong>' +
                (meta.length ? '<em>' + meta.join(' · ') + '</em>' : '') +
                '</span>' +
                '<span class="co-line-price">' + PRICING.formatINR(l.lineTotal) + '</span>' +
                '</li>';
        }).join('');

        var rows = [];
        rows.push(['Subtotal', PRICING.formatINR(priced.subtotal), '']);
        if (priced.bundleSavings > 0) {
            rows.push(['Bundle savings', '−' + PRICING.formatINR(priced.bundleSavings), 'co-save']);
        }
        if (priced.couponSavings > 0) {
            rows.push(['Coupon (' + (priced.couponCode || cart.coupon) + ')',
                '−' + PRICING.formatINR(priced.couponSavings), 'co-save']);
        }
        if (priced.subscriptionSavings > 0) {
            rows.push(['Subscription savings', '−' + PRICING.formatINR(priced.subscriptionSavings), 'co-save']);
        }
        rows.push(['Shipping', priced.shipping > 0 ? PRICING.formatINR(priced.shipping) : 'FREE', '']);
        rows.push(['Total', PRICING.formatINR(priced.total), 'co-grand']);

        totalsEl.innerHTML = rows.map(function (r) {
            return '<li class="' + r[2] + '"><span>' + r[0] + '</span><span>' + r[1] + '</span></li>';
        }).join('');

        /* subscription carts hide the coupon box (matches the drawer) */
        document.getElementById('co-coupon-row').hidden = (priced.mode === 'subscription');
        return true;
    }

    /* ---------- coupon ---------- */

    var couponInput = document.getElementById('co-coupon-input');
    var couponMsg = document.getElementById('co-coupon-msg');

    function showCouponMsg(text, kind) {
        couponMsg.textContent = text;
        couponMsg.hidden = false;
        couponMsg.className = 'co-coupon-msg ' + (kind === 'error' ? 'is-error' : 'is-ok');
    }

    function applyCoupon() {
        var code = couponInput.value.trim();
        if (!code) return;
        CART.setCoupon(code);
        renderSummary();
        var priced = currentPrice();
        if (priced.couponApplied) {
            showCouponMsg('Applied — you saved ' + PRICING.formatINR(priced.couponSavings) + '.', 'ok');
        } else {
            showCouponMsg(priced.couponError || 'That code does not apply.', 'error');
        }
    }

    document.getElementById('co-coupon-apply').addEventListener('click', applyCoupon);
    couponInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); }
    });

    /* ---------- form ---------- */

    function readForm() {
        var raw = {};
        FIELDS.forEach(function (f) {
            var el = document.getElementById('co-' + f);
            raw[f] = el ? el.value : '';
        });
        return raw;
    }

    function clearErrors() {
        form.querySelectorAll('.co-err').forEach(function (el) { el.textContent = ''; });
        form.querySelectorAll('.co-field').forEach(function (el) { el.classList.remove('is-invalid'); });
        formError.hidden = true;
    }

    function showErrors(fieldErrors) {
        clearErrors();
        Object.keys(fieldErrors || {}).forEach(function (f) {
            var err = form.querySelector('.co-err[data-for="' + f + '"]');
            var field = document.getElementById('co-' + f);
            if (err) err.textContent = fieldErrors[f];
            if (field) {
                field.closest('.co-field').classList.add('is-invalid');
            }
        });
    }

    /* validate on blur once the user has left a field */
    FIELDS.forEach(function (f) {
        var el = document.getElementById('co-' + f);
        if (!el) return;
        el.addEventListener('blur', function () {
            if (!el.value.trim()) return;
            var v = VALIDATE.validateCustomer(readForm());
            var err = form.querySelector('.co-err[data-for="' + f + '"]');
            var field = el.closest('.co-field');
            if (v.ok) {
                if (err) err.textContent = '';
                if (field) field.classList.remove('is-invalid');
            } else if (v.fieldErrors && v.fieldErrors[f]) {
                if (err) err.textContent = v.fieldErrors[f];
                if (field) field.classList.add('is-invalid');
            }
        });
    });

    /* digits-only for phone/pincode */
    ['phone', 'pincode'].forEach(function (f) {
        var el = document.getElementById('co-' + f);
        el.addEventListener('input', function () {
            el.value = el.value.replace(/\D/g, '').slice(0, f === 'phone' ? 10 : 6);
        });
    });

    /* ---------- draft persistence ---------- */

    function saveDraft() {
        try { localStorage.setItem(CUSTOMER_KEY, JSON.stringify(readForm())); } catch (e) { /* ignore */ }
    }

    function loadDraft() {
        try {
            var draft = JSON.parse(localStorage.getItem(CUSTOMER_KEY) || 'null');
            if (!draft) return;
            FIELDS.forEach(function (f) {
                var el = document.getElementById('co-' + f);
                if (el && typeof draft[f] === 'string' && !el.value) el.value = draft[f];
            });
        } catch (e) { /* ignore */ }
    }

    form.addEventListener('input', saveDraft);

    /* ---------- pay ---------- */

    payBtn.addEventListener('click', function () {
        if (payBtn.disabled) return;

        var raw = readForm();
        var v = VALIDATE.validateCustomer(raw);
        if (!v.ok) {
            showErrors(v.fieldErrors);
            formError.textContent = 'Please fix the highlighted fields.';
            formError.hidden = false;
            var firstBad = form.querySelector('.is-invalid input');
            if (firstBad) firstBad.focus();
            return;
        }

        clearErrors();
        saveDraft();
        payBtn.disabled = true;
        payBtn.textContent = 'Opening secure payment…';

        try { window.PB_CHECKOUT.start(v.customer); }
        catch (e) {
            payBtn.disabled = false;
            payBtn.textContent = 'Proceed to payment';
            CART.toast(e.message || 'Could not start checkout.');
        }
    });

    /* re-enable the pay button whenever checkout.js bails out */
    document.addEventListener('pb:checkout-error', function () {
        payBtn.disabled = false;
        payBtn.textContent = 'Proceed to payment';
    });

    /* ---------- boot ---------- */

    loadDraft();
    if (renderSummary()) {
        var cart = CART.get();
        if (cart.coupon) {
            couponInput.value = cart.coupon;
            var priced = currentPrice();
            if (priced.couponApplied) {
                showCouponMsg('Applied — you saved ' + PRICING.formatINR(priced.couponSavings) + '.', 'ok');
            }
        }
    }

    /* cart changes while the page is open (drawer is still mounted) */
    window.addEventListener('storage', renderSummary);
    document.addEventListener('pb:cart-change', renderSummary);
})();
