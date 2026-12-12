/**
 * B15-22 / INV-131 (Captain GO 2026-12-02) -- historical ARV: "view the sales behind this approval".
 *
 * The evidence (a valuation snapshot from the EXISTING model plus the decision) is SAVED AND VERIFIED BEFORE the ARV is
 * recorded, in a LOCAL stand-in for private per-deal, per-version storage (only while the runtime configuration carries
 * arvEvidence.active; hosted never does). Retries are safe. Older summary-only approvals are labelled.
 *
 *   P. lib/arv-evidence-store.ts, pure, with an in-memory store and faults.
 *   R. The REAL Underwriting page (app-routes harness), one fictional seller with TWO deals (same contact), the stand-in
 *      store answered by this test (it outlives every browser context: "fresh browser"), every write counted.
 *
 *   node -r C:/IAOS/scotty/tmp/scotty-port-guard.cjs scripts/test-b15-22-inv131-history.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
require('./harness/ts-loader.cjs');
const fx = require('./harness/seller-call-offer-ready-fixture.cjs');

const APP = path.resolve(__dirname, '..');
const HARNESS = '/scripts/harness/app-routes/index.html';
const ORIGINAL = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const CHANGED = path.join(APP, 'scripts/fixtures/inv131-changed/seller-workspace-comps-austin.csv');
const ES = require(path.join(APP, 'src/lib/arv-evidence-store.ts'));
const SN = require(path.join(APP, 'src/lib/arv-evidence-snapshot.ts'));
const { importPropStreamCompCsv } = require(path.join(APP, 'src/lib/propstream-comp-csv.ts'));
const { evaluateCompFile } = require(path.join(APP, 'src/lib/comp-evaluation.ts'));
const { runArvWorkspace } = require(path.join(APP, 'src/lib/arv-workspace-model.ts'));
const { formatArvApprovalNote } = require(path.join(APP, 'src/lib/arv-persist.ts'));

const FLOOR = 52;
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 12 minutes'); process.exit(1); }, 12 * 60_000);
let checks = 0, failures = 0;
function check(name, ok, detail) { checks++; if (ok) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600)}`}`); } }
const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/* ---------- an in-memory stand-in store (shared by P and the page's endpoint) ---------- */
function memStore() {
  const m = new Map(); const faults = []; const log = [];
  const k = (opp, v) => `${opp}#${v}`;
  return {
    m, faults, log,
    list(opp) { return [...m.entries()].filter(([key]) => key.startsWith(`${opp}#`)).map(([, r]) => JSON.parse(JSON.stringify(r))); },
    get(opp, v) { const r = m.get(k(opp, v)); return r ? JSON.parse(JSON.stringify(r)) : null; },
    put(record) {
      const key = k(record.opportunityId, record.version); const cur = m.get(key);
      if (cur) return cur.fingerprint === record.fingerprint ? 200 : 409;
      m.set(key, JSON.parse(JSON.stringify(record))); return 201;
    },
  };
}
function libStore(s) {
  return {
    async list(opp) { const f = s.faults[0]; if (f === 'list-fail') { s.faults.shift(); throw new Error('503'); } return s.list(opp); },
    async get(opp, v) { const f = s.faults[0]; const r = s.get(opp, v); if (f === 'corrupt-readback') { s.faults.shift(); if (r) r.snapshot.comps[0].salePrice += 1; } return r; },
    async putIfAbsent(rec) {
      const f = s.faults[0];
      if (f === 'put-503') { s.faults.shift(); return { kind: 'uncertain', message: 'the evidence save answered 503' }; }
      if (f === 'put-lost') { s.faults.shift(); s.put(rec); return { kind: 'uncertain', message: 'the evidence save did not answer' }; }
      const st = s.put(rec); return st === 201 ? { kind: 'created' } : st === 200 ? { kind: 'exists' } : { kind: 'conflict' };
    },
  };
}
function runOf(file) {
  const csv = fs.readFileSync(file, 'utf8');
  const meta = { fileName: path.basename(file), importedAt: '2026-12-02T15:00:00.000Z' };
  const imported = importPropStreamCompCsv(csv, meta);
  const subject = { propertyType: 'Single Family Residential', squareFeet: 1800, beds: 3, baths: 2, yearBuilt: 1995, subdivision: 'FIXTURE PARK', asOfDate: '2026-12-02' };
  const ev = evaluateCompFile({ subject, location: { city: 'Austin', state: 'TX', postalCode: '78701' }, candidates: imported.evidence, investor: {} });
  const run = runArvWorkspace({ csv, metadata: meta, subject, assessments: ev.assessments, level: ev.level });
  return { run, subject, assessments: ev.assessments };
}

