/* ============================================================
   PANDORAH BOX — CART
   State (localStorage) + drawer UI. Injected into every page
   that loads it: catalog.js → pricing.js → cart.js → checkout.js
   ============================================================ */
(function () {
    'use strict';

    var CATALOG = window.PB_CATALOG;
    var PRICING = window.PB_PRICING;
    if (!CATALOG || !PRICING) {
        console.error('[PB] cart.js requires catalog.js and pricing.js first.');
        return;
    }

    var STORAGE_KEY = 'pb_cart_v1';
    var BASE = document.body.getAttribute('data-base') || '';

    var cart = loadCart();
    var checkoutState = false;

    function loadCart() {
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return { lines: [], coupon: '' };
            var parsed = JSON.parse(raw);
            if (!parsed || !Array.isArray(parsed.lines)) return { lines: [], coupon: '' };
            parsed.coupon = typeof parsed.coupon === 'string' ? parsed.coupon : '';
            return parsed;
        } catch (e) {
            return { lines: [], coupon: '' };
        }
    }

    function save() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cart)); } catch (e) { /* private mode */ }
        render();
        document.dispatchEvent(new CustomEvent('pb:cart-change'));
    }

    function lineKey(id, subscription) {
        return id + (subscription ? ':sub' : '');
    }

    function get() {
        return {
            lines: cart.lines.map(function (l) { return { id: l.id, qty: l.qty, subscription: !!l.subscription }; }),
            coupon: cart.coupon
        };
    }

    function count() {
        return cart.lines.reduce(function (n, l) { return n + l.qty; }, 0);
    }

    function price(opts) {
        opts = opts || {};
        return PRICING.priceCart(cart.lines, {
            coupon: opts.ignoreCoupon ? '' : cart.coupon,
            catalog: CATALOG
        });
    }

    function add(id, qty, subscription) {
        var product = CATALOG.getProduct(id);
        if (!product) return false;
        qty = Math.max(1, parseInt(qty, 10) || 1);
        subscription = !!subscription;

        var existing = null;
        for (var i = 0; i < cart.lines.length; i++) {
            if (lineKey(cart.lines[i].id, cart.lines[i].subscription) === lineKey(id, subscription)) {
                existing = cart.lines[i];
                break;
            }
        }

        if (existing) {
            var next = existing.qty + qty;
            if (next > CATALOG.CONFIG.maxQtyPerLine) next = CATALOG.CONFIG.maxQtyPerLine;
            existing.qty = next;
        } else {
            cart.lines.push({ id: id, qty: qty, subscription: subscription });
        }

        save();
        return true;
    }

    function setQty(id, subscription, qty) {
        for (var i = 0; i < cart.lines.length; i++) {
            var l = cart.lines[i];
            if (lineKey(l.id, l.subscription) === lineKey(id, subscription)) {
                qty = parseInt(qty, 10);
                if (!qty || qty < 1) return remove(id, subscription);
                l.qty = Math.min(qty, CATALOG.CONFIG.maxQtyPerLine);
                break;
            }
        }
        save();
    }

    function remove(id, subscription) {
        cart.lines = cart.lines.filter(function (l) {
            return lineKey(l.id, l.subscription) !== lineKey(id, subscription);
        });
        if (cart.lines.length === 0) cart.coupon = '';
        save();
    }

    function clear() {
        cart = { lines: [], coupon: '' };
        save();
    }

    function setCoupon(code) {
        cart.coupon = (code || '').trim();
        save();
    }

    function addBundle() {
        var bundle = CATALOG.CONFIG.bundle;
        var okAll = true;
        bundle.includes.forEach(function (id) {
            var product = CATALOG.getProduct(id);
            if (!product) { okAll = false; return; }
            var already = cart.lines.some(function (l) { return l.id === id && !l.subscription; });
            if (!already) add(id, 1, false);
        });
        return okAll;
    }

    function bundlePresent() {
        return CATALOG.CONFIG.bundle.includes.every(function (id) {
            return cart.lines.some(function (l) { return l.id === id && !l.subscription; });
        });
    }

    function bundleMissing() {
        return CATALOG.CONFIG.bundle.includes.filter(function (id) {
            return !cart.lines.some(function (l) { return l.id === id && !l.subscription; });
        });
    }

    /* ----------------------------------------------------------
       TOAST
    ---------------------------------------------------------- */
    var toastEl = null;
    var toastTimer = null;
    function toast(message) {
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.className = 'pb-toast';
            document.body.appendChild(toastEl);
        }
        toastEl.textContent = message;
        // force reflow so repeated toasts re-animate
        void toastEl.offsetWidth;
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toastEl.classList.remove('show');
        }, 3200);
    }

    /* ----------------------------------------------------------
       UI SCAFFOLDING (injected once per page)
    ---------------------------------------------------------- */
    var overlay, drawer, toggleBtn, badge, emptyState, listEl,
        totalsEl, couponWrap, couponInput, couponMsg, checkoutBtn, bundleBanner;

    function svgIcon(path) {
        return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
            'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + path + '</svg>';
    }

    function injectUI() {
        if (document.getElementById('pb-cart')) return;

        /* Header toggle — placed before Contact / hamburger */
        var header = document.querySelector('.header');
        if (header && !document.getElementById('pb-cart-toggle')) {
            toggleBtn = document.createElement('button');
            toggleBtn.id = 'pb-cart-toggle';
            toggleBtn.className = 'pb-cart-toggle';
            toggleBtn.setAttribute('aria-label', 'Open cart');
            toggleBtn.innerHTML = svgIcon(
                '<path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/>' +
                '<path d="M16 10a4 4 0 01-8 0"/>'
            ) + '<span class="pb-cart-count" id="pb-cart-count">0</span>';
            var anchor = header.querySelector('.contact-btn, .hamburger');
            header.insertBefore(toggleBtn, anchor);
            badge = document.getElementById('pb-cart-count');
            toggleBtn.addEventListener('click', open);
        }

        /* Overlay + drawer */
        overlay = document.createElement('div');
        overlay.className = 'pb-overlay';
        overlay.id = 'pb-overlay';

        drawer = document.createElement('aside');
        drawer.className = 'pb-cart';
        drawer.id = 'pb-cart';
        drawer.setAttribute('aria-hidden', 'true');
        drawer.setAttribute('aria-label', 'Shopping cart');
        drawer.innerHTML =
            '<div class="pb-cart-head">' +
            '  <span class="pb-cart-title">Your <em>Box</em></span>' +
            '  <button class="pb-cart-close" aria-label="Close cart">' +
            '    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
            '  </button>' +
            '</div>' +
            '<div class="pb-cart-body">' +
            '  <div class="pb-bundle-banner" id="pb-bundle-banner" hidden></div>' +
            '  <ul class="pb-cart-items" id="pb-cart-items"></ul>' +
            '  <div class="pb-cart-empty" id="pb-cart-empty" hidden>' +
            '    <p class="pb-empty-title">The box is empty</p>' +
            '    <p>Hope doesn’t lift itself. Pick a chapter and begin.</p>' +
            '    <button class="product-add" id="pb-empty-cta">Browse the boxes</button>' +
            '  </div>' +
            '</div>' +
            '<div class="pb-cart-foot">' +
            '  <div class="pb-coupon" id="pb-coupon">' +
            '    <input type="text" id="pb-coupon-input" placeholder="Discount code" aria-label="Discount code" autocomplete="off" spellcheck="false">' +
            '    <button type="button" id="pb-coupon-apply">Apply</button>' +
            '  </div>' +
            '  <p class="pb-coupon-msg" id="pb-coupon-msg" hidden></p>' +
            '  <div class="pb-totals" id="pb-totals"></div>' +
            '  <div class="pb-ship-note">Free shipping · Secure checkout</div>' +
            '  <button class="pb-checkout-btn" id="pb-checkout" disabled>Checkout</button>' +
            '</div>';

        document.body.appendChild(overlay);
        document.body.appendChild(drawer);

        emptyState = document.getElementById('pb-cart-empty');
        listEl = document.getElementById('pb-cart-items');
        totalsEl = document.getElementById('pb-totals');
        couponWrap = document.getElementById('pb-coupon');
        couponInput = document.getElementById('pb-coupon-input');
        couponMsg = document.getElementById('pb-coupon-msg');
        checkoutBtn = document.getElementById('pb-checkout');
        bundleBanner = document.getElementById('pb-bundle-banner');

        /* Close handlers */
        drawer.querySelector('.pb-cart-close').addEventListener('click', close);
        overlay.addEventListener('click', close);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') close();
        });

        /* Empty-state CTA */
        document.getElementById('pb-empty-cta').addEventListener('click', function () {
            close();
            var target = document.getElementById('products');
            if (target) {
                var headerH = document.querySelector('.header') ? document.querySelector('.header').offsetHeight : 0;
                window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - headerH, behavior: 'smooth' });
            } else {
                window.location.href = BASE + 'index.html#products';
            }
        });

        /* Coupon */
        document.getElementById('pb-coupon-apply').addEventListener('click', applyCoupon);
        couponInput.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') applyCoupon();
        });

        /* Checkout */
        checkoutBtn.addEventListener('click', function () {
            if (checkoutState) return;
            if (typeof window.PB_CHECKOUT === 'undefined') {
                toast('Checkout is not available right now.');
                return;
            }
            window.PB_CHECKOUT.start();
        });

        /* Bundle banner — render() rewrites and rebinds it; bind only if present */
        var initialBundleBtn = bundleBanner.querySelector('button');
        if (initialBundleBtn) {
            initialBundleBtn.addEventListener('click', function () {
                addBundle();
                toast('Both boxes added — bundle price applied.');
            });
        }

        /* Homepage quick-add buttons: [data-add="productId"] / [data-bundle] */
        document.querySelectorAll('[data-add]').forEach(function (btn) {
            if (btn.__pbBound) return;
            btn.__pbBound = true;
            btn.addEventListener('click', function () {
                var id = btn.getAttribute('data-add');
                var product = CATALOG.getProduct(id);
                if (!add(id, 1, false) || !product) {
                    toast('Could not add that to your box.');
                    return;
                }
                toast(product.name + ' added to your box.');
                flashBtn(btn, 'Added ✓');
                open();
            });
        });

        document.querySelectorAll('[data-bundle]').forEach(function (btn) {
            if (btn.__pbBound) return;
            btn.__pbBound = true;
            btn.addEventListener('click', function () {
                addBundle();
                toast('The Complete Box added — ₹2,199 (you saved ₹99).');
                flashBtn(btn, 'Added ✓');
                open();
            });
        });

        /* Buy-now buttons: [data-buy="productId"] — add if missing, then checkout.
           Same __pbBound guard pattern as [data-add]; never double-binds. */
        document.querySelectorAll('[data-buy]').forEach(function (btn) {
            if (btn.__pbBound) return;
            btn.__pbBound = true;
            btn.addEventListener('click', function () {
                var id = btn.getAttribute('data-buy');
                var product = CATALOG.getProduct(id);
                if (!product) {
                    toast('Could not add that to your box.');
                    return;
                }
                var inCart = cart.lines.some(function (l) { return l.id === id && !l.subscription; });
                if (!inCart) add(id, 1, false);
                if (typeof window.PB_CHECKOUT === 'undefined') {
                    toast('Checkout is not available right now.');
                    return;
                }
                window.PB_CHECKOUT.start();
            });
        });
    }

    function flashBtn(btn, label) {
        var original = btn.textContent;
        btn.textContent = label;
        btn.classList.add('added');
        setTimeout(function () {
            btn.textContent = original;
            btn.classList.remove('added');
        }, 1600);
    }

    function applyCoupon() {
        var code = couponInput.value.trim();
        if (!code) return;
        setCoupon(code);
        var result = price();
        if (result.couponApplied) {
            showCouponMsg('Code applied — you saved ' + PRICING.formatINR(result.couponSavings) + '.', 'success');
        } else if (result.couponError) {
            showCouponMsg(result.couponError, 'error');
        }
    }

    function showCouponMsg(text, type) {
        couponMsg.textContent = text;
        couponMsg.className = 'pb-coupon-msg ' + (type || '');
        couponMsg.hidden = false;
    }

    /* ----------------------------------------------------------
       STATE → UI
    ---------------------------------------------------------- */
    function render() {
        if (!drawer) return;

        var result = price();
        var n = count();

        /* Badge */
        if (badge) {
            badge.textContent = n > 99 ? '99+' : String(n);
            badge.classList.toggle('visible', n > 0);
        }

        /* Empty state */
        var isEmpty = cart.lines.length === 0;
        emptyState.hidden = !isEmpty;
        listEl.hidden = isEmpty;

        /* Bundle nudge */
        if (isEmpty || bundlePresent() || hasSubscription()) {
            bundleBanner.hidden = true;
        } else {
            var missingIds = bundleMissing();
            var missingNames = missingIds.map(function (id) {
                var p = CATALOG.getProduct(id);
                return p ? p.name : id;
            });
            bundleBanner.hidden = false;
            bundleBanner.innerHTML =
                '<span>Add <strong>' + missingNames.join(' & ') + '</strong> and unlock the Complete Box — ' +
                PRICING.formatINR(CATALOG.CONFIG.bundle.price) + ' (save ' +
                PRICING.formatINR(CATALOG.bundleSavingsPerPair()) + ').</span>' +
                '<button type="button">Add it</button>';
            bundleBanner.querySelector('button').addEventListener('click', function () {
                addBundle();
                toast('Both boxes added — bundle price applied.');
            });
        }

        /* Line items */
        listEl.innerHTML = '';
        cart.lines.forEach(function (line) {
            var product = CATALOG.getProduct(line.id);
            if (!product) return;
            var li = document.createElement('li');
            li.className = 'pb-item';

            var unit = product.price;
            if (line.subscription) {
                unit = Math.round(product.price * (100 - CATALOG.CONFIG.subscription.percent) / 100);
            }

            var imgSrc = BASE + product.imageThumb;
            var atMax = line.qty >= CATALOG.CONFIG.maxQtyPerLine;

            li.innerHTML =
                '<img class="pb-item-img" src="' + imgSrc + '" alt="' + product.name + '">' +
                '<div class="pb-item-info">' +
                '  <div class="pb-item-top">' +
                '    <span class="pb-item-name">' + product.name + '</span>' +
                '    <span class="pb-item-price">' + PRICING.formatINR(unit * line.qty) + '</span>' +
                '  </div>' +
                (line.subscription ? '<span class="pb-item-tag">Subscribe &amp; Save −' + CATALOG.CONFIG.subscription.percent + '%</span>' : '') +
                '  <div class="pb-item-actions">' +
                '    <div class="pb-qty">' +
                '      <button type="button" data-act="dec" aria-label="Decrease quantity"' + (line.subscription || line.qty <= 1 ? ' disabled' : '') + '>−</button>' +
                '      <span>' + line.qty + '</span>' +
                '      <button type="button" data-act="inc" aria-label="Increase quantity"' + (line.subscription || atMax ? ' disabled' : '') + '>+</button>' +
                '    </div>' +
                '    <button type="button" class="pb-item-remove" data-act="rm">Remove</button>' +
                '  </div>' +
                '</div>';

            li.querySelectorAll('button[data-act]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var act = btn.getAttribute('data-act');
                    if (act === 'inc') setQty(line.id, line.subscription, line.qty + 1);
                    else if (act === 'dec') setQty(line.id, line.subscription, line.qty - 1);
                    else if (act === 'rm') remove(line.id, line.subscription);
                });
            });

            listEl.appendChild(li);
        });

        /* Coupon visibility: hidden for subscription carts */
        var subscription = hasSubscription();
        couponWrap.hidden = subscription || isEmpty;
        if (subscription) {
            couponMsg.hidden = true;
            couponInput.value = '';
        } else if (result.couponError) {
            showCouponMsg(result.couponError, 'error');
        } else if (result.couponApplied) {
            showCouponMsg('Code applied — you saved ' + PRICING.formatINR(result.couponSavings) + '.', 'success');
        } else {
            couponMsg.hidden = true;
        }

        /* Totals */
        var rows = '';
        rows += row('Subtotal', PRICING.formatINR(result.subtotal));
        if (result.bundleSavings > 0) rows += row('Complete Box discount', '− ' + PRICING.formatINR(result.bundleSavings), 'savings');
        if (result.subscriptionSavings > 0) rows += row('Subscribe & Save (−' + CATALOG.CONFIG.subscription.percent + '%)', '− ' + PRICING.formatINR(result.subscriptionSavings), 'savings');
        if (result.couponApplied && result.couponSavings > 0) rows += row('Coupon (' + result.couponCode + ')', '− ' + PRICING.formatINR(result.couponSavings), 'savings');
        rows += '<div class="pb-total-row grand"><span>Total</span><span>' + PRICING.formatINR(result.total) + '</span></div>';
        totalsEl.innerHTML = rows;

        /* Checkout button */
        checkoutBtn.textContent = checkoutState
            ? 'Opening Razorpay…'
            : 'Checkout · ' + PRICING.formatINR(result.total);
        checkoutBtn.disabled = isEmpty || checkoutState || !result.valid;

        /* Surface checkout-block reasons */
        if (!isEmpty && !result.valid && !checkoutState) {
            checkoutBtn.textContent = 'Checkout unavailable';
            checkoutBtn.title = result.error;
        }
    }

    function row(label, value, cls) {
        return '<div class="pb-total-row' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span><span>' + value + '</span></div>';
    }

    function hasSubscription() {
        return cart.lines.some(function (l) { return l.subscription; });
    }

    /* ----------------------------------------------------------
       DRAWER OPEN / CLOSE
    ---------------------------------------------------------- */
    function open() {
        render();
        drawer.classList.add('open');
        overlay.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
    }

    function close() {
        drawer.classList.remove('open');
        overlay.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
    }

    function setCheckoutState(state) {
        checkoutState = !!state;
        render();
    }

    /* ----------------------------------------------------------
       PUBLIC API
    ---------------------------------------------------------- */
    window.PB_CART = {
        get: get,
        add: add,
        setQty: setQty,
        remove: remove,
        clear: clear,
        setCoupon: setCoupon,
        price: price,
        count: count,
        addBundle: addBundle,
        open: open,
        close: close,
        toast: toast,
        setCheckoutState: setCheckoutState
    };

    injectUI();
    render();
})();
