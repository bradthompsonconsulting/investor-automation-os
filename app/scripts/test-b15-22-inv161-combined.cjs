/**
 * B15-22 / INV-161 (Captain GO 2026-12-04) -- INV-141 (a reopened deal keeps its readiness override) and INV-131 (a new offer
 * needs verified saved sales) TOGETHER: a new offer needs a known repair approval AND verified sales, and neither read can
 * cancel an override by loading late or failing. The nine rows posted on INV-161, the REAL Seller Call page, every write counted.
 *   node app/scripts/test-b15-22-inv161-combined.cjs
 */
const path = require('node:path'); const net = require('node:net'); const { spawn } = require('node:child_process');
require('./harness/ts-loader.cjs');
const { chromium } = require('playwright');
const APP = path.resolve(__dirname, '..'); const CSV = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const F = require('./harness/seller-call-offer-ready-fixture.cjs');
const RC = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const C = 'danaFixtureContact'; const B = 'danaFixture-CedarHollow-opp'; const FLOOR = 20;
let checks = 0, failures = 0;
const check = (name, ok, detail) => { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 400)}`}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label, timeout = 40000) => { const t = Date.now(); while (Date.now() - t < timeout) { if (await fn()) return true; await wait(80); } console.log(`NOTE  timed out: ${label}`); return false; };
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 8 minutes'); process.exit(1); }, 8 * 60_000);

(async () => {
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const server = spawn(process.execPath, [path.join(__dirname, 'harness/offer-sales-walk/server.cjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => server.kill());
  await new Promise((ok, no) => { server.stdout.on('data', (d) => { if (/ready/.test(String(d))) ok(); }); server.on('exit', () => no(new Error('test server stopped'))); });
  const BASE = `http://127.0.0.1:${port}`; const browser = await chromium.launch(); const errors = [];
  const raw = () => fetch(`${BASE}/__walk/raw`).then((r) => r.json()); const put = (s) => fetch(`${BASE}/__walk/raw`, { method: 'POST', body: JSON.stringify(s) });
  const cancels = (s) => s.notes.map((n) => RC.parseReadinessDecisionInvalidationNote(n.body)).filter((x) => x && x.opportunityId === B).length;
  const open = async (settle = 2000) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' }); const p = await ctx.newPage();
    p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); p.on('dialog', (d) => d.accept());
    await p.goto(`${BASE}/contacts/${C}/seller-call?deal=${B}`, { timeout: 120000 }); await p.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(settle);
    const has = async (id) => ((await p.getByTestId(id).count()) ? p.getByTestId(id).first().textContent({ timeout: 1500 }).catch(() => null) : null);
    return { ctx, p, offer: async () => { await p.getByTestId('sc-activity-offer').click(); await p.getByTestId('offer-strategy-panel').waitFor(); },
      ready: async () => (await p.getByTestId('os-readiness').getAttribute('data-ready')) === 'true', sales: () => has('os-sales-reason'), repairs: () => has('readiness-human-action-repairs-unknown') };
  };
  /* Setup through the page: ARV approved with saved sales, identity and price recorded, transaction terms MISSING, then an override. */
  const h = await open(); await h.p.getByTestId('sc-activity-comps').click(); await h.p.getByTestId('arv-comps-workspace').waitFor();
  await h.p.getByTestId('arv-csv-input').setInputFiles(CSV); await wait(900); await h.p.getByTestId('arv-file-confirm').click(); await wait(700);
  if (await h.p.getByTestId('arv-subdivision-chip-0').count()) { await h.p.getByTestId('arv-subdivision-chip-0').click(); await h.p.getByTestId('arv-subdivision-yes').click(); } await wait(1000);
  await h.p.getByTestId('arv-override-input').fill('410000'); await h.p.getByTestId('arv-override').click(); await h.p.getByTestId('arv-persist-success').waitFor({ timeout: 30000 }); await wait(1500);
  await h.p.getByTestId('sc-nav-address').click(); await wait(400); await h.p.getByTestId('sc-next').click(); await wait(2000);
  await h.p.getByTestId('sc-nav-price').click(); await wait(400); await h.p.getByTestId('sc-field-price-amount').fill('200000'); await h.p.getByTestId('sc-next').click(); await wait(2500); await h.ctx.close();
  { const s = await raw(); s.notes = s.notes.filter((n) => !(/^seed-tx-/.test(n.id) && n.body.includes(B))); await put(s); }
  const o = await open(); await o.offer(); check('S1 terms missing, no override: NOT READY', !(await o.ready()));
  if (!(await o.p.getByTestId('readiness-human-action-panel').evaluate((e) => e.open))) await o.p.getByTestId('readiness-human-action-panel').locator('summary').click();
  await o.p.getByPlaceholder('Reason for overriding (required)').fill('INV-161 fixture'); await o.p.getByTestId('readiness-override-button').click();
  check('S2 the override alone makes it OFFER READY', await until(o.ready, 'override counts')); await wait(800); await o.ctx.close();
  const base = await raw(); const clone = (f = {}, change = () => {}) => { const s = JSON.parse(JSON.stringify(base)); Object.assign(s.faults, f); change(s); return s; };
  check('S3 setup: 0 cancellations', cancels(base) === 0);
  const writes = async () => { const s = await raw(); return { n: s.writes.length - base.writes.length, c: cancels(s) }; };

  /* Rows 1-3: both reads late; the sales answer first. */
  await put(clone({ slow: { [B]: 9000 }, repairSlow: 18000 }));
  { const v = await open(500); await v.offer();
    check('Row 1 both loading: override kept, not counted, NOT READY, 0 writes', !(await v.ready()) && /Checking the saved sales/.test((await v.sales()) || '') && /Checking the repair approval/.test((await v.repairs()) || '') && JSON.stringify(await writes()) === '{"n":0,"c":0}', [await v.sales(), await v.repairs(), await writes()]);
    await until(async () => (await v.sales()) === null, 'sales verified'); const still = await v.repairs();
    check('Row 2 sales verified, repairs still loading: NOT READY, 0 writes', /Checking the repair approval/.test(still || '') && !(await v.ready()) && JSON.stringify(await writes()) === '{"n":0,"c":0}', [still, await v.ready(), await writes()]);
    check('Row 3 repairs approved: the override counts, OFFER READY', await until(v.ready, 'ready')); await wait(800); check('Row 3 0 writes, 0 cancellations', JSON.stringify(await writes()) === '{"n":0,"c":0}', await writes()); await v.ctx.close(); }
  /* Rows 4-5: repairs fine, sales unreadable, then Read again. */
  await put(clone({ evidenceList: true }));
  { const v = await open(); await v.offer(); await until(async () => /could not be read right now/.test((await v.sales()) || ''), 'sales unreadable');
    check('Row 4 sales unreadable: NOT READY, Read again offered, 0 writes', !(await v.ready()) && (await v.p.getByTestId('os-sales-retry').count()) === 1 && JSON.stringify(await writes()) === '{"n":0,"c":0}', [await v.sales(), await writes()]);
    await put(clone()); await v.p.getByTestId('os-sales-retry').click(); check('Row 5 Read again: OFFER READY', await until(v.ready, 'ready after retry')); await wait(800);
    check('Row 5 0 writes, 0 cancellations', JSON.stringify(await writes()) === '{"n":0,"c":0}', await writes()); await v.ctx.close(); }
  /* Rows 6-7: sales fine, the repair read fails, then a reload. */
  await put(clone({ repairFail: true }));
  { const v = await open(); await v.offer(); await until(async () => /could not be read/.test((await v.repairs()) || ''), 'repairs unreadable');
    check('Row 6 repair read fails: NOT READY, says to reload', !(await v.ready()) && /Reload to try again/.test((await v.repairs()) || ''), await v.repairs()); check('Row 6 the sales are not the reason', (await v.sales()) === null, await v.sales());
    check('Row 6 0 writes, 0 cancellations', JSON.stringify(await writes()) === '{"n":0,"c":0}', await writes());
    await v.p.getByTestId('os-considering').fill('150000'); await v.p.getByTestId('os-record').click(); await wait(1000); check('Row 6 Record is refused: 0 writes', (await writes()).n === 0, await writes()); await v.ctx.close();
    await put(clone()); const w = await open(); await w.offer(); check('Row 7 reload: the override survived, OFFER READY', await until(w.ready, 'ready after reload')); await wait(800);
    check('Row 7 0 writes, 0 cancellations', JSON.stringify(await writes()) === '{"n":0,"c":0}', await writes()); await w.ctx.close(); }
  /* Rows 8-9: a genuine repair change. */
  await put(clone({ repairSlow: 8000 }, (s) => { s.contactFields.find((f) => f.id === F.IDS.contactRepairs).value = 45000; }));
  { const v = await open(500); await v.offer(); await until(async () => (await writes()).c > 0, 'cancelled');
    check('Row 8 repairs changed, approval still loading: exactly 1 cancellation, NOT READY', /Checking|STALE/.test(((await v.p.getByTestId('readiness-human-action-current').textContent()) || '')) && (await writes()).c === 1 && !(await v.ready()), await writes());
    await wait(11000); check('Row 9 both reads answered: still exactly 1 cancellation and 1 write', JSON.stringify(await writes()) === '{"n":1,"c":1}', await writes()); check('Row 9 the override stays cancelled: NOT READY', !(await v.ready())); await v.ctx.close(); }

  check('no page errors', errors.length === 0, errors);
  await browser.close(); server.kill(); clearTimeout(watchdog);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran (floor ${FLOOR})`); failures++; }
  console.log(`B15-22 INV-161 combined: ${checks - failures}/${checks} checks passed`); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  stopped early'); process.exit(1); });
