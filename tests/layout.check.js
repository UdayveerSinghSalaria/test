/* ============================================================
   LAYOUT VALIDATION — headless Chromium via Playwright.
   Verifies the three UI fixes in a real rendering engine:
     1. hero content clears the fixed navbar (desktop + mobile)
     2. hero CTA buttons render and are clickable
     3. product cards / bundle strip have consistent 2.5rem gaps
   Run: npm run test:layout   (first time: npx playwright install chromium)
   ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(os.tmpdir(), 'pandorah-layout-shots');

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
    '.ico': 'image/x-icon'
};

function startServer() {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const urlPath = decodeURIComponent(req.url.split('?')[0]);
            let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
            const file = path.join(ROOT, rel);
            if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                return res.end('not found');
            }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
            fs.createReadStream(file).pipe(res);
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
    if (ok) {
        passed++;
        console.log('  \u2713 ' + name);
    } else {
        failed++;
        console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
    }
}

async function main() {
    const { chromium } = require('playwright');
    const server = await startServer();
    const base = 'http://127.0.0.1:' + server.address().port;
    fs.mkdirSync(SHOT_DIR, { recursive: true });

    const browser = await chromium.launch();

    const VIEWPORTS = [
        { name: 'desktop-1440x900', width: 1440, height: 900, desktop: true },
        { name: 'mobile-390x844', width: 390, height: 844, desktop: false }
    ];

    try {
        for (const vp of VIEWPORTS) {
            console.log('\n' + vp.name + ':');
            const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
            await page.goto(base + '/index.html', { waitUntil: 'networkidle', timeout: 30000 });

            // loading screen: 800ms + 400ms + 1000ms teardown, then hero entrance ~1.2s
            await page.waitForFunction(() => {
                const ls = document.getElementById('loading-screen');
                return ls && ls.style.display === 'none';
            }, { timeout: 10000 }).catch(() => {});
            await page.waitForTimeout(1800);

            const m = await page.evaluate(() => {
                const rect = (sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return null;
                    const b = el.getBoundingClientRect();
                    return { top: b.top, bottom: b.bottom, height: b.height };
                };
                return {
                    header: rect('#site-header'),
                    title: rect('.main-title'),
                    heroCta: rect('.hero-cta'),
                    heroAdd: rect('.hero-cta [data-add]'),
                    heroBuy: rect('.hero-cta [data-buy]'),
                    cardImg: rect('.carousel-cards .card img'),
                    cards: Array.from(document.querySelectorAll('.product-card-full')).map((el) => {
                        const b = el.getBoundingClientRect();
                        return { top: b.top, bottom: b.bottom };
                    }),
                    bundle: rect('.bundle-strip'),
                    scroll: rect('#scroll-indicator'),
                    titleOpacity: getComputedStyle(document.querySelector('.main-title')).opacity,
                    vh: window.innerHeight
                };
            });

            const headerBottom = m.header ? m.header.bottom : null;

            // --- Fix 2: navbar must not overlap hero content ---
            check('header rendered (' + Math.round(headerBottom) + 'px tall)',
                m.header && headerBottom > 0);
            check('hero title clears navbar (title top ' + Math.round(m.title.top) +
                    ' >= header bottom ' + Math.round(headerBottom) + ')',
                m.title && m.title.top >= headerBottom,
                m.title ? 'overlap of ' + Math.round(headerBottom - m.title.top) + 'px' : 'title missing');
            if (m.cardImg) {
                check('carousel thumbnail clears navbar (img top ' + Math.round(m.cardImg.top) + ')',
                    m.cardImg.top >= headerBottom,
                    'overlap of ' + Math.round(headerBottom - m.cardImg.top) + 'px');
            }
            if (m.heroCta) {
                check('hero CTA row visible below description (top ' + Math.round(m.heroCta.top) + ')',
                    m.heroCta.top >= headerBottom && m.heroCta.height > 0);
            }

            // --- Fix 1: hero CTAs present, sized, clickable ---
            check('hero ADD TO CART button rendered', m.heroAdd && m.heroAdd.height >= 36);
            check('hero BUY NOW button rendered', m.heroBuy && m.heroBuy.height >= 36);
            await page.click('.hero-cta [data-add]').catch(() => {});
            const afterAdd = await page.evaluate(() => ({
                count: (window.PB_CART && window.PB_CART.count()) || 0,
                drawerOpen: document.getElementById('pb-cart').classList.contains('open')
            }));
            check('hero ADD TO CART click works (cart count ' + afterAdd.count + ', drawer opens)',
                afterAdd.count >= 1 && afterAdd.drawerOpen);
            await page.evaluate(() => { if (window.PB_CART) window.PB_CART.close(); });

            // --- Fix 3: consistent vertical spacing in the products section ---
            if (m.cards.length >= 2 && m.bundle) {
                const gapCards = m.cards[1].top - m.cards[0].bottom;
                const gapBundle = m.bundle.top - m.cards[m.cards.length - 1].bottom;
                check('card-to-card gap = 2.5rem (40px) \u2192 ' + Math.round(gapCards) + 'px',
                    Math.abs(gapCards - 40) <= 6, Math.round(gapCards) + 'px');
                check('card-to-bundle gap = 2.5rem (40px) \u2192 ' + Math.round(gapBundle) + 'px',
                    Math.abs(gapBundle - 40) <= 6, Math.round(gapBundle) + 'px');
            }

            // --- scroll indicator visible at fold (desktop only; hidden <=768 by design) ---
            if (vp.desktop && m.scroll) {
                check('scroll indicator within viewport (bottom ' +
                        Math.round(m.scroll.bottom) + ' <= ' + m.vh + ')',
                    m.scroll.bottom <= m.vh + 1, Math.round(m.scroll.bottom - m.vh) + 'px below fold');
            }

            check('hero entrance animation completed (opacity ' + m.titleOpacity + ')',
                m.titleOpacity === '1');

            const shot = path.join(SHOT_DIR, vp.name + '.png');
            await page.screenshot({ path: shot });
            console.log('  screenshot: ' + shot);

            await page.close();
        }
    } finally {
        await browser.close();
        server.close();
    }

    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
}

main().catch((e) => {
    console.error('FATAL:', e);
    process.exit(1);
});
