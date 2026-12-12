/**
 * B15-30 / INV-140 -- the sticky header's Call, Set Callback and Finish Call at 1280 and 768 px (Captain GO 2026-12-02,
 * after the AirDroid suite caught the compact Call moving). The REAL app against the LOCAL resume walk server:
 *   node scripts/harness/seller-call-resume-walk/serve.cjs <port>
 *   node scripts/test-b15-30-header-actions.cjs <port>
 * At each width, at the top and scrolled down: the three are visible, inside the window, do not overlap, and each is the
 * element actually under its own centre (clickable); Set Callback opens the scheduler (no write) and Cancel closes it;
 * Finish Call reaches Save & Finish. The compact Call keeps the right edge of the header row.
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const PORT = Number(process.argv[2]);
if (!Number.isInteger(PORT) || (PORT >= 5173 && PORT <= 5179)) { console.error(`FAIL  give your own walk server's port; got ${process.argv[2]}`); process.exit(2); }
const BASE = `http://127.0.0.1:${PORT}`;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 700)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  for (const width of [1280, 768]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
    await page.goto(`${BASE}/contacts/alexMorganContact/seller-call?deal=alexMorgan-juniper`, { timeout: 120000 });
    await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await page.waitForTimeout(1500);
    const measure = () => page.evaluate(() => {
      const ids = ['seller-call-set-callback', 'seller-call-finish-call', 'seller-call-compact-call-slot'];
      const out = {};
      for (const id of ids) {
        const el = document.querySelector(`[data-testid="${id}"]`);
        const target = id === 'seller-call-compact-call-slot' ? (el && el.querySelector('button')) || el : el;
        if (!target) { out[id] = null; continue; }
        const r = target.getBoundingClientRect();
        const hit = r.width && r.height ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
        out[id] = { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height),
          visible: getComputedStyle(target).visibility !== 'hidden' && r.width > 0 && r.height > 0, onTop: !!hit && (hit === target || target.contains(hit)) };
      }
      out.vw = window.innerWidth;
      return out;
    });
    const overlap = (a, b) => a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const where of ['top', 'scrolled']) {
      if (where === 'scrolled') {
        await page.evaluate(() => { const m = document.querySelector('main') || document.scrollingElement; m.scrollTop = Math.min(1400, m.scrollHeight); window.scrollTo(0, 1400); });
        await page.waitForTimeout(600);
      }
      const m = await measure();
      const sc = m['seller-call-set-callback'], fc = m['seller-call-finish-call'], call = m['seller-call-compact-call-slot'];
      check(`${width}px ${where}: Set Callback and Finish Call visible, inside the window and clickable`, sc && fc && sc.visible && fc.visible && sc.onTop && fc.onTop && sc.left >= 0 && fc.right <= m.vw, m);
      check(`${width}px ${where}: they do not overlap each other or the Call slot`, !overlap(sc, fc) && !overlap(sc, call) && !overlap(fc, call), m);
      check(`${width}px ${where}: the Call slot keeps the right of the row`, !call || call.w === 0 || (call.left >= fc.right - 1), m);
      if (call && call.visible && call.w > 0) check(`${width}px ${where}: the compact Call is clickable where shown`, call.onTop, m);
    }
    const w0 = await page.evaluate(() => fetch('/__walk/state').then((r) => r.json()).then((s) => s.writeLog.length));
    await page.getByTestId('seller-call-set-callback').click(); await page.getByTestId('sc-scheduler').waitFor({ timeout: 10000 });
    await page.getByTestId('sc-sched-cancel').click(); await page.waitForTimeout(400);
    const w1 = await page.evaluate(() => fetch('/__walk/state').then((r) => r.json()).then((s) => s.writeLog.length));
    check(`${width}px: Set Callback opens the scheduler; Cancel closes it; no write`, (await page.getByTestId('sc-scheduler').count()) === 0 && w1 === w0);
    await page.getByTestId('seller-call-finish-call').click(); await page.waitForTimeout(800);
    check(`${width}px: Finish Call reaches Save & Finish`, (await page.getByTestId('sc-card').getAttribute('data-question')) === 'summary' && (await page.getByTestId('sc-research-finish').isVisible()));
    await page.screenshot({ path: `C:/IAOS/jeff/scratch/al-out/cx/header-${width}.png` });
    await ctx.close();
  }
  check('no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\nB15-30 header actions: ${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
