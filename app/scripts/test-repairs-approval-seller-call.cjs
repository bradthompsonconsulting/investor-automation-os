/**
 * Repairs approval on Seller Call (Jess D1-D4, Captain GO 2026-11-20) -- the REAL App (scripts/harness/app-routes),
 * offline, 1440x900. One seller, one deal; everything else readiness reads is recorded, so repairs is the only variable.
 * Every note write goes through the REAL server note guard (netlify/functions/lib/write-note-guard.ts validateLedgerNote)
 * against this fixture's own deal, exactly as ghl-write would; a refusal answers 409 and nothing is stored.
 *
 *   A1  $40,000 on the deal, no approval evidence: "not yet confirmed as approved", Confirm $40,000 offered; readiness
 *       repairs UNKNOWN, NOT READY, Accept unavailable
 *   A2  ONE click: a fresh read of the deal, then exactly ONE note -- the repairs approval (confirmed_existing, this deal,
 *       $40,000, operator UNAVAILABLE); nothing else written (no override, no Opportunity write)
 *   A3  approval shows only AFTER the note is saved: while the write is held, the deal stays unconfirmed and NOT READY
 *   A4  afterwards: approved "(confirmed here)", strip "Approved", repairs SUPPORTED, OFFER READY, Accept available
 *   A5  explicit $0: the same one-click flow approves $0
 *   A6  stale amount (the deal now says $45,000; the page showed $40,000): nothing written; the rep is told the current
 *       amount and the page re-reads to offer Confirm $45,000
 *   A7  the server refuses (the deal changed between the page's fresh read and the write): not approved, said so
 *   A8  the note write fails: not approved, said so
 *   A9  valid existing Test evidence for this deal and amount: approved with no click; for another amount: unconfirmed
 *   A9b Underwriting evidence approved with Not asked rows (Complete: false): approved $5,000 (Captain 2026-11-21)
 *   A10 Underwriting's approval note for this amount: approved; the deal edited since (approval for another amount):
 *       unconfirmed; another deal's approval: unconfirmed
 *   A11 blank: no repair total, no Confirm, repairs UNKNOWN
 *   A12 legacy Contact seed only (nothing on the deal): approved "(contact record)", no Confirm, OFFER READY
 *   A13 cents: $40,000.49 is shown, confirmed and recorded as exactly $40,000.49 (Bones REVISE 2026-11-20)
 *   W   nothing left the machine; every request modelled; no page errors
 *
 * NEGATIVE CONTROLS (RA_MUTATION=..., source rewritten IN THE DEV SERVER ONLY; each must exit 1):
 *   amount_alone | ignore_deal | ignore_amount | optimistic_approval | skip_fresh_read | rounded_amount (the whole-dollar
 *   formatter on the panel and Confirm: $40,000.49 shown as $40,000)
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
require('./harness/ts-loader.cjs');
process.env.IAOS_ENV = 'test';
const APP = path.resolve(__dirname, '..');
const { createBarrierFixture } = require('./harness/current-offer-barrier-fixture.cjs');
const { getConfig } = require(path.join(APP, 'shared/ghl-config.ts'));
const { formatArvApprovalNote } = require(path.join(APP, 'src/lib/arv-persist.ts'));
const C = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const L = require(path.join(APP, 'src/lib/repair-approval-ledger.ts'));
const SERVER_EVIDENCE = require(path.join(APP, 'netlify/functions/lib/repair-evidence.ts'));
const { validateLedgerNote } = require(path.join(APP, 'netlify/functions/lib/write-note-guard.ts'));
const HARNESS = '/scripts/harness/app-routes/index.html';
const CONFIG = getConfig('test');

const LEDGER = '/src/lib/repair-approval-ledger.ts';
const PAGE = '/src/pages/SellerCallWorkspace.tsx';
const MUTATIONS = {
  /* Bones R3 ACCEPT: the page ignores the Underwriting authority (the 3b97b36 behaviour): R3-2..R3-5 and R3-7 must fail. */
  seller_call_ignores_authority: [[PAGE, 'const authorityActive = repairApprovalAvailable();', 'const authorityActive = false;']],
  amount_alone: [[LEDGER, '  if (args.oppRepairs !== null) {\n    const latest', '  if (args.oppRepairs !== null) return { kind: "approved", amount: args.oppRepairs, source: "ledger", evidence: null };\n  if (args.oppRepairs !== null) {\n    const latest']],
  ignore_deal: [[LEDGER, '    if (ledger && ledger.opportunityId === opportunityId) e =', '    if (ledger) e =']],
  ignore_amount: [[LEDGER, '    if (latest && latest.amount === args.oppRepairs) return', '    if (latest) return']],
  optimistic_approval: [[PAGE, '      await ghl.notes.create(forContact, note);\n      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);',
    '      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);\n      await ghl.notes.create(forContact, note);']],
  rounded_amount: [[PAGE, 'Confirm {exactMoney(pipeline.repairApproval.amount)} as this deal', 'Confirm {money(pipeline.repairApproval.amount)} as this deal'], [PAGE, '<>{exactMoney(pipeline.repairApproval.amount)} <span style={{ color: "#F59E0B"', '<>{money(pipeline.repairApproval.amount)} <span style={{ color: "#F59E0B"']],
  skip_fresh_read: [[PAGE, '      const fresh = await ghl.opportunities.get(opportunityId);\n      const o = fresh?.opportunity ?? fresh;', '      const o = { id: opportunityId, contactId: forContact, customFields: [{ id: CONFIG.opportunityFacts.repairs, fieldValue: amount }] };']],
};
const MUTATION = process.env.RA_MUTATION || '';
if (MUTATION && !MUTATIONS[MUTATION]) { console.error(`FAIL  unknown mutation ${MUTATION}`); process.exit(2); }
for (const [file, from] of MUTATIONS[MUTATION] || []) { const t = fs.readFileSync(path.join(APP, file), 'utf8').replace(/\r\n/g, '\n'); if (t.split(from).length !== 2) { console.error(`FAIL  mutation ${MUTATION}: anchor not found exactly once in ${file}`); process.exit(2); } }

