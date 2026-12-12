/**
 * B15-22 / INV-131 (Captain GO 2026-12-03) -- a NEW offer needs verified saved sales matching the deal's ARV approval.
 * The REAL Seller Call page, fictional seller with two deals, local stand-in storage, every write counted. Each case is a
 * fresh browser. Also: Read again, an existing readiness override, a late answer for another deal, and evidence switched off.
 *   node scripts/test-b15-22-offer-sales.cjs
 */
const path = require('node:path'); const fs = require('node:fs'); const net = require('node:net'); const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const APP = path.resolve(__dirname, '..'); const CSV = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const C = 'danaFixtureContact'; const A = 'danaFixture-FixtureLn-opp'; const B = 'danaFixture-CedarHollow-opp';
const FLOOR = 51;
let checks = 0, failures = 0;
const check = (name, ok, detail) => { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 500)}`}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 12 minutes'); process.exit(1); }, 12 * 60_000);

(async () => {
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const server = spawn(process.execPath, [path.join(__dirname, 'harness/offer-sales-walk/server.cjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => server.kill());
  await new Promise((ok, no) => { server.stdout.on('data', (d) => { if (/ready/.test(String(d))) ok(); }); server.on('exit', () => no(new Error('test server stopped'))); });
  const BASE = `http://127.0.0.1:${port}`; const browser = await chromium.launch(); const errors = [];
  const SHOTS = process.env.OFFER_SALES_SHOTS || ''; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const raw = () => fetch(`${BASE}/__walk/raw`).then((r) => r.json()); const put = (s) => fetch(`${BASE}/__walk/raw`, { method: 'POST', body: JSON.stringify(s) });
  const open = async (deal, query = '') => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' }); const p = await ctx.newPage();
    p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); p.on('dialog', (d) => d.accept());
    await p.goto(`${BASE}/contacts/${C}/seller-call?deal=${deal}${query}`, { timeout: 120000 }); await p.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(2000);
    return { ctx, p, offer: async () => { await p.getByTestId('sc-activity-offer').click(); await p.getByTestId('offer-strategy-panel').waitFor(); await wait(500); },
      ready: () => p.getByTestId('os-readiness').getAttribute('data-ready'), reason: async () => ((await p.getByTestId('os-sales-reason').count()) ? p.getByTestId('os-sales-reason').innerText() : null) };
  };
  const offerWrites = (s, from) => s.writes.slice(from).filter((w) => w.op === 'opportunity.currentOffer').length;

  /* Setup through the page: an ARV approval with saved sales on deal B, and the other requirements. */
  const h = await open(B); await h.p.getByTestId('sc-activity-comps').click(); await h.p.getByTestId('arv-comps-workspace').waitFor();
  await h.p.getByTestId('arv-csv-input').setInputFiles(CSV); await wait(900); await h.p.getByTestId('arv-file-confirm').click(); await wait(700);
  if (await h.p.getByTestId('arv-subdivision-chip-0').count()) { await h.p.getByTestId('arv-subdivision-chip-0').click(); await h.p.getByTestId('arv-subdivision-yes').click(); } await wait(1000);
  await h.p.getByTestId('arv-override-input').fill('410000'); await h.p.getByTestId('arv-override').click(); await h.p.getByTestId('arv-persist-success').waitFor({ timeout: 30000 }); await wait(1500);
  await h.p.getByTestId('sc-nav-address').click(); await wait(400); await h.p.getByTestId('sc-next').click(); await wait(2000);
  await h.p.getByTestId('sc-nav-price').click(); await wait(400); await h.p.getByTestId('sc-field-price-amount').fill('200000'); await h.p.getByTestId('sc-next').click(); await wait(2500);
  await h.offer(); check('S1 after approving in this visit (no reload), the new saved sales count: OFFER READY', (await h.ready()) === 'true', await h.reason()); await h.ctx.close();
  const base = await raw(); const clone = () => JSON.parse(JSON.stringify(base));
  const arvNote = (n) => /ARV/.test(n.body.split('\n')[0]) && n.body.includes(B);

  /** The three ways to record a NEW amount, all refused: Record, leaving the Negotiation box, Confirm Accept. */
  const refusedEverywhere = async (tag, v) => {
    const w0 = (await raw()).writes.length;
    await v.p.getByTestId('os-considering').fill('150000'); await v.p.getByTestId('os-record').click(); await wait(800);
    check(`${tag} Record: refused, figure kept`, /Not recorded/.test(await v.p.getByTestId('os-record-message').innerText()) && (await v.p.getByTestId('os-considering').inputValue()) === '150000');
    const box = v.p.getByTestId('negotiation-current-offer-input'); await box.fill('151000'); await box.blur(); await wait(1000);
    await v.p.getByTestId('call-outcome-accept-toggle').click(); await wait(300);
    check(`${tag} Confirm Accept: unavailable for an amount not on the deal`, await v.p.getByTestId('call-outcome-accept-confirm').isDisabled());
    const s = await raw(); check(`${tag} Record + leaving the box: 0 writes of any kind`, s.writes.length === w0, s.writes.slice(w0));
  };

  /* V: each state of the saved sales, in a fresh browser. */
  { const v = await open(B); await v.offer(); const w0 = (await raw()).writes.length;
    check('V1 intact: OFFER READY, no reason shown', (await v.ready()) === 'true' && (await v.reason()) === null);
    await v.p.getByTestId('os-considering').fill('150000'); await v.p.getByTestId('os-record').click(); await wait(2500);
    const s = await raw(); check('V1 intact: Record saves the offer once', offerWrites(s, w0) === 1 && s.offer[B] === 150000, s.writes.slice(w0)); await v.ctx.close(); }
  const withheld = {
    'V2 damaged (a sale price changed)': [(s) => { s.evidence[B]['1'].snapshot.comps[0].salePrice += 1; }, /failed verification/],
    'V3 cut short (no snapshot)': [(s) => { delete s.evidence[B]['1'].snapshot; }, /failed verification/],
    'V4 no saved record': [(s) => { delete s.evidence[B]; }, /No saved sales were found.*may have been made before/],
    'V5 approval note missing': [(s) => { s.notes = s.notes.filter((n) => !arvNote(n)); }, /no matching approval/],
    'V6 a record that belongs to another deal': [(s) => { s.evidence[B]['1'].opportunityId = A; }, /failed verification/],
  };
  for (const [tag, [change, re]] of Object.entries(withheld)) {
    const s = clone(); change(s); await put(s); const v = await open(B); await v.offer();
    check(`${tag}: withheld, with the reason`, (await v.ready()) === 'false' && re.test((await v.reason()) || ''), await v.reason());
    if (SHOTS) await v.p.screenshot({ path: path.join(SHOTS, `${tag.slice(0, 2)}.png`) });
    const page = await v.p.locator('#root').innerText(); check(`${tag.slice(0, 2)} nothing else on the page says the deal is Offer Ready`, !/reads Offer Ready|Offer Ready (--|—)|^OFFER READY/m.test(page), (page.match(/.{0,60}(reads Offer Ready|Offer Ready (--|—)|^OFFER READY).{0,60}/m) || [])[0]);
    await refusedEverywhere(tag.slice(0, 2), v); 
    await v.p.getByTestId('sc-nav-summary').click(); await wait(500); check(`${tag.slice(0, 2)} Research & Callback still available`, (await v.p.getByTestId('sc-research').count()) > 0);
    await v.ctx.close();
  }
  /* U: temporarily unreadable, then Read again. */
  { const s = clone(); s.faults.evidenceList = true; await put(s); const v = await open(B); await v.offer(); const w0 = (await raw()).writes.length;
    check('U1 unreadable: withheld, says it could not be read, offers Read again', (await v.ready()) === 'false' && /could not be read right now/.test(await v.reason()) && (await v.p.getByTestId('os-sales-retry').count()) === 1);
    await refusedEverywhere('U1', v);
    const z = await raw(); z.faults.evidenceList = false; await put(z); await v.p.getByTestId('os-sales-retry').click(); await wait(1500);
    check('U2 Read again: OFFER READY, 0 writes', (await v.ready()) === 'true' && (await raw()).writes.length === w0); await v.ctx.close(); }

  /* K: accepting the amount ALREADY confirmed on the deal is unchanged, even with damaged sales. */
  { const s = clone(); s.offer[B] = 150000; s.evidence[B]['1'].snapshot.comps[0].salePrice += 1; await put(s); const v = await open(B); await v.offer();
    await v.p.getByTestId('call-outcome-accept-toggle').click(); await wait(300);
    check('K1 recorded offer + damaged sales: Confirm Accept available, new offers still withheld', !(await v.p.getByTestId('call-outcome-accept-confirm').isDisabled()) && (await v.ready()) === 'false');
    const box = v.p.getByTestId('negotiation-current-offer-input'); await box.fill('149000'); await wait(400);
    check('K2 changing the amount makes it a new offer: Confirm Accept unavailable, with the reason', (await v.p.getByTestId('call-outcome-accept-confirm').isDisabled()) && /not recorded on this deal yet/.test(await v.p.getByTestId('call-outcome-accept-sales').innerText()));
    await box.fill('150000'); await wait(400); await v.p.getByTestId('call-outcome-accept-confirm').click(); await wait(4000);
    const e = await raw(); check('K3 back to the recorded amount: the agreement is recorded', e.offer[B] === 150000 && e.notes.some((n) => /SELLER CALL OUTCOME/i.test(n.body) && n.body.includes(B)), e.writes.slice(-4)); await v.ctx.close(); }

  /* O: a recorded readiness override clears other requirements, never missing proof; a failed read cancels no decision. */
  { const s = clone(); s.notes = s.notes.filter((n) => !(/^seed-tx-/.test(n.id) && n.body.includes(B))); await put(s); const v = await open(B);
    if (!(await v.p.getByTestId('readiness-human-action-panel').evaluate((e) => e.open))) await v.p.getByTestId('readiness-human-action-panel').locator('summary').click();
    await v.p.getByPlaceholder('Reason for overriding (required)').fill('fixture override'); await v.p.getByTestId('readiness-override-button').click(); await wait(2500); await v.offer();
    check('O1 intact sales + an override for another requirement: OFFER READY (unchanged)', (await v.ready()) === 'true', await v.reason()); await v.ctx.close();
    const o = await raw(); const notes = o.notes.length; const w0 = o.writes.length;
    o.faults.evidenceList = true; await put(o); const u = await open(B); await u.offer();
    check('O2 the same override + unreadable sales: withheld', (await u.ready()) === 'false'); await wait(1500);
    const a = await raw(); check('O3 the failed read writes nothing: no note cancels the recorded decision', a.notes.length === notes && a.writes.length === w0, a.writes.slice(w0)); await u.ctx.close();
    a.faults.evidenceList = false; const d = JSON.parse(JSON.stringify(a)); d.evidence[B]['1'].snapshot.comps[0].salePrice += 1; await put(d); const x = await open(B); await x.offer();
    check('O4 the same override + damaged sales: withheld', (await x.ready()) === 'false'); await x.ctx.close();
    await put(a); const y = await open(B); await y.offer(); check('O5 sales readable again: the override still stands, OFFER READY', (await y.ready()) === 'true', await y.reason()); await y.ctx.close(); }

  /* L: a late answer for one deal never unlocks another (same page, same contact). B is good and slow; A has every
     other requirement and its own approval, but no saved sales -- so only this rule holds A back. */
  { const s = clone(); s.faults.slow = { [B]: 6000 }; s.evidence[A] = {}; s.arv[A] = s.arv[B];
    s.notes = [...s.notes, ...s.notes.filter((n) => n.body.includes(B)).map((n) => ({ ...n, id: `${n.id}-A`, body: n.body.split(B).join(A) }))]; await put(s); const v = await open(B); await v.offer();
    check('L1 while the sales are being read: withheld', (await v.ready()) === 'false' && /Checking the saved sales/.test(await v.reason()));
    await v.p.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, `/contacts/${C}/seller-call?deal=${A}`); await wait(7000); await v.offer();
    check("L2 B's late answer arrives after moving to A: A stays withheld", (await v.ready()) === 'false' && /No saved sales were found/.test(await v.reason()), await v.reason()); await v.ctx.close();
    const c = await open(A, '&evidence=off'); await c.offer(); check('L3 control: A is OFFER READY when this rule is off', (await c.ready()) === 'true'); await c.ctx.close(); }

  /* H: saved sales switched off (as hosted): exactly as before, from the approval note. */
  { const s = clone(); delete s.evidence[B]; await put(s); const v = await open(B, '&evidence=off'); await v.offer();
    check('H1 saved sales off: OFFER READY as before, nothing about saved sales', (await v.ready()) === 'true' && (await v.reason()) === null); await v.ctx.close(); }

  check('no page errors', errors.length === 0, errors);
  await browser.close(); server.kill(); clearTimeout(watchdog);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran (floor ${FLOOR})`); failures++; }
  console.log(`B15-22 offer sales: ${checks - failures}/${checks} checks passed`); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  stopped early'); process.exit(1); });
