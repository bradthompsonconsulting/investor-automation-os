/**
 * Seller Workspace layout correction (Captain GO 2026-11-30) -- half-monitor and maximized layouts on Seller Call, in the
 * REAL app against the LOCAL walk server (fictional fixture; nothing leaves the machine). Layout and navigation only.
 *
 *  - Maximized (1920 px window): Property Condition, Comparable Sales (comps list expanded) and Offer Strategy keep the
 *    Price Expectations layout -- list left, work middle, Call Notes right, aligned with the top of the activity.
 *  - Half monitor (960 px window, the primary size): list + work side by side; Call Notes opens from the existing Notes
 *    button as a drawer; the work's controls fit inside the work column.
 *  - Draft notes survive switching tabs and resizing.
 *  - Deal tools: one click from the sticky header opens the existing section (also when collapsed) just below the
 *    header -- from the bottom of a long comps list -- and sends no save.
 *
 *   (start the walk server first)  node scripts/test-seller-workspace-layout.cjs [port] [shotsDir]
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const BASE = `http://127.0.0.1:${process.argv[2] || 5178}`;
const SHOTS = process.argv[3] || null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const FLOOR = 26;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1040 } });
  const page = await ctx.newPage();
  if (process.env.INV155_CONTROL === 'no-history-return') {
    await page.route((url) => url.pathname === '/src/pages/SellerCallWorkspace.tsx', async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      const focus = '(opener ?? notesToggleRef.current)?.focus();';
      if (source.split(focus).length !== 2) throw new Error('INV-155 focus control anchor changed');
      await route.fulfill({ response, body: source.replace(focus, 'void opener;') });
    });
  }
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  const writes = []; page.on('request', (r) => { if (r.method() === 'POST' && /ghl-write|current-offer-barrier|call-log-barrier|repair-approval-save|property-answer/.test(r.url())) writes.push(r.url()); });
  const ev = (fn, a) => page.evaluate(fn, a);
  const box = (tid) => ev((t) => { const e = document.querySelector(`[data-testid="${t}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; }, tid);
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const tab = async (id) => { await page.getByTestId(`sc-activity-${id}`).click(); await wait(700); await page.getByTestId('sc-main').scrollIntoViewIfNeeded(); await wait(200); };
  const fitsInMain = (selector) => ev((sel) => { const m = document.querySelector('[data-testid="sc-main"]').getBoundingClientRect();
    return [...document.querySelectorAll(sel)].filter((e) => e.offsetParent !== null).every((e) => { const r = e.getBoundingClientRect(); return r.left >= m.left - 1 && r.right <= m.right + 1; }); }, selector);

  await page.goto(`${BASE}/__walk/state`); await ev(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await page.goto(`${BASE}/contacts/fixtureReadyContact/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500);

  /* ---------- maximized ---------- */
  await page.getByTestId('sc-nav-price').click(); await wait(400);
  const ref = { nav: await box('sc-nav'), main: await box('sc-main'), notes: await box('sc-notes-panel') };
  check('maximized: the extra width is used (conversation wider than the old 1200 px cap)', (await box('seller-conversation')).w > 1500, (await box('seller-conversation')).w);
  await page.getByTestId('sc-call-notes').fill('Dog on site; seller prefers mornings'); await wait(200);
  const rows = [];
  for (const id of ['condition', 'comps', 'offer']) {
    await tab(id);
    if (id === 'comps') {
      await page.getByTestId('arv-csv-input').setInputFiles(path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv')); await wait(800);
      await page.getByTestId('arv-file-confirm').click(); await wait(500); // INV-131: the file is confirmed for this deal first
      await page.getByTestId('arv-subject-subdivision').fill('FIXTURE PARK'); await wait(800);
    }
    const nav = await box('sc-nav'), main = await box('sc-main'), notes = await box('sc-notes-panel');
    rows.push({ id, ok: notes && (await ev(() => document.querySelector('[data-testid="sc-notes-panel"]').getAttribute('data-placement'))) === 'beside'
      && notes.x >= main.right && Math.abs(notes.y - main.y) <= 2 && Math.abs(nav.y - main.y) <= 2 && nav.right <= main.x && main.w > 900, nav, main, notes });
    await shot(`max-${id}`);
  }
  check('maximized: Property Condition, Comparable Sales (comps list expanded) and Offer Strategy keep the Price Expectations layout (list | work | Call Notes, tops aligned)',
    rows.every((r) => r.ok) && ref.notes.x >= ref.main.right, rows.filter((r) => !r.ok));
  check('maximized: comps list is expanded and every comp card fits in the work column', (await ev(() => document.querySelectorAll('[data-testid^="arv-comp-"][data-disposition]').length)) === 9
    && (await (async () => { await tab('comps'); return fitsInMain('[data-testid^="arv-comp-"][data-disposition]'); })()));
  check('maximized: the Notes button opens the notes history as before (Call Notes is already beside)', (await ev(() => document.querySelector('[data-testid="seller-call-notes-toggle"]').getAttribute('data-opens'))) === 'history');

  /* ---------- Deal tools: from the bottom of a long comps list, also when collapsed ---------- */
  await ev(() => { document.querySelector('[data-testid="seller-call-deal-tools"]').open = false; });
  await ev(() => { const last = [...document.querySelectorAll('[data-testid^="arv-comp-"][data-disposition]')].pop(); last.scrollIntoView({ block: 'end' }); }); await wait(300);
  const writesBefore = writes.length; const walkBefore = (await ev(() => fetch('/__walk/state').then((r) => r.json()))).writes;
  await page.getByTestId('seller-call-deal-tools-jump').click(); await wait(800);
  const bar = await box('seller-call-sticky-bar'), dt = await box('seller-call-deal-tools');
  check('Deal tools: one click from the sticky header opens the existing section (it was collapsed)', await ev(() => document.querySelector('[data-testid="seller-call-deal-tools"]').open));
  check('Deal tools: its top lands just below the sticky header, controls in view', dt.y >= bar.bottom - 2 && dt.y <= bar.bottom + 40, { barBottom: bar.bottom, dealToolsTop: dt.y });
  check('Deal tools: navigation only -- no save request', writes.length === writesBefore && (await ev(() => fetch('/__walk/state').then((r) => r.json()))).writes === walkBefore, writes.slice(writesBefore));
  check('maximized: there is one Deal tools disclosure and its summary receives focus', await page.getByTestId('seller-call-deal-tools').count() === 1
    && await page.getByTestId('seller-call-deal-tools-summary').evaluate((node) => document.activeElement === node));
  await shot('max-deal-tools');

  /* ---------- half monitor (primary size) ---------- */
  await page.setViewportSize({ width: 960, height: 1040 }); await wait(800);
  const half = [];
  for (const id of ['condition', 'comps', 'offer']) {
    await tab(id);
    const nav = await box('sc-nav'), main = await box('sc-main');
    const inline = id === 'condition' ? 'input[placeholder="Known amount"]' : id === 'comps' ? '[data-testid^="arv-comp-"][data-disposition]' : '[data-testid="os-record"], [data-testid="os-considering"]';
    half.push({ id, ok: nav.right <= main.x && Math.abs(nav.y - main.y) <= 2 && main.w >= 460 && (await page.getByTestId('sc-notes-panel').count()) === 0 && (await fitsInMain(inline)), nav, main });
    await shot(`half-${id}`);
  }
  check('half: list and work side by side on all three tabs; Call Notes is off the page; the controls fit in the work column (readable at normal zoom)', half.every((r) => r.ok), half.filter((r) => !r.ok));
  check('half: the existing Notes button now opens Call Notes', (await ev(() => document.querySelector('[data-testid="seller-call-notes-toggle"]').getAttribute('data-opens'))) === 'call-notes');
  await page.getByTestId('seller-call-notes-toggle').click(); await wait(400);
  const drawer = await box('sc-notes-panel');
  check('half: Call Notes opens as a drawer within the window', !!drawer && (await ev(() => document.querySelector('[data-testid="sc-notes-panel"]').getAttribute('data-placement'))) === 'drawer' && drawer.right <= 960 && drawer.x >= 0 && drawer.h > 400, drawer);
  check('draft notes survived switching tabs and resizing to half', (await page.getByTestId('sc-call-notes').inputValue()) === 'Dog on site; seller prefers mornings');
  await page.getByTestId('sc-call-notes').fill('Dog on site; seller prefers mornings; gate code 1234'); await wait(200);
  await shot('half-call-notes-drawer');
  const historyOpener = page.getByTestId('sc-notes-history');
  await historyOpener.focus();
  await page.keyboard.press('Enter');
  const history = page.getByTestId('seller-call-notes-panel');
  await history.waitFor();
  check('half: keyboard opens read-only history without a second editor', await page.getByTestId('sc-notes-panel').count() === 0
    && await history.evaluate((node) => document.activeElement === node));
  await shot('half-notes-history');
  await page.keyboard.press('Escape');
  await historyOpener.waitFor();
  check('half: Escape returns to the invoking control inside Call Notes', await historyOpener.evaluate((node) => document.activeElement === node));
  check('half: returning from history keeps the one draft editor and its text', await page.getByTestId('sc-call-notes').count() === 1
    && await page.getByTestId('sc-call-notes').inputValue() === 'Dog on site; seller prefers mornings; gate code 1234');
  await page.getByTestId('sc-notes-close').click(); await wait(300);
  check('half: Close hides the drawer', (await page.getByTestId('sc-notes-panel').count()) === 0);
  await tab('condition'); await page.getByTestId('seller-call-notes-toggle').click(); await wait(300);
  check('half: reopening on another tab shows the same draft', (await page.getByTestId('sc-call-notes').inputValue()) === 'Dog on site; seller prefers mornings; gate code 1234');
  await page.getByTestId('sc-notes-close').click(); await wait(200);
  // Deal tools at half, from a long repair estimate
  await ev(() => { document.querySelector('[data-testid="seller-call-deal-tools"]').open = false; });
  await ev(() => { const r = [...document.querySelectorAll('input[placeholder="Known amount"]')].pop(); r.scrollIntoView({ block: 'end' }); }); await wait(300);
  const w2 = writes.length;
  await page.getByTestId('seller-call-deal-tools-jump').click(); await wait(800);
  const bar2 = await box('seller-call-sticky-bar'), dt2 = await box('seller-call-deal-tools');
  check('half: Deal tools from the bottom of the repair estimate -- opened, just below the header, no save', (await ev(() => document.querySelector('[data-testid="seller-call-deal-tools"]').open)) && dt2.y >= bar2.bottom - 2 && dt2.y <= bar2.bottom + 40 && writes.length === w2, { barBottom: bar2.bottom, top: dt2.y });
  await shot('half-deal-tools');

  /* Laptop keyboard path, whether the editor fits beside the work or uses the drawer. */
  await page.setViewportSize({ width: 1280, height: 800 });
  await wait(600);
  const notesToggle = page.getByTestId('seller-call-notes-toggle');
  const laptopDrawer = await notesToggle.getAttribute('data-opens') === 'call-notes';
  await notesToggle.focus();
  await page.keyboard.press('Enter');
  if (laptopDrawer) {
    await page.getByTestId('sc-notes-history').waitFor();
    check('laptop: opening Call Notes places focus in the drawer', await page.getByTestId('sc-notes-history').evaluate((node) => document.activeElement === node));
    await page.keyboard.press('Enter');
  } else {
    await history.waitFor();
    check('laptop: opening Notes history places focus in the history', await history.evaluate((node) => document.activeElement === node));
  }
  await history.waitFor();
  check('laptop: history has real entries and no editable note fields', await history.getByTestId('seller-call-note').count() > 0
    && await history.locator('textarea, input').count() === 0);
  await page.keyboard.press('Escape');
  const laptopOpener = laptopDrawer ? page.getByTestId('sc-notes-history') : notesToggle;
  await laptopOpener.waitFor();
  check('laptop: Escape returns to the invoking control with draft retained',
    await laptopOpener.evaluate((node) => document.activeElement === node)
    && await page.getByTestId('sc-call-notes').inputValue() === 'Dog on site; seller prefers mornings; gate code 1234');
  if (laptopDrawer) await page.getByTestId('sc-notes-close').click();
  await shot('laptop-notes-return');

  /* ---------- back to maximized: the drawer folds back beside, the draft is intact ---------- */
  await page.setViewportSize({ width: 1920, height: 1040 }); await wait(800); await tab('offer');
  check('maximized again: Call Notes is back beside the work with the same draft', (await ev(() => document.querySelector('[data-testid="sc-notes-panel"]')?.getAttribute('data-placement'))) === 'beside' && (await page.getByTestId('sc-call-notes').inputValue()) === 'Dog on site; seller prefers mornings; gate code 1234');
  check('the draft is still kept in this browser (reload brings it back)', await (async () => { await page.reload(); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500); return (await page.getByTestId('sc-call-notes').inputValue()) === 'Dog on site; seller prefers mornings; gate code 1234'; })());
  check('layout and navigation sent no save at any point (no ghl-write, barrier or approval request)', writes.length === 0, writes);
  check('the Previous button returns from Deal tools to where I was (shared history)', await (async () => {
    await tab('comps'); await ev(() => { const last = [...document.querySelectorAll('[data-testid^="arv-comp-"]')].pop(); last && last.scrollIntoView({ block: 'end' }); }); await wait(300);
    const y0 = await ev(() => document.querySelector('[data-testid="seller-call-deal-tools"]').getBoundingClientRect().y);
    await page.getByTestId('seller-call-deal-tools-jump').click(); await wait(600);
    await page.getByTestId('deal-previous-step-go').click(); await wait(600);
    const y1 = await ev(() => document.querySelector('[data-testid="seller-call-deal-tools"]').getBoundingClientRect().y);
    return Math.abs(y1 - y0) < 5;
  })());
  check('no page errors', errors.length === 0, errors);
  await ev(() => fetch('/__walk/reset', { method: 'POST' }));
  await browser.close();
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exit(1); });