/* ===== P ===== */
async function pure() {
  const s = memStore(); const st = libStore(s); const OPP = 'p-opp';
  const o = runOf(ORIGINAL); let t = 0; const now = () => `2026-12-02T16:00:0${t++}.000Z`;
  const input = (r, extra = {}) => ({ opportunityId: OPP, run: r.run, subject: r.subject, assessments: r.assessments, decision: { kind: 'APPROVED', amount: r.run.reconciliation.recommendedArv, recommendedArv: r.run.reconciliation.recommendedArv, decidedBy: 'Brad Thompson' }, now, ...extra });
  const a = await ES.saveEvidenceBeforeApproval(st, input(o));
  check('P1 save: version 1 created, read back and verified; the snapshot is the EXISTING model\'s (schema, fingerprint)', a.ok && !a.reused && a.record.version === 1 && a.record.snapshot.schema === SN.VALUATION_LEDGER_SCHEMA && ES.verifyEvidenceRecord(s.get(OPP, 1), { opportunityId: OPP, version: 1 }).ok, a);
  const b = await ES.saveEvidenceBeforeApproval(st, input(o));
  check('P2 retry of the same run + decision (approval not completed): the SAME record is reused (same version, same time), nothing new stored', b.ok && b.reused && b.record.version === 1 && b.record.decision.decidedAt === a.record.decision.decidedAt && s.m.size === 1);
  const c = await ES.saveEvidenceBeforeApproval(st, input(o, { completed: (r) => r.version === 1 }));
  check('P3 the same run after that approval COMPLETED: a NEW version (no second note with an old time)', c.ok && !c.reused && c.record.version === 2 && s.m.size === 2);
  s.faults.push('put-503');
  const ch = runOf(CHANGED);
  const d = await ES.saveEvidenceBeforeApproval(st, input(ch));
  check('P4 a put that answers 503 and did NOT land: refused with "Nothing was approved", nothing stored', !d.ok && /Nothing was approved/.test(d.error) && s.m.size === 2, d);
  s.faults.push('put-lost');
  const e = await ES.saveEvidenceBeforeApproval(st, input(ch));
  check('P5 a put that landed but whose answer was lost: settled by reading back -> the landed record is reused (no blind re-send)', e.ok && e.reused && e.record.version === 3 && s.m.size === 3, e);
  s.faults.push('corrupt-readback');
  const f = await ES.saveEvidenceBeforeApproval(st, input(ch, { completed: (r) => r.version !== 99 }));
  check('P6 a read-back that does not match what was sent: refused (the ARV must not be recorded)', !f.ok && /did not verify|not what was sent/.test(f.error), f);
  s.faults.push('list-fail');
  const g = await ES.saveEvidenceBeforeApproval(st, input(o));
  check('P7 the store cannot be read: refused, nothing written', !g.ok && /could not be read/.test(g.error));
  const tampered = s.get(OPP, 1); tampered.snapshot.comps[0].salePrice = 1;
  check('P8 a tampered record is refused by verification', !ES.verifyEvidenceRecord(tampered, { opportunityId: OPP }).ok);
  check('P9 a record for another deal is refused', !ES.verifyEvidenceRecord(s.get(OPP, 1), { opportunityId: 'other-opp' }).ok);
  const note = (opp, amount, at, importedAt = at) => ({ body: formatArvApprovalNote({ kind: 'approved', amount, recommendedArv: amount, revision: 1 }, { approvedAt: at, operator: 'Brad Thompson', opportunityId: opp, evidenceState: 'MODERATE', reconciliationOutcome: 'RECOMMENDED', acceptedCompCount: 3, searchLevel: 'STANDARD', source: { kind: 'PROPSTREAM_COMPARABLE_CSV', version: 'propstream-comparable-csv-v1', fileName: 'old.csv', importedAt } }) });
  const later = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();
  const recs = s.list(OPP);
  const IMP = recs[0].snapshot.source.importedAt;
  const h = ES.buildApprovalHistory([note(OPP, 520000, '2026-10-14T16:00:00.000Z'), note(OPP, a.record.decision.amount, later(a.record.decision.decidedAt, 40), IMP), note('other-opp', 999999, '2026-12-01T00:00:00.000Z')], OPP, [...recs, tampered]);
  check('P10 history: a matched approval is "evidence", an older note is "summary-only", unmatched evidence is "evidence-without-approval", another deal\'s note is absent, the tampered record is refused',
    h.entries.some((x) => x.kind === 'evidence' && x.record.version === 1) && h.entries.some((x) => x.kind === 'summary-only' && x.amount === 520000) && h.entries.filter((x) => x.kind === 'evidence-without-approval').length === 3 /* v2 (P3), v3 (P5), v4 (P6's stored-but-misread record) */ && !h.entries.some((x) => x.amount === 999999) && h.refused === 1, h.entries.map((x) => [x.kind, x.amount]));
  const v1 = s.get(OPP, 1), v2 = s.get(OPP, 2);
  const twice = [note(OPP, v1.decision.amount, later(v1.decision.decidedAt, 40), IMP), note(OPP, v2.decision.amount, later(v2.decision.decidedAt, 40), IMP)];
  const h2 = ES.buildApprovalHistory(twice, OPP, [v1, v2]);
  check('P12 identical evidence approved twice: each approval note pairs with its OWN record (the latest saved no later than the note); both "completed"',
    JSON.stringify(h2.entries.map((x) => [x.kind, x.record && x.record.version])) === JSON.stringify([['evidence', 2], ['evidence', 1]]) && ES.approvalCompleted(twice, v1) && ES.approvalCompleted(twice, v2) && !ES.approvalCompleted([twice[0]], v2), h2.entries.map((x) => [x.kind, x.record && x.record.version]));
  check('P13 a note whose import differs, or that is older than the evidence, does not pair with it', !ES.approvalCompleted([note(OPP, v1.decision.amount, later(v1.decision.decidedAt, 40), '2020-01-01T00:00:00.000Z')], v1) && !ES.approvalCompleted([note(OPP, v1.decision.amount, later(v1.decision.decidedAt, -60000), IMP)], v1));
  check('P11 the stand-in is off unless the runtime configuration says so', ES.arvEvidenceAvailable({ arvEvidence: { active: true } }) === true && ES.arvEvidenceAvailable({}) === false && ES.arvEvidenceAvailable(null) === false);
  /* r2 (Bones REVISE on a9d2067): a failed read is UNKNOWN, never empty. */
  const hn = ES.buildApprovalHistory(null, OPP, [v1, v2]);
  check('P14 notes unreadable: every record is "evidence-status-unknown"; nothing is called incomplete or summary-only', hn.notesUnavailable && hn.entries.length === 2 && hn.entries.every((x) => x.kind === 'evidence-status-unknown'), hn.entries.map((x) => x.kind));
  const he = ES.buildApprovalHistory(twice, OPP, null);
  check('P15 evidence store unreadable: approvals are "evidence-unavailable", never "summary-only"', he.evidenceUnavailable && he.entries.length === 2 && he.entries.every((x) => x.kind === 'evidence-unavailable'), he.entries.map((x) => x.kind));
}

