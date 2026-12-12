/**
 * B15-22 / INV-141 (Captain GO 2026-12-03) -- reopening an unchanged deal never cancels its recorded readiness override, an
 * override never counts while the repair approval is unknown, and a genuine change cancels exactly once.
 * The REAL Seller Call page, fictional in-memory data, every cancellation note counted. Complements Bones's accepted probe
 * (12fa803), which proves zero writes on unchanged reopens.
 *   node app/scripts/test-b15-22-inv141-reopen.cjs
 */
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const F = require('./harness/seller-call-offer-ready-fixture.cjs');
const { createBarrierFixture } = require('./harness/current-offer-barrier-fixture.cjs');
const C = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const { chromium } = require('playwright');
const PAGE = '/scripts/harness/app-routes/index.html';
const FLOOR = 20;
let checks = 0, failures = 0;
const check = (name, ok, detail) => { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 400)}`}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label, timeout = 30000) => { const t = Date.now(); while (Date.now() - t < timeout) { if (await fn()) return; await wait(40); } throw new Error(`timed out: ${label}`); };
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 6 minutes'); process.exit(1); }, 6 * 60_000);
const cancellations = () => F.state.notes.map((n) => C.parseReadinessDecisionInvalidationNote(n.body)).filter(Boolean);

(async () => {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default; const tailwindcss = (await import('@tailwindcss/vite')).default;
  const server = await createServer({ root: APP, configFile: false, plugins: [react(), tailwindcss()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { entries: [PAGE.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  await server.listen(); const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch(); const errors = [];
  const CHECKED = { status: 200, body: { kind: 'checked', text: 'Fictional checked approval', checkedAt: '2026-09-30T14:00:00Z', total: 40000 } };
  let repair = CHECKED, hold = null, seen = 0, bf = null;

  async function open() {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/Chicago' });
    await ctx.addInitScript((o) => { window.__iaosHarnessOverride = o; }, { writeSession: true, repairApproval: true });
    const p = await ctx.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    await ctx.route('**/.netlify/functions/**', async (route) => {
      const req = route.request(); let post = null; try { post = req.postDataJSON(); } catch { /* none */ }
      const r = F.classify(req.url(), req.method(), post); const reply = (a) => route.fulfill({ status: a.status, contentType: 'application/json', body: JSON.stringify(a.body) });
      if (r.kind === 'repair-approval-status') { seen += 1; if (hold) await hold.gate; return reply(repair); }
      if (r.kind === 'write') return reply(await bf.write({ operation: r.op, targetId: r.target, requestId: post.requestId, contactId: F.CONTACT, args: r.args }, () => { F.applyWrite(r); return { confirmed: true }; }, { refuse: null }));
      if (r.kind === 'app-read-session') return reply({ status: 200, body: { signedIn: true, expiresAt: '2099-01-01T00:00:00.000Z' } });
      if (r.kind === 'current-offer-barrier') return reply(await bf.handle(req.method(), req.url(), post));
      if (r.kind === 'call-log-barrier') return reply(await bf.handleCallLog(req.method(), req.url(), post));
      return reply(F.answer(r));
    });
    await p.goto(`${base}${PAGE}?start=${encodeURIComponent(`/contacts/${F.CONTACT}/seller-call`)}`, { timeout: 120000 });
    await p.getByTestId('readiness-human-action-panel').waitFor({ timeout: 60000 });
    return { ctx, p, chip: async () => (await p.getByTestId('seller-call-readiness-chip').first().innerText()).split('\n')[0].trim(),
      unknown: async () => ((await p.getByTestId('readiness-human-action-repairs-unknown').count()) ? p.getByTestId('readiness-human-action-repairs-unknown').textContent() : null) };
  }
  const holdRepair = () => { let release; const gate = new Promise((r) => { release = r; }); hold = { gate, release }; };

  /* Setup through the page: an override that alone makes the deal OFFER READY (no seller price on record). */
  F.reset(); F.state.notes = F.state.notes.filter((n) => !C.parseSellerPricePositionNote(n.body)); const barrier = () => { bf = createBarrierFixture({ contactOf: (o) => (o === F.OPP ? F.CONTACT : null) }); }; barrier();
  const s = await open(); await until(() => seen === 1, 'setup repair read'); await wait(600);
  check('S1 without an override the deal is not OFFER READY', (await s.chip()) !== 'OFFER READY', await s.chip());
  const panel = s.p.getByTestId('readiness-human-action-panel'); if ((await panel.getAttribute('open')) === null) await panel.locator('summary').click();
  await s.p.getByPlaceholder('Reason for overriding (required)').fill('INV-141 fixture'); await s.p.getByTestId('readiness-override-button').click();
  await until(() => C.latestReadinessHumanActionForOpportunity(F.state.notes, F.OPP) !== null, 'override saved'); await wait(600);
  check('S2 the override makes it OFFER READY', (await s.chip()) === 'OFFER READY', await s.chip()); await s.ctx.close();
  const saved = JSON.parse(JSON.stringify(F.state));
  const fresh = (answer = CHECKED, change = () => {}) => { Object.assign(F.state, JSON.parse(JSON.stringify(saved))); change(); barrier(); repair = answer; hold = null; seen = 0; };
  const repairs45 = () => { F.state.contactFields.find((f) => f.id === F.IDS.contactRepairs).value = 45000; };

  { fresh(); const v = await open(); await until(() => seen === 1, 'A'); await wait(1500);
    check('A1 unchanged, immediate answer: 0 cancellations', cancellations().length === 0, cancellations()); check('A2 the override still counts: OFFER READY', (await v.chip()) === 'OFFER READY', await v.chip()); await v.ctx.close(); }
  { fresh(); holdRepair(); const v = await open(); await until(() => seen === 1, 'B'); await wait(1200);
    check('B1 while the repair approval loads: the override does not count', (await v.chip()) !== 'OFFER READY', await v.chip());
    check('B2 it says the approval is being checked', /Checking the repair approval/.test((await v.unknown()) || ''), await v.unknown()); check('B3 0 cancellations while loading', cancellations().length === 0);
    hold.release(); await wait(1500); check('B4 once confirmed: OFFER READY, 0 cancellations, message gone', (await v.chip()) === 'OFFER READY' && cancellations().length === 0 && (await v.unknown()) === null, await v.chip()); await v.ctx.close(); }
  { fresh({ status: 503, body: { error: 'fictional unavailable' } }); const v = await open(); await until(() => seen === 1, 'C'); await wait(1500);
    check('C1 failed read: the override does not count', (await v.chip()) !== 'OFFER READY', await v.chip()); check('C2 it says the approval could not be read', /could not be read/.test((await v.unknown()) || ''), await v.unknown());
    check('C3 failed read: 0 cancellations', cancellations().length === 0, cancellations()); await v.ctx.close();
    repair = CHECKED; seen = 0; const w = await open(); await until(() => seen === 1, 'C reload'); await wait(1500);
    check('C4 reload after the read recovers: the override survived, OFFER READY', (await w.chip()) === 'OFFER READY' && cancellations().length === 0, await w.chip()); await w.ctx.close(); }
  { fresh(CHECKED, repairs45); holdRepair(); const v = await open(); await until(() => cancellations().length > 0, 'D cancels'); await wait(800);
    check('D1 a different repair amount cancels even while the approval loads', cancellations().length === 1, cancellations().length); hold.release(); await wait(1800);
    check('D2 still exactly 1 after the answer arrives', cancellations().length === 1, cancellations().length); check('D3 the override no longer counts', (await v.chip()) !== 'OFFER READY'); await v.ctx.close(); }
  { fresh(CHECKED, repairs45); const v = await open(); await until(() => cancellations().length > 0, 'E cancels'); await wait(1800);
    check('E1 a different repair amount with an immediate answer: exactly 1 cancellation', cancellations().length === 1, cancellations().length); await v.ctx.close();
    const n = cancellations().length; repair = CHECKED; const w = await open(); await wait(1800); check('E2 reopening again adds none', cancellations().length === n, cancellations().length); await w.ctx.close(); }
  { fresh({ status: 200, body: { kind: 'not_verified', reason: 'evidence_mismatch', text: 'Fictional conflict', total: 40000 } }); const v = await open(); await until(() => cancellations().length > 0, 'G cancels'); await wait(1500);
    check('G1 a known conflicting approval cancels exactly once', cancellations().length === 1, cancellations().length); await v.ctx.close(); }
  { fresh({ status: 200, body: { kind: 'saving', text: 'Fictional save in progress' } }); const v = await open(); await until(() => cancellations().length > 0, 'H cancels'); await wait(1500);
    check('H1 an approval still saving keeps the existing behavior (cancels), exactly once', cancellations().length === 1, cancellations().length); await v.ctx.close(); }

  check('no page errors', errors.length === 0, errors);
  await browser.close(); await server.close(); clearTimeout(watchdog);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran (floor ${FLOOR})`); failures++; }
  console.log(`B15-22 INV-141 reopen: ${checks - failures}/${checks} checks passed`); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  stopped early'); process.exit(1); });
