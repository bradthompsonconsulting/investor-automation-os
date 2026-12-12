/**
 * B15-22 / INV-160 (Captain GO 2026-12-04) -- one seller, two deals: the selected-property safeguard (c270671) and the
 * offer-readiness safeguard (29e8145) in the SAME build. Scotty's nine events with his two corrections (event 8: the deal has
 * a recorded ARV approval; event 9: the accepted amount is already the Current Offer). REAL Seller Call page, per-deal writes counted.
 *   node app/scripts/test-b15-22-inv160-two-deals.cjs
 */
const path = require('node:path'); const net = require('node:net'); const { spawn } = require('node:child_process');
require('./harness/ts-loader.cjs');
const { chromium } = require('playwright');
const APP = path.resolve(__dirname, '..'); const CSV = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const RC = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts')); const ES = require(path.join(APP, 'src/lib/arv-evidence-store.ts'));
const C = 'danaFixtureContact'; const A = 'danaFixture-FixtureLn-opp'; const B = 'danaFixture-CedarHollow-opp'; const FLOOR = 21;
const CEDAR = { address1: '456 Cedar Ct', city: 'Austin', state: 'TX', postalCode: '78701' };
let checks = 0, failures = 0;
const check = (name, ok, detail) => { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 500)}`}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b); const copy = (x) => JSON.parse(JSON.stringify(x));
const until = async (fn, label, timeout = 30000) => { const t = Date.now(); while (Date.now() - t < timeout) { if (await fn()) return true; await wait(80); } console.log(`NOTE  timed out: ${label}`); return false; };
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 9 minutes'); process.exit(1); }, 9 * 60_000);

(async () => {
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const server = spawn(process.execPath, [path.join(__dirname, 'harness/offer-sales-walk/server.cjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => server.kill());
  await new Promise((ok, no) => { server.stdout.on('data', (d) => { if (/ready/.test(String(d))) ok(); }); server.on('exit', () => no(new Error('test server stopped'))); });
  const BASE = `http://127.0.0.1:${port}`; const browser = await chromium.launch(); const errors = [];
  const raw = () => fetch(`${BASE}/__walk/raw`).then((r) => r.json()); const put = (s) => fetch(`${BASE}/__walk/raw`, { method: 'POST', body: JSON.stringify(s) });
  /** Writes since `from`, per deal: evidence, ARV and offers by deal; a note by the deal it names; a contact field as "contact". */
  const per = async (from) => {
    const s = await raw(); const out = { A: 0, B: 0, contact: 0 }; const notes = s.notes.slice(from.notes.length); let n = 0;
    for (const w of s.writes.slice(from.writes.length)) {
      if (w.op === 'note.create') { const b = notes[n++]?.body ?? ''; if (b.includes(A)) out.A++; else if (b.includes(B)) out.B++; else out.contact++; }
      else if (w.target === A) out.A++; else if (w.target === B) out.B++; else out.contact++;
    }
    return out;
  };
  const open = async (deal, settle = 2000) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' }); const p = await ctx.newPage();
    p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); p.on('dialog', (d) => d.accept());
    await p.goto(`${BASE}/contacts/${C}/seller-call?deal=${deal}`, { timeout: 120000 }); await p.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(settle);
    const has = async (t) => (await p.getByTestId(t).count()) > 0; const text = async (t) => ((await has(t)) ? p.getByTestId(t).first().textContent({ timeout: 1500 }).catch(() => null) : null);
    return { ctx, p, has, text, comps: async () => { await p.getByTestId('sc-activity-comps').click(); await p.getByTestId('arv-comps-workspace').waitFor(); },
      offer: async () => { await p.getByTestId('sc-activity-offer').click(); await p.getByTestId('offer-strategy-panel').waitFor(); },
      go: (d) => p.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, `/contacts/${C}/seller-call?deal=${d}`),
      ready: async () => (await p.getByTestId('os-readiness').getAttribute('data-ready')) === 'true' };
  };
  const importFile = async (h) => { await h.p.getByTestId('arv-csv-input').setInputFiles(CSV); await wait(900); };
  const confirmFile = async (h) => { await h.p.getByTestId('arv-file-confirm').click(); await wait(700); if (await h.has('arv-subdivision-chip-0')) { await h.p.getByTestId('arv-subdivision-chip-0').click(); await h.p.getByTestId('arv-subdivision-yes').click(); } await wait(1000); };

  /* Deal A is for the seller's own address; deal B is for another property. */
  { const s = await raw(); s.address[B] = CEDAR; await put(s); }
  const a = await open(A); await a.p.getByTestId('sc-nav-address').click(); await wait(400); await a.p.getByTestId('sc-next').click(); await wait(2000);
  await a.p.getByTestId('sc-nav-price').click(); await wait(400); await a.p.getByTestId('sc-field-price-amount').fill('200000'); await a.p.getByTestId('sc-next').click(); await wait(2500);
  const b0 = await raw(); await a.comps(); await importFile(a);
  check("Event 1 open A: the file check names A's own property; 0 writes", (await a.text('arv-file-check-address')) === '123 Fixture Ln, Austin, TX 78701' && eq(await per(b0), { A: 0, B: 0, contact: 0 }), [await a.text('arv-file-check-address'), await per(b0)]);
  await confirmFile(a); await a.p.getByTestId('arv-approve').click(); await a.p.getByTestId('arv-persist-success').waitFor({ timeout: 30000 }); await wait(1500);
  check('Event 2 approve ARV on A: 3 writes to A (evidence, ARV, note), 0 to B', eq(await per(b0), { A: 3, B: 0, contact: 0 }), await per(b0));
  await a.offer(); check('Event 2 A is OFFER READY', await until(a.ready, 'A ready')); await a.ctx.close();

  /* Events 3-5: leave A while its answers are still in flight; they arrive while B is selected and B's own are pending. */
  const good = await raw(); { const s = copy(good); s.faults.oppSlow = { [A]: 7000, [B]: 14000 }; s.faults.slow = { [A]: 7000, [B]: 14000 }; await put(s); }
  { const v = await open(A, 300); await v.comps(); const t0 = Date.now(); await v.go(B); await wait(1500); await v.comps();
    check('Event 3 moved to B with A still answering: no property selected, 0 writes', (await v.has('arv-subject-loading')) && eq(await per(good), { A: 0, B: 0, contact: 0 }), [await v.text('arv-needs-address')]);
    await wait(Math.max(0, 9500 - (Date.now() - t0)));
    check("Event 4 A's late answer arrives: B still has no property, never 123 Fixture Ln", (await v.has('arv-subject-loading')) && !/123 Fixture/.test((await v.text('arv-comps-workspace')) || ''), [await v.text('arv-needs-address')]);
    await v.offer(); check("Event 4 A's readiness does not unlock B", !(await v.ready())); await v.comps();
    await until(() => v.has('arv-subject-stop'), "B's own answer"); const stop = (await v.text('arv-subject-stop')) || '';
    check("Event 5 B's own answer conflicts: stopped, both addresses shown", (await v.has('arv-subject-stop')) && (await v.p.getByTestId('arv-subject-stop').getAttribute('data-reason')) === 'conflict' && /456 Cedar Ct/.test(stop) && /123 Fixture Ln/.test(stop), stop);
    await importFile(v); await v.p.getByTestId('arv-override-input').fill('410000').catch(() => {});
    const off = {}; for (const t of ['arv-approve', 'arv-override', 'arv-get-comps']) off[t] = await v.p.getByTestId(t).isDisabled({ timeout: 2000 }).catch(() => 'not shown'); check('Event 6 Approve, Override and Get Comps are all off on B', Object.values(off).every((x) => x === true), off);
    for (const t of Object.keys(off)) await v.p.getByTestId(t).click({ force: true, timeout: 1500 }).catch(() => {}); await wait(1500);
    check('Events 3-6: 0 writes to either deal', eq(await per(good), { A: 0, B: 0, contact: 0 }), await per(good)); await v.ctx.close(); }

  /* Event 7: B has every requirement except the terms, plus its OWN verified ARV; only A has an override. */
  const terms = (s) => { s.notes = s.notes.filter((n) => !/^seed-tx-/.test(n.id)); };
  { const s = copy(good); terms(s); await put(s); }
  const o = await open(A); await o.offer(); check('Event 7 setup: A without its terms is not ready', !(await o.ready()));
  if (!(await o.p.getByTestId('readiness-human-action-panel').evaluate((e) => e.open))) await o.p.getByTestId('readiness-human-action-panel').locator('summary').click();
  await o.p.getByPlaceholder('Reason for overriding (required)').fill('INV-160 fixture, deal A only'); await o.p.getByTestId('readiness-override-button').click();
  check("Event 7 setup: A's own override makes A ready", await until(o.ready, 'A override')); await wait(800); await o.ctx.close();
  const withA = await raw(); const isDecision = (n) => !!RC.parseReadinessHumanActionNote(n.body);
  const toB = (n) => ({ ...n, id: `${n.id}-B`, body: n.body.split(A).join(B) });
  const two = copy(withA); two.arv[B] = two.arv[A]; two.notes.push(...withA.notes.filter((n) => n.body.includes(A) && !isDecision(n)).map(toB));
  { const r = withA.evidence[A]['1']; two.evidence[B] = { 1: ES.buildEvidenceRecord(B, r.snapshot, r.decision) }; }
  await put(two);
  { const v = await open(B); await v.offer(); await until(async () => !/Checking/.test((await v.text('os-readiness')) || ''), 'B settled'); await wait(800);
    check("Event 7 A's override is not reused: B stays not ready, and the saved sales are not the reason", !(await v.ready()) && !(await v.has('os-sales-reason')), [await v.text('os-readiness')]);
    await v.p.getByTestId('os-considering').fill('150000'); await v.p.getByTestId('os-record').click(); await wait(1200);
    check('Event 7 Record on B is refused: 0 writes', eq(await per(two), { A: 0, B: 0, contact: 0 }), await per(two)); await v.ctx.close(); }
  const own = copy(two); own.notes.push(...withA.notes.filter(isDecision).map(toB)); await put(own);
  { const v = await open(B); await v.offer(); check("Event 7 control: B's OWN override would make it ready (so only the override was missing)", await until(v.ready, 'B own override')); await v.ctx.close(); }

  /* Event 8 (corrected): B has a recorded ARV approval and its own override; its saved sales cannot be read. */
  { const s = copy(own); s.faults.evidenceList = true; await put(s); const v = await open(B); await v.offer(); await until(async () => /could not be read right now/.test((await v.text('os-sales-reason')) || ''), 'unreadable');
    check('Event 8 unreadable evidence: NOT READY, says it could not be read, offers Read again', !(await v.ready()) && /could not be read right now/.test((await v.text('os-sales-reason')) || '') && (await v.has('os-sales-retry')), await v.text('os-sales-reason'));
    check('Event 8: 0 writes to either deal', eq(await per(s), { A: 0, B: 0, contact: 0 }), await per(s));
    await put(own); await v.p.getByTestId('os-sales-retry').click({ timeout: 2000 }).catch(() => {}); check('Event 8 Read again: ready, 0 writes', (await until(v.ready, 'B after retry')) && eq(await per(own), { A: 0, B: 0, contact: 0 }), await per(own)); await v.ctx.close(); }

  /* Event 9 (corrected): back to A, whose Current Offer is already recorded; Confirm Accept makes its three writes. */
  const rec = copy(good); rec.offer[A] = 150000; await put(rec);
  { const v = await open(A); await v.offer(); check('Event 9 A is still ready', await until(v.ready, 'A ready again'));
    await v.p.getByTestId('call-outcome-accept-toggle').click(); await wait(300); await v.p.getByTestId('call-outcome-accept-confirm').click(); await wait(4000);
    const s = await raw(); const ops = s.writes.slice(rec.writes.length).map((w) => w.op);
    check('Event 9 Confirm Accept on the recorded amount: Current Offer, outcome note, call timestamp', eq(ops, ['opportunity.currentOffer', 'note.create', 'contact.lastCallAttempt']), ops);
    check('Event 9 nothing is written to B', eq(await per(rec), { A: 2, B: 0, contact: 1 }) && s.offer[B] === null, await per(rec)); await v.ctx.close(); }

  check('no page errors', errors.length === 0, errors);
  await browser.close(); server.kill(); clearTimeout(watchdog);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran (floor ${FLOOR})`); failures++; }
  console.log(`B15-22 INV-160 two deals: ${checks - failures}/${checks} checks passed`); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  stopped early'); process.exit(1); });
