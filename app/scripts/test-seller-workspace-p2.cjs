/**
 * Seller Workspace Part 2 (Captain GO 2026-11-26) -- Property Condition and Comparable Sales on Seller Call, rendered in
 * the REAL app against the LOCAL walkthrough server (scripts/harness/seller-workspace-walk/serve.cjs, fictional
 * "Ready Fixture", in-memory writes). Nothing leaves the machine.
 *
 * Acceptance (Docs/SELLER_WORKSPACE_PLAN_v4_20261125.md Part 2, with the v3 criteria it keeps):
 *   - Summary -> Next AND the Property Condition activity each open THIS deal's inline estimator in one click, every
 *     category visible, amounts editable; the same estimator (edits survive moving away and back);
 *   - identical repair totals and approval payloads for the same inputs on Underwriting and Seller Call;
 *   - the reserve is private: shown only while items are unresolved, added after the engine total, never in the
 *     approval payload; it disappears when everything resolves;
 *   - Comparable Sales is the existing workspace inline (CSV import works); Continue reaches Offer Strategy with a
 *     repair unresolved while the deal still shows NOT READY.
 *
 *   (start the walk server first)  node scripts/test-seller-workspace-p2.cjs [port]
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
require('./harness/ts-loader.cjs');
const ROWS = require(path.join(APP, 'src/lib/repair-estimation/operator-model.ts')).OPERATOR_ROWS.length;
const BASE = `http://127.0.0.1:${process.argv[2] || 5178}`;
const CONTACT = 'fixtureReadyContact', OPP = 'fixtureReadyContact-opp';
const FLOOR = 16;
let checks = 0, failures = 0;
const check = (name, ok, detail) => { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${JSON.stringify(detail)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  const ev = (fn, a) => page.evaluate(fn, a);
  const state = () => ev(() => fetch('/__walk/state').then((r) => r.json()));
  await page.goto(`${BASE}/__walk/state`); await ev(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await page.goto(`${BASE}/contacts/${CONTACT}/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await page.waitForTimeout(2500);

  const est = page.getByTestId('seller-call-repair-estimator');
  const rowsVisible = () => est.evaluate((el) => [...el.querySelectorAll('input[placeholder="Known amount"]')].filter((i) => i.offsetParent !== null && !i.disabled).length);
  // 1. Summary -> Next: one click
  await page.getByTestId('sc-nav-summary').click(); await page.waitForTimeout(300);
  await page.getByTestId('sc-next').click(); await page.waitForTimeout(500);
  const n1 = await rowsVisible();
  check('Summary -> Next opens THIS deal\'s inline estimator in one click, every category visible with an editable amount',
    (await page.getByTestId('sc-activity-card').getAttribute('data-activity')) === 'condition' && n1 === ROWS && (await page.getByTestId('property-condition-panel').getAttribute('data-deal')) === OPP, { n1, ROWS });
  check('no text-only stop and no extra "open the estimate" click', (await page.getByTestId('sc-activity-open').count()) === 0 && (await page.getByTestId('sc-activity-help').count()) === 0);
  // edit the first row
  const firstRow = est.locator('input[placeholder="Known amount"]').first();
  await est.getByRole('button', { name: 'Repair', exact: true }).first().click();
  await firstRow.fill('12000'); await page.waitForTimeout(300);
  const totalSC = (await page.getByTestId('repair-preliminary-total').first().textContent()).trim();
  // 2. away and back via the activity bar
  await page.getByTestId('sc-activity-talk').click(); await page.waitForTimeout(300);
  await page.getByTestId('sc-activity-condition').click(); await page.waitForTimeout(400);
  check('the Property Condition activity opens the SAME estimator in one click (edits kept)', (await firstRow.inputValue()) === '12000' && (await rowsVisible()) === n1);
  // 3. reserve
  check('reserve: shown while items are unresolved', await page.getByTestId('repair-reserve').isVisible());
  await page.getByTestId('repair-reserve-input').fill('5000'); await page.waitForTimeout(200);
  const scen = await page.getByTestId('repair-reserve-scenario').textContent();
  const engineNum = Number(totalSC.replace(/[^0-9.]/g, ''));
  check('reserve: added AFTER the engine total, labelled private', scen.includes(`${totalSC} + reserve $5,000 = $${(engineNum + 5000).toLocaleString('en-US')}`)
    && (await page.getByTestId('repair-preliminary-total').first().textContent()).trim() === totalSC, scen);
  // 4. approve on Seller Call
  await page.getByTestId('repair-approval-approve').click(); await page.waitForTimeout(1200);
  const s1 = await state();
  check('Seller Call approval goes through the existing repair-approval path (one request)', s1.approvals.length === 1, s1.approvals.length);
  check('reserve: never in the approval payload', !JSON.stringify(s1.approvals[0]).includes('5000'));
  check('the approval result is the server\'s own answer (nothing pretends to be saved locally)', /not modelled/.test((await page.getByTestId('repair-approval-result').textContent()) || ''));
  // 5. same inputs on Underwriting
  const uw = await ctx.newPage(); uw.on('dialog', (d) => d.accept());
  await uw.goto(`${BASE}/contacts/${CONTACT}/underwriting?deal=${OPP}`, { timeout: 120000 });
  const ue = uw.getByTestId('underwriting-repair-estimator'); await ue.waitFor({ timeout: 120000 }); await uw.waitForTimeout(1500);
  await ue.getByRole('button', { name: 'Repair', exact: true }).first().click();
  await ue.locator('input[placeholder="Known amount"]').first().fill('12000'); await uw.waitForTimeout(300);
  const totalUW = (await uw.getByTestId('repair-preliminary-total').first().textContent()).trim();
  const fmtm = async (p, sel) => p.evaluate((s) => document.querySelector(`[data-testid="${s}"] [data-testid="repair-estimate-summary"]`)?.textContent.replace(/\s+/g, ' ').trim(), sel);
  check('identical repair totals and summary (incl. the FMTM line) for the same inputs', totalUW === totalSC && (await fmtm(uw, 'underwriting-repair-estimator')) === (await fmtm(page, 'seller-call-repair-estimator')), { totalUW, totalSC });
  await uw.getByTestId('repair-approval-approve').click(); await uw.waitForTimeout(1200);
  const s2 = await state();
  const strip = (b) => { const { requestId, ...rest } = b || {}; return JSON.stringify(rest); };
  check('identical approval payloads for the same inputs (all but the per-request id)', s2.approvals.length === 2 && strip(s2.approvals[0]) === strip(s2.approvals[1]) && s2.approvals[0].opportunityId === OPP,
    s2.approvals.map(strip));
  await uw.close();
  // 6. resolve everything -> reserve disappears; one back to unresolved -> reappears
  const rowCount = await est.locator('input[placeholder="Known amount"]').count();
  for (let i = 0; i < rowCount; i++) { const b = est.getByRole('button', { name: 'Good', exact: true }).nth(i); if (await b.count()) await b.click(); }
  await page.waitForTimeout(400);
  const miscOpen = await page.getByTestId('repair-unresolved').count();
  check('reserve: disappears once every item is resolved', (await page.getByTestId('repair-reserve').count()) === 0, { miscOpen });
  await est.getByRole('button', { name: 'Not asked', exact: true }).first().click(); await page.waitForTimeout(300);
  check('reserve: returns while a repair is unresolved (private value kept for this visit)', await page.getByTestId('repair-reserve').isVisible());
  // 7. Comparable Sales inline + CSV import, then Continue
  await page.getByTestId('sc-activity-comps').click(); await page.waitForTimeout(500);
  check('Comparable Sales is the existing ARV & comps workspace, inline for this deal', await page.getByTestId('arv-comps-workspace').isVisible() && !(await page.getByTestId('property-condition-panel').isVisible()));
  await page.getByTestId('arv-csv-input').setInputFiles(path.join(APP, 'scripts/fixtures/propstream-comparable-export.csv')); await page.waitForTimeout(1500);
  const viewEnabled = await page.getByTestId('arv-view-comps').isEnabled();
  /* PRE-EXISTING (identical on Underwriting, ArvCompsWorkspace unchanged): the first View Comps click after an import does
     not open the list; the second does. Recorded for Brad, not changed in Part 2. */
  let clicks = 0, comps = 0;
  while (viewEnabled && clicks < 3 && comps === 0) { await page.getByTestId('arv-view-comps').click(); clicks++; await page.waitForTimeout(700); comps = await ev(() => document.querySelectorAll('[data-testid^="arv-disposition-"]').length); }
  check('CSV import works inline (the PropStream file is read; its comps listed and classified)', viewEnabled && comps > 0, { viewEnabled, comps, clicks });
  await page.getByTestId('sc-next').click(); await page.waitForTimeout(500);
  const chip = await ev(() => document.querySelector('[data-testid="seller-call-sticky-bar"]').textContent);
  check('Continue reaches Offer Strategy with a repair unresolved, while the deal still shows NOT READY',
    (await page.getByTestId('sc-activity-card').getAttribute('data-activity')) === 'offer' && /NOT READY/.test(chip) && (await page.getByTestId('repair-reserve').count()) === 1, chip.slice(0, 200));
  check('no page errors', errors.length === 0, errors);
  await browser.close();
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exit(1); });
