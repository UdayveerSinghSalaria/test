/* ============================================================
   ORDERS REPOSITORY — the only writer for `orders`.
   Drivers:
     - neon   : real DB (default when DATABASE_URL is set)
     - memory : in-process map (tests + DB_DRIVER=memory dev)
   Both share the lib/order-state.js transition table.
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { STATUS, allowedFrom, canTransition } = require('./order-state');

/* ---------------- shared helpers ---------------- */

function json(row) {
    if (!row) return row;
    const out = Object.assign({}, row);
    for (const k of ['items', 'customer', 'totals', 'payload']) {
        if (typeof out[k] === 'string') {
            try { out[k] = JSON.parse(out[k]); } catch (e) { /* keep raw */ }
        }
    }
    return out;
}

/* ---------------- in-memory driver ----------------
   opts.file makes it DEV-PERSISTENT: `netlify dev` runs every
   function invocation in a fresh worker thread (no shared
   globalThis), so checkout/verify/webhook only see each other's
   writes through a small JSON file. Unit tests use the pure
   in-memory form (no file) for speed and isolation. */

function createMemoryStore(opts) {
    const file = opts && opts.file;
    const orders = new Map();
    const events = new Set();

    function reload() {
        if (!file) return;
        try {
            const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
            orders.clear();
            (raw.orders || []).forEach((r) => orders.set(r.ref, r));
            events.clear();
            (raw.events || []).forEach((k) => events.add(k));
        } catch (e) { /* missing/corrupt file = empty store */ }
    }

    function persist() {
        if (!file) return;
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({
                orders: Array.from(orders.values()),
                events: Array.from(events)
            }));
        } catch (e) { /* dev-only best effort */ }
    }

    return {
        driver: 'memory',

        async createOrder(rec) {
            reload();
            if (orders.has(rec.ref)) {
                const err = new Error('duplicate order ref: ' + rec.ref);
                err.code = 'duplicate';
                throw err;
            }
            const now = new Date().toISOString();
            const row = Object.assign({
                status: STATUS.PENDING,
                mode: 'payment',
                coupon: null,
                razorpay_order_id: null,
                subscription_id: null,
                payment_id: null,
                failure_reason: null,
                tracking: null,
                email_sent_at: null,
                paid_at: null,
                created_at: now,
                updated_at: now
            }, rec, { created_at: now, updated_at: now });
            orders.set(rec.ref, row);
            persist();
            return Object.assign({}, row);
        },

        async getOrder(ref) {
            reload();
            const row = orders.get(ref);
            return row ? Object.assign({}, row) : null;
        },

        async findByRazorpayOrder(orderId) {
            reload();
            for (const row of orders.values()) {
                if (row.razorpay_order_id === orderId) return Object.assign({}, row);
            }
            return null;
        },

        async findByPayment(paymentId) {
            reload();
            for (const row of orders.values()) {
                if (row.payment_id === paymentId) return Object.assign({}, row);
            }
            return null;
        },

        async listOrders(limit) {
            reload();
            const all = Array.from(orders.values());
            all.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
            return all.slice(0, limit || 100).map((r) => Object.assign({}, r));
        },

        /* compare-and-set on status; returns the updated row when this
           caller won the transition, null when someone else already did
           or the transition is illegal (mirrors the Neon WHERE clause). */
        async transition(ref, to, patch) {
            reload();
            const row = orders.get(ref);
            if (!row) return null;
            if (row.status === to) return null;          // already there
            if (!canTransition(row.status, to)) return null; // illegal → no-op
            Object.assign(row, patch || {}, {
                status: to,
                updated_at: new Date().toISOString()
            });
            if (to === STATUS.PAID && !row.paid_at) row.paid_at = new Date().toISOString();
            persist();
            return Object.assign({}, row);
        },

        async markEmailSent(ref) {
            reload();
            const row = orders.get(ref);
            if (row) {
                row.email_sent_at = new Date().toISOString();
                persist();
            }
        },

        async attach(ref, ids) {
            reload();
            const row = orders.get(ref);
            if (!row) return null;
            if (ids.razorpay_order_id) row.razorpay_order_id = ids.razorpay_order_id;
            if (ids.subscription_id) row.subscription_id = ids.subscription_id;
            row.updated_at = new Date().toISOString();
            persist();
            return Object.assign({}, row);
        },

        /* idempotency ledger: first caller gets true, repeats get false */
        async recordEvent(eventKey, event, payload) {
            reload();
            if (events.has(eventKey)) return false;
            events.add(eventKey);
            persist();
            return true;
        }
    };
}

/* ---------------- neon driver ---------------- */

