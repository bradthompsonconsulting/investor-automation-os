/**
 * Board #15 B15-22 / INV-131 (F41, F42, F44) -- which repair / offer / ARV
 * figure counts, labelled per surface. Offline; no network, no GHL.
 *
 *   U  pure wording: recorded-vs-live Seller MAO, ARV on record, deal-bar notes
 *   R  rendered (react-dom/server) from the REAL components: the Underwriting
 *      rail cell and decision-panel figure, the ARV workspace with and without
 *      a property address, the ARV-on-record line
 *   T  r3 (Bones REVISE): read-generation binding of the ARV confirmation and
 *      the submitted-snapshot binding of the recorded Seller MAO, as sequences
 *      over the REAL helpers the components call (wiring pinned in S9/S10)
 *   S  source wiring: each page uses them; Approve, the write paths and the
 *      disposition note format are byte-identical to the base (a55ead5)
 *   N  zero non-GET requests: rendering issues none; the one new read is the
 *      existing GET ghl.notes.list
 *
 * PORTABLE: base identity is checked against committed SHA-256 pins
 * (scripts/fixtures/b15-22-base-pins-a55ead5.json, base
 * a55ead578a81f2c04644306d948dc9a1a95b978c), extracted exactly as below, so
 * no git object or history is needed and the suite runs on any clone.
 *
 * Bundled with esbuild (as test-generate-contract-pdf-adapter.cjs does) so the
 * real component import graph loads in Node; React stays external so one
 * React instance renders.
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..');
const PINS = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-base-pins-a55ead5.json'), 'utf8'));
/* A missing pin section never passes silently: it is empty, and every check that relies on it FAILs. */
for (const k of ['functions', 'protected', 'writeCounts']) if (!PINS[k] || typeof PINS[k] !== 'object') PINS[k] = {};
if (!Array.isArray(PINS.arvBaseGhlCalls)) PINS.arvBaseGhlCalls = [];
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const TMP = path.join(APP, '.tmp-b15-22-authoritative-test');
const esbuild = require(path.join(APP, 'node_modules', '.pnpm', 'esbuild@0.25.12', 'node_modules', 'esbuild'));

/** Literal check() call-site count in this file. */
const FLOOR = 119;  // CAP-095 diagnostics: + S8-C95 (chained after S8-B30); B15-30 callback cancellation: + S8-B30 (chained after S8-F8); Seller Workspace Part 2: + S3 Underwriting renders the estimator without the report-only prop; B15-26 end-buyer labels: + S8-B26 (chained after S8-B12); B15-05 F8 exported surface: + S8-F8 (chained after S8-RV); Pending verification: + S8-RV (chained after S8-RP); Not-asked repairs approval: + S8-RP (chained after S8-RA); Repairs approval: + S8-RA (chained after S8-INV104); B15-05 INV-104 forward port: + S8-INV104; Board 15 item 12 Mailers: + S8-B12; item 29 logout confirmation: + S8-LO; Board #15 integration r2: + S8a (the reviewed combined-integration delta); Release 15-B: + S8b (Release 15-A delta); Integration 15-C: + S8c (F5 R2 delta); B15-29 integration: + S8d (One Login delta); B15-29 P-1 timing: + S8f (S8e was within 101); probe gate site id: + S8g; B15-29 probe verification (A1a): + S8-PV; B15-29 G1 race-409 probe: + S8-RC; B15-29 activation: + S8h; B15-29 session-check concurrency: + S8-CC; B15-29 D19 reader errors: + S8-RD
/** S8h: the committed activation config steps, in order. H5 alone; the H7-only C3 commit pins ['H5', 'C3']. */
const B29A_EXPECTED_STEPS = ['H5'];
let checks = 0; let failures = 0;
function check(name, actual, expected) {
  checks += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`}`);
}

// ── network accounting: every fetch during this run is counted ───────────────
const requests = [];
globalThis.fetch = async (url, init) => { requests.push({ url: String(url), method: (init && init.method) || 'GET' }); throw new Error('offline'); };

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
function bundle(entry, out) {
  esbuild.buildSync({
    entryPoints: [path.join(APP, entry)], outfile: path.join(TMP, out), bundle: true, platform: 'node', format: 'cjs',
    jsx: 'automatic', target: 'es2022', logLevel: 'silent',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'react-router-dom'],
    define: { 'import.meta.env': '{}' },
  });
  return require(path.join(TMP, out));
}
let F, C, DB, ARVW;
try {
  F = bundle('src/lib/authoritative-figures.ts', 'figures.cjs');
  C = bundle('src/components/AuthoritativeFigures.tsx', 'components.cjs');
  DB = bundle('src/lib/seller-call-deal-bar.ts', 'deal-bar.cjs');
  /* The workspace reads the runtime configuration at module scope (as in the
     browser, after iaos-runtime-config answers), so a wrapper sets the Test
     projection first and only then loads the REAL component. */
  const fwd = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(path.join(TMP, 'arv-entry.ts'),
    `import { setRuntimeConfig, projectRuntimeConfig, getConfig } from "${fwd(path.join(APP, 'shared', 'ghl-config'))}";\n` +
    `setRuntimeConfig(projectRuntimeConfig(getConfig("test")));\n` +
    `export const load = () => require("${fwd(path.join(APP, 'src', 'components', 'ArvCompsWorkspace.tsx'))}");\n`);
  esbuild.buildSync({
    entryPoints: [path.join(TMP, 'arv-entry.ts')], outfile: path.join(TMP, 'arv-workspace.cjs'), bundle: true, platform: 'node', format: 'cjs',
    jsx: 'automatic', target: 'es2022', logLevel: 'silent',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'react-router-dom'], define: { 'import.meta.env': '{}' },
  });
  ARVW = require(path.join(TMP, 'arv-workspace.cjs')).load();
} catch (e) {
  fs.rmSync(TMP, { recursive: true, force: true });
  console.error('ABORT: bundling failed. Nothing tested.\n' + (e && e.message));
  process.exit(10);
}
const React = require(path.join(APP, 'node_modules', 'react'));
const { renderToStaticMarkup } = require(path.join(APP, 'node_modules', 'react-dom', 'server'));
const h = React.createElement;
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
function testId(html, id) {
  const m = new RegExp(`data-testid="${id}"[^>]*>([\\s\\S]*?)</(span|div|button)>`).exec(html);
  return m ? text(m[1]) : null;
}

// ═══ U -- pure wording ═══════════════════════════════════════════════════════
const none = F.compareSellerMao({ recorded: null, live: 165000 });
check('U1 no recorded MAO: rail says none recorded yet', none.recordedText, 'None recorded yet');
check('U1 no recorded MAO: live figure is not yet approved', none.liveNote, 'Not yet approved — no approved underwriting recorded yet');
const same = F.compareSellerMao({ recorded: 165000, live: 165000 });
check('U2 equal: rail shows the recorded figure', same.recordedText, '$165,000');
check('U2 equal: live matches the record', [same.token, same.liveNote], ['matches', 'Matches the approved underwriting on record']);
const diff = F.compareSellerMao({ recorded: 150000, live: 165000 });
check('U3 differs: live note names the approved figure', diff.liveNote, 'Not yet approved — differs from approved $150,000');
check('U3 differs: rail shows the RECORDED figure, not the live one', diff.recordedText, '$150,000');
const noLive = F.compareSellerMao({ recorded: 150000, live: null });
check('U4 nothing calculated: no live note, record still shown', [noLive.liveNote, noLive.recordedText, noLive.token], [null, '$150,000', 'no_live']);
check('U5 a recorded 0 is a value, not absence', F.compareSellerMao({ recorded: 0, live: 1 }).recordedText, '$0');
check('U6 contact rail provenance says approved underwriting', F.railSellerMaoProvenance('Alpha Deal'), 'Approved underwriting · Alpha Deal');
check('U7 ARV matched ledger -> approved', F.arvOnRecordState({ latestLedgerArv: 250000, matchedArv: 250000, currentArv: 250000 }), { kind: 'approved', amount: 250000 });
check('U7 ARV ledger differs from ARV on file -> mismatch, not approved', F.arvOnRecordState({ latestLedgerArv: 240000, matchedArv: null, currentArv: 250000 }).kind, 'mismatch');
check('U7 ARV ledger but no ARV on file -> not approved', F.arvOnRecordState({ latestLedgerArv: 240000, matchedArv: null, currentArv: null }).kind, 'no_arv_on_file');
check('U7 no ledger -> none', F.arvOnRecordState({ latestLedgerArv: null, matchedArv: null, currentArv: 250000 }).kind, 'none');
check('U8 approved text', F.arvOnRecordText({ kind: 'approved', amount: 250000 }), "Approved ARV on record $250,000 — the comps below are this session's working evidence");
check('U8 none text', F.arvOnRecordText({ kind: 'none' }), "No approved ARV on record — the comps below are this session's working evidence");
check('U8 mismatch text never says approved on record', /Approved ARV on record/.test(F.arvOnRecordText({ kind: 'mismatch', ledgerAmount: 1, currentArv: 2 })), false);
check('U9 disposition labels match the AGREEMENT REACHED banner', [F.DISPOSITION_ARV_LABEL, F.DISPOSITION_REPAIRS_LABEL], ['ARV at acceptance', 'Repairs at acceptance']);

