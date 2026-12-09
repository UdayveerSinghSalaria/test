/* ============================================================
   Pandorah Box — Postgres schema (Neon)
   Apply once with:  psql $DATABASE_URL -f db/schema.sql
   or paste into the Neon SQL Editor. Idempotent.
   ============================================================ */

CREATE TABLE IF NOT EXISTS orders (
    ref                TEXT PRIMARY KEY,              -- pb_<24 hex> — our order reference
    razorpay_order_id  TEXT UNIQUE,                   -- set for one-time payments
    subscription_id    TEXT UNIQUE,                   -- set for Subscribe & Save
    payment_id         TEXT,                          -- set on first successful charge
    status             TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending','paid','failed','refunded','fulfilled','cancelled')),
    mode               TEXT NOT NULL DEFAULT 'payment'
                       CHECK (mode IN ('payment','subscription')),
    items              JSONB NOT NULL,
    customer           JSONB NOT NULL,
    totals             JSONB NOT NULL,
    coupon             TEXT,
    failure_reason     TEXT,
    tracking           TEXT,                          -- courier + AWB, set in admin (Phase 2)
    email_sent_at      TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    paid_at            TIMESTAMPTZ,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_events (
    event_key    TEXT PRIMARY KEY,                    -- event:entityId — dedupe ledger
    event        TEXT NOT NULL,
    payload      JSONB,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_status_idx   ON orders (status);
CREATE INDEX IF NOT EXISTS orders_created_idx  ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS orders_payment_idx  ON orders (payment_id);