let checks = 0, failures = 0;
function check(name, ok, detail) { checks += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 600)}`}`); }
const FLOOR = 29;   // + R3-8, R3-9 (Bones REVISE on 48a08bf); + R3-1..R3-7 (the active Underwriting path, Bones R3 ACCEPT)
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 12 minutes'); process.exit(1); }, 12 * 60_000);

const CID = 'fixtureRepairsContact', OPP = `${CID}-deal`, OTHER_OPP = `${CID}-other-deal`;
const ADDRESS = { address1: '12 Probe St', city: 'Austin', state: 'TX', postalCode: '78701' };
const POLICY = Object.entries({ sellingCostPct: '10', closingCost: '2500', monthlyCarry: '500', holdMonths: '5', buyerProfitPct: '15', financingEnabled: 'On',
  financingLtv: '70', financingRate: '12', financingPoints: '2', standardMinimum: '5000', profitSharePct: '25' }).map(([k, value]) => ({ id: CONFIG.customValues[k], value }));
const at = (m) => `2026-09-30T15:0${m}:00.000Z`;
const BASE_NOTES = [
  { id: 'seed', body: 'Seed note', dateAdded: '2026-09-30T12:00:00.000Z' },
  { id: 'arv', dateAdded: at(0), body: formatArvApprovalNote({ kind: 'approved', amount: 650000, recommendedArv: 650000, revision: 1 }, { approvedAt: at(0), operator: 'Fixture Operator', opportunityId: OPP,
    evidenceState: 'HIGH', reconciliationOutcome: 'RECOMMENDED', acceptedCompCount: 5, searchLevel: 'STANDARD',
    source: { kind: 'PROPSTREAM_COMPARABLE_CSV', version: 'propstream-comparable-csv-v1', fileName: 'fixture-comps.csv', importedAt: at(0) } }) },
  { id: 'identity', dateAdded: at(1), body: C.formatPropertyIdentityConfirmationNote({ opportunityId: OPP, at: at(1), operator: null, status: 'confirmed', address: '12 Probe St, Austin, TX, 78701' }) },
  { id: 'ta', dateAdded: at(2), body: C.formatTransactionAssumptionsNote({ opportunityId: OPP, at: at(2), operator: null, transactionStructure: { kind: 'value', value: 'Assignment of contract' },
    closingPossession: { kind: 'value', value: 'Close in 30 days' }, titleComplications: { kind: 'none' } }) },
  { id: 'price', dateAdded: at(3), body: C.formatSellerPricePositionNote({ opportunityId: OPP, at: at(3), operator: null, kind: 'price', price: 425000 }) },
];
const ledgerNote = (opp, amount, kind, when) => ({ id: `l-${opp}-${amount}-${when}`, dateAdded: when, body: L.formatRepairApprovalNote({ opportunityId: opp, amount, kind, at: when, operator: null }) });
const testEvidence = (opp, total, when, complete = true) => ({ id: `e-${total}`, dateAdded: when, body: SERVER_EVIDENCE.renderEvidence({ opId: `op-${total}`, admittedAt: when },
  SERVER_EVIDENCE.validatePayload({ opportunityId: opp, contactId: CID, operator: 'brad', total, complete, lineCount: 3, basisDigest: 'b'.repeat(64) })) });