// Deal bar: notes only; labels and numbers unchanged.
const board8 = { status: 'calculated', maxSupportedOffer: 180000, target: { status: 'calculated', targetAcquisitionPrice: 160000 } };
const base = { arv: 250000, repairs: 40000, sellerPosition: null, currentOffer: null, currentOfferStatus: 'recorded', board8, expectedSpread: null };
const plain = DB.buildDealBarCells(base);
const noted = DB.buildDealBarCells({ ...base, arvApproval: 'approved', repairsApproval: 'unverified' });
const cell = (cells, k) => cells.find((c) => c.key === k);
check('U10 deal bar labels unchanged', noted.map((c) => c.label), DB.DEAL_BAR_LABELS);
check('U10 deal bar numbers unchanged by the notes', noted.map((c) => c.value.text), plain.map((c) => c.value.text));
check('U11 ARV note: approved', cell(noted, 'arv').value.note, 'Approved');
check('U11 Repairs note: on file, not verified', cell(noted, 'repairs').value.note, 'On file, not verified as operator-approved');
check('U11 ARV note: no ledger entry', cell(DB.buildDealBarCells({ ...base, arvApproval: 'unverified' }), 'arv').value.note, 'On file, no approval ledger entry found');
check('U11 ARV note: ledger mismatch', cell(DB.buildDealBarCells({ ...base, arvApproval: 'ledger_mismatch' }), 'arv').value.note, 'On file — approval ledger does not match this amount');
check('U12 Target and Max say calculated now', [cell(noted, 'target').value.note, cell(noted, 'max').value.note], ['Calculated now from these inputs', 'Calculated now from these inputs']);
check('U12 a waiting Target/Max carries no note', [cell(DB.buildDealBarCells({ ...base, board8: null }), 'max').value.kind, cell(DB.buildDealBarCells({ ...base, board8: null }), 'max').value.note], ['waiting', undefined]);
check('U13 a waiting ARV carries no approval note', cell(DB.buildDealBarCells({ ...base, arv: null, arvApproval: 'approved' }), 'arv').value.note, undefined);

// ═══ R -- rendered ═══════════════════════════════════════════════════════════
{
  const rail = renderToStaticMarkup(h(C.RecordedSellerMaoCell, { comparison: diff, waiting: null }));
  check('R1 rail cell label: recorded approved underwriting', testId(rail, 'underwriting-rail-recorded-mao-label'), 'Seller MAO · Approved underwriting (recorded)');
  check('R1 rail cell value: the recorded figure', testId(rail, 'underwriting-rail-recorded-mao-value'), '$150,000');
  const railNone = renderToStaticMarkup(h(C.RecordedSellerMaoCell, { comparison: none, waiting: 'Waiting for Assignment Mode' }));
  check('R2 rail cell with nothing recorded says so', testId(railNone, 'underwriting-rail-recorded-mao-value'), 'None recorded yet');
  check('R2 rail cell keeps the calculation wait', testId(railNone, 'underwriting-rail-calculated-waiting'), 'Calculated now: Waiting for Assignment Mode');
  const live = renderToStaticMarkup(h(C.LiveSellerMaoFigure, { text: '$165,000', comparison: diff }));
  check('R3 live figure label: calculated now', testId(live, 'underwriting-live-mao-label'), 'Seller MAO — calculated now');
  check('R3 live figure label never claims approval', /approved|recorded/i.test(testId(live, 'underwriting-live-mao-label') || ''), false);
  check('R3 live figure value', testId(live, 'underwriting-live-mao-value'), '$165,000');
  check('R4 live figure says it differs from the approved figure', testId(live, 'underwriting-live-mao-note'), 'Not yet approved — differs from approved $150,000');
  check('R4 rail and decision-panel labels differ (the live label carries no part of the recorded label)',
    testId(rail, 'underwriting-rail-recorded-mao-label') !== testId(live, 'underwriting-live-mao-label')
      && !(testId(live, 'underwriting-live-mao-label') || '').includes(F.RECORDED_SELLER_MAO_LABEL), true);
  const liveNone = renderToStaticMarkup(h(C.LiveSellerMaoFigure, { text: '$165,000', comparison: none }));
  check('R5 live figure with nothing recorded: not yet approved', testId(liveNone, 'underwriting-live-mao-note'), 'Not yet approved — no approved underwriting recorded yet');
  const arvLine = renderToStaticMarkup(h(C.ArvOnRecordLine, { state: { kind: 'approved', amount: 250000 } }));
  check('R6 ARV-on-record line renders the approved figure', testId(arvLine, 'arv-on-record'), "Approved ARV on record $250,000 — the comps below are this session's working evidence");
}
{
  const noAddress = { id: 'c-1', firstName: 'Alpha', lastName: 'Fixture', address1: '', city: '', state: '', postalCode: '', customFields: [] };
  const withAddress = { ...noAddress, address1: '12 Main St', city: 'Austin', state: 'TX', postalCode: '78701' };
  const html = renderToStaticMarkup(h(ARVW.default, { contact: noAddress, opportunityId: 'opp-1', currentArv: null }));
  check('R7 no address: the subject-fact grid is collapsed', /data-testid="arv-subject-facts"/.test(html), false);
  check('R7 no address: no subject-fact inputs render', /data-testid="arv-subject-(propertyType|squareFeet|subdivision|beds|baths|yearBuilt)"/.test(html), false);
  check('R7 no address: says add the address first', testId(html, 'arv-address-first'), 'Add the property address first — comps and property facts need it.');
  check('R7 no address: the facts are still reachable on request', testId(html, 'arv-show-subject-facts'), 'Enter property facts anyway (this session only)');
  check('R7 no address: Get Comps still disabled (unchanged)', /data-testid="arv-get-comps" disabled=""/.test(html), true);
  check('R8 ARV-on-record line sits above the session comps', html.indexOf('data-testid="arv-on-record"') > 0 && html.indexOf('data-testid="arv-on-record"') < html.indexOf('data-testid="arv-summary"'), true);
  check('R8 before the ledger read answers it says it is reading', testId(html, 'arv-on-record'), 'Reading the ARV approval record…');
  const html2 = renderToStaticMarkup(h(ARVW.default, { contact: withAddress, opportunityId: 'opp-1', currentArv: 250000 }));
  check('R9 with an address: the subject-fact grid renders', /data-testid="arv-subject-facts"/.test(html2) && /data-testid="arv-subject-squareFeet"/.test(html2), true);
  check('R9 with an address: no address-first notice', /data-testid="arv-subject-facts-collapsed"/.test(html2), false);
}