function createNeonStore() {
    const db = require('./db');

    return {
        driver: 'neon',

        async createOrder(rec) {
            const row = await db.query(
                `INSERT INTO orders
                   (ref, razorpay_order_id, subscription_id, status, mode,
                    items, customer, totals, coupon)
                 VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9)
                 RETURNING *`,
                [
                    rec.ref,
                    rec.razorpay_order_id || null,
                    rec.subscription_id || null,
                    rec.status || STATUS.PENDING,
                    rec.mode || 'payment',
                    JSON.stringify(rec.items),
                    JSON.stringify(rec.customer),
                    JSON.stringify(rec.totals),
                    rec.coupon || null
                ]
            );
            return json(row[0]);
        },

        async getOrder(ref) {
            const rows = await db.query('SELECT * FROM orders WHERE ref = $1', [ref]);
            return json(rows[0]);
        },

        async findByRazorpayOrder(orderId) {
            const rows = await db.query(
                'SELECT * FROM orders WHERE razorpay_order_id = $1', [orderId]
            );
            return json(rows[0]);
        },

        async findByPayment(paymentId) {
            const rows = await db.query(
                'SELECT * FROM orders WHERE payment_id = $1 LIMIT 1', [paymentId]
            );
            return json(rows[0]);
        },

        async listOrders(limit) {
            const rows = await db.query(
                'SELECT * FROM orders ORDER BY created_at DESC LIMIT $1',
                [limit || 100]
            );
            return rows.map(json);
        },

        async transition(ref, to, patch) {
            const allowed = allowedFrom(to);
            if (!allowed.length) {
                const err = new Error('unknown target status: ' + to);
                err.code = 'illegal_transition';
                throw err;
            }
            const p = patch || {};
            const rows = await db.query(
                `UPDATE orders
                    SET status = $2,
                        payment_id            = COALESCE($3, payment_id),
                        subscription_id       = COALESCE($4, subscription_id),
                        failure_reason        = COALESCE($5, failure_reason),
                        tracking              = COALESCE($6, tracking),
                        paid_at = CASE WHEN $2 = 'paid' AND paid_at IS NULL
                                       THEN now() ELSE paid_at END,
                        updated_at = now()
                  WHERE ref = $1
                    AND status = ANY($7::text[])
                  RETURNING *`,
                [
                    ref, to,
                    p.payment_id || null,
                    p.subscription_id || null,
                    p.failure_reason || null,
                    p.tracking || null,
                    allowed
                ]
            );
            return json(rows[0]);
        },

        async markEmailSent(ref) {
            await db.query(
                'UPDATE orders SET email_sent_at = now() WHERE ref = $1 AND email_sent_at IS NULL',
                [ref]
            );
        },

        async attach(ref, ids) {
            const rows = await db.query(
                `UPDATE orders
                    SET razorpay_order_id = COALESCE($2, razorpay_order_id),
                        subscription_id    = COALESCE($3, subscription_id),
                        updated_at = now()
                  WHERE ref = $1
                  RETURNING *`,
                [ref, ids.razorpay_order_id || null, ids.subscription_id || null]
            );
            return json(rows[0]);
        },

        async recordEvent(eventKey, event, payload) {
            try {
                await db.query(
                    `INSERT INTO webhook_events (event_key, event, payload)
                     VALUES ($1,$2,$3::jsonb)`,
                    [eventKey, event, JSON.stringify(payload || null)]
                );
                return true;
            } catch (e) {
                if (e && (e.code === '23505' || /duplicate key/i.test(String(e.message)))) {
                    return false;                      // already processed
                }
                throw e;
            }
        }
    };
}

/* ---------------- selection ---------------- */

let store = null;

/* Dev store location: project-local .netlify/ (gitignored), or an
   explicit override for tests/tools. */
function devStoreFile() {
    if (process.env.PB_STORE_FILE) return process.env.PB_STORE_FILE;
    return path.join(process.cwd(), '.netlify', 'pb-dev-store.json');
}

function getStore() {
    if (store) return store;
    const driver = process.env.DB_DRIVER;
    if (driver === 'memory') {
        /* file-backed: netlify dev runs each invocation in a fresh
           worker thread, so the JSON file is the shared state */
        store = createMemoryStore({ file: devStoreFile() });
    } else if (driver === 'neon' || process.env.DATABASE_URL) {
        store = createNeonStore();
    } else {
        const err = new Error(
            'Database is not configured. Set DATABASE_URL (Neon) or DB_DRIVER=memory.'
        );
        err.code = 'not_configured';
        throw err;
    }
    return store;
}

/* Test / dev seams */
function setStore(s) { store = s; }
function resetStore() { store = null; }

module.exports = {
    STATUS,
    getStore,
    setStore,
    resetStore,
    createMemoryStore,
    createNeonStore
};
