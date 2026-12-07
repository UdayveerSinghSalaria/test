/* ============================================================
   PANDORAH BOX — PRODUCT PAGE CONTROLLER
   Reads data-product from <body>, wires qty / plan toggle /
   gallery / add-to-cart / buy-now.
   ============================================================ */
(function () {
    'use strict';

    var CATALOG = window.PB_CATALOG;
    var PRICING = window.PB_PRICING;
    var CART = window.PB_CART;
    if (!CATALOG || !PRICING || !CART) return;

    var productId = document.body.getAttribute('data-product');
    var product = CATALOG.getProduct(productId);
    if (!product) return;

    var CONFIG = CATALOG.CONFIG;
    var qty = 1;
    var plan = 'once';

    var priceEl = document.getElementById('pp-price');
    var qtyEl = document.getElementById('pp-qty');
    var qtyDec = document.getElementById('pp-qty-dec');
    var qtyInc = document.getElementById('pp-qty-inc');
    var qtyLabel = document.getElementById('pp-qty-label');
    var planNote = document.getElementById('pp-plan-note');
    var addBtn = document.getElementById('pp-add');
    var buyBtn = document.getElementById('pp-buy');
    var planBtns = document.querySelectorAll('.pp-purchase-opt');

    function subPrice() {
        return Math.round(product.price * (100 - CONFIG.subscription.percent) / 100);
    }

    /* ---------- price + qty rendering ---------- */
    function render() {
        if (plan === 'sub') {
            priceEl.innerHTML = PRICING.formatINR(subPrice()) +
                '<span class="pp-price-old">' + PRICING.formatINR(product.price) + '</span>';
            planNote.hidden = false;
            qty = 1;
            qtyInc.disabled = true;
            qtyDec.disabled = true;
            qtyLabel.textContent = '1 tub · every 30 days';
        } else {
            priceEl.textContent = PRICING.formatINR(product.price);
            planNote.hidden = true;
            qtyDec.disabled = qty <= 1;
            qtyInc.disabled = qty >= CONFIG.maxQtyPerLine;
            qtyLabel.textContent = 'Quantity · max ' + CONFIG.maxQtyPerLine;
        }
        qtyEl.textContent = qty;

        planBtns.forEach(function (btn) {
            btn.classList.toggle('active', btn.getAttribute('data-plan') === plan);
        });
    }

    /* ---------- plan toggle ---------- */
    planBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
            plan = btn.getAttribute('data-plan');
            render();
        });
    });

    /* ---------- quantity ---------- */
    qtyDec.addEventListener('click', function () {
        if (plan === 'sub') return;
        if (qty > 1) { qty--; render(); }
    });
    qtyInc.addEventListener('click', function () {
        if (plan === 'sub') return;
        if (qty < CONFIG.maxQtyPerLine) { qty++; render(); }
    });

    /* ---------- gallery ---------- */
    var heroImg = document.getElementById('pp-hero');
    document.querySelectorAll('.pp-gallery-thumbs img').forEach(function (thumb) {
        thumb.addEventListener('click', function () {
            document.querySelectorAll('.pp-gallery-thumbs img').forEach(function (t) {
                t.classList.remove('active');
            });
            thumb.classList.add('active');
            heroImg.style.opacity = '0';
            setTimeout(function () {
                heroImg.src = thumb.getAttribute('src');
                heroImg.style.opacity = '';
            }, 180);
        });
    });
    heroImg.style.transition = 'opacity 0.18s ease';

    /* ---------- add to cart ---------- */
    function flashButton(btn, label) {
        var original = btn.textContent;
        btn.textContent = label;
        btn.classList.add('added');
        setTimeout(function () {
            btn.textContent = original;
            btn.classList.remove('added');
        }, 1600);
    }

    function addToCart() {
        var ok = CART.add(product.id, qty, plan === 'sub');
        if (!ok) {
            CART.toast('Could not add that to your box.');
            return false;
        }
        var suffix = plan === 'sub' ? ' · Subscribe & Save' : (qty > 1 ? ' ×' + qty : '');
        CART.toast(product.name + ' added to your box' + suffix + '.');
        return true;
    }

    addBtn.addEventListener('click', function () {
        if (addToCart()) flashButton(addBtn, 'Added ✓');
    });

    buyBtn.addEventListener('click', function () {
        if (!addToCart()) return;
        if (plan === 'sub' && CART.count() > qty) {
            CART.toast('Subscribe & Save works on a single product per order.');
            CART.open();
            return;
        }
        if (typeof window.PB_CHECKOUT !== 'undefined') window.PB_CHECKOUT.start();
    });

    /* ---------- bundle cross-sell ---------- */
    var bundleBtn = document.getElementById('pp-bundle-add');
    if (bundleBtn) {
        bundleBtn.addEventListener('click', function () {
            CART.addBundle();
            flashButton(bundleBtn, 'Added ✓');
            CART.toast('The Complete Box added — ₹2,199 (you saved ₹99).');
            CART.open();
        });
    }

    render();
})();