// ═══ T -- r3: confirmations bound to the read / operation they supplement ════
{
  /* ARV. The component derives its read generation with nextArvReadGeneration,
     tags each ledger read with it, and renders arvOnRecordFor; these are those
     REAL helpers driven through the reviewed sequences. fromLedger is the
     component's own composition (latest/matching ledger readers -> state),
     modelled here by a ledger of { amount } entries. */
  const K = 'c-1|opp-1'; const K2 = 'c-1|opp-2';
  const ledgerState = (currentArv) => (notes) => F.arvOnRecordState({
    latestLedgerArv: notes.length ? notes[notes.length - 1].amount : null,
    matchedArv: notes.length && notes[notes.length - 1].amount === currentArv ? currentArv : null,
    currentArv,
  });
  const contact0 = { id: 'c-1' };
  let g = F.nextArvReadGeneration(null, contact0, 200000);
  check('T1 read generation: a repeated render of the same read keeps it (no ledger re-read)', F.nextArvReadGeneration(g, contact0, 200000) === g && g.gen === 0, true);
  // Save X = 250,000 starts and confirms on read generation 0.
  const conf = F.arvConfirmationOnSave({ started: { key: K, gen: 0 }, key: K, gen: 0, amount: 250000, basisArv: 200000 });
  const ledger0 = { key: K, gen: 0, notes: [] }; // read before the save: no approval yet
  check('T2 save X confirmed on this read: approved X (the page has not re-read)',
    F.arvOnRecordFor({ key: K, gen: 0, confirmation: conf, ledger: ledger0, fromLedger: ledgerState(200000) }), { kind: 'approved', amount: 250000 });
  // Same-deal refresh reads ARV Y = 260,000: a new contact object AND a changed ARV.
  const contact1 = { id: 'c-1' };
  const g1 = F.nextArvReadGeneration(g, contact1, 260000);
  check('T3 a newer read (new contact object, changed ARV) moves the generation', g1.gen, 1);
  check('T3 newer read Y: the older confirmation is RETIRED and the old ledger answer is not reused -- the line waits for the ledger re-read',
    F.arvOnRecordFor({ key: K, gen: g1.gen, confirmation: conf, ledger: ledger0, fromLedger: ledgerState(260000) }), { kind: 'loading' });
  check('T3 ledger re-read for Y (latest approval X): reconciled -- mismatch, never "approved X"',
    F.arvOnRecordFor({ key: K, gen: 1, confirmation: conf, ledger: { key: K, gen: 1, notes: [{ amount: 250000 }] }, fromLedger: ledgerState(260000) }), { kind: 'mismatch', ledgerAmount: 250000, currentArv: 260000 });
  check('T3 ledger re-read for Y (latest approval Y): approved Y from the ledger',
    F.arvOnRecordFor({ key: K, gen: 1, confirmation: conf, ledger: { key: K, gen: 1, notes: [{ amount: 250000 }, { amount: 260000 }] }, fromLedger: ledgerState(260000) }), { kind: 'approved', amount: 260000 });
  // Same value re-read: a refresh that reads X itself.
  const gSame = F.nextArvReadGeneration(g, { id: 'c-1' }, 250000);
  check('T4 same-value re-read: the ledger re-read agrees -- approved X, consistent',
    F.arvOnRecordFor({ key: K, gen: gSame.gen, confirmation: conf, ledger: { key: K, gen: gSame.gen, notes: [{ amount: 250000 }] }, fromLedger: ledgerState(250000) }), { kind: 'approved', amount: 250000 });
  check('T4 a changed ARV alone (same contact object) is a newer read too', F.nextArvReadGeneration(g, contact0, 250000).gen, 1);
  check('T5 other deal: neither the confirmation nor the other deal\'s ledger is shown',
    F.arvOnRecordFor({ key: K2, gen: 0, confirmation: conf, ledger: ledger0, fromLedger: ledgerState(200000) }), { kind: 'loading' });
  check('T5 other deal, its own ledger read: its own record only',
    F.arvOnRecordFor({ key: K2, gen: 0, confirmation: conf, ledger: { key: K2, gen: 0, notes: [] }, fromLedger: ledgerState(200000) }), { kind: 'none' });
  check('T6 ledger re-read fails on the newer read: unavailable (the retired confirmation is not a fallback)',
    F.arvOnRecordFor({ key: K, gen: 1, confirmation: conf, ledger: { key: K, gen: 1, notes: null }, fromLedger: ledgerState(260000) }), { kind: 'unavailable' });
  const g2 = F.nextArvReadGeneration(g1, { id: 'c-1' }, 260000);
  check('T6 recovery: a later successful re-read (next generation) re-reads the ledger and recovers',
    [g2.gen, F.arvOnRecordFor({ key: K, gen: g2.gen, confirmation: conf, ledger: { key: K, gen: g2.gen, notes: [{ amount: 260000 }] }, fromLedger: ledgerState(260000) })],
    [2, { kind: 'approved', amount: 260000 }]);
  check('T6 until that re-read answers, the failed answer of the previous generation is not shown',
    F.arvOnRecordFor({ key: K, gen: 2, confirmation: null, ledger: { key: K, gen: 1, notes: null }, fromLedger: ledgerState(260000) }), { kind: 'loading' });
  check('T7 a newer read while the save was in flight: no confirmation (the newer read is the record)',
    F.arvConfirmationOnSave({ started: { key: K, gen: 0 }, key: K, gen: 1, amount: 250000, basisArv: 260000 }), null);
  check('T7 a save that started on another deal: no confirmation',
    F.arvConfirmationOnSave({ started: { key: K2, gen: 0 }, key: K, gen: 0, amount: 250000, basisArv: 200000 }), null);

  /* Seller MAO. onApprove captures submittedApprovalSnapshot before it awaits
     and applies confirmSubmittedApproval on result.ok; the page renders
     recordedSellerMaoFor -> compareSellerMao -> the REAL rail cell and live
     figure. Delayed-confirmation regression with a changed calculation: */
  const readA = [{ id: 'opp-1' }]; const readB = [{ id: 'opp-1' }]; // the pipeline read when Approve started / after a mode change re-read
  const A = 150000; const B = 165000;
  const sub = F.submittedApprovalSnapshot(1, 'opp-1', { sellerMAO: A, endBuyerMaxPrice: 180000, sellerAsk: 1 }, 'Assignment');
  check('M1 the snapshot is exactly the submitted identity and figures (no other screen value)', sub, { op: 1, opportunityId: 'opp-1', sellerMAO: A, endBuyerMaxPrice: 180000, assignmentMode: 'Assignment' });
  // While pending: the mode changes, the page re-reads (readB) and the calculation becomes B; the record read holds no MAO yet.
  const confirmed = F.confirmSubmittedApproval(null, sub, 1, readB);
  const recorded = F.recordedSellerMaoFor({ confirmed, selectedId: 'opp-1', read: readB, fromRead: null });
  const cmp = F.compareSellerMao({ recorded, live: B });
  const railHtml = renderToStaticMarkup(h(C.RecordedSellerMaoCell, { comparison: cmp, waiting: null }));
  const liveHtml = renderToStaticMarkup(h(C.LiveSellerMaoFigure, { text: F.money(B), comparison: cmp }));
  check('M2 delayed confirmation after the calculation changed to B: the rail records the SUBMITTED A',
    [testId(railHtml, 'underwriting-rail-recorded-mao-label'), testId(railHtml, 'underwriting-rail-recorded-mao-value')], ['Seller MAO · Approved underwriting (recorded)', '$150,000']);
  check('M2 ...and calculated-now B says it differs from approved A',
    [testId(liveHtml, 'underwriting-live-mao-value'), testId(liveHtml, 'underwriting-live-mao-note')], ['$165,000', 'Not yet approved — differs from approved $150,000']);
  check('M3 a confirmation for another Opportunity is ignored (the selected one\'s own read counts)',
    F.recordedSellerMaoFor({ confirmed, selectedId: 'opp-2', read: readB, fromRead: 99000 }), 99000);
  check('M4 a superseded operation\'s confirmation changes nothing (newer Approve op 2 started)',
    [F.confirmSubmittedApproval(null, sub, 2, readB), F.confirmSubmittedApproval(confirmed, F.submittedApprovalSnapshot(1, 'opp-1', { sellerMAO: 1, endBuyerMaxPrice: 1 }, 'x'), 2, readA)],
    [null, confirmed]);
  check('M5 the next pipeline read retires it: what the Opportunity read holds',
    F.recordedSellerMaoFor({ confirmed, selectedId: 'opp-1', read: [{ id: 'opp-1' }], fromRead: A }), A);
  check('M5 with no confirmation the read is the record', F.recordedSellerMaoFor({ confirmed: null, selectedId: 'opp-1', read: readA, fromRead: 120000 }), 120000);
}

