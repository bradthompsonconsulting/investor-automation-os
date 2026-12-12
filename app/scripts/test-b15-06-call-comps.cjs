/**
 * B15-06 / INV-149 (Captain GO 2026-12-04) -- open this deal's saved comparable sales during a call and come back to the
 * same place. The REAL Seller Call page, one fictional seller with two deals, local stand-in storage, every write counted.
 *   node scripts/test-b15-06-call-comps.cjs            (starts and stops its own server; COMPS_SHOTS=<folder> saves pictures)
 *
 * P  from Price expectations: the sales open; closing returns to the same question, draft, focus and scroll
 * O  from Offer Strategy, with an unsaved counter in the box: the same, and looking at the sales does NOT save the counter
 * M  missing, unreadable and unverifiable evidence are each said plainly; Read again recovers
 * R  Read again by keyboard, then Escape at once, from both places: back to the same question, draft, focus and scroll
 * D  another deal shows none of this deal's sales, and switching deals closes the viewer
 * Z  nothing is written by opening, reading or closing
 *
 * CONTROL=save-on-press|focus|wrong-deal breaks the app's own code AS SERVED to the browser; the run must fail.
 */
'use strict';
const path = require('node:path'); const fs = require('node:fs'); const net = require('node:net'); const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const APP = path.resolve(__dirname, '..'); const CSV = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const C = 'danaFixtureContact'; const A = 'danaFixture-FixtureLn-opp'; const B = 'danaFixture-CedarHollow-opp';
const DIALOG = '/src/components/SavedSalesDialog.tsx', PAGE = '/src/pages/SellerCallWorkspace.tsx';
const CONTROLS = {
  'save-on-press': [DIALOG, [['markGuidedNavigation();', ';']]],
  focus: [DIALOG, [['el.focus({ preventScroll: true })', 'void 0']]],
  'wrong-deal': [PAGE, [['salesOpen.deal === dealBarOppId', 'true'], ['setSalesOpen(null);\n  }, [dealBarOppId]', '\n  }, [dealBarOppId]']]],
};
const CONTROL = process.env.CONTROL || '';
if (CONTROL && !CONTROLS[CONTROL]) { console.error(`FAIL  unknown control ${CONTROL}`); process.exit(2); }
const SHOTS = process.env.COMPS_SHOTS || ''; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const FLOOR = 29;
let checks = 0, failures = 0, applied = 0;
const check = (name, ok, detail) => { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 500)}`}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const server = spawn(process.execPath, [path.join(__dirname, 'harness/offer-sales-walk/server.cjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => server.kill());
  await new Promise((ok, no) => { server.stdout.on('data', (d) => { if (/ready/.test(String(d))) ok(); }); server.on('exit', () => no(new Error('test server stopped'))); });
  const BASE = `http://127.0.0.1:${port}`; const browser = await chromium.launch(); const errors = [];
  const raw = () => fetch(`${BASE}/__walk/raw`).then((r) => r.json()); const put = (s) => fetch(`${BASE}/__walk/raw`, { method: 'POST', body: JSON.stringify(s) });
  const open = async (deal, query = '', control = true, autosave = false) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' }); const p = await ctx.newPage();
    p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); p.on('dialog', (d) => d.accept().catch(() => {}));
    /* With Save at Summary on (this server's default) the counter never saves on leaving; off, it does -- the case that matters. */
    if (autosave) await p.addInitScript(() => {
      let v; Object.defineProperty(window, '__iaosHarnessOverride', { configurable: true, get: () => v, set: (x) => { v = { ...x, sellerConversationSave: false }; } });
    });
    if (CONTROL && control) await p.route((u) => u.pathname === CONTROLS[CONTROL][0], async (route) => {
      const res = await route.fetch(); let body = await res.text();
      for (const [find, to] of CONTROLS[CONTROL][1]) {
        if (body.split(find).length !== 2) { console.error(`FAIL  control ${CONTROL} found ${body.split(find).length - 1} places for ${JSON.stringify(find)}, not 1`); process.exit(3); }
        body = body.replace(find, () => to);
      }
      applied++; await route.fulfill({ response: res, body });
    });
    await p.goto(`${BASE}/contacts/${C}/seller-call?deal=${deal}${query}`, { timeout: 120000 }); await p.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(2000);
    const t = (id) => p.getByTestId(id);
    return { ctx, p, t,
      price: async () => { await t('sc-nav-price').click(); await wait(400); },
      offer: async () => { await t('sc-activity-offer').click(); await t('offer-strategy-panel').waitFor(); await wait(500); },
      scrolls: () => p.evaluate(() => [document.scrollingElement, ...document.querySelectorAll('main, div, section')].filter((e) => e && e.scrollTop > 0 && !e.closest('[data-testid="saved-sales"]')).map((e) => Math.round(e.scrollTop))),
      focused: () => p.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null),
      sales: async () => ((await t('saved-sales').count()) ? (await t('saved-sales').innerText()).replace(/\s+/g, ' ') : null) };
  };

  /* Setup through the page: an ARV approval with saved sales on deal B, the property and the Seller price. */
  { const h = await open(B, '', false); await h.t('sc-activity-comps').click(); await h.t('arv-comps-workspace').waitFor();
    await h.t('arv-csv-input').setInputFiles(CSV); await wait(900); await h.t('arv-file-confirm').click(); await wait(700);
    if (await h.t('arv-subdivision-chip-0').count()) { await h.t('arv-subdivision-chip-0').click(); await h.t('arv-subdivision-yes').click(); } await wait(1000);
    await h.t('arv-override-input').fill('410000'); await h.t('arv-override').click(); await h.t('arv-persist-success').waitFor({ timeout: 30000 }); await wait(1500);
    await h.t('sc-nav-address').click(); await wait(400); await h.t('sc-next').click(); await wait(2000);
    await h.price(); await h.t('sc-field-price-amount').fill('200000'); await h.t('sc-next').click(); await wait(2500); await h.ctx.close(); }
  const base = await raw(); const clone = () => JSON.parse(JSON.stringify(base)); const w0 = base.writes.length;
  const writes = async () => (await raw()).writes.slice(w0).map((w) => w.op);

  /* P: Price expectations. */
  { const v = await open(B); await v.price();
    await v.t('sc-field-price-amount').fill('205000'); await v.t('price-see-sales').scrollIntoViewIfNeeded(); await v.p.mouse.move(800, 600); await v.p.mouse.wheel(0, 60); await wait(400);
    await v.t('sc-field-price-amount').focus(); await wait(200);
    const s0 = await v.scrolls(); await v.t('price-see-sales').click(); await v.t('saved-sales').waitFor(); await v.t('arv-history-entry-0').waitFor();
    check('P1 the sales open over the question, for this deal by name', /Comparable sales · 41 Cedar Hollow Dr/.test(await v.sales()) && /\$410,000/.test(await v.sales()), await v.sales());
    await v.p.locator('[data-testid^="arv-history-view-"]').first().click(); await wait(300);
    const rows = await v.p.locator('[data-testid^="arv-history-sales-"] tbody tr').count();
    check('P2 the existing viewer lists the sales behind the approval', rows > 0, rows);
    if (SHOTS) await v.p.screenshot({ path: path.join(SHOTS, 'price-sales.png') });
    await v.p.locator('[data-testid^="arv-history-sales-"] tbody tr').last().scrollIntoViewIfNeeded(); await wait(200);
    check('P2 "Back to the call" stays on screen at the end of a long list', await v.t('saved-sales-close').evaluate((b) => { const r = b.getBoundingClientRect(); return r.top >= 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; }));
    await v.p.keyboard.press('Escape'); await wait(500);
    check('P3 closing returns to the same question with the typed price', (await v.t('saved-sales').count()) === 0 && (await v.t('sc-card').getAttribute('data-question')) === 'price' && (await v.t('sc-field-price-amount').inputValue()) === '205000');
    check('P4 focus is back in the field the rep was using', (await v.focused()) === 'sc-field-price-amount', await v.focused());
    check('P5 the scroll position is unchanged', s0.length > 0 && JSON.stringify(await v.scrolls()) === JSON.stringify(s0), { before: s0, after: await v.scrolls() });
    check('Z1 nothing was written', (await writes()).length === 0, await writes()); await v.ctx.close(); }

  /* O: Offer Strategy, with an unsaved counter (a box that saves when the rep leaves it). */
  { const v = await open(B, '', true, true); await v.offer();
    await v.t('os-considering').fill('150000'); await v.t('os-counter').fill('210000'); await wait(200);
    const s0 = await v.scrolls(); await v.t('offer-see-sales').click(); await v.t('saved-sales').waitFor(); await v.t('arv-history-entry-0').waitFor(); await wait(1200);
    check('O1 the sales open over Offer Strategy', /41 Cedar Hollow Dr/.test(await v.sales()) && /\$410,000/.test(await v.sales()));
    check('O2 looking at the sales does not save the counter the rep is typing', (await writes()).length === 0, await writes());
    if (SHOTS) await v.p.screenshot({ path: path.join(SHOTS, 'offer-sales.png') });
    await v.t('saved-sales-close').click(); await wait(500);
    check('O3 closing returns to Offer Strategy with both drafts', (await v.t('offer-strategy-panel').isVisible()) && (await v.t('os-counter').inputValue()) === '210000' && (await v.t('os-considering').inputValue()) === '150000');
    check('O4 focus is back in the counter', (await v.focused()) === 'os-counter', await v.focused());
    check('O5 the scroll position is unchanged', JSON.stringify(await v.scrolls()) === JSON.stringify(s0), { before: s0, after: await v.scrolls() });
    check('Z2 still nothing written', (await writes()).length === 0, await writes());
    await wait(1200); await v.t('os-counter').press('Tab'); await wait(2500);
    check('O6 leaving the counter afterwards saves it once, as before', JSON.stringify(await writes()) === '["note.create"]', await writes()); await v.ctx.close(); await put(clone()); }

  /* M: evidence that is missing, unreadable or fails verification. */
  const seen = async (change, query = '') => { const s = clone(); change(s); await put(s); const v = await open(B, query); await v.price(); await v.t('price-see-sales').click(); await v.t('saved-sales').waitFor(); await wait(1500); return v; };
  { const v = await seen((s) => { delete s.evidence[B]; }); const t = await v.sales();
    check('M1 no saved sales: says so, with no sales listed', /no saved sales were found/i.test(t) && (await v.p.locator('[data-testid^="arv-history-view-"]').count()) === 0, t); await v.ctx.close(); }
  { const v = await seen((s) => { s.evidence[B]['1'].snapshot.comps[0].salePrice += 1; }); const t = await v.sales();
    check('M2 a changed record: refused, with no sales listed', /could not be verified/.test(t) && (await v.p.locator('[data-testid^="arv-history-view-"]').count()) === 0, t); await v.ctx.close(); }
  { const v = await seen((s) => { s.faults.evidenceList = true; });
    check('M3 unreadable right now: says so and offers Read again', /could not be read right now/.test(await v.sales()) && (await v.t('arv-history-retry').count()) === 1, await v.sales());
    const z = await raw(); z.faults.evidenceList = false; await put(z); await v.t('arv-history-retry').click(); await wait(1500);
    check('M4 Read again shows the sales, writing nothing', (await v.p.locator('[data-testid^="arv-history-view-"]').count()) === 1 && (await writes()).length === 0, await writes()); await v.ctx.close(); }
  { const v = await seen(() => {}, '&evidence=off');
    check('M5 saved sales switched off (as hosted today): says they are not available', /not available here yet/.test(await v.sales()) && (await v.t('arv-history').count()) === 0, await v.sales()); await v.ctx.close(); }

  /* R (Cloud Bones REVISE on 4878d46): the keyboard path through an unreadable read. The viewer removes Read again while it
     reads, so focus must stay on something inside, or Escape no longer closes it. */
  for (const [tag, go, button, field, value] of [
    ['R1 Price expectations', (v) => v.price(), 'price-see-sales', 'sc-field-price-amount', '205000'],
    ['R2 Offer Strategy', (v) => v.offer(), 'offer-see-sales', 'os-counter', '210000'],
  ]) {
    const s = clone(); s.faults.evidenceList = true; await put(s);
    const v = await open(B, '', true, field === 'os-counter'); await go(v); await v.t(field).fill(value); await wait(200);
    const s0 = await v.scrolls(); await v.t(button).click(); await v.t('arv-history-retry').waitFor();
    const z = await raw(); z.faults.evidenceList = false; await put(z);
    await v.t('arv-history-retry').focus(); await v.p.keyboard.down('Enter'); await v.p.keyboard.down('Enter'); await v.p.keyboard.up('Enter');   // held a moment too long
    await v.p.locator('[data-testid^="arv-history-view-"]').first().waitFor();
    const inside = await v.p.evaluate(() => !!document.activeElement?.closest('[data-testid="saved-sales"]'));
    check(`${tag}: after Read again the sales are back and focus is still inside the viewer`, inside, await v.focused());
    await v.p.keyboard.press('Escape'); await wait(500);
    const at = { open: await v.t('saved-sales').count(), focus: await v.focused(), value: await v.t(field).inputValue(), scroll: await v.scrolls(), writes: await writes() };
    check(`${tag}: Escape at once returns to the same place, with nothing written`, at.open === 0 && at.focus === field && at.value === value
      && JSON.stringify(at.scroll) === JSON.stringify(s0) && at.writes.length === 0, { ...at, s0 });
    await v.ctx.close();
  }
  { await put(clone()); const v = await open(B); await v.price(); await v.t('price-see-sales').click(); await v.t('arv-history-entry-0').waitFor();
    await v.p.locator('#saved-sales-title').click(); await v.p.keyboard.press('Escape'); await wait(400);
    check('R3 after a click on plain text in the viewer, Escape still closes it', (await v.t('saved-sales').count()) === 0); await v.ctx.close(); }

  /* D: the other deal. */
  { await put(clone()); const v = await open(A); await v.price(); await v.t('price-see-sales').click(); await v.t('saved-sales').waitFor(); await wait(1500); const t = await v.sales();
    check('D1 the other deal shows its own name and none of these sales', /123 Fixture Ln/.test(t) && /No ARV approvals for this deal yet/.test(t) && !/410,000|Cedar Hollow/.test(t), t); await v.ctx.close(); }
  { const v = await open(B); await v.price(); await v.t('price-see-sales').click(); await v.t('saved-sales').waitFor(); await wait(800);
    const go = (deal) => v.p.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, `/contacts/${C}/seller-call?deal=${deal}`);
    await go(A); await wait(2500);
    check('D2 switching deals closes the viewer', (await v.t('saved-sales').count()) === 0, await v.sales());
    await go(B); await wait(2500);
    check('D3 ...and coming back does not reopen it', (await v.t('saved-sales').count()) === 0); await v.ctx.close(); }
  check('Z3 nothing was written by any of it', (await writes()).length === 0, await writes());
  if (CONTROL && applied === 0) { console.error(`FAIL  control ${CONTROL} was never applied`); process.exit(3); }
  check('W no page errors', errors.length === 0, errors);

  await browser.close();
  console.log(`\nB15-06 comparable sales during a call: ${checks - failures}/${checks} checks passed`);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran`); failures++; }
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
