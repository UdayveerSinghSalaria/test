/* ============================================================
   DB EXECUTOR — Neon over HTTP (serverless-friendly)
   query(text, params) → rows[]

   - Requires DATABASE_URL (Neon pooled connection string).
   - setQuery()/resetQuery() swap the executor for tests and
     for DB_DRIVER=memory local development.
   ============================================================ */
'use strict';

let executor = null;

function notConfigured() {
    const err = new Error(
        'Database is not configured. Set DATABASE_URL (Neon) in the environment.'
    );
    err.code = 'not_configured';
    return err;
}

function getExecutor() {
    if (executor) return executor;

    const url = process.env.DATABASE_URL;
    if (!url) throw notConfigured();

    const { neon } = require('@neondatabase/serverless');
    const sql = neon(url);
    executor = async (text, params) => sql(text, params);
    return executor;
}

async function query(text, params) {
    return getExecutor()(text, params);
}

/* Test / dev seam */
function setQuery(fn) { executor = fn; }
function resetQuery() { executor = null; }

module.exports = { query, setQuery, resetQuery, notConfigured };
