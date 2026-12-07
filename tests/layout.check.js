/* ============================================================
   LAYOUT VALIDATION — headless Chromium via Playwright.
   Verifies in a real rendering engine:
     1. navbar never overlaps hero content (multi-viewport probe)
     2. hero CTA group centered (relative to hero column + toggle cards)
     3. three buttons work: ADD TO CART, BUY NOW, VIEW (SKU-aware routing)
     4. product info architecture: sections moved off the landing page
        and isolated per product page (no cross-SKU contamination)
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
            const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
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

async function waitForHero(page) {
    // loading screen: 800ms + 400ms + 1000ms teardown, then hero entrance ~1.2s
    await page.waitForFunction(() => {
        const ls = document.getElementById('loading-screen');
        return ls && ls.style.display === 'none';
    }, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1800);
}

async function main() {
    const { chromium } = require('playwright');
    const server = await startServer();
    const base = 'http://127.0.0.1:' + server.address().port;
    fs.mkdirSync(SHOT_DIR, { recursive: true });

    const browser = await chromium.launch();

    const VIEWPORTS = [
        { name: 'desktop-1440x900', width: 1440, height: 900, desktop: true, stacked: false },
        { name: 'laptop-1366x768', width: 1366, height: 768, desktop: true, stacked: false },
        { name: 'laptop-1280x640', width: 1280, height: 640, desktop: true, stacked: false },
        { name: 'tablet-1024x768', width: 1024, height: 768, desktop: false, stacked: true },
        { name: 'tablet-768x1024', width: 768, height: 1024, desktop: false, stacked: true },
        { name: 'mobile-390x844', width: 390, height: 844, desktop: false, stacked: true }
    ];

    try {
        /* ================= HERO / CTA / NAVBAR PER VIEWPORT ================= */
        for (const vp of VIEWPORTS) {
            console.log('\n' + vp.name + ':');
            const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
            await page.goto(base + '/index.html', { waitUntil: 'networkidle', timeout: 30000 });
            await waitForHero(page);

            const m = await page.evaluate(() => {
                const r = (sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return null;
                    const b = el.getBoundingClientRect();
                    return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height };
                };
                return {
                    header: r('#site-header'),
                    title: r('.main-title'),
                    cardImg: r('.carousel-cards .card img'),
                    heroLeft: r('.hero-left'),
                    cta: r('.hero-cta'),
                    ctaBtns: Array.from(document.querySelectorAll('.hero-cta > *')).map(el => {
                        const b = el.getBoundingClientRect();
                        return { label: (el.textContent || '').trim(), left: b.left, right: b.right, height: b.height };
                    }),
                    cards: r('.carousel-cards'),
                    viewHref: (document.querySelector('.hero-cta [data-view]') || {}).href || null,
                    titleOpacity: getComputedStyle(document.querySelector('.main-title')).opacity
                };
            });

            const hb = m.header ? m.header.bottom : null;
            check('header rendered (' + Math.round(hb) + 'px)', m.header && hb > 0);
            check('hero title clears navbar (top ' + Math.round(m.title.top) + ')',
                m.title.top >= hb, 'overlap ' + Math.round(hb - m.title.top) + 'px');
            if (m.cardImg) {
                check('carousel thumbnail clears navbar (top ' + Math.round(m.cardImg.top) + ')',
                    m.cardImg.top >= hb, 'overlap ' + Math.round(hb - m.cardImg.top) + 'px');
            }

            /* --- CTA centering --- */
            const ctaCenter = (m.cta.left + m.cta.right) / 2;
            const leftCenter = (m.heroLeft.left + m.heroLeft.right) / 2;
            check('CTA group centered in hero column (\u0394' + Math.round(Math.abs(ctaCenter - leftCenter)) + 'px)',
                Math.abs(ctaCenter - leftCenter) <= 10);
            if (vp.stacked && m.cards) {
                const cardsCenter = (m.cards.left + m.cards.right) / 2;
                check('CTA group aligned with toggle cards below (\u0394' + Math.round(Math.abs(ctaCenter - cardsCenter)) + 'px)',
                    Math.abs(ctaCenter - cardsCenter) <= 40, Math.round(Math.abs(ctaCenter - cardsCenter)) + 'px off');
            }

            /* --- three buttons present, sized --- */
            check('three hero buttons (' + m.ctaBtns.map(b => b.label).join(' | ') + ')',
                m.ctaBtns.length === 3 && m.ctaBtns.every(b => b.height >= 36));
            check('VIEW targets default SKU (consequence)',
                m.viewHref && m.viewHref.endsWith('/product/consequence.html'));

            /* --- screenshot before interactions --- */
            const shot = path.join(SHOT_DIR, vp.name + '.png');
            await page.screenshot({ path: shot });

            /* --- ADD TO CART still works --- */
            await page.click('.hero-cta [data-add]').catch(() => {});
            const afterAdd = await page.evaluate(() => ({
                count: (window.PB_CART && window.PB_CART.count()) || 0,
                drawerOpen: document.getElementById('pb-cart').classList.contains('open')
            }));
            check('ADD TO CART click works (count ' + afterAdd.count + ', drawer opens)',
                afterAdd.count >= 1 && afterAdd.drawerOpen);
            await page.evaluate(() => { if (window.PB_CART) window.PB_CART.close(); });

            /* --- toggle retargets all three actions; VIEW routes correctly --- */
            await page.click('.carousel-cards .card[data-theme="gray"]');
            await page.waitForTimeout(200); // swapContentBlocks runs synchronously on click
            const afterSwitch = await page.evaluate(() => ({
                add: document.querySelector('.hero-cta [data-add]').getAttribute('data-add'),
                buy: document.querySelector('.hero-cta [data-buy]').getAttribute('data-buy'),
                view: document.querySelector('.hero-cta [data-view]').getAttribute('href')
            }));
            check('toggle THE CHOICE retargets ADD/BUY/VIEW (choice/choice/' + afterSwitch.view + ')',
                afterSwitch.add === 'choice' && afterSwitch.buy === 'choice' &&
                afterSwitch.view === 'product/choice.html');

            await Promise.all([
                page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null),
                page.click('.hero-cta [data-view]')
            ]);
            const viewOk = page.url().endsWith('/product/choice.html');
            check('VIEW navigates to product/choice.html', viewOk, page.url());
            if (viewOk) {
                const pageHas = await page.evaluate(() => ({
                    ing: !!document.getElementById('ingredients'),
                    taste: !!document.getElementById('taste'),
                    tasteText: (document.querySelector('#taste') || {}).textContent || ''
                }));
                check('choice page shows its own sections after VIEW',
                    pageHas.ing && pageHas.taste && pageHas.tasteText.includes('The taste of choice.'));
            }
            await page.close();
        }

        /* ================= CONTENT ARCHITECTURE ================= */
        console.log('\ncontent architecture:');

        const p1 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await p1.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
        const landing = await p1.evaluate(() => ({
            ingredients: !!document.getElementById('ingredients'),
            taste: !!document.getElementById('taste'),
            blocks: document.querySelectorAll('.product-ingredients, .product-flavors').length,
            navDead: document.querySelectorAll('a[href="#ingredients"], a[href="#taste"]').length,
            story: !!document.getElementById('story'),
            products: !!document.getElementById('products'),
            eco: !!document.getElementById('eco'),
            ritual: !!document.getElementById('ritual'),
            bundle: !!document.querySelector('.bundle-strip'),
            heroCards: document.querySelectorAll('.carousel-cards .card').length,
            defaultActive: (document.querySelector('.carousel-cards .card.active') || {}).dataset ?
                document.querySelector('.carousel-cards .card.active').dataset.theme : null
        }));
        check('landing: #ingredients / #taste sections removed',
            !landing.ingredients && !landing.taste);
        check('landing: no product-specific blocks remain', landing.blocks === 0);
        check('landing: no dead #ingredients/#taste nav links', landing.navDead === 0);
        check('landing: other sections intact (story/products/eco/ritual/bundle)',
            landing.story && landing.products && landing.eco && landing.ritual && landing.bundle);
        check('landing: hero toggle intact, CONSEQUENCES default',
            landing.heroCards === 2 && landing.defaultActive === 'wine');
        await p1.close();

        /* --- product page content isolation --- */
        for (const sku of ['consequence', 'choice']) {
            const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            await p.goto(base + '/product/' + sku + '.html', { waitUntil: 'networkidle', timeout: 30000 });
            await p.waitForTimeout(1200);
            const info = await p.evaluate(() => {
                const ingEl = document.getElementById('ingredients');
                const ing = (ingEl || {}).textContent || '';
                const ingHtml = (ingEl || {}).innerHTML || '';
                const taste = (document.getElementById('taste') || {}).textContent || '';
                const hb = (document.getElementById('site-header') || { getBoundingClientRect: () => ({ bottom: 0 }) }).getBoundingClientRect().bottom;
                const crumb = (document.querySelector('.pp-breadcrumb') || { getBoundingClientRect: () => ({ top: 0 }) }).getBoundingClientRect().top;
                return {
                    ing, ingHtml, taste,
                    ingCards: document.querySelectorAll('.ingredient-card').length,
                    flavorCards: document.querySelectorAll('.flavor-card').length,
                    navLinks: document.querySelectorAll('a[href="#ingredients"]').length,
                    formulaLink: (document.querySelector('.pp-ingredients-link') || {}).getAttribute ?
                        document.querySelector('.pp-ingredients-link').getAttribute('href') : null,
                    headerBottom: hb, crumbTop: crumb,
                    counters: document.querySelectorAll('.counter').length
                };
            });
            console.log(' product/' + sku + '.html:');
            check('has #ingredients + #taste sections', !!info.ing.length && !!info.taste.length);
            check('own ingredient cards (' + info.ingCards + ') + flavour cards (' + info.flavorCards + ')',
                info.ingCards > 0 && info.flavorCards > 0);
            check('"See the full formula" points to same-page #ingredients', info.formulaLink === '#ingredients');
            check('breadcrumb clears navbar (top ' + Math.round(info.crumbTop) + ')',
                info.crumbTop >= info.headerBottom);
            if (sku === 'consequence') {
                // doses live in counter data-target attrs (text animates on scroll)
                check('shows CONSEQUENCES formula (L-Citrulline 7200mg)',
                    info.ingHtml.includes('data-target="7200"') && info.ing.includes('L-Citrulline'));
                check('shows CONSEQUENCES flavour', info.taste.includes('The taste of consequence.'));
                check('no CHOICE content mixed in', !info.taste.includes('The taste of choice.') && !info.ingHtml.includes('data-target="3500"'));
            } else {
                check('shows CHOICE formula (L-Citrulline 3500mg, no 7200mg dose)',
                    info.ingHtml.includes('data-target="3500"') && !info.ingHtml.includes('data-target="7200"'));
                check('shows CHOICE flavour', info.taste.includes('The taste of choice.'));
                check('no CONSEQUENCES content mixed in', !info.taste.includes('The taste of consequence.'));
            }
            check('counters wired for animations', info.counters > 0);
            await p.close();
        }

        /* ================= PRODUCT PAGE NAVBAR (tablet probe) ================= */
        for (const vp of [{ w: 1024, h: 768 }, { w: 390, h: 844 }]) {
            const p = await browser.newPage({ viewport: { width: vp.w, height: vp.h } });
            await p.goto(base + '/product/consequence.html', { waitUntil: 'networkidle', timeout: 30000 });
            await p.waitForTimeout(800);
            const r = await p.evaluate(() => {
                const h = document.getElementById('site-header').getBoundingClientRect().bottom;
                const t = document.querySelector('.pp-title').getBoundingClientRect().top;
                return { h, t };
            });
            console.log(' product page @' + vp.w + 'x' + vp.h + ':');
            check('title clears navbar (top ' + Math.round(r.t) + ' >= ' + Math.round(r.h) + ')',
                r.t >= r.h, 'overlap ' + Math.round(r.h - r.t) + 'px');
            await p.close();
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
