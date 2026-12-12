/**
 * Seller Workspace layout, second pass (Captain GO 2026-11-30) -- Property Condition and Comparable Sales (comps collapsed
 * and expanded), half-monitor and maximized: Deal tools sits directly below Previous/Next spanning the list and the work;
 * Call Notes runs down the right column with no scrollbar of its own; a tall notes form never pushes Deal tools down.
 * Runs against a LOCAL walk server (fictional fixture; nothing leaves the machine).
 *   node scripts/test-seller-workspace-layout-v2.cjs [port] [shotsDir]
 */
'use strict';
const path = require('node:path'); const fs = require('node:fs');
const { createRequire } = require('node:module');
const APP = require('node:path').resolve(__dirname, '..'); const PORT = process.argv[2] || '5178'; const OUT = process.argv[3] || require('node:os').tmpdir();
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const BASE = `http://127.0.0.1:${PORT}`;
(async () => {
  const b = await chromium.launch(); const res = []; let fails = 0;
  const C = (n, ok, d) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : ' -- ' + JSON.stringify(d)}`); };
  for (const [name, vw] of [['max', 1920], ['half', 960]]) {
    const page = await (await b.newContext({ viewport: { width: vw, height: 1040 } })).newPage(); page.on('dialog', (d) => d.accept());
    await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
    await page.goto(`${BASE}/contacts/fixtureReadyContact/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await page.waitForTimeout(2500);
    const m = () => page.evaluate(() => { const r = (t) => { const e = document.querySelector(`[data-testid="${t}"]`); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y + scrollY), r: Math.round(b.right), b: Math.round(b.bottom + scrollY), h: Math.round(b.height) }; };
      const notes = document.querySelector('[data-testid="sc-notes-panel"]');
      // the real scroller is an inner element: measure in its coordinates
      return { nav: r('sc-nav'), main: r('sc-main'), notes: r('sc-notes-panel'), dt: r('seller-call-deal-tools'), move: (() => { const ms = [...document.querySelectorAll('[data-testid="sc-move"]')].pop(); const b = ms.getBoundingClientRect(); return { b: Math.round(b.bottom + scrollY) }; })(),
        notesScrolls: notes ? notes.scrollHeight > notes.clientHeight + 1 : null, notesOverflow: notes ? getComputedStyle(notes).overflowY : null,
        dtInsideConversation: !!document.querySelector('[data-testid="sc-below"] [data-testid="seller-call-deal-tools"]') }; });
    for (const tab of ['condition', 'comps-collapsed', 'comps-expanded']) {
      if (tab === 'condition') { await page.getByTestId('sc-activity-condition').click(); await page.waitForTimeout(800); }
      if (tab === 'comps-collapsed') { await page.getByTestId('sc-activity-comps').click(); await page.waitForTimeout(800); }
      if (tab === 'comps-expanded') { await page.getByTestId('arv-csv-input').setInputFiles(path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv')); await page.waitForTimeout(800); await page.getByTestId('arv-file-confirm').click(); await page.waitForTimeout(500); await page.getByTestId('arv-subject-subdivision').fill('FIXTURE PARK'); await page.waitForTimeout(800); }
      // a tall notes form: fill General notes with many lines
      if (name === 'max' && tab === 'condition') { await page.getByTestId('sc-call-notes').fill(Array.from({ length: 40 }, (_, i) => `note line ${i + 1}`).join('\n')); await page.waitForTimeout(300); }
      const v = await m(); res.push({ name, tab, ...v });
      await page.getByTestId('sc-main').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(OUT, `v2-${name}-${tab}.png`), fullPage: false });
      // a second screenshot at the Previous/Next -> Deal tools seam
      await page.evaluate(() => { const ms = [...document.querySelectorAll('[data-testid="sc-move"]')].pop(); ms.scrollIntoView({ block: 'center' }); }); await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, `v2-${name}-${tab}-seam.png`), fullPage: false });
      const tag = `${name} ${tab}`;
      C(`${tag}: Deal tools is inside the conversation grid`, v.dtInsideConversation, v);
      C(`${tag}: Deal tools starts directly below Previous/Next`, v.dt.y - v.move.b >= 0 && v.dt.y - v.move.b <= 40, { move: v.move.b, dt: v.dt.y });
      if (name === 'max') {
        C(`${tag}: Deal tools spans from the left edge of Conversation to the right edge of the work`, Math.abs(v.dt.x - v.nav.x) <= 2 && Math.abs(v.dt.r - v.main.r) <= 2, { dt: v.dt, nav: v.nav, main: v.main });
        C(`${tag}: Call Notes is the right column, top-aligned, no scrollbar of its own`, v.notes && v.notes.x >= v.main.r && Math.abs(v.notes.y - v.main.y) <= 2 && !v.notesScrolls && v.notesOverflow === 'visible', { notes: v.notes, scrolls: v.notesScrolls, ov: v.notesOverflow });
      } else {
        C(`${tag}: half -- Deal tools spans the list and the work; Call Notes in the drawer (not on the page)`, Math.abs(v.dt.x - v.nav.x) <= 2 && Math.abs(v.dt.r - v.main.r) <= 2 && v.notes === null, { dt: v.dt, nav: v.nav, main: v.main });
      }
    }
    if (name === 'max') {
      const cond = res.find((x) => x.name === 'max' && x.tab === 'condition');
      C('max: a tall notes form (taller than the work) does not push Deal tools down', cond.notes.b > cond.main.b && cond.dt.y - cond.move.b <= 40, { notesBottom: cond.notes.b, mainBottom: cond.main.b, dt: cond.dt.y });
    }
  }
  fs.writeFileSync(path.join(OUT, 'v2.json'), JSON.stringify(res, null, 1));
  console.log(`fails=${fails}`); await b.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
