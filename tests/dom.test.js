/* ============================================================
   DOM smoke test — loads the real pages in jsdom with the
   real local scripts (GSAP CDN replaced by a stub) and
   exercises the cart / pricing / product-page wiring.
   Run: node tests/dom.test.js
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM, VirtualConsole, requestInterceptor } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');

const GSAP_STUB = `
  window.gsap = window.gsap || {
    registerPlugin: function(){},
    set: function(){},
    to: function(){ return {}; },
    timeline: function(){ var api = { to: function(){ return api; } }; return api; },
    utils: { toArray: function(){ return []; } }
  };
  window.ScrollTrigger = window.ScrollTrigger || {
    create: function(){},
    batch: function(){},
    refresh: function(){}
  };
`;

const MIME = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.json': 'application/json'
};

/* Serve http://localhost/* from disk, stub the GSAP CDN,
   return empty bodies for fonts and everything else. */
const interceptor = requestInterceptor((request) => {
    let u;
    try { u = new URL(request.url); } catch (e) {
        return new Response('', { status: 400 });
    }

    if (u.hostname === 'localhost') {
        const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
        const file = path.join(ROOT, rel);
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
        }
        const ext = path.extname(file).toLowerCase();
        return new Response(fs.readFileSync(file), {
            headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' }
        });
    }

    if (u.hostname === 'cdnjs.cloudflare.com') {
        return new Response(GSAP_STUB, {
            headers: { 'Content-Type': 'application/javascript' }
        });
    }

    const isCss = u.pathname.endsWith('.css');
    return new Response('', {
        headers: { 'Content-Type': isCss ? 'text/css' : 'text/plain' }
    });
});

function loadPage(relPath, seedScript) {
    let html = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    /* optional inline seed (e.g. a pre-filled cart) injected at the
       top of <body> so it runs before any page script */
    if (seedScript) {
        html = html.replace(/(<body[^>]*>)/, '$1<script>' + seedScript + '</script>');
    }
    const errors = [];
    const vc = new VirtualConsole();
    vc.on('jsdomError', (err) => {
        const msg = String((err && err.message) || err);
        if (/Uncaught|not implemented/i.test(msg)) errors.push(msg);
    });
    vc.on('error', () => {});

    const dom = new JSDOM(html, {
        url: 'http://localhost/' + relPath.replace(/\\/g, '/'),
        runScripts: 'dangerously',
        resources: { interceptors: [interceptor] },
        pretendToBeVisual: true,
        virtualConsole: vc
    });

    dom.window.addEventListener('error', (e) => {
        errors.push(String(e.message || e.error));
    });

    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('load timeout: ' + relPath)), 15000);
        dom.window.addEventListener('load', () => {
            // let deferred timers (loading screen, etc.) run a beat
            setTimeout(() => {
                clearTimeout(timer);
                resolve({ dom, errors });
            }, 50);
        });
    });
}

let passed = 0;
function ok(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.error('  ✗ ' + name + ' → ' + e.message); process.exitCode = 1; }
}

