/**
 * Seller Workspace Part 2 correction (Captain GO 2026-11-28) -- Comparable Sales on Seller Call, end to end in the REAL
 * app against the LOCAL walk server (scripts/harness/seller-workspace-walk/serve.cjs; fictional "Ready Fixture" deal,
 * 123 Fixture Ln, Austin TX 78701, preloaded approved ARV $650,000; in-memory writes; nothing leaves the machine).
 *
 * Positive path: the subject facts seed from the contact (no retyping), the subdivision is picked from the file, the
 * sample CSV is imported, Level 1 then Level 2 run automatically, a NEW ARV is calculated from 3 accepted sales,
 * approved through the normal Approve ARV button, and read back on the SAME deal after a reload. Honest paths: two
 * qualifying sales ask for one more and calculate no ARV; the McKinney export accepts nothing for the Austin subject.
 *
 *   (start the walk server first)  node scripts/test-seller-workspace-p2-comps.cjs [port]
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const BASE = `http://127.0.0.1:${process.argv[2] || 5178}`;
const CONTACT = 'fixtureReadyContact';
const FX = (f) => path.join(APP, 'scripts/fixtures', f);
const FLOOR = 17;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  const ev = (fn, a) => page.evaluate(fn, a);
  const text = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, tid);
  const val = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.value ?? null, tid);
  const dispositions = () => ev(() => [...document.querySelectorAll('[data-testid^="arv-comp-"][data-disposition]')].map((a) => [a.querySelector('strong')?.textContent.split(',')[0], a.getAttribute('data-disposition')]));
  const open = async () => {
    await page.goto(`${BASE}/contacts/${CONTACT}/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await page.waitForTimeout(2500);
    await page.getByTestId('sc-activity-comps').click(); await page.getByTestId('arv-comps-workspace').waitFor(); await page.waitForTimeout(1500);
  };
  await page.goto(`${BASE}/__walk/state`); await ev(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await open();
  const headerArv0 = await ev(() => document.querySelector('[data-testid="seller-call-sticky-bar"]').textContent.match(/ARV\s*(\$[\d,]+)/)?.[1] ?? null);
  check('starting point: the deal carries the preloaded ARV $650,000', headerArv0 === '$650,000', headerArv0);
  check('the subject facts seed from the contact (no retyping)', (await val('arv-subject-propertyType')) === 'Single Family Residential' && (await val('arv-subject-squareFeet')) === '1800' && (await val('arv-subject-beds')) === '3');

  // ---- positive path ----
  await page.getByTestId('arv-csv-input').setInputFiles(FX('seller-workspace-comps-austin.csv')); await page.waitForTimeout(800);
  /* B15-22 / INV-131 (Captain GO 2026-12-02): after import the file is confirmed for THIS deal's address first; the
     subject's subdivision then comes from its own record -- the file's subdivisions are chips that ask Yes / No. */
  check('import: "File loaded" with 9 sales and the deal-address confirmation in focus',
    (await text('arv-file-loaded')) === 'File loaded: seller-workspace-comps-austin.csv · 9 sales' && (await ev(() => document.activeElement?.getAttribute('data-testid'))) === 'arv-file-confirm');
  await page.getByTestId('arv-file-confirm').click(); await page.waitForTimeout(800);
  const blank = await text('arv-evaluation-summary');
  check('blank subdivision: the screen asks for the subject\'s own subdivision (chips with sale counts, no "qualify" counts) and does not ask for more comps',
    /Enter the subject's subdivision first/.test(blank || '') && !/qualify/i.test(await ev(() => document.querySelector('[data-testid="arv-comps-workspace"]').textContent))
    && (await page.getByTestId('arv-search-instruction').count()) === 0 && (await text('arv-subdivision-chip-0')) === 'FIXTURE PARK (8 sales)', blank);
  await page.getByTestId('arv-subdivision-chip-0').click(); await page.getByTestId('arv-subdivision-yes').click(); await page.waitForTimeout(800);
  check('the chip asks, Yes confirms it: the subject subdivision is FIXTURE PARK', (await val('arv-subject-subdivision')) === 'FIXTURE PARK');
  const summary = await text('arv-evaluation-summary');
  check('the whole file is evaluated: Level 1 accepted 2, the same file under Level 2 accepted 3 -- automatically', /Level 1 .* accepted 2; the same file under Level 2 .* accepted 3/.test(summary || '') && (await ev(() => document.querySelector('[data-testid="arv-search-level"]').getAttribute('data-level'))) === 'EXPANDED', summary);
  const d = await dispositions();
  check('best matches first, each with Accepted / Supporting / Needs Review / Rejected',
    JSON.stringify(d.map((x) => x[1])) === JSON.stringify(['ACCEPTED', 'ACCEPTED', 'ACCEPTED', 'SUPPORTING', 'NEEDS_REVIEW', 'NEEDS_REVIEW', 'REJECTED', 'REJECTED', 'REJECTED']), d);
  const mck = await ev(() => { const a = [...document.querySelectorAll('[data-testid^="arv-comp-"][data-disposition]')].find((x) => /Valley Creek/.test(x.textContent)); return a ? [a.getAttribute('data-disposition'), a.textContent.replace(/\s+/g, ' ')] : null; });
  check('the Austin subject does not accept the McKinney sale (rejected as a different market, why and next shown)', mck && mck[0] === 'REJECTED' && /different market/.test(mck[1]) && /Next: Excluded/.test(mck[1]), mck && mck[1].slice(0, 300));
  const review = await ev(() => { const a = [...document.querySelectorAll('[data-testid^="arv-comp-"][data-disposition="NEEDS_REVIEW"]')]; return a.map((x) => ({ judgmentOpen: !!x.querySelector('[data-testid^="arv-market-"]') && !x.querySelector('details[data-testid^="arv-change-judgment-"]'), text: x.textContent.replace(/\s+/g, ' ') })); });
  check('judgment is asked only for Needs Review sales (controls open there, collapsed elsewhere), with what to confirm', review.length === 2 && review.every((r) => r.judgmentOpen && /Your judgment is needed/.test(r.text) && /If confirmed it would be/.test(r.text)), review);
  const arvTile = await ev(() => [...document.querySelectorAll('[data-testid="arv-summary"] > div')].find((x) => /Preliminary ARV/.test(x.textContent))?.textContent.replace('Preliminary ARV', '').trim());
  check('a NEW ARV is calculated by the existing engine ($534,996, not the preloaded $650,000)', arvTile === '$534,996', arvTile);
  await page.getByTestId('arv-approve').click(); await page.waitForTimeout(2500);
  const s = await ev(() => fetch('/__walk/state').then((r) => r.json()));
  check('approved through the normal Approve ARV button: saved and verified', (await text('arv-persist-success')) === 'ARV saved and valuation history appended.' && s.walkArv === 534996, { s: s.walkArv, ok: await text('arv-persist-success'), fail: await text('arv-persist-failure') });
  // Captain 2026-11-29: ONE approval updates the header at once (ARV, Target, Max) -- no refresh.
  const bar = () => ev(() => { const t = document.querySelector('[data-testid="seller-call-sticky-bar"]').textContent.replace(/\s+/g, ' ');
    const g = (l) => t.match(new RegExp(`${l}\\s*(\\$[\\d,]+)`, 'i'))?.[1] ?? null; return { arv: g('ARV'), target: g('Target'), max: g('Max') }; });
  await page.waitForTimeout(2500);
  const now = await bar();
  check('one approval updates the header immediately: ARV $534,996, Target $319,544, Max $334,606 (no refresh)', now.arv === '$534,996' && now.target === '$319,544' && now.max === '$334,606', now);
  // read back on the SAME deal after a reload (F5)
  await open();
  const after = await bar();
  check('the same header values survive F5', JSON.stringify(after) === JSON.stringify(now), { now, after });
  const headerArv1 = after.arv;
  const onRecord = await ev(() => document.querySelector('[data-testid="arv-comps-workspace"]').textContent.replace(/\s+/g, ' ').match(/Approved ARV on record[^—]*/)?.[0] ?? null);
  check('after a reload the SAME deal reads back the new approved ARV (header and on-record line)', headerArv1 === '$534,996' && /\$534,996/.test(onRecord || ''), { headerArv1, onRecord });

  // ---- honest: two qualifying sales ----
  await page.getByTestId('arv-subject-subdivision').fill('FIXTURE PARK');
  await page.getByTestId('arv-csv-input').setInputFiles(FX('seller-workspace-comps-austin-two.csv')); await page.waitForTimeout(1000);
  await page.getByTestId('arv-file-confirm').click(); await page.waitForTimeout(800);
  const two = await text('arv-evaluation-summary');
  check('two qualifying sales: both shown, "you need 1 more", and no ARV can be approved', /2 usable sales .* you need 1 more/.test(two || '') && (await dispositions()).filter((x) => x[1] === 'ACCEPTED').length === 2
    && (await page.getByTestId('arv-approve').isDisabled()) && !!(await text('arv-search-instruction')), two);
  // ---- honest: the McKinney export against the Austin subject ----
  await page.getByTestId('arv-csv-input').setInputFiles(FX('propstream-comparable-export.csv')); await page.waitForTimeout(1000);
  await page.getByTestId('arv-file-confirm').click(); await page.waitForTimeout(800);
  const md = await dispositions();
  check('the McKinney export: nothing accepted for the Austin subject, no ARV', md.length > 0 && md.every((x) => x[1] === 'REJECTED') && (await page.getByTestId('arv-approve').isDisabled()), md);
  check('no page errors', errors.length === 0, errors);
  await ev(() => fetch('/__walk/reset', { method: 'POST' }));
  await browser.close();
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exit(1); });