function classify(url, method, post) {
  const u = new URL(url); const fn = u.pathname.replace('/.netlify/functions/', '');
  if (fn === 'ghl-write' && method === 'POST') return { kind: 'write', op: post && post.operation, target: post && post.targetId, args: post && post.args };
  if (fn === 'ghl-proxy') { const p = u.searchParams.get('path') || ''; let m;
    if ((m = p.match(/^\/contacts\/([^/?]+)\/notes$/))) return { kind: 'notes' };
    if ((m = p.match(/^\/contacts\/([^/?]+)$/))) return { kind: 'detail' };
    if ((m = p.match(/^\/opportunities\/([^/?]+)$/))) return { kind: 'opp-read', target: m[1] };
    if (/\/customFields\/[^/]+$/.test(p)) return { kind: 'folder' };
    if (/\/customFields$/.test(p)) return { kind: 'defs' };
    return { kind: 'proxy-other', path: p }; }
  if (fn === 'ghl-contact') return { kind: 'row' };
  return { kind: fn };
}

async function main() {
  if (MUTATION) console.log(`NEGATIVE CONTROL: mutation ${MUTATION}; this run must fail.`);
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const tailwindcss = (await import('@tailwindcss/vite')).default;
  const { chromium } = require('playwright');
  const mutate = { name: 'ra-mutation', enforce: 'pre', transform(code, id) {
    if (!MUTATION) return null;
    const mine = MUTATIONS[MUTATION].filter(([f]) => id.replace(/\\/g, '/').split('?')[0].endsWith(f));
    if (mine.length === 0) return null;
    let out = code.replace(/\r\n/g, '\n'); for (const [, from, to] of mine) out = out.replace(from, () => to); return out;
  } };
  const server = await createServer({ root: APP, configFile: false, plugins: [mutate, react(), tailwindcss()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: [HARNESS.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const foreign = []; const unmodelled = new Set(); const pageErrors = [];

  /** One scenario: its own context and fixture state. Returns { page, state, close }. */
  const open = async (scenario) => {
    const state = { repairs: scenario.repairs, seed: scenario.seed ?? null, notes: [...BASE_NOTES, ...(scenario.notes || [])], writes: [], reads: [],
      serverRepairs: undefined, holdNoteMs: 0, failNote: false, statusReads: 0 };
    const oppFields = (singular) => { const f = (id, value, key) => (singular ? { id, fieldValue: value } : { id, [key]: value });
      return [f(CONFIG.opportunityFacts.arv, 650000, 'fieldValueNumber'), f(CONFIG.opportunityFields.assignmentMode, 'Standard Minimum', 'fieldValueString'),
        ...(state.repairs === undefined ? [] : [f(CONFIG.opportunityFacts.repairs, state.repairs, 'fieldValueNumber')])]; };
    const guardBoundary = { opportunity: async (id) => ({ id, contactId: CID, customFields: (state.serverRepairs !== undefined ? state.serverRepairs : state.repairs) === undefined ? []
      : [{ id: CONFIG.opportunityFacts.repairs, fieldValue: state.serverRepairs !== undefined ? state.serverRepairs : state.repairs }] }), notes: async () => state.notes };
    const bf = createBarrierFixture({ contactOf: (o) => (o === OPP ? CID : null) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' });
    /* Bones R3 ACCEPT: `scenario.authority` = the active Underwriting path -- the capability on, and repair-approval-status
       answered with exactly that reader body (or `statusFails`: 503). The reader itself is proven against the real handlers in
       test-repair-approval-integration.cjs / test-repair-approval-browser.cjs; here the PAGE's use of it is proven. */
    const active = scenario.authority !== undefined || scenario.statusFails === true;
    await context.addInitScript((a) => { window.__iaosHarnessOverride = a ? { writeSession: true, repairApproval: true } : { writeSession: true }; }, active);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
    await context.route('**/*', async (route) => {
      const r = route.request(); const url = r.url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return route.continue();
      if (!url.includes('/.netlify/functions/')) { foreign.push(url); return route.abort(); }
      let post = null; try { post = r.postDataJSON(); } catch { /* none */ }
      const q = classify(url, r.method(), post);
      const json = (s, b) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
      if (q.kind === 'app-read-session') return json(200, { signedIn: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() });
      if (q.kind === 'repair-approval-status' && active) { state.statusReads += 1; return scenario.statusFails ? json(503, { error: 'Repair approval could not be read' }) : json(200, scenario.authority); }
      if (q.kind === 'call-log-barrier') { const x = await bf.handleCallLog(r.method(), url, post); return json(x.status, x.body); }
      if (q.kind === 'current-offer-barrier') { const x = await bf.handle(r.method(), url, post); return json(x.status, x.body); }
      if (q.kind === 'write') {
        state.writes.push({ op: q.op, target: q.target, body: q.args && q.args.body });
        if (q.op !== 'note.create') return json(409, { outcome: 'not_sent', error: 'fixture: only notes are modelled' });
        try { await validateLedgerNote(guardBoundary, q.target, String(q.args.body), 'brad'); }
        catch (e) { state.writes[state.writes.length - 1].refused = e.message; return json(409, { error: 'Write refused or unconfirmed; refresh and inspect before retrying' }); }
        if (state.holdNoteMs) await new Promise((res) => setTimeout(res, state.holdNoteMs));
        if (state.failNote) return json(500, { error: 'fixture: note write failed' });
        state.notes.push({ id: `n-${state.writes.length}`, body: q.args.body, dateAdded: new Date().toISOString() });
        return json(200, { confirmed: true, note: { id: `n-${state.writes.length}` } });
      }
      if (r.method() !== 'GET') { state.writes.push({ op: `${r.method()} ${q.kind}` }); return json(409, { outcome: 'not_sent', error: 'fixture: refused' }); }
      state.reads.push(q.kind);
      const ok = (b) => json(200, b);
      switch (q.kind) {
        case 'notes': return ok({ notes: state.notes.map((x) => ({ ...x })) });
        case 'detail': return ok({ contact: { id: CID, firstName: 'Repairs', lastName: 'Fixture', phone: '+15555550190', ...ADDRESS, customFields: state.seed === null ? [] : [{ id: CONFIG.fields.estimatedRepairs, value: state.seed }] } });
        case 'row': return ok({ id: CID, firstName: 'Repairs', lastName: 'Fixture', phone: '+15555550190', tags: [] });
        case 'opp-read': return ok({ opportunity: { id: OPP, contactId: CID, customFields: oppFields(true) } });
        case 'ghl-opportunities': return ok({ pipelineId: 'p', stages: [], opportunities: [{ id: OPP, contactId: CID, contactName: 'Repairs', opportunityName: 'Probe deal', phone: '', email: '', stageId: 's', customFields: oppFields(false) }] });
        case 'ghl-underwriting-policy': return ok({ values: POLICY });
        case 'ghl-contact-conversations': return ok({ messages: [], conversations: [] });
        case 'defs': return ok({ customFields: [] });
        case 'folder': return ok({ customField: { id: 'folder', name: 'Folder', position: 0 } });
        default: unmodelled.add(`${r.method()} ${q.kind}`); return json(404, { error: 'unmodelled' });
      }
    });
    await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(`/contacts/${CID}/seller-call`)}`);
    await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 });
    await page.getByTestId('repairs-approval-panel').waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    return { page, state, close: () => context.close() };
  };
  const view = (page) => page.evaluate(() => {
    const t = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
    const strip = document.querySelector('[data-testid="seller-call-deal-strip"]');
    const repairsCell = strip ? [...strip.children].find((c) => /^repairs/i.test(c.textContent.trim())) : null;
    return { panel: document.querySelector('[data-testid="repairs-approval-panel"]')?.getAttribute('data-state') ?? null, status: t('[data-testid="repairs-approval-status"]'),
      confirm: t('[data-testid="confirm-repairs-total"]'), error: t('[data-testid="repairs-confirm-error"]'), chip: t('[data-testid="seller-call-readiness-chip"] > div'),
      evidence: ((t('[data-testid="sc-readiness"]') || '').match(/Repairs\/condition (?:UNKNOWN|SUPPORTED|PRELIMINARY)/) || [null])[0], strip: repairsCell ? repairsCell.textContent.replace(/\s+/g, ' ').trim() : null,
      pending: t('[data-testid="repairs-approval-pending"]'), pendingStage: document.querySelector('[data-testid="repairs-approval-pending"]')?.getAttribute('data-stage') ?? null,
      next: t('[data-testid="deal-next-step-go"]') };
  });
  const acceptState = async (page) => {
    await page.getByTestId('negotiation-current-offer-input').fill('300000').catch(() => {});
    await page.getByTestId('negotiation-current-offer-input').press('Tab').catch(() => {});
    await page.waitForTimeout(600);
    const opened = await page.evaluate(() => document.body.innerText.includes("Records the seller's acceptance of the current Current Offer")
      || document.body.innerText.includes('acceptance is unavailable until Offer Readiness reaches OFFER_READY'));
    if (!opened) await page.getByTestId('call-outcome-accept-toggle').click().catch(() => {});
    await page.waitForTimeout(600);
    return page.evaluate(() => (document.body.innerText.includes("Records the seller's acceptance of the current Current Offer") ? 'available'
      : document.body.innerText.includes('acceptance is unavailable until Offer Readiness reaches OFFER_READY') ? 'unavailable' : 'unknown'));
  };
  const notesOf = (state) => state.writes.filter((w) => w.op === 'note.create');
  const settle = async (page, pred, ms = 15000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await view(page); if (pred(v)) return v; await page.waitForTimeout(100); } return view(page); };

  try {
    // A1-A4
    {
      const s = await open({ repairs: 40000 });
      const v1 = await view(s.page);
      check('A1 $40,000 on the deal with no approval evidence: "not yet confirmed as approved" and Confirm $40,000; readiness repairs UNKNOWN, NOT READY',
        v1.panel === 'unconfirmed' && /not yet confirmed as approved/.test(v1.status || '') && v1.confirm === "Confirm $40,000 as this deal's repair total" && v1.evidence === 'Repairs/condition UNKNOWN' && v1.chip === 'NOT READY', v1);
      const a1 = await acceptState(s.page);
      check('A1 Accept is unavailable before the Confirm', a1 === 'unavailable', a1);
      s.state.holdNoteMs = 1500;
      const readsBefore = s.state.reads.length;
      const writesBefore = s.state.writes.length;   // the Accept probe above typed a Current Offer (its autosave was refused)
      await s.page.getByTestId('confirm-repairs-total').click();
      const during = []; const t0 = Date.now();
      while (Date.now() - t0 < 1200) { const v = await view(s.page); during.push(`${v.panel}|${v.chip}`); await s.page.waitForTimeout(60); }
      const v4 = await settle(s.page, (v) => v.panel === 'approved');
      const since = s.state.writes.slice(writesBefore); const n = since.filter((w) => w.op === 'note.create');
      const parsed = n.length === 1 ? L.parseRepairApprovalNote(n[0].body) : null;
      check('A2 one click: a fresh read of the deal, then exactly ONE note -- the repairs approval for this deal and $40,000 (confirmed_existing, operator UNAVAILABLE); nothing else written',
        s.state.reads.slice(readsBefore).includes('opp-read') && since.length === 1 && n.length === 1 && !n[0].refused && parsed && parsed.opportunityId === OPP && parsed.amount === 40000 && parsed.kind === 'confirmed_existing' && parsed.operator === null,
        { writes: since.map((w) => w.op), parsed, reads: s.state.reads.slice(readsBefore) });
      check('A3 approval shows only after the note is saved: while the write was held the deal stayed unconfirmed and NOT READY', during.length > 3 && during.every((x) => x === 'unconfirmed|NOT READY'), [...new Set(during)]);
      check('A4 afterwards: approved "(confirmed here)", strip "Approved", repairs SUPPORTED, OFFER READY',
        v4.panel === 'approved' && /Approved for this deal \(confirmed here\)/.test(v4.status || '') && /Approved/.test(v4.strip || '') && v4.evidence === 'Repairs/condition SUPPORTED' && v4.chip === 'OFFER READY', v4);
      const a4 = await acceptState(s.page);
      check('A4 Accept is available after the Confirm (the existing gate, unchanged, now sees approved repairs)', a4 === 'available', a4);
      await s.close();
    }
    // A5
    {
      const s = await open({ repairs: 0 });
      const v0 = await view(s.page);
      await s.page.getByTestId('confirm-repairs-total').click();
      const v = await settle(s.page, (x) => x.panel === 'approved');
      const parsed = notesOf(s.state).length === 1 ? L.parseRepairApprovalNote(notesOf(s.state)[0].body) : null;
      check('A5 an explicit $0 total: "Confirm $0 …", one note for $0, then approved and OFFER READY',
        v0.confirm === "Confirm $0 as this deal's repair total" && parsed && parsed.amount === 0 && v.panel === 'approved' && v.chip === 'OFFER READY', { v0, v, parsed });
      await s.close();
    }
    // A13 (Bones REVISE 2026-11-20): cents -- the panel, the Confirm button and the approval record name the SAME amount
    {
      const s = await open({ repairs: 40000.49 });
      const v0 = await view(s.page);
      await s.page.getByTestId('confirm-repairs-total').click();
      const v = await settle(s.page, (x) => x.panel === 'approved');
      const n = notesOf(s.state); const parsed = n.length === 1 ? L.parseRepairApprovalNote(n[0].body) : null;
      check('A13 $40,000.49: the panel and Confirm say $40,000.49 (never a rounded $40,000), the one note records 40000.49, and the deal is then approved',
        /^\$40,000\.49 is on this deal/.test(v0.status || '') && v0.confirm === "Confirm $40,000.49 as this deal's repair total" && parsed && parsed.amount === 40000.49 && !n[0].refused
          && v.panel === 'approved' && /^\$40,000\.49 /.test(v.status || '') && v.chip === 'OFFER READY', { v0, v, parsed });
      await s.close();
    }
    // A6
    {
      const s = await open({ repairs: 40000 });
      s.state.repairs = 45000;   // GHL changed after the page loaded
      await s.page.getByTestId('confirm-repairs-total').click();
      const v = await settle(s.page, (x) => x.confirm === "Confirm $45,000 as this deal's repair total");
      check('A6 stale amount: nothing written; the rep is told the deal now says $45,000; the page re-read and offers Confirm $45,000 (not approved)',
        notesOf(s.state).length === 0 && /now \$45,000, not \$40,000/.test(v.error || '') && v.panel === 'unconfirmed' && v.confirm === "Confirm $45,000 as this deal's repair total" && v.chip === 'NOT READY', { v, writes: s.state.writes });
      await s.close();
    }
    // A7
    {
      const s = await open({ repairs: 40000 });
      s.state.serverRepairs = 41000;   // the deal changes between the page's fresh read and the server's write check
      await s.page.getByTestId('confirm-repairs-total').click();
      const v = await settle(s.page, (x) => x.error !== null);
      await s.page.waitForTimeout(800);
      const v2 = await view(s.page);
      check('A7 the SERVER refuses a stale amount (real note guard): nothing stored, the page says it is not in effect, not approved',
        notesOf(s.state).length === 1 && /current repair total/.test(notesOf(s.state)[0].refused || '') && !s.state.notes.some((x) => L.parseRepairApprovalNote(x.body)) && /not in effect/.test(v.error || '') && v2.panel !== 'approved' && v2.chip === 'NOT READY',
        { v, v2, refused: notesOf(s.state)[0] && notesOf(s.state)[0].refused });
      await s.close();
    }
    // A8
    {
      const s = await open({ repairs: 40000 });
      s.state.failNote = true;
      await s.page.getByTestId('confirm-repairs-total').click();
      const v = await settle(s.page, (x) => x.error !== null);
      await s.page.waitForTimeout(800);
      const v2 = await view(s.page);
      check('A8 the note write fails: not approved, and the page says the confirmation is not in effect', /not in effect/.test(v.error || '') && v2.panel === 'unconfirmed' && v2.chip === 'NOT READY', { v, v2 });
      await s.close();
    }
    // A9
    {
      const s = await open({ repairs: 40000, notes: [testEvidence(OPP, 40000, '2026-11-20T15:00:00.000Z')] });
      const v = await view(s.page);
      check('A9 valid existing Test approval evidence for this deal and $40,000: approved with no click, OFFER READY, no Confirm',
        v.panel === 'approved' && /Underwriting approval/.test(v.status || '') && v.confirm === null && v.chip === 'OFFER READY' && s.state.writes.length === 0, v);
      await s.close();
      const s2 = await open({ repairs: 40000, notes: [testEvidence(OPP, 30000, '2026-11-20T15:00:00.000Z')] });
      const w = await view(s2.page);
      check('A9 Test evidence for another amount ($30,000): unconfirmed, Confirm $40,000 offered', w.panel === 'unconfirmed' && w.confirm === "Confirm $40,000 as this deal's repair total", w);
      await s2.close();
      /* A9b (Brad's acceptance case, Captain 2026-11-21): Underwriting approved $5,000 with Roof left "Not asked" -- the
         server's evidence note says "Complete: false". Seller Call recognises the approved amount, with no click. */
      const s3 = await open({ repairs: 5000, notes: [testEvidence(OPP, 5000, '2026-11-21T15:00:00.000Z', false)] });
      const x = await view(s3.page);
      check('A9b Underwriting evidence for $5,000 approved with Not asked rows ("Complete: false"): Seller Call shows $5,000 approved (Underwriting approval), no Confirm, nothing written',
        x.panel === 'approved' && /\$5,000/.test(x.status || '') && /Underwriting approval/.test(x.status || '') && x.confirm === null && s3.state.writes.length === 0, x);
      await s3.close();
    }
    // A10
    {
      const s = await open({ repairs: 41000, notes: [ledgerNote(OPP, 41000, 'underwriting_approve', '2026-11-20T15:00:00.000Z')] });
      const v = await view(s.page);
      check('A10 Underwriting\'s approval note for this deal and amount: approved "(Underwriting approval)", OFFER READY', v.panel === 'approved' && /Underwriting approval/.test(v.status || '') && v.chip === 'OFFER READY', v);
      await s.close();
      const s2 = await open({ repairs: 45000, notes: [ledgerNote(OPP, 41000, 'underwriting_approve', '2026-11-20T15:00:00.000Z')] });
      const w = await view(s2.page);
      check('A10 the deal was edited after approval ($41,000 approved, $45,000 now): unconfirmed, Confirm $45,000', w.panel === 'unconfirmed' && w.confirm === "Confirm $45,000 as this deal's repair total" && w.chip === 'NOT READY', w);
      await s2.close();
      const s3 = await open({ repairs: 40000, notes: [ledgerNote(OTHER_OPP, 40000, 'underwriting_approve', '2026-11-20T15:00:00.000Z')] });
      const x = await view(s3.page);
      check('A10 another deal\'s approval for the same amount does not approve this deal', x.panel === 'unconfirmed' && x.chip === 'NOT READY', x);
      await s3.close();
    }
    // A11
    {
      const s = await open({ repairs: undefined });
      const v = await view(s.page);
      check('A11 blank: "No repair total on this deal yet", no Confirm, repairs UNKNOWN', v.panel === 'blank' && /No repair total/.test(v.status || '') && v.confirm === null && v.evidence === 'Repairs/condition UNKNOWN', v);
      await s.close();
    }
    // A12
    {
      const s = await open({ repairs: undefined, seed: 40000 });
      const v = await view(s.page);
      check('A12 legacy Contact seed only: approved "(contact record)", no Confirm, strip "Approved", OFFER READY (the supported legacy case is unchanged)',
        v.panel === 'approved' && /contact record/.test(v.status || '') && v.confirm === null && /Approved/.test(v.strip || '') && v.chip === 'OFFER READY', v);
      await s.close();
    }
    /* R3 -- the ACTIVE Underwriting path (Bones R3 ACCEPT): the page reads repair-approval-status for the deal and the shared rule
       applies same-deal precedence. Evidence for $40,000 is on file in every case below unless noted. */
    {
      const EV40 = testEvidence(OPP, 40000, '2026-11-21T15:00:00.000Z');
      const older = ledgerNote(OPP, 40000, 'confirmed_existing', '2026-11-01T12:00:00.000Z');
      const newer = ledgerNote(OPP, 40000, 'confirmed_existing', '2026-11-30T12:00:00.000Z');
      const PEND = (stage, text) => ({ stage, text });
      const rows = [
        ['R3-1 the reader says CHECKED $40,000: approved (Underwriting approval), OFFER READY, no Confirm; exactly one status read', { repairs: 40000, notes: [EV40], authority: { kind: 'checked', text: 'Recorded repair approval — checked as of 2026-11-21T15:00:01.000Z', checkedAt: '2026-11-21T15:00:01.000Z', total: 40000 } },
          (v, s) => v.panel === 'approved' && /Underwriting approval/.test(v.status || '') && v.confirm === null && v.chip === 'OFFER READY' && s.statusReads === 1],
        ['R3-2 Verification pending (an unresolved Underwriting save): "Verification pending", NOT approved, no Confirm, NOT READY; the Next step points at Underwriting', { repairs: 40000, notes: [EV40], authority: { kind: 'pending_verification', text: 'Verification pending' } },
          (v) => v.panel === 'pending' && v.pending === 'Verification pending' && v.pendingStage === 'verification' && v.confirm === null && v.chip === 'NOT READY' && v.evidence === 'Repairs/condition UNKNOWN' && v.next === 'Next: finish the repair approval (Underwriting)'],
        ['R3-3 the save still owns it: "Saving repair estimate…", NOT approved, no Confirm, NOT READY', { repairs: 40000, notes: [EV40], authority: { kind: 'saving', text: 'Saving repair estimate…' } },
          (v) => v.panel === 'pending' && v.pending === 'Saving repair estimate…' && v.confirm === null && v.chip === 'NOT READY'],
        ['R3-4 Needs review beats BOTH an older and a newer Seller Call confirmation of the same amount: NOT approved, no Confirm, NOT READY', { repairs: 40000, notes: [older, newer], authority: { kind: 'needs_review', text: 'Repair save needs review. Do not retry this approval.' } },
          (v) => v.panel === 'pending' && v.pending === 'Repair save needs review. Do not retry this approval.' && v.confirm === null && v.chip === 'NOT READY'],
        ['R3-5 the authority cannot be read (active environment): "Repair approval could not be verified", NOT approved, no Confirm (an unresolved save is never ruled out)', { repairs: 40000, notes: [newer], statusFails: true },
          (v) => v.panel === 'pending' && v.pending === 'Repair approval could not be verified' && v.pendingStage === 'unverifiable' && v.confirm === null && v.chip === 'NOT READY'],
        ['R3-6 no Underwriting operation (reader: none) and a Seller Call confirmation: approved (confirmed here) -- Seller Call confirmations are preserved', { repairs: 40000, notes: [newer], authority: { kind: 'none' } },
          (v) => v.panel === 'approved' && /confirmed here/.test(v.status || '') && v.confirm === null && v.chip === 'OFFER READY'],
        ['R3-7 Test evidence alone while the reader reports NO verified record (none): NOT approved -- unconfirmed, Confirm $40,000 offered', { repairs: 40000, notes: [EV40], authority: { kind: 'none' } },
          (v) => v.panel === 'unconfirmed' && v.confirm === "Confirm $40,000 as this deal's repair total"],
        /* Bones REVISE on 48a08bf, his exact case on the page: an EARLIER confirmation of the same amount, a CURRENT Underwriting
           approval for it, and the approval id since changed -> the reader answers not_verified / evidence_mismatch. */
        ['R3-8 the Bones case: an earlier $40,000 Seller Call confirmation + a current $40,000 Underwriting approval whose approval id changed (reader: evidence_mismatch): "Repair approval could not be verified", NOT approved, no Confirm, NOT READY',
          { repairs: 40000, notes: [older, EV40], authority: { kind: 'not_verified', reason: 'evidence_mismatch', text: 'Repair approval could not be verified', total: 40000 } },
          (v) => v.panel === 'pending' && v.pending === 'Repair approval could not be verified' && v.pendingStage === 'unverifiable' && v.confirm === null && v.chip === 'NOT READY' && v.evidence === 'Repairs/condition UNKNOWN'],
        ['R3-9 preservation: the earlier $40,000 Seller Call confirmation with NO Underwriting record (reader: no_recorded_approval): approved (confirmed here), OFFER READY',
          { repairs: 40000, notes: [older], authority: { kind: 'not_verified', reason: 'no_recorded_approval', text: 'Repair approval could not be verified', total: 40000 } },
          (v) => v.panel === 'approved' && /confirmed here/.test(v.status || '') && v.chip === 'OFFER READY'],
      ];
      for (const [name, scenario, ok] of rows) {
        const s3 = await open(scenario); const v = await settle(s3.page, (x) => x.panel !== null && x.panel !== undefined, 8000); await s3.page.waitForTimeout(400);
        const vv = await view(s3.page);
        check(name, ok(vv, s3.state) && s3.state.writes.length === 0, { vv, statusReads: s3.state.statusReads });
        await s3.close();
      }
    }
    check('W nothing left the machine; every request modelled; no page errors', foreign.length === 0 && unmodelled.size === 0 && pageErrors.length === 0, { foreign: foreign.slice(0, 3), unmodelled: [...unmodelled], pageErrors: pageErrors.slice(0, 3) });
  } catch (e) { check(`run completed (${String(e && e.message).split('\n')[0]})`, false); }
  clearTimeout(watchdog);
  await browser.close().catch(() => {}); await server.close().catch(() => {});
  if (checks < FLOOR) check(`at least ${FLOOR} checks ran`, false, checks);
  console.log(`\nRepairs approval on Seller Call: ${checks - failures}/${checks} checks passed${MUTATION ? ` (mutation ${MUTATION})` : ''}`);
  process.exit(failures === 0 ? 0 : 1);
}
main();
