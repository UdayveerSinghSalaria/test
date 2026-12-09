/* ============================================================
   PANDORAH BOX — CHECKOUT
   Entry point for every "checkout" button. Without a customer
   it routes to checkout.html; with one it talks to
   /api/checkout (persists the order + creates the Razorpay
   order/subscription) and /api/verify (confirms the
   signature), then hands off to Razorpay Checkout.js.
   ============================================================ */
(function () {
    'use strict';

    var BASE = document.body.getAttribute('data-base') || '';
    var scriptPromise = null;
    var busy = false;

    function loadRazorpayScript() {
        if (window.Razorpay) return Promise.resolve();
        if (scriptPromise) return scriptPromise;
        scriptPromise = new Promise(function (resolve, reject) {
            var s = document.createElement('script');
            s.src = 'https://checkout.razorpay.com/v1/checkout.js';
            s.async = true;
            s.onload = resolve;
            s.onerror = function () {
                scriptPromise = null;
                reject(new Error('Could not load Razorpay. Check your connection.'));
            };
            document.head.appendChild(s);
        });
        return scriptPromise;
    }

    function post(url, payload) {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                if (!res.ok) throw new Error((data && data.error) || 'Something went wrong.');
                return data;
            });
        });
    }

    /* start(customer)
       - no customer  → this is a "go checkout" signal from any entry
         point (cart drawer, Buy Now, hero CTA): navigate to the
         checkout page, which collects shipping details and calls
         back with them.
       - with customer → validate, price, POST /api/checkout, open
         Razorpay. */
    function start(customer) {
        if (busy) return;

        /* ---------- shipping details live on checkout.html ---------- */
        if (!customer) {
            if (/checkout\.html$/.test(location.pathname)) {
                /* already here (e.g. drawer's Checkout button) — nudge
                   the user to the form instead of a dead end */
                var formEl = document.getElementById('co-form');
                if (formEl) {
                    formEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    var first = document.getElementById('co-email');
                    if (first && !first.value) setTimeout(function () { first.focus(); }, 400);
                }
                return;
            }
            location.href = BASE + 'checkout.html';
            return;
        }

        var check = (window.PB_VALIDATE || {}).validateCustomer;
        if (check) {
            var v = check(customer);
            if (!v.ok) {
                bail((v.errors && v.errors[0]) || 'Check your shipping details.');
                return;
            }
            customer = v.customer;
        }

        var cart = window.PB_CART.get();

        /* Client-side pre-validation (server re-prices anyway). */
        var priced = window.PB_PRICING.priceCart(cart.lines, { coupon: cart.coupon });
        if (!priced.valid) {
            bail(priced.error);
            return;
        }

        /* Subscription carts must be a single product — explain up front. */
        if (priced.mode === 'subscription' && cart.lines.length > 1) {
            bail('Subscribe & Save works on a single product per order.');
            return;
        }

        busy = true;
        window.PB_CART.setCheckoutState(true);

        post('/api/checkout', { items: cart.lines, coupon: cart.coupon, customer: customer })
            .then(function (data) {
                return loadRazorpayScript().then(function () { return data; });
            })
            .then(function (data) {
                openModal(data, priced);
            })
            .catch(function (err) {
                bail(err.message || 'Could not start checkout.');
            });
    }

    /* Reset the busy flag, tell the user, and let any page-level UI
       (checkout.html's pay button) re-arm itself. */
    function bail(message) {
        busy = false;
        window.PB_CART.setCheckoutState(false);
        if (message) window.PB_CART.toast(message);
        document.dispatchEvent(new CustomEvent('pb:checkout-error'));
    }

    function openModal(data, priced) {
        var isSubscription = data.type === 'subscription';
        var description = isSubscription
            ? 'Subscribe & Save — delivered every ' + CATALOG_SUB_DAYS() + ' days'
            : priced.lines.map(function (l) { return l.name + (l.qty > 1 ? ' ×' + l.qty : ''); }).join(', ');

        var options = {
            key: data.keyId,
            amount: data.amount,
            currency: 'INR',
            name: 'Pandorah Box',
            description: description,
            image: location.origin + '/' + 'theChoice_thumbnail.png',
            prefill: {},
            notes: data.notes || {},
            theme: { color: '#A31C1B' },
            handler: function (response) {
                verifyPayment(response, data, priced);
            },
            modal: {
                ondismiss: function () {
                    bail('Payment cancelled — your box is still waiting.');
                }
            }
        };

        if (isSubscription) {
            options.subscription_id = data.subscriptionId;
            delete options.order_id;
        } else {
            options.order_id = data.orderId;
        }

        try {
            var rzp = new window.Razorpay(options);
            rzp.on('payment.failed', function (response) {
                var reason = (response.error && response.error.description) || 'Payment failed.';
                bail(reason);
            });
            rzp.open();
        } catch (e) {
            bail('Could not open payment window.');
        }
    }

    function verifyPayment(response, data, priced) {
        post('/api/verify', {
            paymentId: response.razorpay_payment_id,
            signature: response.razorpay_signature,
            orderId: response.razorpay_order_id || data.orderId || null,
            subscriptionId: response.razorpay_subscription_id || data.subscriptionId || null
        }).then(function (result) {
            if (!result.ok) throw new Error('Payment verification failed. Contact support with your payment ID.');

            /* Record the order locally for the confirmation page, then reset. */
            try {
                sessionStorage.setItem('pb_last_order', JSON.stringify({
                    ref: result.ref || data.orderId || data.subscriptionId || '',
                    paymentId: response.razorpay_payment_id,
                    mode: priced.mode,
                    total: priced.total,
                    lines: priced.lines.map(function (l) {
                        return { name: l.name, qty: l.qty, subscription: l.subscription, lineTotal: l.lineTotal };
                    }),
                    savings: priced.bundleSavings + priced.couponSavings + priced.subscriptionSavings,
                    at: Date.now()
                }));
            } catch (e) { /* ignore */ }

            window.PB_CART.clear();
            busy = false;
            window.PB_CART.setCheckoutState(false);
            location.href = BASE + 'order-success.html?ref=' + encodeURIComponent(result.ref || '') +
                '&amt=' + encodeURIComponent(priced.total * 100);
        }).catch(function (err) {
            bail(err.message || 'Verification failed.');
        });
    }

    function CATALOG_SUB_DAYS() {
        var cfg = window.PB_CATALOG && window.PB_CATALOG.CONFIG;
        return (cfg && cfg.subscription && cfg.subscription.minIntervalDays) || 30;
    }

    window.PB_CHECKOUT = { start: start };
})();