/* ===== R ===== */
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
  const SHOTS = process.env.INV131H_SHOTS || ''; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  // One fictional seller, two deals, one shared contact (as in GHL).
  const CONTACT = 'histSellerContact', A = 'histSeller-9FixtureWay-opp', B = 'histSeller-41CedarHollow-opp';
  const FACT_KEYS = [['contact.property_type', 'h-property-type'], ['contact.building_sqft', 'h-building-sqft'], ['contact.bedrooms', 'h-bedrooms'], ['contact.total_bathrooms', 'h-total-bathrooms'], ['contact.effective_year_built', 'h-year-built']];
  fx.reset();
  fx.state.notes = fx.state.notes.filter((n) => n.id !== 'ready-n-arv' && n.id !== 'ready-n-identity');
  fx.state.contactFields.push(...FACT_KEYS.map(([, id], i) => ({ id, value: ['Single Family Residential', 1800, 3, 2, 1995][i] })));
  const legacy = formatArvApprovalNote({ kind: 'approved', amount: 520000, recommendedArv: 520000, revision: 1 }, { approvedAt: '2026-10-14T16:00:00.000Z', operator: 'Brad Thompson', opportunityId: A, evidenceState: 'MODERATE', reconciliationOutcome: 'RECOMMENDED', acceptedCompCount: 3, searchLevel: 'STANDARD', source: { kind: 'PROPSTREAM_COMPARABLE_CSV', version: 'propstream-comparable-csv-v1', fileName: 'ellis-comps-oct.csv', importedAt: '2026-10-14T15:50:00.000Z' } });
  fx.state.notes.push({ id: 'legacy-a', body: legacy, dateAdded: '2026-10-14T16:00:00.000Z' });
  const store = memStore();
  const arv = { [A]: null, [B]: null };
  const world = { writes: [], order: [], foreign: [], errors: [], putFaults: [], readFaults: [], arvFaults: [], evidenceCalls: 0, notesFail: 0, listFail: 0 };
  const toFx = (s) => s.split(CONTACT).join(fx.CONTACT);
  const fromFx = (s) => s.split(fx.CONTACT).join(CONTACT);
  const oppRow = (id, name) => ({ id, contactId: CONTACT, contactName: 'Hollis', opportunityName: name, phone: '', email: '', stageId: 'fixture-stage', customFields: [{ id: fx.IDS.assignmentMode, fieldValueString: 'Standard Minimum' }, ...(arv[id] === null ? [] : [{ id: fx.IDS.oppArv, fieldValueNumber: arv[id] }])] });

  async function open({ deal, evidence = true }) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/Chicago', locale: 'en-US' });
    await context.addInitScript((o) => { window.__iaosHarnessOverride = o; }, { writeSession: true, arvEvidence: evidence });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => world.errors.push(String(e).slice(0, 200)));
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    await context.route('**/*', async (rt) => {
      const r = rt.request(); const url = r.url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return rt.continue();
      if (!url.includes('/.netlify/functions/')) { world.foreign.push(url); return rt.abort(); }
      const u = new URL(url); const fn = u.pathname.replace('/.netlify/functions/', '');
      let post = null; try { post = JSON.parse(r.postData() || 'null'); } catch { /* none */ }
      if (fn === 'arv-evidence-standin') {
        world.evidenceCalls++;
        if (r.method() === 'GET') {
          const opp = u.searchParams.get('opportunityId'); const v = u.searchParams.get('version');
          if (v) {
            world.order.push(`evidence.get:${opp}#${v}`);
            const rec = store.get(opp, Number(v));
            if (rec && world.readFaults[0] === 'corrupt') { world.readFaults.shift(); rec.snapshot.comps[0].salePrice += 1; }
            return rt.fulfill(rec ? json(200, { record: rec }) : json(404, { error: 'not found' }));
          }
          world.order.push(`evidence.list:${opp}`);
          if (world.listFail > 0) { world.listFail--; return rt.fulfill(json(503, { error: 'stand-in unavailable' })); }
          return rt.fulfill(json(200, { records: store.list(opp) }));
        }
        const rec = post && post.record; world.order.push(`evidence.put:${rec && rec.opportunityId}#${rec && rec.version}`);
        world.writes.push({ op: 'evidence.put', target: rec && rec.opportunityId, version: rec && rec.version });
        const f = world.putFaults.shift();
        if (f === '503') return rt.fulfill(json(503, { error: 'stand-in unavailable' }));
        const st = store.put(rec);
        if (f === 'lost') return rt.abort('failed');
        return rt.fulfill(json(st, { status: st }));
      }
      if (r.method() !== 'GET') { world.writes.push({ op: post && post.operation, target: post && post.targetId, args: post && post.args }); world.order.push(`ghl:${post && post.operation}`); }
      const req = fx.classify(toFx(url), r.method(), post ? JSON.parse(toFx(JSON.stringify(post))) : null);
      if (req.kind === 'notes' && world.notesFail > 0) { world.notesFail--; world.order.push('notes:503'); return rt.fulfill(json(503, { error: 'notes unavailable (test)' })); }
      if (req.kind === 'app-read-session') return rt.fulfill(json(200, { signedIn: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() }));
      if (req.kind === 'app-write-token') return rt.fulfill(json(200, { token: 'offline', expiresAt: '2099-01-01T00:00:00.000Z' }));
      if (req.kind === 'repair-approval-status') return rt.fulfill(json(200, { kind: 'none' }));
      if (req.kind === 'proxy-other' && /\/customFields$/.test(req.path)) return rt.fulfill(json(200, { customFields: FACT_KEYS.map(([fieldKey, id]) => ({ id, fieldKey, name: fieldKey, dataType: 'TEXT' })) }));
      if (req.kind === 'ghl-opportunities') return rt.fulfill(json(200, { pipelineId: 'fixture-pipeline', stages: [], opportunities: [oppRow(A, '9 Fixture Way'), oppRow(B, '41 Cedar Hollow Dr')] }));
      if (req.kind === 'opp-read') { const id = req.target; if (!(id in arv)) return rt.fulfill(json(404, { error: 'unknown' })); return rt.fulfill(json(200, { opportunity: { id, contactId: CONTACT, customFields: [{ id: fx.IDS.assignmentMode, fieldValue: 'Standard Minimum' }, ...fx.dealAddressFields(id === A ? { address1: '9 Fixture Way', city: 'Austin', state: 'TX', postalCode: '78701' } : { address1: '41 Cedar Hollow Dr', city: 'Austin', state: 'TX', postalCode: '78745' }), ...(arv[id] === null ? [] : [{ id: fx.IDS.oppArv, fieldValue: arv[id] }])] } })); }
      if (req.kind === 'write' && req.op === 'opportunity.arv') {
        if (world.arvFaults[0]) { world.arvFaults.shift(); return rt.fulfill(json(400, { error: 'refused for the test', outcome: 'not_sent' })); }
        if (!(req.target in arv)) return rt.fulfill(json(400, { error: 'bad target', outcome: 'not_sent' }));
        arv[req.target] = req.args.value; return rt.fulfill(json(200, { confirmed: true }));
      }
      const a = fx.answer(req);
      let body = JSON.parse(fromFx(JSON.stringify(a.body)));
      if (req.kind === 'detail' && body.contact) body.contact = { ...body.contact, firstName: 'Hollis', lastName: 'Fixture', address1: deal === A ? '9 Fixture Way' : '41 Cedar Hollow Dr', city: 'Austin', state: 'TX', postalCode: deal === A ? '78701' : '78745' };
      return rt.fulfill(json(a.status, body));
    });
    await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(`/contacts/${CONTACT}/underwriting?deal=${deal}`)}`, { timeout: 120000 });
    await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 });
    await page.getByTestId('arv-comps-workspace').waitFor({ timeout: 60000 });
    await page.waitForLoadState('networkidle').catch(() => {}); // let the page finish its initial reads
    await page.waitForTimeout(1500);
    const ev = (f, x) => page.evaluate(f, x);
    const h = {
      page, context,
      text: (t) => ev((x) => document.querySelector(`[data-testid="${x}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, t),
      count: (t) => page.getByTestId(t).count(),
      entries: () => page.locator('[data-testid^="arv-history-entry-"]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-kind'), Number(e.getAttribute('data-amount'))])),
      prelim: () => ev(() => [...document.querySelectorAll('[data-testid="arv-summary"] > div')].find((d) => /Preliminary ARV/.test(d.textContent))?.lastElementChild?.textContent ?? null),
      shot: async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); },
      async importConfirm(file) { await page.getByTestId('arv-csv-input').setInputFiles(file); await page.waitForTimeout(900); await page.getByTestId('arv-file-confirm').click(); await page.waitForTimeout(600); if (await page.getByTestId('arv-subdivision-chip-0').count()) { await page.getByTestId('arv-subdivision-chip-0').click(); await page.getByTestId('arv-subdivision-yes').click(); } await page.waitForTimeout(1000); },
      async approve() { await page.getByTestId('arv-approve').click(); for (let i = 0; i < 60 && !(await page.getByTestId('arv-persist-success').count()) && !(await page.getByTestId('arv-persist-failure').count()) && !(await page.getByTestId('arv-evidence-error').count()); i++) await page.waitForTimeout(150); await page.waitForTimeout(1500); },
      /** Opens one version's sales (opening another closes the one open before). */
      async view(v) { await page.getByTestId(`arv-history-view-${v}`).click(); await page.getByTestId(`arv-history-sales-${v}`).waitFor(); },
      accepted: (v) => page.locator(`[data-testid="arv-history-sales-${v}"] tr[data-disposition="ACCEPTED"] [data-testid="arv-history-price"]`).allTextContents(),
    };
    return h;
  }
  const since = (n) => world.writes.slice(n).map((w) => w.op);

  /* R0: switch off -> exactly as before. */
  { const n0 = world.writes.length, e0 = world.evidenceCalls;
    const h = await open({ deal: A, evidence: false });
    await h.importConfirm(ORIGINAL); await h.approve();
    check('R0 stand-in OFF (the hosted case): no history section, no evidence call; Approve writes exactly as before (opportunity.arv + 1 note)', (await h.count('arv-history')) === 0 && world.evidenceCalls === e0 && JSON.stringify(since(n0)) === JSON.stringify(['opportunity.arv', 'note.create']), since(n0));
    // undo R0's ARV + note so the evidence runs start clean
    arv[A] = null; fx.state.notes = fx.state.notes.filter((n) => !/Approved ARV: 534996/.test(n.body)); fx.state.createdNotes = 0;
    await h.context.close(); }

  /* R1: deal A, original file -> evidence first, then the ARV; history shows it with its sales. */
  { const h = await open({ deal: A });
    check('R1 deal A opens with the older $520,000 approval labelled "Summary only" (no sales link)', JSON.stringify(await h.entries()) === JSON.stringify([['summary-only', 520000]]) && /no saved sales were found for this approval\. It may have been made before sales were saved, or the record is missing/.test((await h.text('arv-history-summary-0')) || '') && (await h.page.locator('[data-testid="arv-history-entry-0"] button').count()) === 0, await h.entries());
    await h.importConfirm(ORIGINAL);
    const o0 = world.order.length, n0 = world.writes.length;
    await h.approve();
    const ord = world.order.slice(o0).filter((x) => !/evidence\.list/.test(x) || true);
    const iPut = ord.findIndex((x) => x.startsWith('evidence.put')), iGet = ord.findIndex((x) => x.startsWith('evidence.get')), iArv = ord.indexOf('ghl:opportunity.arv'), iNote = ord.indexOf('ghl:note.create');
    check('R1 ORDER: evidence put -> evidence read back -> opportunity.arv -> note (the evidence is saved and verified BEFORE the ARV)', iPut >= 0 && iPut < iGet && iGet < iArv && iArv < iNote, ord);
    check('R1 writes: one evidence version (A#1), the ARV 534996 for deal A, one note', JSON.stringify(since(n0)) === JSON.stringify(['evidence.put', 'opportunity.arv', 'note.create']) && world.writes[n0].target === A && world.writes[n0].version === 1 && arv[A] === 534996 && /ARV saved/.test((await h.text('arv-persist-success')) || ''), since(n0));
    const rec = store.get(A, 1);
    const noteBody = fx.state.notes[fx.state.notes.length - 1].body;
    const noteAt = (noteBody.match(/Approval timestamp: (\S+)/) || [])[1];
    check('R1 the approval note (format unchanged) pairs with the evidence: same deal, amount and import time, written after the evidence was saved',
      !!rec && noteBody.includes(`Opportunity: ${A}`) && noteBody.includes(`Imported at: ${rec.snapshot.source.importedAt}`) && Date.parse(noteAt) >= Date.parse(rec.decision.decidedAt) && ES.approvalCompleted([{ body: noteBody }], rec), { noteAt, decidedAt: rec && rec.decision.decidedAt });
    check('R1 history now: $534,996 "Sales and decisions saved", then $520,000 summary only', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 534996], ['summary-only', 520000]]), await h.entries());
    await h.view(1); await h.shot('1-deal-a-v1');
    const acc = await h.accepted(1);
    check('R1 "See the sales behind $534,996": 9 sales, the 3 ACCEPTED at $525,000 / $535,000 / $545,000, verified, the decision', (await h.page.locator('[data-testid="arv-history-sales-1"] tbody tr').count()) === 9 && ['$525,000', '$535,000', '$545,000'].every((p) => acc.includes(p)) && acc.length === 3 && /matches its fingerprint/.test((await h.text('arv-history-verified')) || '') && /APPROVED \$534,996 by Brad Thompson, .* IAOS recommended \$534,996/.test((await h.text('arv-history-decision')) || ''), acc);
    /* R2: the changed file (same name) -> version 2, $585,000. */
    await h.importConfirm(CHANGED);
    const n1 = world.writes.length; await h.approve();
    check('R2 changed prices, same filename: version 2 saved first, then ARV 585000 + 1 note', JSON.stringify(since(n1)) === JSON.stringify(['evidence.put', 'opportunity.arv', 'note.create']) && world.writes[n1].version === 2 && arv[A] === 585000, since(n1));
    check('R2 history newest first: $585,000 and $534,996 with evidence, $520,000 summary only', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 585000], ['evidence', 534996], ['summary-only', 520000]]), await h.entries());
    await h.context.close(); }

  /* R3: a FRESH browser on deal A: both approvals' sales come back from storage, not from the browser. */
  { const h = await open({ deal: A });
    check('R3 fresh browser (no local/session storage)', (await h.page.evaluate(() => localStorage.length + sessionStorage.length)) === 0);
    check('R3 fresh browser: the same history', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 585000], ['evidence', 534996], ['summary-only', 520000]]), await h.entries());
    await h.view(2); const a2 = await h.accepted(2); await h.shot('2-fresh-browser-v2');
    check('R3 fresh browser: the sales behind $585,000 ($575,000 / $585,000 / $595,000 accepted)', ['$575,000', '$585,000', '$595,000'].every((p) => a2.includes(p)) && a2.length === 3 && /IAOS recommended \$585,000/.test((await h.text('arv-history-decision')) || ''), a2);
    await h.view(1); const a1 = await h.accepted(1);
    check('R3 opening v1 closes v2 (one open at a time)', (await h.count('arv-history-sales-2')) === 0);
    check('R3 fresh browser: the sales behind $534,996', ['$525,000', '$535,000', '$545,000'].every((p) => a1.includes(p)), a1);
    check('R3 W no page errors, no foreign requests', world.errors.length === 0 && world.foreign.length === 0, [world.errors, world.foreign]);
    await h.context.close(); }

  /* R4: deal B, same seller, fresh: none of deal A's approvals or evidence. */
  { const h = await open({ deal: B }); await h.shot('3-deal-b-empty');
    const txt = (await h.text('arv-history')) || '';
    check('R4 deal B (same seller, same notes): its history shows NONE of deal A\'s approvals or evidence', JSON.stringify(await h.entries()) === '[]' && /No ARV approvals for this deal yet/.test(txt) && !/534,996|585,000|520,000/.test(txt) && (await h.page.locator('[data-testid^="arv-history-view-"]').count()) === 0, await h.entries());
    check('R4 the stand-in returns nothing for deal B', store.list(B).length === 0);

    /* R5: evidence save fails (503, not stored) -> nothing approved; retry -> saved once, approved once. */
    await h.importConfirm(ORIGINAL);
    world.putFaults.push('503');
    const n0 = world.writes.length; await h.approve();
    check('R5 evidence save fails: "Nothing was approved", no ARV and no note written, nothing stored for B', /Nothing was approved/.test((await h.text('arv-evidence-error')) || '') && JSON.stringify(since(n0)) === JSON.stringify(['evidence.put']) && arv[B] === null && store.list(B).length === 0, [await h.text('arv-evidence-error'), since(n0)]);
    const n1 = world.writes.length; await h.approve();
    check('R5 retry: evidence B#1 saved and verified, then ARV + 1 note -- exactly once', JSON.stringify(since(n1)) === JSON.stringify(['evidence.put', 'opportunity.arv', 'note.create']) && store.list(B).length === 1 && arv[B] === 534996 && (await h.count('arv-evidence-error')) === 0, since(n1));

    /* R6: the put landed but its answer was lost -> settled by reading -> reused; ARV once; no extra version. */
    await h.importConfirm(CHANGED);
    world.putFaults.push('lost');
    const n2 = world.writes.length; await h.approve();
    check('R6 put landed, answer lost: found by reading back and reused -> ARV + 1 note once; B has exactly 2 versions', JSON.stringify(since(n2)) === JSON.stringify(['evidence.put', 'opportunity.arv', 'note.create']) && store.list(B).length === 2 && arv[B] === 585000, [since(n2), store.list(B).length]);

    /* R7: the read-back does not match -> no ARV; retry -> verified -> ARV once. */
    await h.importConfirm(ORIGINAL);
    world.readFaults.push('corrupt');
    const n3 = world.writes.length; await h.approve();
    check('R7 read-back does not match what was sent: refused, no ARV and no note', /did not verify|not what was sent/.test((await h.text('arv-evidence-error')) || '') && JSON.stringify(since(n3)) === JSON.stringify(['evidence.put']) && arv[B] === 585000, [await h.text('arv-evidence-error'), since(n3)]);
    const n4 = world.writes.length; await h.approve();
    check('R7 retry: the stored (good) record is reused -- no new put -- then ARV + 1 note', JSON.stringify(since(n4)) === JSON.stringify(['opportunity.arv', 'note.create']) && store.list(B).length === 3 && arv[B] === 534996, [since(n4), store.list(B).length]);

    /* R8: the ARV write fails after the evidence is saved -> "approval not completed"; retry reuses the evidence. */
    await h.importConfirm(CHANGED);
    world.arvFaults.push('refuse');
    const n5 = world.writes.length; await h.approve();
    const e8 = await h.entries();
    check('R8 ARV write refused after the evidence was saved: no note; the history shows "Approval not completed" for it (not as an approval)', JSON.stringify(since(n5)) === JSON.stringify(['evidence.put', 'opportunity.arv']) && e8.some(([k, a]) => k === 'evidence-without-approval' && a === 585000) && (await h.count('arv-persist-failure')) === 1, [since(n5), e8]);
    const n6 = world.writes.length; await h.approve();
    const e8b = await h.entries();
    check('R8 retry: the SAME evidence is reused (no new version) and the ARV + 1 note complete it; the entry becomes an approval with evidence', JSON.stringify(since(n6)) === JSON.stringify(['opportunity.arv', 'note.create']) && store.list(B).length === 4 && arv[B] === 585000 && !e8b.some(([k]) => k === 'evidence-without-approval') && e8b.filter(([k]) => k === 'evidence').length === 4, [since(n6), e8b]);
    await h.shot('4-deal-b-after-retries');
    check('R8 W no page errors, no foreign requests', world.errors.length === 0 && world.foreign.length === 0, [world.errors, world.foreign]);
    await h.context.close(); }

  /* R9: deal A again, fresh: still only its own, and nothing of deal B. */
  { const h = await open({ deal: A });
    check('R9 deal A fresh again: only its own three, none of deal B\'s four', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 585000], ['evidence', 534996], ['summary-only', 520000]]), await h.entries());
    await h.context.close(); }

  /* R10 (Bones REVISE on a9d2067): a fresh browser where the approval-note read FAILS, on a deal whose two approvals
     COMPLETED. Unknown stays unknown; approving refuses (zero writes); Read again recovers the true history. */
  { world.notesFail = 99;
    const n0 = world.writes.length;
    const h = await open({ deal: A }); await h.shot('5-notes-unavailable');
    const txt = (await h.text('arv-history')) || '';
    check('R10 notes unreadable: the history says so, and both saved records are "Approval status unknown"', (await h.count('arv-history-notes-unavailable')) === 1 && JSON.stringify(await h.entries()) === JSON.stringify([['evidence-status-unknown', 585000], ['evidence-status-unknown', 534996]]), await h.entries());
    check('R10 no false claim: nothing says "Approval not completed", "Approve again", "Summary only" or "(approved)"; the records say what they were saved for', !/Approval not completed|Approve again|Summary only|\(approved\)/i.test(txt) && /evidence saved for an Approve/.test(txt), txt.slice(0, 300));
    await h.importConfirm(ORIGINAL); await h.approve();
    check('R10 Approve while the notes still cannot be read: it re-reads them, then refuses ("Nothing was approved…cannot tell…"); zero writes', /Nothing was approved: the approval notes for this deal could not be read/.test((await h.text('arv-evidence-error')) || '') && world.writes.length === n0 && arv[A] === 585000, [await h.text('arv-evidence-error'), since(n0)]);
    world.notesFail = 0;
    await h.page.getByTestId('arv-history-retry').click(); await h.page.getByTestId('arv-history-entry-0').waitFor(); await h.page.waitForTimeout(800);
    check('R10 Read again recovers the TRUE history: $585,000 and $534,996 approved with evidence, $520,000 summary only', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 585000], ['evidence', 534996], ['summary-only', 520000]]) && (await h.count('arv-history-notes-unavailable')) === 0, await h.entries());
    check('R10 zero writes across the failed read, the refused Approve and the recovery', world.writes.length === n0, since(n0));
    await h.context.close(); }

  /* R11: the EVIDENCE STORE cannot be read (notes fine): approvals are "evidence not readable", never "summary only". */
  { world.listFail = 99; const n0 = world.writes.length;
    const h = await open({ deal: A }); await h.shot('6-evidence-unavailable');
    const e = await h.entries(); const txt = (await h.text('arv-history')) || '';
    check('R11 store unreadable: all three approvals are "evidence-unavailable" (not "Summary only"), with the reason shown', JSON.stringify(e) === JSON.stringify([['evidence-unavailable', 585000], ['evidence-unavailable', 534996], ['evidence-unavailable', 520000]]) && (await h.count('arv-history-evidence-unavailable')) === 1 && !/Summary only|Approval not completed/.test(txt), e);
    world.listFail = 0;
    await h.page.getByTestId('arv-history-retry').click(); await h.page.waitForTimeout(1200);
    check('R11 Read again recovers: evidence for $585,000 and $534,996, $520,000 summary only; zero writes', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 585000], ['evidence', 534996], ['summary-only', 520000]]) && world.writes.length === n0, await h.entries());
    await h.context.close(); }

  /* R12: the notes fail only on first load; Approve re-reads them (recovery) and then proceeds normally, exactly once. */
  { world.notesFail = 2; // the page's ledger read and the history read
    const h = await open({ deal: A });
    check('R12 first load: notes unreadable is shown', (await h.count('arv-history-notes-unavailable')) === 1);
    await h.importConfirm(ORIGINAL);
    const n0 = world.writes.length; await h.approve();
    check('R12 Approve re-reads the notes first, then: one NEW evidence version (v1 is completed), ARV 534996, one note -- exactly once', JSON.stringify(since(n0)) === JSON.stringify(['evidence.put', 'opportunity.arv', 'note.create']) && world.writes[n0].version === 3 && arv[A] === 534996 && (await h.count('arv-evidence-error')) === 0, since(n0));
    await h.page.waitForTimeout(800);
    check('R12 history after: $534,996 (v3), $585,000, $534,996 (v1) with evidence, $520,000 summary only', JSON.stringify(await h.entries()) === JSON.stringify([['evidence', 534996], ['evidence', 585000], ['evidence', 534996], ['summary-only', 520000]]), await h.entries());
    check('R10-R12 W no page errors, no foreign requests', world.errors.length === 0 && world.foreign.length === 0, [world.errors, world.foreign]);
    await h.context.close(); }

  await browser.close(); await server.close();
}

(async () => {
  await pure();
  try { await rendered(); } catch (e) { check('rendered run completed', false, String(e && e.stack || e)); }
  clearTimeout(watchdog);
  const ok = failures === 0 && checks >= FLOOR;
  console.log(`\nB15-22 INV-131 historical ARV: ${checks - failures}/${checks} checks passed${checks < FLOOR ? ` (below floor ${FLOOR})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