async function run() {
    /* ================= INDEX ================= */
    console.log('index.html:');
    const { dom, errors } = await loadPage('index.html');
    const win = dom.window;
    const doc = win.document;

    ok('no uncaught page errors', () => {
        assert.deepStrictEqual(errors, []);
    });

    ok('cart button injected before Contact Us', () => {
        const btn = doc.getElementById('pb-cart-toggle');
        assert.ok(btn, 'cart toggle missing');
        const header = doc.getElementById('site-header');
        assert.strictEqual(btn.nextElementSibling.className, 'contact-btn');
        assert.strictEqual(header.contains(btn), true);
    });

    ok('cart drawer + overlay injected', () => {
        assert.ok(doc.getElementById('pb-cart'));
        assert.ok(doc.getElementById('pb-overlay'));
    });

    ok('add-to-cart button adds The Choice (₹799)', () => {
        doc.querySelector('[data-add="choice"]').click();
        assert.strictEqual(win.PB_CART.count(), 1);
        assert.strictEqual(win.PB_CART.price().total, 799);
        assert.strictEqual(doc.getElementById('pb-cart-count').textContent, '1');
        assert.ok(doc.getElementById('pb-cart-count').classList.contains('visible'));
        assert.ok(doc.getElementById('pb-cart').classList.contains('open'));
    });

    ok('bundle button adds both → ₹2,199 (saves ₹99)', () => {
        doc.querySelector('[data-bundle]').click();
        const p = win.PB_CART.price();
        assert.strictEqual(win.PB_CART.count(), 2);
        assert.strictEqual(p.subtotal, 2298);
        assert.strictEqual(p.bundleSavings, 99);
        assert.strictEqual(p.total, 2199);
        assert.ok(doc.getElementById('pb-checkout').textContent.includes('₹2,199'));
    });

    ok('coupon HOPE10 applies on top of bundle', () => {
        win.PB_CART.setCoupon('HOPE10');
        const p = win.PB_CART.price();
        assert.strictEqual(p.couponSavings, 220);
        assert.strictEqual(p.total, 1979);
        assert.ok(doc.getElementById('pb-checkout').textContent.includes('₹1,979'));
    });

    ok('coupon message rendered in drawer', () => {
        const msg = doc.getElementById('pb-coupon-msg');
        assert.strictEqual(msg.hidden, false);
        assert.ok(msg.textContent.includes('saved'));
    });

    ok('cart persisted to localStorage', () => {
        const stored = JSON.parse(win.localStorage.getItem('pb_cart_v1'));
        assert.strictEqual(stored.lines.length, 2);
        assert.strictEqual(stored.coupon, 'HOPE10');
    });

    ok('checkout module present', () => {
        assert.strictEqual(typeof win.PB_CHECKOUT.start, 'function');
    });

    ok('product links point to product pages', () => {
        assert.strictEqual(doc.querySelector('a[href="product/choice.html"]') !== null, true);
        assert.strictEqual(doc.querySelector('a[href="product/consequence.html"]') !== null, true);
    });

    /* ---------- hero CTA buttons ---------- */
    ok('hero CTA buttons exist and reuse card button styles', () => {
        const heroAdd = doc.querySelector('.hero-cta [data-add]');
        const heroBuy = doc.querySelector('.hero-cta [data-buy]');
        assert.ok(heroAdd, 'hero add button missing');
        assert.ok(heroBuy, 'hero buy button missing');
        assert.ok(heroAdd.classList.contains('product-add'), 'expected .product-add style');
        assert.ok(heroBuy.classList.contains('product-cta'), 'expected .product-cta style');
        assert.ok(doc.querySelector('.hero-cta').classList.contains('hero-anim'), 'expected .hero-anim entrance');
        // default hero product = The Consequences (first carousel card is active)
        assert.strictEqual(heroAdd.getAttribute('data-add'), 'consequence');
        assert.strictEqual(heroBuy.getAttribute('data-buy'), 'consequence');
    });

    ok('hero ADD TO CART adds the selected product (₹1,499)', () => {
        win.PB_CART.clear();
        doc.querySelector('.hero-cta [data-add]').click();
        const lines = win.PB_CART.get().lines;
        assert.strictEqual(lines.length, 1);
        assert.strictEqual(lines[0].id, 'consequence');
        assert.strictEqual(win.PB_CART.price().total, 1499);
    });

    ok('hero BUY NOW adds if missing, never duplicates, starts checkout', () => {
        win.PB_CART.clear();
        let started = 0;
        const realStart = win.PB_CHECKOUT.start;
        win.PB_CHECKOUT.start = function () { started++; };
        try {
            doc.querySelector('.hero-cta [data-buy]').click();
            assert.strictEqual(started, 1, 'checkout not started');
            const lines1 = win.PB_CART.get().lines;
            assert.strictEqual(lines1.length, 1);
            assert.strictEqual(lines1[0].id, 'consequence');
            // second click must not duplicate the line
            doc.querySelector('.hero-cta [data-buy]').click();
            assert.strictEqual(started, 2);
            assert.strictEqual(win.PB_CART.get().lines.length, 1);
        } finally {
            win.PB_CHECKOUT.start = realStart;
            win.PB_CART.clear();
        }
    });

    ok('carousel switch retargets hero CTA buttons', () => {
        // second card = The Choice (theme gray); swapContentBlocks runs synchronously
        doc.querySelectorAll('.card')[1].click();
        assert.strictEqual(doc.querySelector('.hero-cta [data-add]').getAttribute('data-add'), 'choice');
        assert.strictEqual(doc.querySelector('.hero-cta [data-buy]').getAttribute('data-buy'), 'choice');
    });

    win.close();

    /* ================= PRODUCT PAGE ================= */
    console.log('product/choice.html:');
    const p2 = await loadPage('product/choice.html');
    const win2 = p2.dom.window;
    const doc2 = win2.document;

    ok('no uncaught page errors', () => {
        assert.deepStrictEqual(p2.errors, []);
    });

    ok('page wired to The Choice', () => {
        assert.strictEqual(doc2.body.getAttribute('data-product'), 'choice');
        assert.strictEqual(doc2.getElementById('pp-price').textContent, '₹799');
    });

    ok('cart button injected on product page', () => {
        assert.ok(doc2.getElementById('pb-cart-toggle'));
    });

    ok('plan toggle switches to Subscribe & Save (₹719)', () => {
        doc2.querySelector('[data-plan="sub"]').click();
        const priceHtml = doc2.getElementById('pp-price').innerHTML;
        assert.ok(priceHtml.includes('₹719'), 'sub price missing: ' + priceHtml);
        assert.ok(priceHtml.includes('₹799'), 'old price missing');
        assert.strictEqual(doc2.getElementById('pp-plan-note').hidden, false);
        assert.strictEqual(doc2.getElementById('pp-qty-inc').disabled, true);
        assert.strictEqual(doc2.getElementById('pp-qty').textContent, '1');
    });

    ok('add subscription line to cart', () => {
        doc2.getElementById('pp-add').click();
        const lines = win2.PB_CART.get().lines;
        assert.strictEqual(lines.length, 1);
        assert.strictEqual(lines[0].subscription, true);
        const p = win2.PB_CART.price();
        assert.strictEqual(p.mode, 'subscription');
        assert.strictEqual(p.total, 719);
        assert.strictEqual(p.subscriptionSavings, 80);
    });

    ok('subscription cart hides coupon input', () => {
        assert.strictEqual(doc2.getElementById('pb-coupon').hidden, true);
    });

    ok('switching back to one-time restores ₹799', () => {
        doc2.querySelector('[data-plan="once"]').click();
        assert.strictEqual(doc2.getElementById('pp-price').textContent, '₹799');
    });

    ok('cross-sell links to the other product', () => {
        assert.ok(doc2.querySelector('a[href="consequence.html"]'));
    });

    ok('checkout module present', () => {
        assert.strictEqual(typeof win2.PB_CHECKOUT.start, 'function');
    });

    win2.close();

    /* ================= ORDER SUCCESS ================= */
    console.log('order-success.html:');
    const p3 = await loadPage('order-success.html');
    const doc3 = p3.dom.window.document;

    ok('no uncaught page errors', () => {
        assert.deepStrictEqual(p3.errors, []);
    });

    ok('renders confirmation state', () => {
        assert.strictEqual(doc3.getElementById('os-ref').textContent, 'Order confirmed');
    });

    p3.dom.window.close();

    /* ================= CHECKOUT ================= */
    console.log('checkout.html:');

    const seedCart = `localStorage.setItem('pb_cart_v1', JSON.stringify({
        lines: [{ id: 'choice', qty: 1, subscription: false }],
        coupon: ''
    }));`;

    const p4 = await loadPage('checkout.html', seedCart);
    const win4 = p4.dom.window;
    const doc4 = win4.document;

    ok('no uncaught page errors', () => {
        assert.deepStrictEqual(p4.errors, []);
    });

    ok('renders the order summary from the cart', () => {
        const lines = doc4.getElementById('co-lines').textContent;
        assert.ok(lines.includes('The Choice'), 'line item missing: ' + lines);
        const totals = doc4.getElementById('co-totals').textContent;
        assert.ok(totals.includes('₹799'), 'subtotal missing: ' + totals);
        assert.ok(totals.includes('FREE'), 'shipping row missing');
        assert.ok(totals.includes('Total'));
    });

    ok('form visible, pay button armed, empty state hidden', () => {
        assert.strictEqual(doc4.getElementById('co-form').hidden, false);
        assert.strictEqual(doc4.getElementById('co-pay').hidden, false);
        assert.strictEqual(doc4.getElementById('co-empty').hidden, true);
        assert.ok(doc4.getElementById('co-secure').textContent.includes('Razorpay'));
    });

    ok('phone/pincode inputs strip non-digits', () => {
        const phone = doc4.getElementById('co-phone');
        phone.value = '98abc765x43210';
        phone.dispatchEvent(new win4.Event('input', { bubbles: true }));
        assert.strictEqual(phone.value, '9876543210');
        const pin = doc4.getElementById('co-pincode');
        pin.value = '40a0b01';
        pin.dispatchEvent(new win4.Event('input', { bubbles: true }));
        assert.strictEqual(pin.value, '40001');
    });

    ok('invalid submit shows field errors and never starts checkout', () => {
        let started = 0;
        const realStart = win4.PB_CHECKOUT.start;
        win4.PB_CHECKOUT.start = function () { started++; };
        try {
            doc4.getElementById('co-email').value = 'not-an-email';
            doc4.getElementById('co-phone').value = '12345';
            doc4.getElementById('co-pincode').value = '00000';
            doc4.getElementById('co-pay').click();
            assert.strictEqual(started, 0, 'checkout must not start');
            assert.ok(doc4.getElementById('co-form-error').hidden === false);
            assert.ok(doc4.querySelector('.co-field.is-invalid'), 'invalid field not marked');
            assert.ok(doc4.querySelector('.co-err[data-for="phone"]').textContent.length > 0);
        } finally {
            win4.PB_CHECKOUT.start = realStart;
        }
    });

    ok('valid submit hands a clean customer to PB_CHECKOUT', () => {
        let received = null;
        const realStart = win4.PB_CHECKOUT.start;
        win4.PB_CHECKOUT.start = function (customer) { received = customer; };
        try {
            doc4.getElementById('co-email').value = '  Arjun@Example.COM ';
            doc4.getElementById('co-name').value = '  Arjun Sharma ';
            doc4.getElementById('co-phone').value = '9876543210';
            doc4.getElementById('co-address').value = '12 MG Road, Fort';
            doc4.getElementById('co-city').value = 'Mumbai';
            doc4.getElementById('co-state').value = 'Maharashtra';
            doc4.getElementById('co-pincode').value = '400001';
            doc4.getElementById('co-pay').click();

            assert.ok(received, 'start() not called');
            assert.strictEqual(received.email, 'arjun@example.com');
            assert.strictEqual(received.name, 'Arjun Sharma');
            assert.strictEqual(received.pincode, '400001');
            assert.strictEqual(received.phone, '9876543210');
            /* draft persisted for next visit */
            const draft = JSON.parse(win4.localStorage.getItem('pb_customer_v1'));
            assert.strictEqual(draft.email.trim(), 'Arjun@Example.COM');
        } finally {
            win4.PB_CHECKOUT.start = realStart;
        }
    });

    win4.close();

    /* empty cart state */
    const p5 = await loadPage('checkout.html');
    const doc5 = p5.dom.window.document;

    ok('empty cart shows the empty state, hides form + pay', () => {
        assert.deepStrictEqual(p5.errors, []);
        assert.strictEqual(doc5.getElementById('co-empty').hidden, false);
        assert.strictEqual(doc5.getElementById('co-form').hidden, true);
        assert.strictEqual(doc5.getElementById('co-pay').hidden, true);
        assert.ok(doc5.getElementById('co-empty').textContent.includes('empty'));
    });

    p5.dom.window.close();

    console.log('\n' + passed + ' passed' + (process.exitCode ? ' (with failures)' : ''));
}

run().catch((e) => {
    console.error('FATAL:', e);
    process.exit(1);
});
