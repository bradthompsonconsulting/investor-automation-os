/**
 * B15-22 / INV-131 (Captain GO 2026-12-03) -- an ARV belongs to the SELECTED deal's own property.
 *
 * The deal's own address fields in GHL decide. The contact's address never stands in for them. Missing, incomplete,
 * conflicting or unreadable: the file cannot be confirmed, Approve / Override / Get Comps are off, and nothing is written.
 *
 *   P. lib/arv-subject.ts resolveDealSubject, pure.
 *   R. The REAL Underwriting and Seller Call pages (app-routes harness): one seller with TWO deals on the same contact, and a
 *      second seller. GHL and the evidence store are answered by this test; every write is counted.
 *
 *   node -r C:/IAOS/scotty/tmp/scotty-port-guard.cjs scripts/test-b15-22-inv131-subject.cjs
 *   INV131S_MUTATION=<name>  negative control: that run must FAIL
 */
const path = require('node:path');
require('./harness/ts-loader.cjs');
const fx = require('./harness/seller-call-offer-ready-fixture.cjs');
const APP = path.resolve(__dirname, '..');
const HARNESS = '/scripts/harness/app-routes/index.html';
const CSV = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const GC = require(path.join(APP, 'shared/ghl-config.ts')); GC.setRuntimeConfig(GC.projectRuntimeConfig(GC.getConfig('test')));
const { resolveDealSubject } = require(path.join(APP, 'src/lib/arv-subject.ts'));
const FLOOR = 47;
const MUTATIONS = {
  nokey: ['src/pages/UnderwritingWorkspace.tsx', '<ArvCompsWorkspace key={screen.opportunity.id} ', '<ArvCompsWorkspace '],
  noreread: ['src/components/ArvCompsWorkspace.tsx', 'if (now.kind !== "known" || now.display !== confirmedFor || revisionRef.current !== clicked) return;', ''],
  contactfallback: ['src/components/ArvCompsWorkspace.tsx', 'const address = known ? known.display : null;', 'const address = known ? known.display : [contact.address1, contact.city].filter(Boolean).join(", ") || null;'],
  noconflict: ['src/lib/arv-subject.ts', 'if (!same) {', 'if (false) {'],
};
const MUTATION = process.env.INV131S_MUTATION || '';
if (MUTATION && !MUTATIONS[MUTATION]) { console.error(`FAIL  unknown mutation ${MUTATION}`); process.exit(2); }
let applied = false;
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 12 minutes'); process.exit(1); }, 12 * 60_000);
let checks = 0, failures = 0;
function check(n, ok, d) { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 600)}`}`); } }
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const FIXTURE_LN = { address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701' };
const CEDAR = { address1: '41 Cedar Hollow Dr', city: 'Austin', state: 'TX', postalCode: '78745' };
const DEFS = fx.DEAL_ADDRESS_FIELDS;

/* ===== P ===== */
function pure() {
  const ids = { opportunityId: 'o', contactId: 'c' };
  const opp = (a, extra = {}) => ({ id: 'o', contactId: 'c', customFields: fx.dealAddressFields(a), ...extra });
  const run = (a, contact = FIXTURE_LN, defs = DEFS) => resolveDealSubject(opp(a), defs, ids, contact);
  const reason = (r) => (r.kind === 'stopped' ? r.reason : r.kind);
  check('P1 the deal\'s address matches the contact\'s: known, and it is the DEAL\'s text', run(FIXTURE_LN).kind === 'known' && run(FIXTURE_LN).display === '123 Fixture Ln, Austin, TX 78701', run(FIXTURE_LN));
  check('P2 capitals, punctuation and a ZIP+4 on the contact do not make a conflict', run({ ...FIXTURE_LN, address1: '123 fixture ln.' }, { ...FIXTURE_LN, postalCode: '78701-1234' }).kind === 'known');
  check('P3 the same unit written two ways matches; another unit conflicts', run({ ...FIXTURE_LN, unit: '4' }, { ...FIXTURE_LN, address1: '123 Fixture Ln Unit 4' }).kind === 'known' && reason(run({ ...FIXTURE_LN, unit: '5' }, { ...FIXTURE_LN, address1: '123 Fixture Ln Unit 4' })) === 'conflict');
  check('P4 another street, and the same street in another ZIP: conflict, naming both addresses', reason(run(CEDAR)) === 'conflict' && /41 Cedar Hollow Dr.*123 Fixture Ln/.test(run(CEDAR).message) && reason(run({ ...FIXTURE_LN, postalCode: '78702' })) === 'conflict');
  check('P5 no address on the deal: missing -- never the contact\'s', reason(run({})) === 'missing');
  check('P6 part of an address, or a bad ZIP: incomplete', reason(run({ address1: '123 Fixture Ln' })) === 'incomplete' && reason(run({ ...FIXTURE_LN, postalCode: '787' })) === 'incomplete');
  check('P7 GHL has no such fields (Production today): no_fields', reason(run(FIXTURE_LN, FIXTURE_LN, [])) === 'no_fields');
  check('P8 another deal\'s or another contact\'s answer, a duplicate field or a malformed answer: unreadable',
    [resolveDealSubject(opp(FIXTURE_LN, { id: 'x' }), DEFS, ids, FIXTURE_LN), resolveDealSubject(opp(FIXTURE_LN, { contactId: 'x' }), DEFS, ids, FIXTURE_LN), run(FIXTURE_LN, FIXTURE_LN, [...DEFS, DEFS[0]]),
      resolveDealSubject(null, DEFS, ids, FIXTURE_LN), resolveDealSubject(opp(FIXTURE_LN), null, ids, FIXTURE_LN)].every((r) => reason(r) === 'unreadable'));
  check('P9 the contact has no address: conflict (its facts cannot be tied to this property)', reason(run(FIXTURE_LN, {})) === 'conflict');
}

/* ===== R ===== */
async function rendered() {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const tailwindcss = (await import('@tailwindcss/vite')).default;
  const { chromium } = require('playwright');
  const mutate = { name: 'inv131s-mutation', enforce: 'pre', transform(code, id) {
    if (!MUTATION) return null; const [f, from, to] = MUTATIONS[MUTATION];
    if (!id.replace(/\\/g, '/').split('?')[0].endsWith(f)) return null;
    const c = code.replace(/\r\n/g, '\n'); if (c.split(from).length !== 2) throw new Error(`mutation ${MUTATION}: target not found exactly once`);
    applied = true; return c.replace(from, () => to);
  } };
  const server = await createServer({ root: APP, configFile: false, plugins: [mutate, react(), tailwindcss()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: [HARNESS.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  console.log(`NOTE  harness at ${base}`);
  const browser = await chromium.launch();
  const C1 = 'subjectSeller', C2 = 'otherSeller', A = 'subject-A-opp', B = 'subject-B-opp', X = 'subject-X-opp';
  const CONTACTS = { [C1]: FIXTURE_LN, [C2]: FIXTURE_LN }; const OWNER = { [A]: C1, [B]: C1, [X]: C2 };
  const FACTS = [['contact.property_type', 's-type', 'Single Family Residential'], ['contact.building_sqft', 's-sqft', 1800], ['contact.bedrooms', 's-beds', 3], ['contact.total_bathrooms', 's-baths', 2], ['contact.effective_year_built', 's-year', 1995]];
  const errors = []; const foreign = [];

  /** A fresh world: each deal's own address, its ARV, the notes, the evidence store and every write. */
  const world = (addresses) => ({ address: { [A]: FIXTURE_LN, [B]: CEDAR, [X]: FIXTURE_LN, ...addresses }, arv: {}, notes: [], evidence: {}, writes: [], noFields: false, oppFail: 0, defsFail: 0, delay: {} });
  async function open(w, page0, { deal = A, evidence = true, focus = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/Chicago', locale: 'en-US' });
    await context.addInitScript((o) => { window.__iaosHarnessOverride = o; }, { writeSession: true, arvEvidence: evidence });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept().catch(() => {}));
    await context.route('**/*', async (rt) => {
      const r = rt.request(); const url = r.url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return rt.continue();
      if (!url.includes('/.netlify/functions/')) { foreign.push(url); return rt.abort(); }
      const u = new URL(url); const fn = u.pathname.replace('/.netlify/functions/', ''); let post = null; try { post = JSON.parse(r.postData() || 'null'); } catch { /* none */ }
      if (fn === 'arv-evidence-standin') {
        if (r.method() === 'GET') { const recs = w.evidence[u.searchParams.get('opportunityId')] || []; const v = u.searchParams.get('version'); const one = recs.find((x) => String(x.version) === v);
          return rt.fulfill(v ? (one ? json(200, { record: one }) : json(404, {})) : json(200, { records: recs })); }
        (w.evidence[post.record.opportunityId] ||= []).push(post.record); w.writes.push(`evidence:${post.record.opportunityId}`); return rt.fulfill(json(201, {}));
      }
      const req = fx.classify(url, r.method(), post);
      if (req.kind === 'app-read-session') return rt.fulfill(json(200, { signedIn: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() }));
      if (req.kind === 'app-write-token') return rt.fulfill(json(200, { token: 'offline', expiresAt: '2099-01-01T00:00:00.000Z' }));
      if (req.kind === 'write') {
        w.writes.push(`${req.op}:${req.target}`);
        if (req.op === 'opportunity.arv') { w.arv[req.target] = req.args.value; return rt.fulfill(json(200, { confirmed: true })); }
        if (req.op === 'note.create') { const id = `n${w.notes.length + 1}`; w.notes.push({ id, contact: req.target, body: req.args.body, dateAdded: new Date().toISOString() }); return rt.fulfill(json(200, { confirmed: true, note: { id } })); }
        return rt.fulfill(json(400, { error: 'not modelled', outcome: 'not_sent' }));
      }
      if (r.method() !== 'GET') return rt.fulfill(json(200, { kind: 'none' }));
      if (fx.isDealFieldDefinitions(req)) { if (w.defsFail > 0) { w.defsFail--; return rt.fulfill(json(503, {})); } return rt.fulfill(json(200, { customFields: w.noFields ? [] : DEFS })); }
      if (req.kind === 'proxy-other' && /\/customFields$/.test(req.path)) return rt.fulfill(json(200, { customFields: FACTS.map(([fieldKey, id]) => ({ id, fieldKey, name: fieldKey, dataType: 'TEXT' })) }));
      if (req.kind === 'opp-read') {
        const id = req.target; const answer = { id, contactId: OWNER[id], customFields: [...fx.dealAddressFields(w.address[id]), ...(w.arv[id] == null ? [] : [{ id: fx.IDS.oppArv, fieldValue: w.arv[id] }])] };
        if (w.delay[id]) await new Promise((ok) => setTimeout(ok, w.delay[id]));
        if (w.oppFail > 0) { w.oppFail--; return rt.fulfill(json(503, {})); }
        return rt.fulfill(json(200, { opportunity: answer }));
      }
      if (req.kind === 'ghl-opportunities') return rt.fulfill(json(200, { pipelineId: 'p', stages: [], opportunities: Object.keys(OWNER).map((id) => ({ id, contactId: OWNER[id], contactName: 'Sam', opportunityName: `Deal ${id}`, phone: '', email: '', stageId: 's',
        customFields: [{ id: fx.IDS.assignmentMode, fieldValueString: 'Standard Minimum' }, ...(w.arv[id] == null ? [] : [{ id: fx.IDS.oppArv, fieldValueNumber: w.arv[id] }])] })) }));
      if (req.kind === 'notes') return rt.fulfill(json(200, { notes: w.notes.filter((n) => n.contact === req.contact) }));
      if (req.kind === 'detail') return rt.fulfill(json(200, { contact: { id: req.contact, firstName: 'Sam', lastName: 'Fixture', phone: '+15555550100', ...CONTACTS[req.contact], customFields: [{ id: fx.IDS.contactRepairs, value: 40000 }, ...FACTS.map(([, id, value]) => ({ id, value }))] } }));
      const a = fx.answer(req); return rt.fulfill(json(a.status, a.body));
    });
    const route = (d, where = page0) => `/contacts/${OWNER[d]}/${where}?deal=${d}`;
    await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(route(deal) + (focus ? '&focus=arv' : ''))}`, { timeout: 120000 });
    await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 });
    const ready = async () => { if (page0 === 'seller-call') { await page.getByTestId('sc-card').waitFor({ timeout: 60000 }); await page.getByTestId('sc-activity-comps').click(); } await page.getByTestId('arv-comps-workspace').waitFor({ timeout: 60000 }); await page.waitForTimeout(1500); };
    await ready();
    const has = async (t) => (await page.getByTestId(t).count()) > 0;
    const off = (t) => page.getByTestId(t).isDisabled();
    const h = { page, context, has, off, ready,
      reason: () => page.getByTestId('arv-subject-stop').getAttribute('data-reason', { timeout: 2000 }).catch(() => null),
      text: (t) => page.getByTestId(t).first().textContent({ timeout: 2000 }).catch(() => null),
      importFile: async () => { await page.getByTestId('arv-csv-input').setInputFiles(CSV); await page.waitForTimeout(900); },
      confirm: async () => { await page.getByTestId('arv-file-confirm').click(); await page.waitForTimeout(600); if (await has('arv-subdivision-chip-0')) { await page.getByTestId('arv-subdivision-chip-0').click(); await page.getByTestId('arv-subdivision-yes').click(); } await page.waitForTimeout(900); },
      press: async (t) => { await page.getByTestId(t).click(); await page.waitForTimeout(3000); },
      allOff: async () => (await off('arv-approve')) && (await off('arv-override')) && (await off('arv-get-comps')) && !(await has('arv-file-confirm')),
      /* An in-page move through the app's own router, as a link makes; and the browser's Back and Forward. */
      go: async (d) => { await page.evaluate((to) => { window.__iaosRouter.navigate(to); }, route(d)); await page.waitForTimeout(2500); },
      back: async () => { await page.evaluate(() => history.back()); await page.waitForTimeout(2500); },
      forward: async () => { await page.evaluate(() => history.forward()); await page.waitForTimeout(2500); },
    };
    return h;
  }
  const three = (d) => [`evidence:${d}`, `opportunity.arv:${d}`, `note.create:${OWNER[d]}`];
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  for (const where of ['underwriting', 'seller-call']) {
    { const w = world(); const h = await open(w, where);
      await h.importFile(); check(`${where}: matching deal -- the confirmation names the DEAL's address`, (await h.text('arv-file-check-address')) === '123 Fixture Ln, Austin, TX 78701', await h.text('arv-file-check-address'));
      await h.confirm(); await h.press('arv-approve'); check(`${where}: matching deal -- Approve saves evidence, ARV and note, for that deal only`, eq(w.writes, three(A)), w.writes); await h.context.close(); }
    { const w = world(); const h = await open(w, where, { deal: B });
      await h.importFile(); const msg = await h.text('arv-subject-stop');
      check(`${where}: CONFLICTING deal on the same contact -- stopped, both addresses shown`, (await h.reason()) === 'conflict' && /41 Cedar Hollow Dr/.test(msg) && /123 Fixture Ln/.test(msg), msg);
      check(`${where}: ... the imported file cannot be confirmed; Approve, Override and Get Comps are off; zero writes`, (await h.allOff()) && (await h.has('arv-file-waiting')) && w.writes.length === 0, w.writes); await h.context.close(); }
    for (const [label, addr] of [['missing', {}], ['incomplete', { address1: '41 Cedar Hollow Dr' }]]) {
      const w = world({ [B]: addr }); const h = await open(w, where, { deal: B }); await h.importFile();
      check(`${where}: ${label} address on the deal -- stopped, no contact fallback, zero writes`, (await h.reason()) === label && (await h.allOff()) && w.writes.length === 0, { reason: await h.reason(), writes: w.writes }); await h.context.close();
    }
  }

  // GHL has no such fields (Production today)
  { const w = world(); w.noFields = true; const h = await open(w, 'underwriting'); await h.importFile();
    check('no deal address fields in GHL: stopped, zero writes', (await h.reason()) === 'no_fields' && (await h.allOff()) && w.writes.length === 0, await h.reason()); await h.context.close(); }

  // Unreadable, then recovered
  for (const which of ['oppFail', 'defsFail']) {
    const w = world(); w[which] = 99; const h = await open(w, 'underwriting'); await h.importFile();
    check(`unreadable (${which}): stopped, zero writes`, (await h.reason()) === 'unreadable' && (await h.allOff()) && w.writes.length === 0, await h.reason());
    w[which] = 0; await h.press('arv-subject-retry');
    check(`unreadable (${which}): Read again recovers with the file still loaded; reading writes nothing`, !(await h.has('arv-subject-stop')) && (await h.has('arv-file-confirm')) && w.writes.length === 0);
    await h.confirm(); await h.press('arv-approve'); check(`unreadable (${which}): then Approve saves once`, eq(w.writes, three(A)), w.writes); await h.context.close();
  }

  // The address changes, or cannot be read, between the confirmation and the click
  for (const button of ['arv-approve', 'arv-override']) for (const evidence of [true, false]) {
    const tag = `${button === 'arv-approve' ? 'Approve' : 'Override'}, evidence store ${evidence ? 'on' : 'off (hosted)'}`;
    const w = world(); const h = await open(w, 'underwriting', { evidence }); await h.importFile(); await h.confirm(); if (button === 'arv-override') await h.page.getByTestId('arv-override-input').fill('410000');
    w.address[A] = CEDAR; await h.press(button);
    check(`${tag}: the deal's address changed in GHL after the file was confirmed -- zero writes, stopped`, w.writes.length === 0 && (await h.reason()) === 'conflict', { writes: w.writes, reason: await h.reason() }); await h.context.close();
  }
  { const w = world(); const h = await open(w, 'underwriting'); await h.importFile(); await h.confirm(); await h.page.getByTestId('arv-override-input').fill('410000'); w.oppFail = 1; await h.press('arv-override');
    check('Override when the address cannot be read at that moment: zero writes, stopped', w.writes.length === 0 && (await h.reason()) === 'unreadable', w.writes);
    await h.press('arv-subject-retry'); check('... Read again brings back the same confirmed file', (await h.has('arv-file-confirmed')) && w.writes.length === 0);
    await h.press('arv-override'); check('... and Override then saves once, $410,000', eq(w.writes, three(A)) && w.arv[A] === 410000, { w: w.writes, arv: w.arv }); await h.context.close(); }

  // Switching after import. Deal B is given the SAME address, so only the per-deal reset protects it.
  for (const where of ['underwriting', 'seller-call']) {
    const w = world({ [B]: FIXTURE_LN }); const h = await open(w, where); await h.importFile(); await h.confirm(); const armed = !(await h.off('arv-approve'));
    const look = async () => { if (where === 'seller-call') { await h.page.getByTestId('sc-activity-comps').click(); await h.page.waitForTimeout(800); } return { confirmed: await h.has('arv-file-confirmed'), asking: await h.has('arv-file-check'), approveOff: await h.off('arv-approve') }; };
    await h.go(B); const b = await look();
    check(`${where}: a file confirmed on deal A does not follow to deal B on the same contact`, armed && !b.confirmed && !b.asking && b.approveOff && w.writes.length === 0, { armed, b });
    await h.back(); const back = await look(); await h.forward(); const fwd = await look(); await h.back();
    check(`${where}: ... nor come back with Back, or follow Forward`, [back, fwd].every((v) => !v.confirmed && !v.asking && v.approveOff) && w.writes.length === 0, { back, fwd });
    if (where === 'underwriting') { await h.importFile(); await h.confirm(); await h.go(X); const x = await look(); check('underwriting: a confirmed file does not follow to another seller\'s deal', !x.confirmed && !x.asking && x.approveOff && w.writes.length === 0, x); }
    await h.context.close();
  }
  // A late answer for deal A cannot unlock deal B
  { const w = world(); w.delay[A] = 4000; const h = await open(w, 'underwriting'); await h.go(B); await h.page.waitForTimeout(3500); await h.importFile();
    check('a slow answer for deal A does not unlock deal B', (await h.reason()) === 'conflict' && (await h.allOff()) && w.writes.length === 0, await h.reason()); await h.context.close(); }

  // Approve clicked on deal A, then the rep moves to deal B before the address check answers
  { const w = world({ [B]: FIXTURE_LN }); const h = await open(w, 'underwriting'); await h.importFile(); await h.confirm(); w.delay[A] = 3500; await h.page.getByTestId('arv-approve').click(); await h.go(B); await h.page.waitForTimeout(5000);
    check('Approve on deal A, then a move to deal B while it is checked: nothing is written to deal B', w.writes.every((x) => !x.includes(B)) && w.arv[B] === undefined, w.writes); console.log(`NOTE  (writes to deal A, the one approved: ${JSON.stringify(w.writes)})`); await h.context.close(); }

  // The guided "approve the ARV" step still puts the rep on the next usable control
  for (const [d, want] of [[A, 'arv-get-comps'], [B, 'arv-subject-retry']]) {
    const w = world(); w.delay[d] = 1500; const h = await open(w, `underwriting`, { deal: d, focus: true }); await h.page.waitForTimeout(2500);
    const at = await h.page.evaluate(() => document.activeElement?.dataset?.testid ?? document.activeElement?.tagName);
    check(`guided step, ${d === A ? 'matching deal: the focus lands on Get Comps' : 'stopped deal: the focus lands on Read again'} once the address is read`, at === want, at); await h.context.close();
  }

  // History is preserved on a stopped deal
  { const w = world(); let h = await open(w, 'underwriting'); await h.importFile(); await h.confirm(); await h.press('arv-approve'); await h.context.close();
    const n = w.writes.length; w.address[A] = CEDAR; h = await open(w, 'underwriting'); await h.page.waitForTimeout(1000);
    const entry = await h.page.getByTestId('arv-history-entry-0').getAttribute('data-kind').catch(() => null); if (await h.has('arv-history-view-1')) await h.page.getByTestId('arv-history-view-1').click();
    check('a deal that is now stopped still lists its earlier approval and opens its sales; nothing written', (await h.reason()) === 'conflict' && entry === 'evidence' && (await h.has('arv-history-sales-1')) && w.writes.length === n, { entry, reason: await h.reason() }); await h.context.close(); }

  check('W zero foreign requests', foreign.length === 0, foreign.slice(0, 3));
  check('W zero page errors', errors.length === 0, errors.slice(0, 3));
  await browser.close(); await server.close();
}

(async () => {
  pure();
  try { await rendered(); } catch (e) { check('rendered run completed', false, String(e && e.stack || e)); }
  clearTimeout(watchdog);
  if (MUTATION && !applied) { console.error('FAILED: mutation not applied'); process.exit(3); }
  const ok = failures === 0 && checks === FLOOR;
  console.log(`\nB15-22 INV-131 selected property: ${checks - failures}/${checks} checks passed${checks !== FLOOR ? ` (expected ${FLOOR})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
