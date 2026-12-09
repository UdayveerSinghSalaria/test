/* ============================================================
   ORDER EMAIL — confirmation + shipping notices via Resend.
   Silent no-op when RESEND_API_KEY is absent (local/test),
   unless EMAIL_DRIVER=memory which records sends for tests.
   ============================================================ */
'use strict';

const { formatINR } = require('../js/pricing');

const FROM = process.env.EMAIL_FROM || 'Pandorah Box <orders@pandorahbox.com>';

const sent = [];                        // EMAIL_DRIVER=memory capture

function money(n) { return formatINR(Number(n) || 0); }

function orderLinesHtml(order) {
    const items = (order.items && order.items.lines) || [];
    const rows = items.map(function (l) {
        const name = l.name || l.id;
        const meta = [];
        if (l.subscription) meta.push('Subscribe & Save');
        if (l.qty > 1) meta.push(l.qty + ' × ' + money(l.unitPrice || l.price));
        return '<tr>' +
            '<td style="padding:8px 0;">' + name +
            (meta.length ? '<br><span style="opacity:.6;font-size:12px;">' + meta.join(' · ') + '</span>' : '') +
            '</td>' +
            '<td style="padding:8px 0;text-align:right;">' + money(l.lineTotal != null ? l.lineTotal : (l.price || 0)) + '</td>' +
            '</tr>';
    }).join('');

    const t = order.totals || {};
    const totals = [];
    if (t.subtotal != null) totals.push(['Subtotal', t.subtotal]);
    if (t.bundleSavings) totals.push(['Bundle savings', -t.bundleSavings]);
    if (t.couponSavings) totals.push(['Coupon (' + (order.coupon || '') + ')', -t.couponSavings]);
    if (t.subscriptionSavings) totals.push(['Subscription savings', -t.subscriptionSavings]);
    if (t.shipping) totals.push(['Shipping', t.shipping]);
    const totalRows = totals.map(function (p) {
        return '<tr><td style="padding:4px 0;opacity:.75;">' + p[0] + '</td>' +
            '<td style="padding:4px 0;text-align:right;">' + money(p[1]) + '</td></tr>';
 }).join('');

    return '<table style="width:100%;border-collapse:collapse;">' + rows + '</table>' +
        '<hr style="border:none;border-top:1px solid rgba(255,255,255,.12);margin:16px 0;">' +
        '<table style="width:100%;border-collapse:collapse;">' + totalRows +
        '<tr style="font-weight:700;font-size:18px;"><td style="padding-top:8px;">Total</td>' +
        '<td style="padding-top:8px;text-align:right;">' + money(t.total) + '</td></tr></table>';
}

function wrap(title, bodyHtml) {
    return '<div style="background:#0a0a0a;color:#e8e6e1;font-family:Arial,sans-serif;padding:32px 24px;">' +
        '<div style="max-width:560px;margin:0 auto;">' +
        '<p style="letter-spacing:.3em;font-size:12px;color:#c9a227;text-transform:uppercase;margin:0 0 8px;">Pandorah Box</p>' +
        '<h1 style="font-size:24px;margin:0 0 16px;">' + title + '</h1>' +
        bodyHtml +
        '<p style="margin-top:32px;opacity:.5;font-size:12px;">There is always something left at the bottom.</p>' +
        '</div></div>';
}

function confirmationHtml(order) {
    const c = order.customer || {};
    const greeting = '<p>Hope is on its way, ' + (c.name || '').split(' ')[0] + '.</p>' +
        '<p>Order <strong>' + order.ref + '</strong> is confirmed.</p>' +
        orderLinesHtml(order) +
        '<p style="margin-top:16px;opacity:.75;">Shipping to:<br>' +
        (c.address || '') + '<br>' + (c.city || '') + ' ' + (c.pincode || '') + ', ' + (c.state || '') + '</p>';
    return wrap('Order confirmed.', greeting);
}

function shippingHtml(order) {
    const c = order.customer || {};
    const track = order.tracking ? '<p>Tracking: <strong>' + order.tracking + '</strong></p>' : '';
    return wrap('Your order has shipped.',
        '<p>' + (c.name || '') + ', your order <strong>' + order.ref + '</strong> is on its way.</p>' + track);
}

/**
 * sendOrderEmail(kind, order) → { sent: true } | { sent: false, skipped: reason }
 * kind: 'confirmation' | 'shipped'
 */
async function sendOrderEmail(kind, order) {
    const to = order.customer && order.customer.email;
    if (!to) return { sent: false, skipped: 'no customer email' };

    const html = kind === 'shipped' ? shippingHtml(order) : confirmationHtml(order);
    const subject = kind === 'shipped'
        ? 'Your Pandorah Box order has shipped — ' + order.ref
        : 'Order confirmed — ' + order.ref;

    if (process.env.EMAIL_DRIVER === 'memory') {
        sent.push({ kind: kind, to: to, subject: subject, ref: order.ref, at: Date.now() });
        return { sent: true, driver: 'memory' };
    }

    const key = process.env.RESEND_API_KEY;
    if (!key) return { sent: false, skipped: 'RESEND_API_KEY not set' };

    const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            'Authorization': 'Bearer ' + key,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ from: FROM, to: [to], subject: subject, html: html })
    });

    if (!res.ok) {
        const body = await res.text().catch(function () { return ''; });
        const err = new Error('Resend ' + res.status + ': ' + body.slice(0, 300));
        err.code = 'email_failed';
        throw err;
    }
    return { sent: true, driver: 'resend' };
}

/* test seam */
function getSent() { return sent.slice(); }
function clearSent() { sent.length = 0; }

module.exports = { sendOrderEmail, getSent, clearSent, confirmationHtml };