// ═══ S -- source wiring and unchanged authority ══════════════════════════════
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');
const fnText = (src, start, end = '\n}\n') => { const i = src.indexOf(start); if (i < 0) return null; const j = src.indexOf(end, i); return j < 0 ? null : src.slice(i, j); };
const uw = read('src/pages/UnderwritingWorkspace.tsx');
check('S1 Underwriting rail renders the recorded cell', uw.includes('<RecordedSellerMaoCell comparison={maoComparison} waiting={waiting} />'), true);
check('S1 Underwriting decision panel renders the live figure', uw.includes('<LiveSellerMaoFigure text={money(screen.figures.sellerMAO)} comparison={maoComparison} />'), true);
check('S1 no plain same-name "Seller MAO" figure label remains on the page', /cell\("Seller MAO"|>Seller MAO</.test(uw), false);
check('S2 recorded MAO is the Opportunity field, read with the rail\'s reader (no new request)',
  uw.includes('readOpportunityNumber(opp.customFields, CONFIG.opportunityFields.sellerMAO)') && !/ghl\.[a-zA-Z.]+\(/.test(uw.slice(uw.indexOf('const recordedSellerMAO'), uw.indexOf('const screen: ScreenState'))), true);
check('S2 the rail is handed the comparison, the live figure the same comparison', uw.includes('maoComparison={maoComparison}') && uw.includes('    recorded: recordedForScreen,') && uw.includes('live: screen.state === "resolved" ? screen.figures.sellerMAO : null'), true);
/* r3: Approve gains exactly two lines, each marked "// B15-22 snapshot", that
   only RECORD what it sends (Bones REVISE P2 #2 asks for the capture in the
   operation itself). With them removed the handler must hash to the base pin,
   so its gating, request and outcome handling are byte-identical. */
const SNAP = '// B15-22 snapshot';
const onApproveNow = fnText(uw, '  async function onApprove()', '\n  }\n') || '';
const snapLines = onApproveNow.split('\n').filter((l) => l.includes(SNAP));
check('S3 Approve handler, minus its two marked snapshot lines, byte-identical to base (SHA-256 pin)',
  sha(onApproveNow.split('\n').filter((l) => !l.includes(SNAP)).join('\n')), PINS.functions.onApprove);
check('S3 the two snapshot lines: the capture before the request (same screen values it sends), the confirmation on result.ok; neither calls GHL or writes',
  snapLines.length === 2
    && snapLines[0].trim() === `const submitted = submittedApprovalSnapshot(++approveOp.current, screen.opportunity.id, screen.figures, OPTION_BY_MODE[screen.assignment.kind]); ${SNAP}`
    && snapLines[1].trim() === `setApprovedThisVisit((prev) => confirmSubmittedApproval(prev, submitted, approveOp.current, oppsRef.current)); ${SNAP}`
    && onApproveNow.indexOf(snapLines[0]) < onApproveNow.indexOf('await ghl.underwriting.saveUnderwritingFields(')
    && onApproveNow.indexOf('if (result.ok) {') < onApproveNow.indexOf(snapLines[1])
    && onApproveNow.indexOf(snapLines[1]) < onApproveNow.indexOf('setApprove({ status: "succeeded" });')
    && !/ghl\.|persist|save[A-Z]/.test(snapLines.join('\n')), true);
check('S3 ApproveControl byte-identical to base (SHA-256 pin)', sha(fnText(uw, 'function ApproveControl(') || ''), PINS.functions.ApproveControl);
/* Seller Workspace Part 2 (Captain GO 2026-11-26): the estimator gains exactly ONE report-only optional prop (`onEstimate`)
   and its one reporting effect, so Seller Call can show the private reserve; Underwriting does not pass it. With exactly
   those three additions removed, the function must still be byte-identical to the base pin -- any other change fails. */
const PART2_ADDITIONS = [
  ['function RepairEstimator({ opportunityId, onPersisted, onEstimate }: {', 'function RepairEstimator({ opportunityId, onPersisted }: {'],
  ['\n  /* Seller Workspace Part 2: REPORT ONLY -- the total and unresolved count as computed below, for Seller Call\'s private\n     reserve. It changes nothing here (no math, no approval, no write). Underwriting does not pass it. */\n  onEstimate?: (e: { total: number; unresolved: number }) => void;', ''],
  ['\n  useEffect(() => {\n    if (computed.ok) onEstimate?.({ total: computed.result.total, unresolved: computed.result.estimate.unpricedRisks.length });\n  }, [computed, onEstimate]);', ''],
];
const estimatorNow = fnText(uw, 'function RepairEstimator(') || '';
const estimatorBase = PART2_ADDITIONS.reduce((t, [a, b]) => (t.split(a).length === 2 ? t.replace(a, b) : '<<addition missing or repeated>>'), estimatorNow);
check('S3 RepairEstimator byte-identical to base apart from the Part 2 report-only prop (SHA-256 pin)', sha(estimatorBase), PINS.functions.RepairEstimator);
check('S3 Underwriting still renders the estimator WITHOUT the report-only prop', /<RepairEstimator\n\s+key=\{opportunityId\}\n\s+opportunityId=\{opportunityId\}\n\s+onPersisted=\{\(\) => setReloadTick\(\(t\) => t \+ 1\)\}\n\s+\/>/.test(uw), true);
{
  const arvNow = read('src/components/ArvCompsWorkspace.tsx');
  const span = (s) => s.slice(s.indexOf('  async function persist('), s.indexOf('  const reconciliation = run?.reconciliation;'));
  check('S3 ARV persist / approve / override / Get Comps byte-identical to base (SHA-256 pin)', span(arvNow).length > 500 && sha(span(arvNow)) === PINS.functions.arvPersistSpan
    && arvNow.includes('data-testid="arv-get-comps" disabled={!address || handoffBusy}'), true);
}
check('S4 contact rail MAO provenance uses the shared wording', read('src/lib/rail.ts').includes('provenance: railSellerMaoProvenance(deal.opportunityName)'), true);
const sc = read('src/pages/SellerCallWorkspace.tsx');
check('S5 Seller Call deal bar gets the ARV approval state from the ledger reads',
  sc.includes('arvApproval: matchedArvApproval ? "approved" : latestArvLedgerEntry ? "ledger_mismatch" : "unverified"'), true);
check('S5 Seller Call deal bar gets the repairs approval state', sc.includes('repairsApproval: pipeline.repairsSourceIsApprovalGated ? "approved" : "unverified"'), true);
const ct = read('src/pages/ContractWorkspace.tsx');
check('S6 disposition preview: ARV / Repairs at acceptance', ct.includes('{DISPOSITION_ARV_LABEL}: {money(pkg.approvedArv.amount)}') && ct.includes('{DISPOSITION_REPAIRS_LABEL}: {money(pkg.approvedRepairs)}'), true);
check('S6 disposition preview: the old "Approved ARV:/Approved repairs:" labels are gone', /<li[^>]*>Approved ARV: |<li[^>]*>Approved repairs: /.test(ct), false);
const cw = read('src/pages/ContactWorkspace.tsx');
check('S7 Contact ARV row says which ARV governs, editor unchanged',
  cw.includes('if (f.id === ARV_ID) return <MonetaryRow f={f} contactId={contactId} save={ghl.contacts.setARV} note={CONTACT_ARV_SEED_NOTE} />;')
    && cw.includes('{note ? (') && F.CONTACT_ARV_SEED_NOTE === "Seed only — the linked Opportunity's ARV governs once it is set", true);
check('S7 the label is backed by the resolver: Opportunity ARV first, Contact only as a seed',
  /arv: seed\(opportunity\.arv, contact\.arv, "ARV"\)/.test(read('src/lib/underwriting/resolver.ts')) && /if \(opp\.kind === "value"\) return opp;/.test(read('src/lib/underwriting/resolver.ts')), true);
{
  const arvSrc = read('src/components/ArvCompsWorkspace.tsx');
  const count = (s, needle) => s.split(needle).length - 1;
  check('S9 ARV workspace: the read generation is derived from the contact object and the ARV on file',
    arvSrc.includes('readGenRef.current = nextArvReadGeneration(readGenRef.current, contact, currentArv);') && arvSrc.includes('const readGen = readGenRef.current.gen;'), true);
  check('S9 ARV workspace: the ledger is re-read per deal AND read generation, each answer tagged with both, stale answers cancelled',
    arvSrc.includes('}, [recordKey, readGen]);') && arvSrc.includes('const key = recordKey; const gen = readGen;')
      && arvSrc.includes('if (!cancelled) setArvLedger({ key, gen, notes: Array.isArray(body?.notes) ? body.notes : [] });')
      && arvSrc.includes('if (!cancelled) setArvLedger({ key, gen, notes: null });') && arvSrc.includes('return () => { cancelled = true; };') && count(arvSrc, 'ghl.notes.list(') === 1, true);
  check('S9 ARV workspace: the confirmation is set only through arvConfirmationOnSave, from the deal/generation noted when saving started',
    count(arvSrc, 'setSavedThisVisit(') === 1 && arvSrc.includes('setSavedThisVisit(arvConfirmationOnSave({ started: saveStartedFor.current, key: recordKey, gen: readGen, amount: persistState.value, basisArv: currentArv }));')
      && arvSrc.includes('if (persistState.stage === "saving") { saveStartedFor.current = { key: recordKey, gen: readGen }; return; }'), true);
  check('S9 ARV workspace: the line renders arvOnRecordFor (confirmation and ledger, both generation-bound)',
    arvSrc.includes('const arvOnRecord: ArvOnRecord = arvOnRecordFor({') && arvSrc.includes('key: recordKey, gen: readGen, confirmation: savedThisVisit, ledger: arvLedger,') && !/savedThisVisit\.amount/.test(arvSrc), true);
  check('S10 Underwriting: the recorded MAO is recordedSellerMaoFor over the confirmed SUBMITTED snapshot, bound to the pipeline read',
    uw.includes('const recordedForScreen = recordedSellerMaoFor({') && uw.includes('confirmed: approvedThisVisit, selectedId: selected ? selected.id : null, read: opps, fromRead: recordedSellerMAO,')
      && uw.includes('oppsRef.current = opps;'), true);
  check('S10 Underwriting: nothing derives the recorded figure from render state at completion (only onApprove sets it)',
    count(uw, 'setApprovedThisVisit(') === 1 && !/approvedFigure|\[approve\.status\]/.test(uw), true);
}
{
  /* Every file under the protected paths, in this tree, against the base
     manifest (LF-normalised SHA-256): none changed, none added, none removed. */
  const ROOTS = ['src/lib/ghl.ts', 'src/lib/arv-persist.ts', 'src/lib/arv-approval-note.ts', 'src/lib/repair-approval-client.ts',
    'src/lib/repair-estimation', 'src/lib/underwriting', 'src/lib/contract-disposition-handoff-model.ts',
    'src/lib/current-offer-carrier.ts', 'netlify', 'shared'];
  const seen = [];
  const walk = (rel) => {
    const abs = path.join(APP, rel);
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) {
      for (const e of fs.readdirSync(abs)) { if (e === 'node_modules' || e.startsWith('.')) continue; walk(`${rel}/${e}`); }
    } else seen.push(rel);
  };
  ROOTS.forEach(walk);
  const hashOf = (rel) => { const buf = fs.readFileSync(path.join(APP, rel)); return buf.includes(0) ? 'bin:' + crypto.createHash('sha256').update(buf).digest('hex') : sha(buf.toString('utf8').replace(/\r\n/g, '\n')); };
  /* Board #15 integration r2 (Bones REVISE dea207e, FAILURE 2). The ORIGINAL manifest stays the feature's historical
     evidence, unchanged. The combined tree changes exactly three protected files (accepted B15-25 r4 additions and the
     reviewed parser/validator composition); they are listed, with reasons, in b15-22-combined-integration-dea207e.json.
     Each entry applies ONLY if its `from` is still the original pin. Every other protected file must match the
     original manifest exactly; none may be added or removed. */
  const COMBINED = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-combined-integration-dea207e.json'), 'utf8'));
  const expected = { ...PINS.protected };
  const deltaProblems = [];
  for (const [rel, c] of Object.entries(COMBINED.changes || {})) {
    if (!(rel in PINS.protected)) deltaProblems.push(`not in the original manifest: ${rel}`);
    else if (!c || c.from !== PINS.protected[rel] || typeof c.to !== 'string' || c.to === c.from) deltaProblems.push(`not a reviewed change from the original pin: ${rel}`);
    else expected[rel] = c.to;
  }
  check('S8a the combined-integration delta is exactly the three reviewed files, each from its original pin',
    [Object.keys(COMBINED.changes || {}).sort(), deltaProblems],
    [['netlify/functions/lib/production-write-scope.ts', 'netlify/functions/lib/write-note-guard.ts', 'shared/ghl-config.ts'], []]);
  /* Release 15-B (Jeff, Release Track): Release 15-A (Bones G1 ACCEPT; on main as 59be788, PR #159) changes three
     protected files and adds one, none of which the combined integration touches. They are listed, with reasons, in
     b15-22-release-15a-delta-59be788.json. A change applies ONLY from its exact original pin and never to a file the
     combined delta already lists; an addition only for a file absent from the original manifest. */
  const R15A = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-release-15a-delta-59be788.json'), 'utf8'));
  const r15aProblems = [];
  for (const [rel, c] of Object.entries(R15A.changes || {})) {
    if (!(rel in PINS.protected)) r15aProblems.push(`not in the original manifest: ${rel}`);
    else if (rel in (COMBINED.changes || {})) r15aProblems.push(`also in the combined delta: ${rel}`);
    else if (!c || c.from !== PINS.protected[rel] || typeof c.to !== 'string' || c.to === c.from) r15aProblems.push(`not a reviewed change from the original pin: ${rel}`);
    else expected[rel] = c.to;
  }
  for (const [rel, a] of Object.entries(R15A.additions || {})) {
    if (rel in PINS.protected) r15aProblems.push(`addition already in the original manifest: ${rel}`);
    else if (!a || typeof a.to !== 'string' || !/^[0-9a-f]{64}$/.test(a.to)) r15aProblems.push(`not a reviewed addition: ${rel}`);
    else expected[rel] = a.to;
  }
  check('S8b the Release 15-A delta is exactly its three reviewed changes and one addition, each from its original pin',
    [Object.keys(R15A.changes || {}).sort(), Object.keys(R15A.additions || {}).sort(), r15aProblems],
    [['netlify/functions/ghl-contact-conversations.ts', 'netlify/functions/ghl-conversations.ts', 'src/lib/ghl.ts'], ['shared/inbound-message.ts'], []]);
  /* Integration 15-C (Jeff, Release Track): F5 R2 (Bones ACCEPT 2026-11-06) changes ONE protected adapter further,
     netlify/functions/ghl-contact-conversations.ts. Listed, with its reason, in b15-22-f5-delta-327cc28.json. The
     entry is CHAINED: it applies only when its `from` is exactly the Release 15-A amendment's `to` (never the original
     pin, and never a file outside that amendment); the original manifest and both earlier amendments are unchanged. */
  const F5 = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-f5-delta-327cc28.json'), 'utf8'));
  const f5Problems = [];
  for (const [rel, c] of Object.entries(F5.changes || {})) {
    const prior = (R15A.changes || {})[rel];
    if (!prior) f5Problems.push(`not in the Release 15-A amendment: ${rel}`);
    else if (!c || c.from !== prior.to || expected[rel] !== prior.to || typeof c.to !== 'string' || c.to === c.from) f5Problems.push(`not a reviewed change from the Release 15-A bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  check('S8c the F5 R2 delta is exactly its one reviewed adapter change, chained from the Release 15-A bytes',
    [Object.keys(F5.changes || {}).sort(), Object.keys(F5.additions || {}).length, f5Problems],
    [['netlify/functions/ghl-contact-conversations.ts'], 0, []]);
  /* B15-29 integration (Jeff, 2026-11-10): One Login (INV-137; Bones-accepted local chain through a5440a3) integrated
     onto main 319c983 as 9944cbe. It changes 26 protected files and adds 4, listed in b15-22-b15-29-delta-9944cbe.json.
     CHAINED onto everything above: a change applies only when its `from` is exactly the bytes already expected after
     S8a-S8c (main's bytes); an addition only for a file nothing above expects. Per-file evidence that each delta equals
     B15-29's accepted 16bcf12..a5440a3 change is in the integration package (s8d-patch-proof.tsv). */
  const B29 = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-delta-9944cbe.json'), 'utf8'));
  const b29Problems = [];
  for (const [rel, c] of Object.entries(B29.changes || {})) {
    if (!(rel in expected)) b29Problems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29Problems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  for (const [rel, a] of Object.entries(B29.additions || {})) {
    if (rel in expected) b29Problems.push(`addition already expected: ${rel}`);
    else if (!a || typeof a.to !== 'string' || !/^[0-9a-f]{64}$/.test(a.to)) b29Problems.push(`not a reviewed addition: ${rel}`);
    else expected[rel] = a.to;
  }
  check('S8d the B15-29 One Login delta is exactly its 26 reviewed changes and 4 additions, chained from the bytes expected above',
    [Object.keys(B29.changes || {}).length, Object.keys(B29.additions || {}).sort(), b29Problems],
    [26, ['netlify/functions/app-signout.ts', 'netlify/functions/app-write-token.ts', 'netlify/functions/lib/authorization.ts', 'netlify/functions/lib/session-revocation.ts'], []]);
  /* B15-29 probe tooling (Jeff work order T1-T3): ONE change, chained from the bytes S8d adds for lib/session-revocation.ts
     (the appended Test-only runAuthorityProbe section), and FOUR additions (the Test-only gate, P-1 and P-2 handlers).
     Listed, with reasons, in b15-22-b15-29-probes-delta.json. S8d and every earlier amendment are unchanged. */
  const B29P = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-probes-delta.json'), 'utf8'));
  const b29pProblems = [];
  for (const [rel, c] of Object.entries(B29P.changes || {})) {
    if (!(rel in expected)) b29pProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29pProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  for (const [rel, a] of Object.entries(B29P.additions || {})) {
    if (rel in expected) b29pProblems.push(`addition already expected: ${rel}`);
    else if (!a || typeof a.to !== 'string' || !/^[0-9a-f]{64}$/.test(a.to)) b29pProblems.push(`not a reviewed addition: ${rel}`);
    else expected[rel] = a.to;
  }
  check('S8e the B15-29 probe-tooling delta is exactly its one chained change and four Test-only additions',
    [Object.keys(B29P.changes || {}).sort(), Object.keys(B29P.additions || {}).sort(), b29pProblems],
    [['netlify/functions/lib/session-revocation.ts'], ['netlify/functions/lib/test-probe-gate.ts', 'netlify/functions/protected-noop-read.ts', 'netlify/functions/protected-noop.ts', 'netlify/functions/session-authority-probe.ts'], []]);
  /* B15-29 P-1 timing (Bones REVISE P2 on the activation plan, U3): TWO changes, chained from the bytes S8e expects for
     lib/session-revocation.ts and session-authority-probe.ts (duration_ms / total_ms / ok, and the Test-only check-shape
     mode), no additions. Listed, with reasons, in b15-22-b15-29-p1-timing-delta.json. S8e and every earlier amendment are
     unchanged. */
  const B29T = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-p1-timing-delta.json'), 'utf8'));
  const b29tProblems = [];
  for (const [rel, c] of Object.entries(B29T.changes || {})) {
    if (!(rel in expected)) b29tProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29tProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B29T.additions || {}).length) b29tProblems.push('additions are not part of this delta');
  check('S8f the B15-29 P-1 timing delta is exactly its two chained changes (session-revocation.ts, session-authority-probe.ts) and no addition',
    [Object.keys(B29T.changes || {}).sort(), b29tProblems],
    [['netlify/functions/lib/session-revocation.ts', 'netlify/functions/session-authority-probe.ts'], []]);
  /* B15-29 probe gate site id (Release 15-F dark check): TWO changes chained from the bytes S8e / S8f expect
     (lib/session-revocation.ts, lib/test-probe-gate.ts) and ONE addition (lib/runtime-site.ts, the shared site-id rule).
     Listed, with reasons, in b15-22-b15-29-gate-site-delta.json. S8f and every earlier amendment are unchanged. */
  const B29G = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-gate-site-delta.json'), 'utf8'));
  const b29gProblems = [];
  for (const [rel, c] of Object.entries(B29G.changes || {})) {
    if (!(rel in expected)) b29gProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29gProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  for (const [rel, a2] of Object.entries(B29G.additions || {})) {
    if (rel in expected) b29gProblems.push(`addition already expected: ${rel}`);
    else if (!a2 || typeof a2.to !== 'string' || !/^[0-9a-f]{64}$/.test(a2.to)) b29gProblems.push(`not a reviewed addition: ${rel}`);
    else expected[rel] = a2.to;
  }
  check('S8g the B15-29 probe-gate site-id delta is exactly its two chained changes and one addition (lib/runtime-site.ts)',
    [Object.keys(B29G.changes || {}).sort(), Object.keys(B29G.additions || {}).sort(), b29gProblems],
    [['netlify/functions/lib/session-revocation.ts', 'netlify/functions/lib/test-probe-gate.ts'], ['netlify/functions/lib/runtime-site.ts'], []]);
  /* B15-29 P-1 probe verification (Gate A A1a W0, 2026-11-12; Bones 25): ONE change to the Test-only probe section of
     lib/session-revocation.ts (read-back checks become identical-bytes conditional writes), chained from the bytes
     S8g expects; no addition. Listed, with its reason, in b15-22-b15-29-probe-verify-delta.json. S8g and every earlier
     amendment are unchanged. */
  const B29V = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-probe-verify-delta.json'), 'utf8'));
  const b29vProblems = [];
  for (const [rel, c] of Object.entries(B29V.changes || {})) {
    if (!(rel in expected)) b29vProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29vProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B29V.additions || {}).length) b29vProblems.push('additions are not part of this delta');
  check('S8-PV the B15-29 probe-verification delta is exactly its one chained change (lib/session-revocation.ts) and no addition',
    [Object.keys(B29V.changes || {}).sort(), b29vProblems],
    [['netlify/functions/lib/session-revocation.ts'], []]);
  /* B15-29 G1 probe correction (Gate A r3 A1b, 2026-11-13; Bones accepted r1-r4): ONE change to lib/session-revocation.ts
     (race losers 409 or 412; Test-probe-only diagnostics; probe-only run-deadline guard), chained from the bytes S8-PV
     expects; no addition. Listed, with its reason, in b15-22-b15-29-race-409-delta.json. S8-PV and every earlier
     amendment are unchanged. */
  const B29R = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-race-409-delta.json'), 'utf8'));
  const b29rProblems = [];
  for (const [rel, c] of Object.entries(B29R.changes || {})) {
    if (!(rel in expected)) b29rProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29rProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B29R.additions || {}).length) b29rProblems.push('additions are not part of this delta');
  check('S8-RC the B15-29 G1 race-409 probe delta is exactly its one chained change (lib/session-revocation.ts) and no addition',
    [Object.keys(B29R.changes || {}).sort(), b29rProblems],
    [['netlify/functions/lib/session-revocation.ts'], []]);
  /* B15-29 One Login Test activation (Captain GO): ORDERED config-only steps on shared/ghl-config.ts, each chained from
     the bytes expected after S8a-S8g and the steps before it. H5 turns TEST on; the temporary H7 profile (C3) is a
     second step appended for H7 only and removed again by its restoration commit. Listed in
     b15-22-b15-29-activation-delta.json. S8g and every earlier amendment are unchanged. */
  const B29A = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-activation-delta.json'), 'utf8'));
  const b29aProblems = [];
  const b29aFile = B29A.file;
  if (b29aFile !== 'shared/ghl-config.ts' || !(b29aFile in expected)) b29aProblems.push(`not the expected config file: ${b29aFile}`);
  for (const s of (Array.isArray(B29A.steps) ? B29A.steps : [])) {
    if (!s || s.from !== expected[b29aFile] || typeof s.to !== 'string' || !/^[0-9a-f]{64}$/.test(s.to) || s.to === s.from) b29aProblems.push(`not a chained step from the expected bytes: ${s && s.name}`);
    else expected[b29aFile] = s.to;
  }
  check('S8h the B15-29 activation config steps change only shared/ghl-config.ts, each chained from the bytes expected before it (H5, then the H7-only C3 step when present)',
    [b29aFile, (Array.isArray(B29A.steps) ? B29A.steps : []).map((s) => s && s.name), b29aProblems],
    ['shared/ghl-config.ts', B29A_EXPECTED_STEPS, []]);
  /* B15-29 session-check concurrency correction (2026-11-14; Bones accepted design r1-r4): ONE change to
     lib/session-revocation.ts (bounded 409-only re-attempt at the product identical-bytes writes; timely-412-first;
     Test-only log line), chained from the bytes S8-RC expects (S8h touches only shared/ghl-config.ts); no addition.
     Listed, with its reason, in b15-22-b15-29-conflict-retry-delta.json. S8-RC, S8h and every earlier amendment unchanged. */
  const B29C = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-conflict-retry-delta.json'), 'utf8'));
  const b29cProblems = [];
  for (const [rel, c] of Object.entries(B29C.changes || {})) {
    if (!(rel in expected)) b29cProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29cProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B29C.additions || {}).length) b29cProblems.push('additions are not part of this delta');
  check('S8-CC the B15-29 session-check concurrency delta is exactly its one chained change (lib/session-revocation.ts) and no addition',
    [Object.keys(B29C.changes || {}).sort(), b29cProblems],
    [['netlify/functions/lib/session-revocation.ts'], []]);
  /* B15-29 D19 correction (Captain GO 2026-11-15; Bones review of 64a0959): ONE change to src/lib/ghl.ts -- READ failure
     messages keep "<label> → <status>: " and no longer embed the response body -- chained from the bytes Release 15-A
     leaves expected; no addition. Listed, with its reason, in b15-22-b15-29-reader-error-delta.json. Every earlier
     amendment is unchanged. */
  const B29D = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-reader-error-delta.json'), 'utf8'));
  const b29dProblems = [];
  for (const [rel, c] of Object.entries(B29D.changes || {})) {
    if (!(rel in expected)) b29dProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b29dProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B29D.additions || {}).length) b29dProblems.push('additions are not part of this delta');
  check('S8-RD the B15-29 D19 reader-error delta is exactly its one chained change (src/lib/ghl.ts) and no addition',
    [Object.keys(B29D.changes || {}).sort(), b29dProblems],
    [['src/lib/ghl.ts'], []]);
  // S8-LO: accepted item29 logout fix; keep all historical pins unchanged.
  const B29L = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-29-logout-confirmation-delta.json'), 'utf8'));
  const b29lProblems = [];
  for (const [rel, c] of Object.entries(B29L.changes || {})) {
    if (!(rel in expected) || !c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) b29lProblems.push('not a reviewed chained change: ' + rel);
    else expected[rel] = c.to;
  }
  if (Object.keys(B29L.additions || {}).length) b29lProblems.push('no additions allowed');
  check('S8-LO reviewed logout confirmation: exactly one chained change, no addition',
    [Object.keys(B29L.changes || {}).sort(), b29lProblems],
    [['netlify/functions/lib/session-revocation.ts'], []]);
  /* Board 15 item 12 Mailers (Captain GO 2026-11-18, local): TWO changes -- lib/mailer-shared.ts (Needs due date list,
     unreadable due date, L.L.C. match) and mailer-digest.ts (the Friday email's Needs due date section) -- chained
     from the bytes every earlier amendment leaves expected; no addition. Listed, with reasons, in
     b15-22-b15-12-mailers-delta.json. Every earlier amendment is unchanged. */
  const B12M = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-12-mailers-delta.json'), 'utf8'));
  const b12mProblems = [];
  for (const [rel, c] of Object.entries(B12M.changes || {})) {
    if (!(rel in expected)) b12mProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b12mProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B12M.additions || {}).length) b12mProblems.push('additions are not part of this delta');
  check('S8-B12 the item 12 Mailers delta is exactly its two chained changes (lib/mailer-shared.ts, mailer-digest.ts) and no addition',
    [Object.keys(B12M.changes || {}).sort(), b12mProblems],
    [['netlify/functions/lib/mailer-shared.ts', 'netlify/functions/mailer-digest.ts'], []]);
  /* B15-26 end-buyer cost labels (Jess approval 2026-11-11): TWO label-text changes chained from the bytes S8g expects
     (src/lib/underwriting/next-best-question.ts, view-model.ts), no addition. Listed, with reasons, in
     b15-22-b15-26-labels-delta.json. S8g and every earlier amendment are unchanged. */
  const B26L = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-26-labels-delta.json'), 'utf8'));
  const b26lProblems = [];
  for (const [rel, c] of Object.entries(B26L.changes || {})) {
    if (!(rel in expected)) b26lProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || c.to === c.from) b26lProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B26L.additions || {}).length) b26lProblems.push('additions are not part of this delta');
  check('S8-B26 the B15-26 end-buyer label delta is exactly its two chained label-text changes and no addition',
    [Object.keys(B26L.changes || {}).sort(), b26lProblems],
    [['src/lib/underwriting/next-best-question.ts', 'src/lib/underwriting/view-model.ts'], []]);
  /* S8-INV104 (B15-05 / INV-104 forward port onto main d54b93f; Bones ACCEPT d1c5bca + 212f010): the SAME three
     protected-file changes INV-104 was accepted for -- the ledger guard derives Offer Readiness from fresh records, the
     boundary gains one policy READ, ghl-write returns that refusal as a definite not_sent -- RE-CHAINED from the bytes
     every earlier amendment (incl. S8-LO and S8-B12) now leaves expected, to the merged bytes. Listed, with reasons, in
     b15-22-inv104-delta.json. Every earlier amendment is unchanged. */
  const INV104D = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-inv104-delta.json'), 'utf8'));
  const inv104Problems = [];
  for (const [rel, c] of Object.entries(INV104D.changes || {})) {
    if (!(rel in expected)) inv104Problems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) inv104Problems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(INV104D.additions || {}).length) inv104Problems.push('additions are not part of this delta');
  check('S8-INV104 the INV-104 delta is exactly its three chained changes (ghl-write.ts, lib/ghl-write-boundary.ts, lib/write-note-guard.ts) and no addition',
    [Object.keys(INV104D.changes || {}).sort(), inv104Problems],
    [['netlify/functions/ghl-write.ts', 'netlify/functions/lib/ghl-write-boundary.ts', 'netlify/functions/lib/write-note-guard.ts'], []]);
  /* S8-RA -- repairs approval on the selected deal (Jess D1-D4, Captain GO 2026-11-20; Bones D6 ruling: test-and-pin,
     exact-candidate review). FOUR changes -- lib/repair-estimation/persist.ts (the approval note after a confirmed
     save), src/lib/ghl.ts (the setter returns its readback's contactId), lib/write-note-guard.ts (the deal-and-amount
     server check) and lib/production-write-scope.ts (the note refused in Production) -- chained from the bytes every earlier amendment leaves expected; no addition. Listed, with reasons,
     in b15-22-repairs-approval-delta.json, which also carries N3's one reviewed write-count amendment. Every earlier
     amendment and the base manifest are unchanged. */
  const BRA = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-repairs-approval-delta.json'), 'utf8'));
  const braProblems = [];
  for (const [rel, c] of Object.entries(BRA.changes || {})) {
    if (!(rel in expected)) braProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) braProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(BRA.additions || {}).length) braProblems.push('additions are not part of this delta');
  check('S8-RA the repairs approval delta is exactly its four chained changes (persist.ts, ghl.ts, write-note-guard.ts, production-write-scope.ts) and no addition',
    [Object.keys(BRA.changes || {}).sort(), braProblems],
    [['netlify/functions/lib/production-write-scope.ts', 'netlify/functions/lib/write-note-guard.ts', 'src/lib/ghl.ts', 'src/lib/repair-estimation/persist.ts'], []]);
  /* S8-RP -- repairs approval with untouched "Not asked" rows (Brad's acceptance case, Captain 2026-11-21). FOUR changes --
     operator-model.ts (the approvalReadiness rule), lib/repair-approval-integration.ts (the server admits an approvable
     estimate and reports whether every row was answered), lib/repair-evidence.ts (Complete: true|false) and
     repair-approval-save.ts (the payload carries that flag) -- chained AFTER S8-RA from the bytes every earlier amendment
     leaves expected; no addition. Listed, with reasons, in b15-22-repairs-partial-approval-delta.json. Every earlier
     amendment and the base manifest are unchanged. */
  const BRP = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-repairs-partial-approval-delta.json'), 'utf8'));
  const brpProblems = [];
  for (const [rel, c] of Object.entries(BRP.changes || {})) {
    if (!(rel in expected)) brpProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) brpProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(BRP.additions || {}).length) brpProblems.push('additions are not part of this delta');
  if (BRP.writeCountAmendments) brpProblems.push('write-count amendments are not part of this delta');
  check('S8-RP the Not-asked approval delta is exactly its four chained changes (operator-model.ts, repair-approval-integration.ts, repair-evidence.ts, repair-approval-save.ts) and no addition',
    [Object.keys(BRP.changes || {}).sort(), brpProblems],
    [['netlify/functions/lib/repair-approval-integration.ts', 'netlify/functions/lib/repair-evidence.ts', 'netlify/functions/repair-approval-save.ts', 'src/lib/repair-estimation/operator-model.ts'], []]);
  /* S8-RV -- repairs approval pending verification and Check again (Bones R3 ACCEPT, 2026-11-22). EIGHT changes (the
     authority module's NOTED / VERIFY_PENDING states and recovery operations, the save flow, the status reader's window,
     the server readiness authority and its boundary / guard wiring, the ownership-window config, the browser client) and
     ONE addition (repair-approval-recheck.ts), chained AFTER S8-RP; no write-count amendment. Listed, with reasons, in
     b15-22-repairs-verification-delta.json. Every earlier amendment and the base manifest are unchanged. */
  const BRV = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-repairs-verification-delta.json'), 'utf8'));
  const brvProblems = [];
  for (const [rel, c] of Object.entries(BRV.changes || {})) {
    if (!(rel in expected)) brvProblems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) brvProblems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  for (const [rel, a] of Object.entries(BRV.additions || {})) {
    if (rel in expected) brvProblems.push(`addition already expected: ${rel}`);
    else if (!a || typeof a.to !== 'string' || !/^[0-9a-f]{64}$/.test(a.to)) brvProblems.push(`not a reviewed addition: ${rel}`);
    else expected[rel] = a.to;
  }
  if (BRV.writeCountAmendments) brvProblems.push('write-count amendments are not part of this delta');
  check('S8-RV the pending-verification delta is exactly its eight chained changes and one addition (repair-approval-recheck.ts)',
    [Object.keys(BRV.changes || {}).sort(), Object.keys(BRV.additions || {}).sort(), brvProblems],
    [['netlify/functions/lib/blob-authority.ts', 'netlify/functions/lib/ghl-write-boundary.ts', 'netlify/functions/lib/repair-approval-integration.ts', 'netlify/functions/lib/write-note-guard.ts',
      'netlify/functions/repair-approval-save.ts', 'netlify/functions/repair-approval-status.ts', 'shared/repair-approval-config.ts', 'src/lib/repair-approval-client.ts'], ['netlify/functions/repair-approval-recheck.ts'], []]);
  /* S8-F8 -- B15-05 F8 reconciliation of the authority module's exported surface (Jeff's 4100c02 first-run finding). ONE
     change to lib/blob-authority.ts (ownerUntilMs and priorDigest become module-private), chained AFTER S8-RV from the
     bytes S8-RV leaves expected; no addition; no write-count amendment. Listed, with its reason, in
     b15-22-repairs-f8-surface-delta.json. S8-RV and every earlier amendment are unchanged. */
  const BF8 = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-repairs-f8-surface-delta.json'), 'utf8'));
  const bf8Problems = [];
  for (const [rel, c] of Object.entries(BF8.changes || {})) {
    if (!(rel in expected)) bf8Problems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) bf8Problems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(BF8.additions || {}).length) bf8Problems.push('additions are not part of this delta');
  if (BF8.writeCountAmendments) bf8Problems.push('write-count amendments are not part of this delta');
  check('S8-F8 the F8 exported-surface delta is exactly its one chained change (lib/blob-authority.ts) and no addition',
    [Object.keys(BF8.changes || {}).sort(), bf8Problems],
    [['netlify/functions/lib/blob-authority.ts'], []]);
  /* S8-B30 -- B15-30 / INV-140 property-specific callback cancellation (Captain GO 2026-12-02). TWO changes -- the ledger
     guard declares the new cancellation note, and Production scope classifies it REFUSED -- chained AFTER S8-F8 from the
     bytes S8-F8 leaves expected; no addition; no write-count amendment. Listed, with reasons, in
     b15-22-b15-30-callback-cancel-delta.json. S8-F8 and every earlier amendment are unchanged. */
  const B30 = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-b15-30-callback-cancel-delta.json'), 'utf8'));
  const b30Problems = [];
  for (const [rel, c] of Object.entries(B30.changes || {})) {
    if (!(rel in expected)) b30Problems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) b30Problems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(B30.additions || {}).length) b30Problems.push('additions are not part of this delta');
  if (B30.writeCountAmendments) b30Problems.push('write-count amendments are not part of this delta');
  check('S8-B30 the B15-30 callback-cancellation delta is exactly its two chained changes (write-note-guard.ts, production-write-scope.ts) and no addition',
    [Object.keys(B30.changes || {}).sort(), b30Problems],
    [['netlify/functions/lib/production-write-scope.ts', 'netlify/functions/lib/write-note-guard.ts'], []]);
  /* S8-C95 -- CAP-095 / INV-115 redacted repair-approval diagnostics (Brad GO 2026-12-14). ONE change to
     lib/blob-authority.ts (two log-only console.warn lines), chained AFTER S8-B30 from the bytes every earlier amendment
     leaves expected; no addition; no write-count amendment. Listed, with its reason, in b15-22-cap095-diag-delta.json. */
  const C95 = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-cap095-diag-delta.json'), 'utf8'));
  const c95Problems = [];
  for (const [rel, c] of Object.entries(C95.changes || {})) {
    if (!(rel in expected)) c95Problems.push(`not an expected protected file: ${rel}`);
    else if (!c || c.from !== expected[rel] || typeof c.to !== 'string' || !/^[0-9a-f]{64}$/.test(c.to) || c.to === c.from) c95Problems.push(`not a reviewed change from the expected bytes: ${rel}`);
    else expected[rel] = c.to;
  }
  if (Object.keys(C95.additions || {}).length) c95Problems.push('additions are not part of this delta');
  if (C95.writeCountAmendments) c95Problems.push('write-count amendments are not part of this delta');
  check('S8-C95 the CAP-095 diagnostics delta is exactly its one chained change (lib/blob-authority.ts) and no addition',
    [Object.keys(C95.changes || {}).sort(), c95Problems],
    [['netlify/functions/lib/blob-authority.ts'], []]);
  const drift = [];
  for (const rel of seen) { if (!(rel in expected)) drift.push(`added ${rel}`); else if (hashOf(rel) !== expected[rel]) drift.push(`changed ${rel}`); }
  for (const rel of Object.keys(expected)) if (!seen.includes(rel)) drift.push(`removed ${rel}`);
  check('S8 write paths, engines, ledger formats, functions and config unchanged vs base, except the reviewed combined-integration, Release 15-A, F5 R2 and B15-29 One Login deltas (SHA-256 manifest of every protected file)',
    Object.keys(PINS.protected).length > 50 ? drift : 'manifest too small', []);
}

// ═══ N -- requests ═══════════════════════════════════════════════════════════
check('N1 rendering every surface above issued no request at all', requests.length, 0);
{
  const arvCalls = [...new Set(read('src/components/ArvCompsWorkspace.tsx').match(/ghl\.[a-zA-Z]+\.[a-zA-Z]+/g) || [])];
  check('N2 the only GHL call the ARV workspace gained is the notes read', arvCalls.filter((c) => !PINS.arvBaseGhlCalls.includes(c)), ['ghl.notes.list']);
}
check('N2 ghl.notes.list is a plain GET (no method, no body)',
  /list: \(contactId: string\) =>\n\s+request<\{ notes\?: \{ id: string; body: string; dateAdded: string \}\[\] \}>\(\n\s+`\/contacts\/\$\{contactId\}\/notes`,\n\s+\),/.test(read('src/lib/ghl.ts')), true);
check('N3 nothing added on any changed page calls create/save/persist/set', (() => {
  /* Per changed source file, the number of write-call sites must not grow
     (a call that only moved -- the Contact ARV editor -- counts the same). */
  const WRITE = /ghl\.[a-zA-Z]+\.(create|set[A-Z]\w*|save\w*|put\w*|update\w*)|persist[A-Z]\w*\(|saveRepairApproval\(|saveUnderwritingFields\(/g;
  /* The B15-22 source files, with their write-call counts at base pinned. */
  const grew = [];
  /* S8-RA's ONE reviewed write-count amendment (Bones REVISE 2026-11-20: N3 permits ONLY the intended change): Seller
     Call 26 -> 27, the repairs approval Confirm note. The fixture must carry exactly that amendment and nothing else; any
     other file, any other count, or an extra entry is reported as an unreviewed amendment and fails N3. Every other pinned
     count is unchanged. */
  const counts = { ...PINS.writeCounts };
  const amend = JSON.parse(fs.readFileSync(path.join(APP, 'scripts', 'fixtures', 'b15-22-repairs-approval-delta.json'), 'utf8')).writeCountAmendments || {};
  const ALLOWED_AMENDMENT = { 'src/pages/SellerCallWorkspace.tsx': { from: 26, to: 27 } };
  for (const [rel, a] of Object.entries(amend)) {
    const want = ALLOWED_AMENDMENT[rel];
    if (!want || !a || a.from !== want.from || a.to !== want.to || counts[rel] !== want.from) grew.push(`unreviewed amendment ${rel}`);
    else counts[rel] = a.to;
  }
  for (const rel of Object.keys(ALLOWED_AMENDMENT)) if (!(rel in amend)) grew.push(`missing reviewed amendment ${rel}`);
  for (const [rel, before] of Object.entries(counts)) {
    const now = fs.existsSync(path.join(APP, rel)) ? read(rel) : '';
    if ((now.match(WRITE) || []).length > before) grew.push(rel);
  }
  return Object.keys(PINS.writeCounts).length === 9 && grew.length === 0 ? false : grew;
})(), false);

fs.rmSync(TMP, { recursive: true, force: true });
console.log('');
console.log(`checksRun=${checks} failures=${failures} floor=${FLOOR}`);
if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
if (failures > 0) { console.error('FAILED'); process.exit(1); }
console.log('OK');
