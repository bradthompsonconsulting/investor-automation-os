/**
 * B15-22 / INV-131 (Captain GO 2026-12-02) -- Comparable Sales: "Is this file for this property?"
 *
 * A PropStream comps export does not say which property was searched, so IAOS cannot verify that a file belongs to the
 * selected deal. After import the panel says "File loaded: <file> · <N> sales", focuses the deal-address confirmation,
 * shows what IAOS can check (ZIP: information only, never a block), and keeps the ARV, Approve ARV and Override off until
 * the rep confirms. "Wrong file — remove" forgets the file and writes nothing. The subject's subdivision comes from the
 * subject's own record: the file's subdivisions are chips (sale counts, never "qualify" counts) that ask Yes / No.
 *
 *   P. lib/comp-file-check.ts, pure.
 *   1-4. The REAL Seller Call page (app-routes harness), Comparable Sales, isolated in-memory fixture built on
 *        scripts/harness/seller-call-offer-ready-fixture.cjs: each deal fresh (no ARV, no ARV approval or identity note),
 *        with its own fictional contact/opportunity ids, address and subject facts. Every non-localhost request is aborted;
 *        every write is counted.
 *        1 correct file · 2 wrong file, same ZIP (remove; the subject's real subdivision) · 3 valid comps across a ZIP line ·
 *        4 no sale in the deal's ZIP (cautionary wording, still not a block).
 *
 *   node -r C:/IAOS/scotty/tmp/scotty-port-guard.cjs scripts/test-b15-22-inv131-file-check.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
require('./harness/ts-loader.cjs');
const fx = require('./harness/seller-call-offer-ready-fixture.cjs');

const APP = path.resolve(__dirname, '..');
const HARNESS = '/scripts/harness/app-routes/index.html';
const AUSTIN = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const EAST = path.join(APP, 'scripts/fixtures/seller-workspace-comps-east-side-boundary.csv');
const FC = require(path.join(APP, 'src/lib/comp-file-check.ts'));
const { importPropStreamCompCsv } = require(path.join(APP, 'src/lib/propstream-comp-csv.ts'));

const FLOOR = 53;
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 10 minutes'); process.exit(1); }, 10 * 60_000);
let checks = 0, failures = 0;
function check(name, ok, detail) {
  checks += 1;
  if (ok) console.log(`PASS  ${name}`);
  else { failures += 1; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600)}`}`); }
}

const FACT_KEYS = [['contact.property_type', 'inv131-property-type'], ['contact.building_sqft', 'inv131-building-sqft'], ['contact.bedrooms', 'inv131-bedrooms'], ['contact.total_bathrooms', 'inv131-total-bathrooms'], ['contact.effective_year_built', 'inv131-year-built']];
const SFR = ['Single Family Residential', 1800, 3, 2, 1995];
const DEALS = {
  correct: { contact: 'inv131CorrectContact', first: 'Avery', street: '123 Fixture Ln', address: { address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701' }, facts: SFR },
  wrong: { contact: 'inv131WrongContact', first: 'Blake', street: '88 Example Ave', address: { address1: '88 Example Ave', city: 'Austin', state: 'TX', postalCode: '78701' }, facts: SFR },
  boundary: { contact: 'inv131BoundaryContact', first: 'Casey', street: '1510 E 7th St', address: { address1: '1510 E 7th St', city: 'Austin', state: 'TX', postalCode: '78702' }, facts: SFR },
  farzip: { contact: 'inv131FarZipContact', first: 'Drew', street: '4410 Cedar Bend Dr', address: { address1: '4410 Cedar Bend Dr', city: 'Austin', state: 'TX', postalCode: '78745' }, facts: SFR },
};

/* ===== P: the pure file check ===== */
function pure() {
  const rows = (f) => importPropStreamCompCsv(fs.readFileSync(f, 'utf8'), { fileName: path.basename(f), importedAt: '2026-12-02T12:00:00.000Z' }).evidence;
  const a = FC.checkCompFile(rows(AUSTIN), { city: 'Austin', state: 'TX', postalCode: '78701' });
  check('P1 correct file: 9 sales, 7 in 78701, neutral wording', a.sales === 9 && a.sameZip === 7 && a.zipLine && !a.zipLine.caution && a.zipLine.text === "7 of 9 sales are in 78701 (this deal's ZIP).", a);
  check('P1 one sale outside Austin, TX, named as not used', a.outside === 1 && a.outsideLine === '1 sale is outside Austin, TX and will not be used.', a.outsideLine);
  const b = FC.checkCompFile(rows(EAST), { city: 'Austin', state: 'TX', postalCode: '78702' });
  check('P2 across a ZIP line: "1 of 4 sales is in 78702 ... normal", not cautionary', b.sales === 4 && b.sameZip === 1 && !b.zipLine.caution && b.zipLine.text === "1 of 4 sales is in 78702 (this deal's ZIP). Comps across a nearby ZIP line are normal.", b.zipLine);
  const c = FC.checkCompFile(rows(AUSTIN), { city: 'Austin', state: 'TX', postalCode: '78745' });
  check('P3 no sale in the deal\'s ZIP: cautionary wording (information, never a block)', c.sameZip === 0 && c.zipLine.caution && /^0 of 9 sales are in 78745 \(this deal's ZIP\)\. Check the file/.test(c.zipLine.text), c.zipLine);
  const d = FC.checkCompFile(rows(AUSTIN), { city: 'Austin', state: 'TX', postalCode: '' });
  check('P4 no ZIP on the deal: no ZIP line at all', d.sameZip === null && d.zipLine === null, d);
  check('P5 subdivisions in the file carry sale counts, most first', JSON.stringify(FC.subdivisionsInFile(rows(AUSTIN))) === JSON.stringify([{ name: 'FIXTURE PARK', sales: 8 }, { name: 'EAST SIDE ADDN', sales: 1 }]), FC.subdivisionsInFile(rows(AUSTIN)));
  check('P6 wording: file loaded / confirm / removed / subdivision question',
    FC.fileLoadedText('x.csv', 9) === 'File loaded: x.csv · 9 sales' && FC.fileLoadedText('x.csv', 1) === 'File loaded: x.csv · 1 sale'
    && FC.confirmFileLabel('88 Example Ave') === 'I searched 88 Example Ave in PropStream'
    && FC.fileRemovedText('88 Example Ave') === 'File removed. Import the PropStream export for 88 Example Ave. Nothing was used or saved.'
    && FC.useSubdivisionQuestion('FIXTURE PARK') === "Use FIXTURE PARK — it matches this property's own record?");
}

/* ===== 1-4: the real page ===== */
async function rendered() {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const tailwindcss = (await import('@tailwindcss/vite')).default;
  const { chromium } = require('playwright');
  const server = await createServer({
    root: APP, configFile: false, plugins: [react(), tailwindcss()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: [HARNESS.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  console.log(`NOTE  harness at ${base}`);
  const browser = await chromium.launch();
  const SHOTS = process.env.INV131_SHOTS || '';
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  async function open(dealKey) {
    const deal = DEALS[dealKey];
    const OPP = `${deal.contact}-opp`;
    fx.reset();
    fx.state.notes = fx.state.notes.filter((n) => n.id !== 'ready-n-arv' && n.id !== 'ready-n-identity');
    fx.state.contactFields.push(...FACT_KEYS.map(([, id], i) => ({ id, value: deal.facts[i] })));
    const st = { arv: null, writes: [], foreign: [], errors: [] };
    const toFx = (s) => s.split(OPP).join(fx.OPP).split(deal.contact).join(fx.CONTACT);
    const fromFx = (s) => s.split(fx.OPP).join(OPP).split(fx.CONTACT).join(deal.contact);
    const patchArv = (fields, singular) => {
      const rest = fields.filter((f) => f.id !== fx.IDS.oppArv);
      return st.arv === null ? rest : [...rest, singular ? { id: fx.IDS.oppArv, fieldValue: st.arv } : { id: fx.IDS.oppArv, fieldValueNumber: st.arv }];
    };
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/Chicago', locale: 'en-US' });
    await context.addInitScript((o) => { window.__iaosHarnessOverride = o; }, { writeSession: true });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => st.errors.push(String(e).slice(0, 200)));
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    await context.route('**/*', async (rt) => {
      const r = rt.request();
      const url = r.url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return rt.continue();
      if (!url.includes('/.netlify/functions/')) { st.foreign.push(url); return rt.abort(); }
      let post = null; try { post = JSON.parse(r.postData() || 'null'); } catch { /* none */ }
      if (r.method() !== 'GET') st.writes.push({ fn: new URL(url).pathname, op: post && post.operation, target: post && post.targetId, args: post && post.args });
      const req = fx.classify(toFx(url), r.method(), post ? JSON.parse(toFx(JSON.stringify(post))) : null);
      if (req.kind === 'app-read-session') return rt.fulfill(json(200, { signedIn: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() }));
      if (req.kind === 'app-write-token') return rt.fulfill(json(200, { token: 'offline', expiresAt: '2099-01-01T00:00:00.000Z' }));
      if (req.kind === 'repair-approval-status') return rt.fulfill(json(200, { kind: 'none' }));
      if (req.kind === 'proxy-other' && /\/customFields$/.test(req.path)) return rt.fulfill(json(200, { customFields: FACT_KEYS.map(([fieldKey, id]) => ({ id, fieldKey, name: fieldKey, dataType: 'TEXT' })) }));
      if (req.kind === 'write' && req.op === 'opportunity.arv') {
        if (req.target !== fx.OPP || typeof (req.args || {}).value !== 'number') return rt.fulfill(json(400, { error: 'bad ARV write', outcome: 'not_sent' }));
        st.arv = req.args.value;
        return rt.fulfill(json(200, { confirmed: true }));
      }
      const a = fx.answer(req);
      let body = JSON.parse(fromFx(JSON.stringify(a.body)));
      if (req.kind === 'detail' && body.contact) body.contact = { ...body.contact, firstName: deal.first, lastName: 'Fixture', ...deal.address };
      if (req.kind === 'row') body = { ...body, firstName: deal.first, lastName: 'Fixture' };
      if (req.kind === 'ghl-opportunities') body.opportunities = body.opportunities.map((o) => ({ ...o, contactName: deal.first, opportunityName: `${deal.first} deal`, customFields: patchArv(o.customFields, false) }));
      if (req.kind === 'opp-read' && body.opportunity) body.opportunity = { ...body.opportunity, customFields: [...patchArv(body.opportunity.customFields, true).filter((f) => !fx.DEAL_ADDRESS_FIELDS.some((d) => d.id === f.id)), ...fx.dealAddressFields(deal.address)] }; // INV-131: the deal's own address
      return rt.fulfill(json(a.status, body));
    });
    await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(`/contacts/${deal.contact}/seller-call`)}`, { timeout: 120000 });
    await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 });
    await page.getByTestId('sc-card').waitFor({ timeout: 60000 });
    await page.waitForTimeout(1200);
    await page.getByTestId('sc-activity-comps').click();
    await page.getByTestId('arv-comps-workspace').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const ev = (fn, a) => page.evaluate(fn, a);
    const h = {
      deal, OPP, st, page, context,
      text: (t) => ev((x) => document.querySelector(`[data-testid="${x}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, t),
      val: (t) => ev((x) => document.querySelector(`[data-testid="${x}"]`)?.value ?? null, t),
      count: (t) => page.getByTestId(t).count(),
      disabled: (t) => ev((x) => { const b = document.querySelector(`[data-testid="${x}"]`); return b ? b.disabled : null; }, t),
      focused: () => ev(() => document.activeElement?.getAttribute('data-testid') ?? null),
      panel: () => ev(() => (document.querySelector('[data-testid="arv-comps-workspace"]')?.textContent || '').replace(/\s+/g, ' ')),
      prelim: () => ev(() => [...document.querySelectorAll('[data-testid="arv-summary"] > div')].find((d) => /Preliminary ARV/.test(d.textContent))?.lastElementChild?.textContent ?? null),
      importFile: async (f) => { await page.getByTestId('arv-csv-input').setInputFiles(f); await page.waitForTimeout(900); },
      /* r2: record the input's own events, then select the SAME file again through the same input (as Bones's probe). */
      reimportSame: async (f) => {
        await ev(() => { window.__inv131FileEvents = []; const el = document.querySelector('[data-testid="arv-csv-input"]'); for (const k of ['input', 'change', 'cancel']) el.addEventListener(k, () => window.__inv131FileEvents.push(k)); });
        await page.getByTestId('arv-csv-input').setInputFiles(f); await page.waitForTimeout(1200);
      },
      fileEvents: () => ev(() => window.__inv131FileEvents || []),
      /* An emptied / cancelled chooser selection: no file reaches the import. */
      cancelChooser: async () => { await page.getByTestId('arv-csv-input').setInputFiles([]); await page.waitForTimeout(800); },
      shot: async (n) => { if (SHOTS) { await page.getByTestId('arv-comps-workspace').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(SHOTS, `${dealKey}-${n}.png`) }); } },
      waitSaved: async () => { for (let i = 0; i < 60 && !(await page.getByTestId('arv-persist-success').count()) && !(await page.getByTestId('arv-persist-failure').count()); i++) await page.waitForTimeout(150); await page.waitForTimeout(600); },
    };
    return h;
  }
  const nonGetWrites = (h) => h.st.writes.length;

  /* ----- 1. correct file ----- */
  {
    const h = await open('correct');
    await h.importFile(AUSTIN);
    await h.shot('1-imported');
    check('1 "File loaded" with the actual sale count', (await h.text('arv-file-loaded')) === 'File loaded: seller-workspace-comps-austin.csv · 9 sales', await h.text('arv-file-loaded'));
    check('1 the deal-address confirmation is in focus', (await h.focused()) === 'arv-file-confirm', await h.focused());
    check('1 the card names this deal\'s address and the confirm button names its street',
      (await h.text('arv-file-check-address')) === '123 Fixture Ln, Austin, TX 78701' && (await h.text('arv-file-confirm')) === 'I searched 123 Fixture Ln in PropStream', [await h.text('arv-file-check-address'), await h.text('arv-file-confirm')]);
    check('1 what IAOS checked: 7 of 9 in 78701 (neutral) and 1 sale outside Austin, TX', (await h.text('arv-file-check-zip')) === "7 of 9 sales are in 78701 (this deal's ZIP)." && (await h.text('arv-file-check-outside')) === '1 sale is outside Austin, TX and will not be used.');
    check('1 before confirming: no preliminary ARV, Approve and Override off, the gate is stated', (await h.prelim()) === '—' && (await h.disabled('arv-approve')) === true && (await h.disabled('arv-override')) === true && /Confirm the file first/.test((await h.text('arv-file-gate')) || ''));
    check('1 no "qualify" wording anywhere on the panel', !/qualify/i.test(await h.panel()));
    await h.page.getByTestId('arv-file-confirm').click(); await h.page.waitForTimeout(600);
    check('1 confirmed: the panel says so for this address', /File loaded: seller-workspace-comps-austin\.csv · 9 sales — confirmed for 123 Fixture Ln, Austin, TX 78701/.test((await h.text('arv-file-confirmed')) || ''), await h.text('arv-file-confirmed'));
    check('1 subdivision step: from the subject\'s own record, chips with SALE counts', /From this property's own PropStream record/.test((await h.text('arv-subdivision-step')) || '') && (await h.text('arv-subdivision-chip-0')) === 'FIXTURE PARK (8 sales)' && (await h.text('arv-subdivision-chip-1')) === 'EAST SIDE ADDN (1 sale)');
    check('1 the evaluation asks for the subdivision without naming what would qualify', /Enter the subject's subdivision first/.test((await h.text('arv-evaluation-summary')) || '') && !/qualify/i.test(await h.panel()), await h.text('arv-evaluation-summary'));
    check('1 the old one-click choice and the file-subdivision dropdown are gone', (await h.count('arv-subdivision-choice-0')) === 0 && (await h.page.locator('#arv-file-subdivisions').count()) === 0);
    await h.page.getByTestId('arv-subdivision-chip-0').click();
    check('1 a chip asks first: "Use FIXTURE PARK — it matches this property\'s own record?"; the subdivision is still blank', /Use FIXTURE PARK — it matches this property's own record\?/.test((await h.text('arv-subdivision-confirm')) || '') && (await h.val('arv-subject-subdivision')) === '');
    await h.page.getByTestId('arv-subdivision-yes').click(); await h.page.waitForTimeout(900);
    await h.shot('2-evaluated');
    check('1 Yes sets it: 3 accepted, $534,996, Approve on', (await h.val('arv-subject-subdivision')) === 'FIXTURE PARK' && /accepted 3/.test((await h.text('arv-evaluation-summary')) || '') && (await h.prelim()) === '$534,996' && (await h.disabled('arv-approve')) === false, [await h.prelim(), await h.text('arv-evaluation-summary')]);
    check('1 nothing written before Approve', nonGetWrites(h) === 0, h.st.writes);
    await h.page.getByTestId('arv-approve').click(); await h.waitSaved();
    const w = h.st.writes;
    check('1 Approve writes exactly as before: the ARV for THIS deal, then one valuation note', w.length === 2 && w[0].op === 'opportunity.arv' && w[0].target === h.OPP && w[0].args.value === 534996 && w[1].op === 'note.create' && w[1].target === h.deal.contact && /Approved ARV: 534996/.test(w[1].args.body), w.map((x) => [x.op, x.target, x.args && x.args.value]));
    check('1 saved and confirmed', /ARV saved/.test((await h.text('arv-persist-success')) || ''));
    /* ---- r2 (Bones REVISE on cd6efde): the SAME unchanged file selected again after an approval asks again ---- */
    await h.reimportSame(AUSTIN);
    await h.shot('3-same-file-again');
    check('1R the same file again after approval: the confirmation card is back, "File loaded · 9 sales", the address in focus',
      (await h.count('arv-file-check')) === 1 && (await h.text('arv-file-loaded')) === 'File loaded: seller-workspace-comps-austin.csv · 9 sales' && (await h.focused()) === 'arv-file-confirm', { card: await h.count('arv-file-check'), focus: await h.focused(), events: await h.fileEvents() });
    check('1R ... the preliminary ARV is blank and Approve and Override are off, with the gate stated',
      (await h.prelim()) === '—' && (await h.disabled('arv-approve')) === true && (await h.disabled('arv-override')) === true && /Confirm the file first/.test((await h.text('arv-file-gate')) || ''), [await h.prelim(), await h.disabled('arv-approve'), await h.disabled('arv-override')]);
    check('1R ... the browser reported a real change for the re-selection (not a cancel), and the earlier success line is gone', (await h.fileEvents()).includes('change') && !(await h.fileEvents()).includes('cancel') && (await h.count('arv-persist-success')) === 0, await h.fileEvents());
    check('1R ... zero writes from re-selecting the file (still the 2 from the approval)', nonGetWrites(h) === 2, h.st.writes.map((x) => x.op));
    await h.page.getByTestId('arv-file-confirm').click(); await h.page.waitForTimeout(900);
    check('1R proceeding explicitly (confirm) brings the same evaluation back: $534,996, Approve on, still no new write', (await h.prelim()) === '$534,996' && (await h.disabled('arv-approve')) === false && nonGetWrites(h) === 2, [await h.prelim(), nonGetWrites(h)]);
    await h.cancelChooser();
    check('1R a cancelled chooser does not pretend a file was imported: still confirmed, $534,996 shown, no card, no write', (await h.count('arv-file-check')) === 0 && (await h.count('arv-file-confirmed')) === 1 && (await h.prelim()) === '$534,996' && nonGetWrites(h) === 2, { card: await h.count('arv-file-check'), prelim: await h.prelim() });
    check('1 W zero foreign requests, zero page errors', h.st.foreign.length === 0 && h.st.errors.length === 0, [h.st.foreign, h.st.errors]);
    await h.context.close();
  }

  /* ----- 2. wrong file, same ZIP ----- */
  {
    const h = await open('wrong');
    await h.importFile(AUSTIN);
    await h.shot('1-imported');
    check('2 the card names THIS deal (88 Example Ave), focus on the confirmation', (await h.text('arv-file-check-address')) === '88 Example Ave, Austin, TX 78701' && (await h.focused()) === 'arv-file-confirm');
    check('2 the ZIP matches (7 of 9): IAOS cannot tell this file is wrong -- neutral wording', (await h.text('arv-file-check-zip')) === "7 of 9 sales are in 78701 (this deal's ZIP)." && (await h.page.getByTestId('arv-file-check-zip').getAttribute('data-caution')) === 'false');
    await h.page.getByTestId('arv-file-remove').click(); await h.page.waitForTimeout(600);
    await h.shot('2-removed');
    check('2 Wrong file — remove: "File removed..." for this street; the card and the sales are gone', (await h.text('arv-file-removed')) === 'File removed. Import the PropStream export for 88 Example Ave. Nothing was used or saved.' && (await h.count('arv-file-check')) === 0 && (await h.count('arv-comp-detail')) === 0);
    check('2 after removal: no preliminary ARV, Approve off, the file input is empty', (await h.prelim()) === '—' && (await h.disabled('arv-approve')) === true && (await h.val('arv-csv-input')) === '');
    check('2 ZERO writes from importing and removing the wrong file', nonGetWrites(h) === 0, h.st.writes);
    await h.importFile(AUSTIN);
    check('2 the same file can be imported again (card back, focus on the confirmation)', (await h.count('arv-file-check')) === 1 && (await h.focused()) === 'arv-file-confirm' && (await h.count('arv-file-removed')) === 0);
    await h.page.getByTestId('arv-file-confirm').click(); await h.page.waitForTimeout(500);
    await h.page.getByTestId('arv-subject-subdivision').fill('HOLLOW OAKS'); await h.page.waitForTimeout(900);
    await h.shot('3-own-subdivision');
    check('2 confirmed anyway + the subject\'s REAL subdivision (HOLLOW OAKS): 0 accepted, no ARV, Approve off', /accepted 0|0 usable sales/.test((await h.text('arv-evaluation-summary')) || '') && (await h.prelim()) === '—' && (await h.disabled('arv-approve')) === true, await h.text('arv-evaluation-summary'));
    check('2 typing the subdivision hides the chips (the subject\'s own value is in)', (await h.count('arv-subdivision-step')) === 0);
    await h.page.getByTestId('arv-subject-subdivision').fill(''); await h.page.waitForTimeout(500);
    await h.page.getByTestId('arv-subdivision-chip-0').click(); await h.page.getByTestId('arv-subdivision-yes').click(); await h.page.waitForTimeout(900);
    check('2 residual risk, stated: the wrong ARV appears only after BOTH false statements (wrong address confirmed, the file\'s subdivision said to be the subject\'s)', (await h.prelim()) === '$534,996' && (await h.disabled('arv-approve')) === false);
    check('2 still ZERO writes (nothing approved)', nonGetWrites(h) === 0, h.st.writes);
    check('2 W zero foreign requests, zero page errors', h.st.foreign.length === 0 && h.st.errors.length === 0, [h.st.foreign, h.st.errors]);
    await h.context.close();
  }

  /* ----- 3. valid comps across a ZIP line ----- */
  {
    const h = await open('boundary');
    await h.importFile(EAST);
    await h.shot('1-imported');
    check('3 "File loaded" with 4 sales; this deal named', (await h.text('arv-file-loaded')) === 'File loaded: seller-workspace-comps-east-side-boundary.csv · 4 sales' && (await h.text('arv-file-check-address')) === '1510 E 7th St, Austin, TX 78702');
    check('3 ZIP is information: "1 of 4 sales is in 78702 ... normal"; nothing outside Austin', (await h.text('arv-file-check-zip')) === "1 of 4 sales is in 78702 (this deal's ZIP). Comps across a nearby ZIP line are normal." && (await h.count('arv-file-check-outside')) === 0);
    check('3 the confirmation is not blocked', (await h.disabled('arv-file-confirm')) === false && (await h.focused()) === 'arv-file-confirm');
    await h.page.getByTestId('arv-file-confirm').click(); await h.page.waitForTimeout(500);
    check('3 chips: EAST SIDE ADDN (3 sales), ROSEWOOD (1 sale)', (await h.text('arv-subdivision-chip-0')) === 'EAST SIDE ADDN (3 sales)' && (await h.text('arv-subdivision-chip-1')) === 'ROSEWOOD (1 sale)');
    await h.page.getByTestId('arv-subdivision-chip-0').click(); await h.page.getByTestId('arv-subdivision-yes').click(); await h.page.waitForTimeout(900);
    await h.shot('2-evaluated');
    const disp = await h.page.evaluate(() => [...document.querySelectorAll('[data-testid^="arv-comp-"][data-disposition]')].map((a) => [(a.querySelector('strong')?.textContent || ''), a.getAttribute('data-disposition')]));
    check('3 the three cross-ZIP (78701) sales are ACCEPTED; $552,000; Approve on', disp.filter((d) => /78701/.test(d[0]) && d[1] === 'ACCEPTED').length === 3 && (await h.prelim()) === '$552,000' && (await h.disabled('arv-approve')) === false, disp);
    await h.page.getByTestId('arv-approve').click(); await h.waitSaved();
    const w = h.st.writes;
    check('3 Approve writes the ARV for THIS deal and one valuation note', w.length === 2 && w[0].op === 'opportunity.arv' && w[0].target === h.OPP && w[0].args.value === 552000 && w[1].op === 'note.create' && w[1].target === h.deal.contact, w.map((x) => [x.op, x.target, x.args && x.args.value]));
    /* r2 (Bones REVISE on cd6efde): the same file again after this approval asks again too. */
    await h.reimportSame(EAST);
    check('3R the same file again after approval: card back ("· 4 sales"), the address in focus', (await h.count('arv-file-check')) === 1 && (await h.text('arv-file-loaded')) === 'File loaded: seller-workspace-comps-east-side-boundary.csv · 4 sales' && (await h.focused()) === 'arv-file-confirm', { focus: await h.focused(), events: await h.fileEvents() });
    check('3R ... the preliminary ARV is blank, Approve and Override are off', (await h.prelim()) === '—' && (await h.disabled('arv-approve')) === true && (await h.disabled('arv-override')) === true, [await h.prelim()]);
    check('3R ... zero writes from re-selecting (still the 2 from the approval)', nonGetWrites(h) === 2, h.st.writes.map((x) => x.op));
    check('3 W zero foreign requests, zero page errors', h.st.foreign.length === 0 && h.st.errors.length === 0, [h.st.foreign, h.st.errors]);
    await h.context.close();
  }

  /* ----- 4. no sale in the deal's ZIP: cautionary, still not a block ----- */
  {
    const h = await open('farzip');
    await h.importFile(AUSTIN);
    await h.shot('1-imported');
    check('4 cautionary ZIP line: "⚠ 0 of 9 sales are in 78745 ... Check the file"', /^⚠ 0 of 9 sales are in 78745 \(this deal's ZIP\)\. Check the file: comps usually include this ZIP, but a nearby ZIP line can explain it\.$/.test((await h.text('arv-file-check-zip')) || '') && (await h.page.getByTestId('arv-file-check-zip').getAttribute('data-caution')) === 'true', await h.text('arv-file-check-zip'));
    check('4 still not a block: the confirmation is available', (await h.disabled('arv-file-confirm')) === false);
    check('4 zero writes', nonGetWrites(h) === 0);
    await h.context.close();
  }

  await browser.close();
  await server.close();
}

(async () => {
  pure();
  try { await rendered(); } catch (e) { check('rendered run completed', false, String(e && e.stack || e)); }
  clearTimeout(watchdog);
  const ok = failures === 0 && checks >= FLOOR;
  console.log(`\nB15-22 INV-131 file check: ${checks - failures}/${checks} checks passed${checks < FLOOR ? ` (below floor ${FLOOR})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
