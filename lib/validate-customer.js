/* ============================================================
   CUSTOMER VALIDATION — checkout payload rules, enforced
   server-side (Netlify functions) AND for instant feedback on
   the checkout page (window.PB_VALIDATE). One implementation,
   no divergence.
   ============================================================ */
(function (root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PB_VALIDATE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    var NAME_MIN = 2;
    var NAME_MAX = 80;
    var ADDRESS_MAX = 200;
    var CITY_MAX = 80;
    var PIN_RE = /^\d{6}$/;
    var PHONE_RE = /^[6-9]\d{9}$/;          // Indian 10-digit mobile

    function clean(v) {
        return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    }

    /**
     * validateCustomer(raw) → { ok: true, customer } | { ok: false, errors[] }
     * customer = { name, email, phone, address, city, pincode, state }
     * Also returns fieldErrors keyed by field for form UIs.
     */
    function validateCustomer(raw) {
        var src = raw && typeof raw === 'object' ? raw : {};
        var errors = [];
        var fieldErrors = {};

        var customer = {
            name: clean(src.name),
            email: clean(src.email).toLowerCase(),
            phone: clean(src.phone),
            address: clean(src.address),
            city: clean(src.city),
            pincode: clean(src.pincode),
            state: clean(src.state)
        };

        if (customer.name.length < NAME_MIN || customer.name.length > NAME_MAX) {
            errors.push('name must be ' + NAME_MIN + '-' + NAME_MAX + ' characters');
            fieldErrors.name = 'Enter a valid name (' + NAME_MIN + '-' + NAME_MAX + ' characters).';
        }
        if (!EMAIL_RE.test(customer.email)) {
            errors.push('valid email is required');
            fieldErrors.email = 'Enter a valid email address.';
        }
        if (!PHONE_RE.test(customer.phone)) {
            errors.push('phone must be a valid 10-digit Indian mobile number');
            fieldErrors.phone = 'Enter a 10-digit mobile number starting with 6-9.';
        }
        if (customer.address.length < 6 || customer.address.length > ADDRESS_MAX) {
            errors.push('address must be 6-' + ADDRESS_MAX + ' characters');
            fieldErrors.address = 'Enter your full address (6+ characters).';
        }
        if (customer.city.length < 2 || customer.city.length > CITY_MAX) {
            errors.push('city is required');
            fieldErrors.city = 'Enter your city.';
        }
        if (!PIN_RE.test(customer.pincode)) {
            errors.push('pincode must be 6 digits');
            fieldErrors.pincode = 'Pincode must be 6 digits.';
        }
        if (!customer.state) {
            errors.push('state is required');
            fieldErrors.state = 'Enter your state.';
        }

        if (errors.length) return { ok: false, errors: errors, fieldErrors: fieldErrors };
        return { ok: true, customer: customer };
    }

    return { validateCustomer: validateCustomer };
});
