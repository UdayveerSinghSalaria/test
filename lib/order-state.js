/* ============================================================
   ORDER STATE MACHINE — single source of truth for allowed
   status transitions. The Neon store derives its SQL WHERE
   clause from this map; the in-memory store checks it directly.
   ============================================================ */
'use strict';

const STATUS = {
    PENDING: 'pending',
    PAID: 'paid',
    FAILED: 'failed',
    REFUNDED: 'refunded',
    FULFILLED: 'fulfilled',
    CANCELLED: 'cancelled'
};

/* target status → statuses it may transition from.
   paid/failed are driven by verify + webhooks (whoever wins the
   compare-and-set sends the confirmation email — exactly once). */
const ALLOWED_FROM = {
    paid:      ['pending', 'failed'],   // payment.captured can follow payment.failed
    failed:    ['pending'],
    refunded:  ['paid', 'fulfilled'],
    fulfilled: ['paid'],
    cancelled: ['pending']              // subscription cancelled before first charge
};

function allowedFrom(to) {
    return (ALLOWED_FROM[to] || []).slice();
}

function canTransition(from, to) {
    return allowedFrom(to).indexOf(from) !== -1;
}

module.exports = { STATUS, allowedFrom, canTransition };
