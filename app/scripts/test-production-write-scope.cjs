/**
 * INV-98 Board #9 -- offline coverage for the Production proof write scope
 * (`netlify/functions/lib/production-write-scope.ts`), its two write
 * entry points (`ghl-write.ts`, `ghl-executed-artifact-upload.ts`), the
 * readiness pin (`contract-production-readiness.ts`), the minimal
 * contract-facts set, and the manual-send evidence correction.
 *
 * Every GHL request and every Blob call is intercepted and counted. No
 * network, no Netlify, no GHL, no Production access.
 */
const receiptShim = require('./lib/receipt-recorder-shim.cjs'); // the repaired receipt helpers' recorded fetch (test-only)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const APP = path.resolve(__dirname, '..');
const originalResolve = Module._resolveFilename;
const originalLoad = Module._load;
Module._resolveFilename = function (name, parent, ...rest) {
  if (name.startsWith('.') && parent) {
    const candidate = path.resolve(path.dirname(parent.filename), name + '.ts');
    if (fs.existsSync(candidate)) return candidate;
  }
  return originalResolve.call(this, name, parent, ...rest);
};
Module._extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);

// ---- Blob interception: every connectLambda / getStore / store call counted.
// The store is an in-memory map honouring `onlyIfNew`, so the contact lock and
// the write claim behave as they do in Netlify Blobs. `events` interleaves
// every Blob and GHL call in order.
const blob = { connections: 0, stores: 0, reads: 0, writes: 0 };
const blobData = new Map();
const blobEtags = new Map();
let blobEtagSeq = 0;
const events = [];
Module._load = function (name, ...rest) {
  if (name === '@netlify/blobs') return receiptShim.wrap({
    connectLambda: () => { blob.connections++; },
    getStore: (storeName) => {
      blob.stores++;
      const k = (key) => `${storeName}:${key}`;
      return {
        async get(key) { blob.reads++; const v = blobData.get(k(key)); return v === undefined ? null : v; },
        async getWithMetadata(key, options) { blob.reads++; if (options && options.type === 'json' && blobData.has(k(key))) return { data: blobData.get(k(key)), etag: blobEtags.get(k(key)) }; return null; },
        async getMetadata() { blob.reads++; return null; },
        async list() { blob.reads++; return { blobs: [], directories: [] }; },
        async set(key, value) { blob.writes++; events.push({ kind: 'blob.set', key }); blobData.set(k(key), value); },
        async setJSON(key, value, opts) {
          blob.writes++;
          if (opts && opts.onlyIfNew && blobData.has(k(key))) { events.push({ kind: 'blob.setJSON.exists', key }); return { modified: false }; }
          if (opts && opts.onlyIfMatch !== undefined && blobEtags.get(k(key)) !== opts.onlyIfMatch) { events.push({ kind: 'blob.setJSON.stale', key }); return { modified: false }; }
          events.push({ kind: 'blob.setJSON', key }); blobData.set(k(key), value); const etag = 'etag-' + (++blobEtagSeq); blobEtags.set(k(key), etag); return { modified: true, etag };
        },
        async delete(key) { blob.writes++; events.push({ kind: 'blob.delete', key }); blobData.delete(k(key)); },
      };
    },
  });
  return originalLoad.call(this, name, ...rest);
};

// ---- GHL interception: every outbound request counted; the default refuses.
let ghlCalls = [];
let ghlRoute = null;
global.fetch = async (url, init = {}) => {
  ghlCalls.push({ url: String(url), method: init.method || 'GET' });
  events.push({ kind: 'ghl', method: init.method || 'GET', path: new URL(String(url)).pathname, body: init.body });
  if (ghlRoute) return ghlRoute(String(url), init);
  throw new Error('offline: network disabled');
};

process.env.IAOS_ENV = 'production';
process.env.IAOS_APP_WRITE_GOOGLE_CLIENT_ID = 'offline-client';
process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN = 'https://proof.example.invalid';
process.env.IAOS_APP_WRITE_BRAD_EMAILS = 'brad@example.invalid';
process.env.IAOS_APP_WRITE_SESSION_SECRET = 'offline-fixture-only-not-a-real-secret';
process.env.GHL_PRIVATE_API_KEY = 'offline-fixture';

const G = require('../shared/ghl-config.ts');
const scopeLib = require('../netlify/functions/lib/production-write-scope.ts');
const readiness = require('../netlify/functions/lib/contract-production-readiness.ts');
const auth = require('../netlify/functions/lib/app-write-auth.ts');
const load = (n) => require(path.join(APP, 'src', 'lib', n + '.ts'));

const TEST = G.getConfig('test');
const PRODUCTION = G.getConfig('production'); // the live module object the handlers read
const INV104 = require('./lib/inv104-readiness-fixture.cjs');
const PRODUCTION_ORIGINAL = JSON.parse(JSON.stringify(PRODUCTION));
// B14-13 negotiation class: the value committed for Production.
const NEGOTIATION_COMMITTED = G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED;
const PIN_CONTACT = 'offline-proof-contact';
const PIN_OPP = 'offline-proof-opportunity';
const OTHER_CONTACT = 'offline-real-contact';
const OTHER_OPP = 'offline-real-opportunity';
const FAKE_STAGE = 'offline-under-contract-stage';
// The synthetic fixture committed in PRODUCTION.productionProofScope (verified by read-only GET 2026-09-25).
const COMMITTED_FIXTURE_CONTACT = 'T3t5AZ3Z5lak0BmZawvP';
const COMMITTED_FIXTURE_OPP = '44hLQ4PD4a4HBVLPr4nl';

/** Production config variants. Each is a deep copy; `apply` also mutates the live object for handler checks. */
// `default` is the COMMITTED Production config exactly as it deploys (real
// Under Contract stage, real synthetic-fixture pins, and -- since the INV-98
// Board #9 enable commit -- BOTH flags ON). Every other state sets stage,
// pins and flags EXPLICITLY -- none inherits the committed values -- so each
// simulates exactly one condition. `disabled` is both flags OFF.
const STATES = {
  default: () => ({}),
  disabled: () => ({ productionProofScope: { enabled: G.PRODUCTION_PROOF_SCOPE_NOT_ENABLED, contactId: PIN_CONTACT, opportunityId: PIN_OPP }, contractProductionEnabled: G.CONTRACT_PRODUCTION_NOT_ENABLED, stages: { underContract: FAKE_STAGE } }),
  enabled_unpinned: () => ({ productionProofScope: { enabled: G.PRODUCTION_PROOF_SCOPE_ENABLED, contactId: G.PRODUCTION_PROOF_CONTACT_NOT_PINNED, opportunityId: G.PRODUCTION_PROOF_OPPORTUNITY_NOT_PINNED }, contractProductionEnabled: G.CONTRACT_PRODUCTION_ENABLED, stages: { underContract: FAKE_STAGE } }),
  pinned_not_enabled: () => ({ productionProofScope: { enabled: G.PRODUCTION_PROOF_SCOPE_NOT_ENABLED, contactId: PIN_CONTACT, opportunityId: PIN_OPP }, contractProductionEnabled: G.CONTRACT_PRODUCTION_ENABLED, stages: { underContract: FAKE_STAGE } }),
  pinned_contracts_disabled: () => ({ productionProofScope: { enabled: G.PRODUCTION_PROOF_SCOPE_ENABLED, contactId: PIN_CONTACT, opportunityId: PIN_OPP }, contractProductionEnabled: G.CONTRACT_PRODUCTION_NOT_ENABLED, stages: { underContract: FAKE_STAGE } }),
  pinned_stage_unprovisioned: () => ({ productionProofScope: { enabled: G.PRODUCTION_PROOF_SCOPE_ENABLED, contactId: PIN_CONTACT, opportunityId: PIN_OPP }, contractProductionEnabled: G.CONTRACT_PRODUCTION_ENABLED, stages: { underContract: G.UNDER_CONTRACT_STAGE_NOT_PROVISIONED } }),
  ready: () => ({ productionProofScope: { enabled: G.PRODUCTION_PROOF_SCOPE_ENABLED, contactId: PIN_CONTACT, opportunityId: PIN_OPP }, contractProductionEnabled: G.CONTRACT_PRODUCTION_ENABLED, stages: { underContract: FAKE_STAGE } }),
};
function variant(state) {
  const c = JSON.parse(JSON.stringify(PRODUCTION_ORIGINAL));
  const o = STATES[state]();
  if (o.productionProofScope) c.productionProofScope = o.productionProofScope;
  if (o.contractProductionEnabled) c.contractProductionEnabled = o.contractProductionEnabled;
  if (o.stages) Object.assign(c.stages, o.stages);
  // B14-12: the Board #9 matrix tests Board #9 alone, so the call-log class is
  // OFF in every variant unless a check switches it on itself.
  if (state !== 'default') c.productionCallLog = G.PRODUCTION_CALL_LOG_DISABLED;   // 'default' = the committed config, unchanged
  // B14-13: likewise the Seller Call autosave class.
  if (state !== 'default') c.productionSellerCallAutosave = G.PRODUCTION_SELLER_CALL_AUTOSAVE_DISABLED;
  // B14-13: likewise the Seller Call negotiation class.
  if (state !== 'default') c.productionSellerCallNegotiation = G.PRODUCTION_SELLER_CALL_NEGOTIATION_DISABLED;
  return c;
}
function applyLive(state) {
  const c = variant(state);
  PRODUCTION.productionProofScope = c.productionProofScope;
  PRODUCTION.contractProductionEnabled = c.contractProductionEnabled;
  PRODUCTION.stages.underContract = c.stages.underContract;
  PRODUCTION.productionCallLog = c.productionCallLog;
  PRODUCTION.productionSellerCallNegotiation = c.productionSellerCallNegotiation;
}
const EXPECTED_PRE = {
  disabled: 'PRODUCTION_WRITES_DISABLED',
  enabled_unpinned: 'PRODUCTION_PROOF_NOT_PINNED',
  pinned_not_enabled: 'PRODUCTION_WRITES_DISABLED',
  pinned_contracts_disabled: 'PRODUCTION_CONTRACTS_NOT_READY',
  pinned_stage_unprovisioned: 'PRODUCTION_CONTRACTS_NOT_READY',
};

let checks = 0, failures = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { checks++; console.log('PASS ' + name); },
    (err) => { checks++; failures++; console.log('FAIL ' + name + ' -- ' + (err && err.stack || err)); },
  );
}

// ---- Fixture notes (pinned opportunity unless stated).
const fixture = require('./write-contract-fixture.cjs').contractFixture(load, PIN_OPP);
const factsCarriers = load('seller-contract-facts-carriers');
const noteBody = (n) => n.body;
const REPRESENTATION_BODY = fixture.notes.map(noteBody).find((b) => factsCarriers.parseRepresentationFactsNote(b));
const MINIMAL_NOTES = fixture.notes.filter((n) => !factsCarriers.parseRepresentationFactsNote(n.body));
const AUTH_BODY = load('contract-authorization-carriers').formatBradContractAuthorizationNote(fixture.authorization);
const REQUIRED_SIGNERS = [{ role: 'Seller', displayName: 'Jane Seller' }, { role: 'Buyer', displayName: 'Brad Thompson' }];
function manualSend(opportunityId, extra) {
  const built = load('contract-manual-send-model').buildManualContractSendRecordArgs(Object.assign({
    opportunityId, agreementAt: fixture.version.agreementAt, version: fixture.version, requestAt: '2026-09-24T12:00:00.000Z', expirationAt: null,
    providerDocumentId: 'offline-document', providerDocumentReference: null, providerDocumentRevision: 1, recipients: REQUIRED_SIGNERS,
    authorizedRecord: Object.assign({}, fixture.authorization, { opportunityId }), readbackLocationId: 'offline-location', operator: 'brad', recordedAt: '2026-09-24T12:00:00.000Z',
  }, extra || {}));
  if (!built.ok) throw new Error('manual send fixture: ' + JSON.stringify(built.reasons));
  return built.value;
}
const sendCarriers = load('contract-send-carriers');
const MANUAL_SEND_BODY = sendCarriers.formatContractSendNote(manualSend(PIN_OPP));
const AUTOMATED_SEND_BODY = sendCarriers.formatContractSendNote(Object.assign({}, manualSend(PIN_OPP), { templateSource: 'ghl_documents_contracts', requestedTemplateId: 'offline-template' }));
const outcome = load('seller-call-outcome');
const SNAPSHOT = { sellerPosition: 190000, currentOffer: 190000, targetAcquisitionPrice: 180000, maxSupportedOffer: 200000, expectedSpread: 10000, arv: 300000, repairs: 25000, readinessStatus: 'OFFER_READY' };
const PASS_OUTCOME_BODY = outcome.formatOutcomeNote({ opportunityId: PIN_OPP, at: '2026-09-12T00:00:00.000Z', operator: 'brad', kind: 'pass', reason: 'Seller declined', followUpAt: null, snapshot: SNAPSHOT });

// ---- Valid args for every named ghl-write operation.
const VALID_ARGS = {
  'contact.lastCallAttempt': { value: '2026-09-24T12:00:00.000Z' },
  'contact.callback': { value: null },
  'contact.propertyNotes': { value: 'note' },
  'contact.arv': { value: 250000 },
  'contact.disposition': { value: 'No Answer' },
  'contact.routing': { value: 'Stay in Cold Outreach' },
  'contact.dispositionAt': { value: '2026-09-24T12:00:00.000Z' },
  'contact.callLogResult': { value: 'Spoke with Seller' },
  'contact.explicitCallback': { value: '2026-10-09T19:30:00.000Z' },
  'contact.occupancy': { value: 'Vacant' },
  'note.create': { body: MINIMAL_NOTES[0].body },
  'task.complete': { taskId: 'offline-task' },
  'opportunity.askingPrice': { value: 200000 },
  'opportunity.arv': { value: 485000 },
  'opportunity.repairs': { value: 52000 },
  'opportunity.currentOffer': { value: 190000 },
  'opportunity.assignmentMode': { value: 'Manual' },
  'opportunity.underContractStage': { agreementAt: fixture.version.agreementAt, version: fixture.version },
  'opportunity.underwriting': { endBuyerMaxPrice: 250000, sellerMAO: 190000, assignmentMode: 'Manual' },
  // B15-04 property answers: Test-only controlled evaluation, classified refused in Production.
  'opportunity.sellerReason': { value: 'synthetic' },
  'opportunity.propertyAddress': { street: '1 Synthetic Way', unit: '', city: 'Nowhere', state: 'TX', zip: '00000' },
};
const ALLOWED_OPERATIONS = ['contact.lastCallAttempt', 'note.create', 'opportunity.arv', 'opportunity.currentOffer', 'opportunity.repairs', 'opportunity.underContractStage'];
const pinnedTarget = (op) => (op.startsWith('opportunity.') ? PIN_OPP : PIN_CONTACT);
const otherTarget = (op) => (op.startsWith('opportunity.') ? OTHER_OPP : OTHER_CONTACT);

(async () => {
  // ===== 1. Exhaustiveness: nothing can be silently permitted or unclassified.
  await check('every planWrite case is classified, and no stale entry exists', () => {
    const src = fs.readFileSync(path.join(APP, 'netlify/functions/lib/write-contracts.ts'), 'utf8');
    const cases = [...src.matchAll(/case "([a-z]+\.[A-Za-z]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(Object.keys(scopeLib.PRODUCTION_OPERATION_SCOPE).sort(), cases);
    assert.deepEqual(Object.keys(VALID_ARGS).sort(), cases);
  });
  await check('exactly six operations are permitted, each pinned', () => {
    const permitted = Object.entries(scopeLib.PRODUCTION_OPERATION_SCOPE).filter(([, v]) => v !== 'refused').map(([k, v]) => k + ':' + v).sort();
    assert.deepEqual(permitted, [
      'contact.lastCallAttempt:pinned_contact', 'note.create:pinned_contact_note',
      'opportunity.arv:pinned_opportunity_value', 'opportunity.currentOffer:pinned_opportunity',
      'opportunity.repairs:pinned_opportunity_value', 'opportunity.underContractStage:pinned_opportunity',
    ]);
    assert.deepEqual({ ...scopeLib.PRODUCTION_PINNED_VALUES }, { 'opportunity.arv': 485000, 'opportunity.repairs': 52000 });
    assert.deepEqual([...scopeLib.PRODUCTION_PAIRED_OPERATIONS].sort(), ['contact.lastCallAttempt', 'opportunity.arv', 'opportunity.repairs']);
  });
  await check('every write-note-guard parser is classified, and no stale entry exists', () => {
    const src = fs.readFileSync(path.join(APP, 'netlify/functions/lib/write-note-guard.ts'), 'utf8');
    const list = src.match(/const parsers:[^\n]*?=\s*\[(parse[^\]]*)\]/)[1];
    const names = list.split(',').map((s) => s.trim()).filter(Boolean).sort();
    assert.deepEqual(scopeLib.PRODUCTION_NOTE_SCOPE.map((e) => e.parse.name).sort(), names);
    for (const e of scopeLib.PRODUCTION_NOTE_SCOPE) assert.equal(typeof e.parse, 'function', e.parse.name);
  });
  await check('exactly 23 note parsers are permitted (20 contract-path + readiness OVERRIDE + ARV OVERRIDE + disposition handoff)', () => {
    const allowed = scopeLib.PRODUCTION_NOTE_SCOPE.filter((e) => e.allow !== null).map((e) => e.parse.name).sort();
    assert.deepEqual(allowed, [
      'parseAddendaApplicabilityFactsNote', 'parseArvApprovalNote', 'parseAttorneyManualFieldDispositionNote', 'parseBradContractAuthorizationNote', 'parseBuyerBusinessConfigFactsNote',
      'parseClosingPossessionFactsNote', 'parseContractSendNote', 'parseDispositionHandoffNote', 'parseEarnestMoneyOptionFactsNote', 'parseExecutedTermsAttestationNote',
      'parseLeaseDisclosureFactsNote', 'parseOutcomeNote', 'parsePartySignerFactsNote', 'parsePropertyConditionFactsNote',
      'parsePropertyLegalDescriptionFactsNote', 'parseReadinessHumanActionNote', 'parseSellerEquitableInterestDisclosureNote', 'parseSellerNoticeConfirmationFactsNote', 'parseSellerSigningModelNote',
      'parseSettlementExpenseFactsNote', 'parseSignerMappingAttestationNote', 'parseTitleSurveyFactsNote', 'parseUnderContractNote',
    ]);
  });
  await check('still refused: approved readiness decisions, invalidations, the Contract Ready checklist and every Board #8 evidence note', () => {
    const refused = scopeLib.PRODUCTION_NOTE_SCOPE.filter((e) => e.allow === null).map((e) => e.parse.name);
    for (const name of ['parseReadinessDecisionInvalidationNote', 'parseContractReadyChecklistNote', 'parsePropertyIdentityConfirmationNote', 'parseTransactionAssumptionsNote', 'parseSellerPricePositionNote', 'parseNegotiationOverrideNote', 'parseContractLifecycleNote']) assert.ok(refused.includes(name), name);
  });
  await check('B14-13 autosave: the Seller Position ledger is classified and refused by the Board #9 rules (its own class decides it)', () => {
    const entry = scopeLib.PRODUCTION_NOTE_SCOPE.find((e) => e.parse.name === 'parseSellerPositionNote');
    assert.ok(entry, 'parseSellerPositionNote is classified'); assert.equal(entry.allow, null);
  });

  // ===== 2. Pure per-operation matrix.
  for (const op of Object.keys(VALID_ARGS)) {
    await check(`matrix ${op}: Test is always ok (unchanged)`, () => {
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(TEST, { operation: op, targetId: otherTarget(op), args: VALID_ARGS[op] }), { ok: true });
    });
    for (const [state, code] of Object.entries(EXPECTED_PRE)) {
      await check(`matrix ${op}: Production ${state} -> ${code}`, () => {
        assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(variant(state), { operation: op, targetId: pinnedTarget(op), args: VALID_ARGS[op] }), { ok: false, code });
      });
    }
    const allowed = ALLOWED_OPERATIONS.includes(op);
    await check(`matrix ${op}: Production ready, pinned target -> ${allowed ? 'ok' : 'OPERATION_NOT_PERMITTED'}`, () => {
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(variant('ready'), { operation: op, targetId: pinnedTarget(op), args: VALID_ARGS[op] }), allowed ? { ok: true } : { ok: false, code: 'OPERATION_NOT_PERMITTED' });
    });
    await check(`matrix ${op}: Production ready, unpinned target -> ${allowed ? 'TARGET_NOT_PINNED' : 'OPERATION_NOT_PERMITTED'}`, () => {
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(variant('ready'), { operation: op, targetId: otherTarget(op), args: VALID_ARGS[op] }), { ok: false, code: allowed ? 'TARGET_NOT_PINNED' : 'OPERATION_NOT_PERMITTED' });
    });
  }
  await check('unknown operation name is refused in Production', () => {
    assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(variant('ready'), { operation: 'contact.do_not_mail', targetId: PIN_CONTACT, args: { value: true } }), { ok: false, code: 'OPERATION_NOT_PERMITTED' });
  });
  await check('pin placeholders and malformed pins are refused', () => {
    for (const [contactId, opportunityId] of [[G.PRODUCTION_PROOF_CONTACT_NOT_PINNED, PIN_OPP], [PIN_CONTACT, G.PRODUCTION_PROOF_OPPORTUNITY_NOT_PINNED], ['', PIN_OPP], [PIN_CONTACT, 'has/slash'], [PIN_CONTACT, 'x'.repeat(65)]]) {
      const c = variant('ready'); c.productionProofScope = { enabled: G.PRODUCTION_PROOF_SCOPE_ENABLED, contactId, opportunityId };
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(c, { operation: 'opportunity.currentOffer', targetId: opportunityId, args: VALID_ARGS['opportunity.currentOffer'] }), { ok: false, code: 'PRODUCTION_PROOF_NOT_PINNED' });
    }
  });

  // ===== 3. Note classification with REAL bodies (ready, pinned contact).
  const ready = variant('ready');
  const noteDecision = (body, target = PIN_CONTACT) => scopeLib.evaluateProductionGhlWriteScope(ready, { operation: 'note.create', targetId: target, args: { body } });
  for (const n of MINIMAL_NOTES) {
    const label = n.body.split(/\r?\n/)[0].slice(0, 48);
    await check('real note permitted on the pinned opportunity: ' + label, () => assert.deepEqual(noteDecision(n.body), { ok: true }));
  }
  await check('real notes: authorization and manual send permitted', () => {
    assert.deepEqual(noteDecision(AUTH_BODY), { ok: true });
    assert.deepEqual(noteDecision(MANUAL_SEND_BODY), { ok: true });
  });
  // B14-13 autosave (2026-10-10): Seller Position and Transaction assumptions v2 (partial and complete), real bodies
  // on the pinned pair -- all refused in Production, as Transaction assumptions v1 already was.
  const SP = load('seller-call-seller-position-note');
  const TA = load('seller-call-readiness-carriers');
  const AT = '2026-10-10T15:00:00.000Z';
  const AUTOSAVE_BODIES = {
    'Seller Position value': SP.formatSellerPositionNote({ opportunityId: PIN_OPP, at: AT, operator: null, kind: 'value', value: 245000 }),
    'Seller Position cleared': SP.formatSellerPositionNote({ opportunityId: PIN_OPP, at: AT, operator: null, kind: 'cleared' }),
    'Transaction assumptions v2 partial': TA.formatTransactionAssumptionsNoteV2({ opportunityId: PIN_OPP, at: AT, operator: null,
      transactionStructure: { kind: 'value', value: 'Cash' }, closingPossession: { kind: 'unanswered' }, titleComplications: { kind: 'unanswered' } }),
    'Transaction assumptions v2 complete': TA.formatTransactionAssumptionsNoteV2({ opportunityId: PIN_OPP, at: AT, operator: null,
      transactionStructure: { kind: 'value', value: 'Cash' }, closingPossession: { kind: 'none' }, titleComplications: { kind: 'none' } }),
  };
  for (const [label, body] of Object.entries(AUTOSAVE_BODIES)) {
    await check(`B14-13 autosave class OFF: real ${label} note on the pinned pair -> NOTE_NOT_PERMITTED`, () => {
      assert.ok(SP.parseSellerPositionNote(body) || TA.parseTransactionAssumptionsNote(body), 'the body is a real, parseable ledger note');
      assert.deepEqual(noteDecision(body), { ok: false, code: 'NOTE_NOT_PERMITTED' });
    });
  }
  await check('real notes naming another opportunity -> TARGET_NOT_PINNED', () => {
    const other = require('./write-contract-fixture.cjs').contractFixture(load, OTHER_OPP);
    for (const n of other.notes.filter((x) => !factsCarriers.parseRepresentationFactsNote(x.body))) assert.deepEqual(noteDecision(n.body), { ok: false, code: 'TARGET_NOT_PINNED' });
    assert.deepEqual(noteDecision(sendCarriers.formatContractSendNote(manualSend(OTHER_OPP))), { ok: false, code: 'TARGET_NOT_PINNED' });
  });
  await check('real note on the pinned opportunity but another contact target -> TARGET_NOT_PINNED', () => {
    assert.deepEqual(noteDecision(MINIMAL_NOTES[0].body, OTHER_CONTACT), { ok: false, code: 'TARGET_NOT_PINNED' });
  });
  await check('refused real notes: representation, pass outcome, automated send, plain text, malformed ledger header', () => {
    for (const body of [REPRESENTATION_BODY, PASS_OUTCOME_BODY, AUTOMATED_SEND_BODY, 'Called seller, left voicemail.', 'IAOS UNDER CONTRACT — malformed']) {
      assert.deepEqual(noteDecision(body), { ok: false, code: 'NOTE_NOT_PERMITTED' }, body.slice(0, 40));
    }
  });
  await check('note.create with a non-string body is refused', () => {
    assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(ready, { operation: 'note.create', targetId: PIN_CONTACT, args: { body: 42 } }), { ok: false, code: 'NOTE_NOT_PERMITTED' });
  });

  // ===== 4. Every classification entry, via a marker parser swapped in turn.
  for (const entry of scopeLib.PRODUCTION_NOTE_SCOPE) {
    const original = entry.parse;
    const entryName = original.name;
    const markerKind = entryName === 'parseReadinessHumanActionNote' ? 'overridden' : 'accept';
    const markerRecord = (opp, over) => Object.assign({ opportunityId: opp, contactId: PIN_CONTACT, kind: markerKind, status: 'accepted', templateSource: 'manual_ghl_upload', slot: 'special_provisions', decision: 'OVERRIDE', approvedArv: 485000 }, over || {});
    const withMarker = async (record, fn) => {
      entry.parse = (body) => (body === 'MARKER-BODY' ? record : original(body));
      try { await fn(); } finally { entry.parse = original; }
    };
    await check(`marker ${entryName}: ${entry.allow ? 'permitted' : 'refused'} on the pinned opportunity`, () => withMarker(markerRecord(PIN_OPP), () => {
      assert.deepEqual(noteDecision('MARKER-BODY'), entry.allow ? { ok: true } : { ok: false, code: 'NOTE_NOT_PERMITTED' });
    }));
    if (entry.allow) {
      await check(`marker ${entryName}: another opportunity -> TARGET_NOT_PINNED`, () => withMarker(markerRecord(OTHER_OPP), () => {
        assert.deepEqual(noteDecision('MARKER-BODY'), { ok: false, code: 'TARGET_NOT_PINNED' });
      }));
    }
  }
  const predicateCases = [
    ['parseOutcomeNote', { kind: 'pass' }], ['parseOutcomeNote', { kind: 'follow_up' }],
    ['parseContractSendNote', { status: 'in_progress' }], ['parseContractSendNote', { templateSource: 'ghl_documents_contracts' }],
    ['parseAttorneyManualFieldDispositionNote', { slot: 'another_slot' }],
    ['parseReadinessHumanActionNote', { kind: 'approved' }],
    ['parseArvApprovalNote', { decision: 'APPROVED' }],
    ['parseArvApprovalNote', { approvedArv: 485000.01 }],
    ['parseArvApprovalNote', { approvedArv: 485001 }],
    ['parseArvApprovalNote', { approvedArv: '485000' }],
  ];
  for (const [name, over] of predicateCases) {
    await check(`predicate ${name} ${JSON.stringify(over)} -> NOTE_NOT_PERMITTED`, async () => {
      const entry = scopeLib.PRODUCTION_NOTE_SCOPE.find((e) => e.parse.name === name);
      const original = entry.parse;
      const base = { opportunityId: PIN_OPP, kind: name === 'parseReadinessHumanActionNote' ? 'overridden' : 'accept', status: 'accepted', templateSource: 'manual_ghl_upload', slot: 'special_provisions', decision: 'OVERRIDE', approvedArv: 485000 };
      entry.parse = (body) => (body === 'MARKER-BODY' ? Object.assign(base, over) : original(body));
      try { assert.deepEqual(noteDecision('MARKER-BODY'), { ok: false, code: 'NOTE_NOT_PERMITTED' }); } finally { entry.parse = original; }
    });
  }
  await check('disposition handoff naming the pinned opportunity but ANOTHER contact -> TARGET_NOT_PINNED', async () => {
    const entry = scopeLib.PRODUCTION_NOTE_SCOPE.find((e) => e.parse.name === 'parseDispositionHandoffNote');
    const original = entry.parse;
    entry.parse = (body) => (body === 'MARKER-BODY' ? { opportunityId: PIN_OPP, contactId: OTHER_CONTACT } : original(body));
    try { assert.deepEqual(noteDecision('MARKER-BODY'), { ok: false, code: 'TARGET_NOT_PINNED' }); } finally { entry.parse = original; }
  });
  await check('a body recognized by two parsers (one refused) is refused', async () => {
    const allowedEntry = scopeLib.PRODUCTION_NOTE_SCOPE.find((e) => e.parse.name === 'parseUnderContractNote');
    const refusedEntry = scopeLib.PRODUCTION_NOTE_SCOPE.find((e) => e.parse.name === 'parseContractLifecycleNote');
    const [a, r] = [allowedEntry.parse, refusedEntry.parse];
    allowedEntry.parse = (b) => (b === 'MARKER-BODY' ? { opportunityId: PIN_OPP } : a(b));
    refusedEntry.parse = (b) => (b === 'MARKER-BODY' ? { opportunityId: PIN_OPP } : r(b));
    try { assert.deepEqual(noteDecision('MARKER-BODY'), { ok: false, code: 'NOTE_NOT_PERMITTED' }); } finally { allowedEntry.parse = a; refusedEntry.parse = r; }
  });

  // ===== 5. Handlers fail closed BEFORE any Blob access or GHL call.
  const writeHandler = require('../netlify/functions/ghl-write.ts').handler;
  // Board 15 / PR #126 stacked server PR: the page reserves a durable Current
  // Offer barrier (current-offer-barrier.ts) before sending a Current Offer.
  const barrierHandler = require('../netlify/functions/current-offer-barrier.ts').handler;
  /* PR #126 stacked server PR: a negotiation-outcome note is sent only under a
     reservation of its own kind -- as the Seller Call page does: reconcile,
     reserve, send the note with its reserved id, reconcile (withdrawing the
     steps this harness does not send). */
  let pageNoteSeq = 0;
  const barrierCall = async (world, payload) => {
    ghlRoute = world.route;
    try { return await barrierHandler({ httpMethod: 'POST', headers: { origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify(payload) }); }
    finally { ghlRoute = null; }
  };
  const sendOutcomeNote = async (world, body, tag) => {
    const kind = require('../src/lib/seller-call-outcome.ts').parseOutcomeNote(body).kind;
    const opportunityId = require('../src/lib/seller-call-outcome.ts').parseOutcomeNote(body).opportunityId;
    await barrierCall(world, { action: 'reconcile', opportunityId });
    const steps = { accept: ['offer', 'note', 'touch'], pass: ['note', 'touch'], follow_up: ['callback', 'callback_note', 'touch', 'note'] }[kind].map((step) => ({ step, requestId: `${tag}-${step}` }));
    const reserved = await barrierCall(world, { action: 'begin', opportunityId, purpose: kind, steps });
    if (reserved.statusCode !== 200) throw new Error('outcome reservation refused: ' + reserved.body);
    const r = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body }, `${tag}-note`));
    await barrierCall(world, { action: 'reconcile', opportunityId });
    return r;
  };
  const uploadHandler = require('../netlify/functions/ghl-executed-artifact-upload.ts').handler;
  let seq = 0;
  const writeEvent = (operation, targetId, args) => ({ httpMethod: 'POST', headers: { origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ operation, targetId, args, requestId: `scope-${++seq}` }) });
  const uploadEvent = (phase, opportunityId) => ({ httpMethod: 'POST', headers: { origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ phase, opportunityId, agreementAt: fixture.version.agreementAt, version: fixture.version, uploadId: 'u1', chunkIndex: 0, chunkCount: 1, totalByteCount: 4, originalFileName: 'x.pdf', expectedFullSha256: 'a'.repeat(64), chunkBase64: 'AAAA' }) });
  const snapshot = () => ({ ...blob, ghl: ghlCalls.length });
  // B15-04: both property-answer operations carry PROPERTY_ANSWER_FIELD_NOT_PROVISIONED in Production,
  // so planWrite refuses them even before the scope layer (400, still zero Blob/GHL). The scope table
  // also classifies them "refused" (checked above).
  const PLAN_REFUSED_IN_PRODUCTION = new Set(['opportunity.sellerReason', 'opportunity.propertyAddress']);
  async function assertPlanRefusedClean(label, run) {
    await check(label, async () => {
      const before = snapshot();
      const res = await run();
      assert.equal(res.statusCode, 400, res.body);
      assert.equal(JSON.parse(res.body).error, 'Invalid named write request');
      assert.deepEqual(snapshot(), before, 'no Blob access and no GHL call on refusal');
    });
  }
  async function assertRefusedClean(label, run, code) {
    await check(label, async () => {
      const before = snapshot();
      const res = await run();
      assert.equal(res.statusCode, 403, res.body);
      const body = JSON.parse(res.body);
      assert.equal(body.by, 'iaos-production-write-scope');
      if (code) assert.equal(body.code, code);
      assert.deepEqual(snapshot(), before, 'no Blob access and no GHL call on refusal');
    });
  }
  for (const state of Object.keys(EXPECTED_PRE)) {
    applyLive(state);
    for (const op of Object.keys(VALID_ARGS)) {
      if (PLAN_REFUSED_IN_PRODUCTION.has(op)) { await assertPlanRefusedClean(`handler ghl-write ${op}: Production ${state} refused at planning (sentinel), zero Blob/GHL`, () => writeHandler(writeEvent(op, pinnedTarget(op), VALID_ARGS[op]))); continue; }
      await assertRefusedClean(`handler ghl-write ${op}: Production ${state} refused, zero Blob/GHL`, () => writeHandler(writeEvent(op, pinnedTarget(op), VALID_ARGS[op])), EXPECTED_PRE[state]);
    }
    for (const phase of ['chunk', 'finalize']) {
      await assertRefusedClean(`handler upload ${phase}: Production ${state} refused, zero Blob/GHL`, () => uploadHandler(uploadEvent(phase, PIN_OPP)), EXPECTED_PRE[state]);
    }
  }
  applyLive('ready');
  for (const op of Object.keys(VALID_ARGS)) {
    const allowed = ALLOWED_OPERATIONS.includes(op);
    if (PLAN_REFUSED_IN_PRODUCTION.has(op)) { await assertPlanRefusedClean(`handler ghl-write ${op}: ready, refused at planning (sentinel), zero Blob/GHL`, () => writeHandler(writeEvent(op, pinnedTarget(op), VALID_ARGS[op]))); continue; }
    if (!allowed) await assertRefusedClean(`handler ghl-write ${op}: ready but not permitted, zero Blob/GHL`, () => writeHandler(writeEvent(op, pinnedTarget(op), VALID_ARGS[op])), 'OPERATION_NOT_PERMITTED');
    else await assertRefusedClean(`handler ghl-write ${op}: ready, unpinned target refused, zero Blob/GHL`, () => writeHandler(writeEvent(op, otherTarget(op), VALID_ARGS[op])), 'TARGET_NOT_PINNED');
  }
  await assertRefusedClean('handler ghl-write note.create: ready, refused note kind (representation), zero Blob/GHL', () => writeHandler(writeEvent('note.create', PIN_CONTACT, { body: REPRESENTATION_BODY })), 'NOTE_NOT_PERMITTED');
  await assertRefusedClean('handler ghl-write note.create: ready, plain note, zero Blob/GHL', () => writeHandler(writeEvent('note.create', PIN_CONTACT, { body: 'plain note' })), 'NOTE_NOT_PERMITTED');
  await assertRefusedClean('handler upload chunk: ready, unpinned opportunity, zero Blob/GHL', () => uploadHandler(uploadEvent('chunk', OTHER_OPP)), 'TARGET_NOT_PINNED');
  for (const op of ALLOWED_OPERATIONS) {
    await check(`handler ghl-write ${op}: ready + pinned passes the scope gate (reaches Blob/GHL)`, async () => {
      const before = snapshot();
      const args = op === 'note.create' ? { body: MINIMAL_NOTES[0].body } : VALID_ARGS[op];
      const res = await writeHandler(writeEvent(op, pinnedTarget(op), args));
      const body = JSON.parse(res.body);
      assert.notEqual(body.by, 'iaos-production-write-scope');
      assert.ok(blob.connections > before.connections, 'connectLambda reached after the gate');
    });
  }
  // The boundary's own read-only identity reads: GET opportunity, then GET its contact.
  const ownedBy = (contactId) => (url) => {
    const p = new URL(url).pathname;
    if (p === `/opportunities/${PIN_OPP}`) return new Response(JSON.stringify({ opportunity: { id: PIN_OPP, contactId, locationId: PRODUCTION.locationId, customFields: [] } }), { status: 200 });
    if (p === `/contacts/${contactId}`) return new Response(JSON.stringify({ contact: { id: contactId, locationId: PRODUCTION.locationId, customFields: [] } }), { status: 200 });
    throw new Error('unexpected mocked request ' + p);
  };
  await check('handler upload chunk: ready + pinned opportunity owned by ANOTHER contact refused before any Blob read/write', async () => {
    ghlRoute = ownedBy(OTHER_CONTACT);
    try {
      const before = snapshot();
      const res = await uploadHandler(uploadEvent('chunk', PIN_OPP));
      assert.equal(res.statusCode, 403, res.body);
      assert.equal(JSON.parse(res.body).code, 'TARGET_NOT_PINNED');
      assert.equal(blob.reads, before.reads); assert.equal(blob.writes, before.writes);
      const made = ghlCalls.slice(before.ghl);
      assert.equal(made.length, 2, 'only the two read-only identity GETs');
      assert.ok(made.every((c) => c.method === 'GET'));
    } finally { ghlRoute = null; }
  });
  await check('handler upload chunk: ready + pinned opportunity owned by the pinned contact passes the scope gate', async () => {
    ghlRoute = ownedBy(PIN_CONTACT);
    try {
      const res = await uploadHandler(uploadEvent('chunk', PIN_OPP));
      assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope');
    } finally { ghlRoute = null; }
  });
  // ===== 5c. Walkthrough allowances: strict values, real note bodies, paired ownership.
  const valueDecision = (op, targetId, value) => scopeLib.evaluateProductionGhlWriteScope(ready, { operation: op, targetId, args: { value } });
  for (const [op, pinned] of [['opportunity.arv', 485000], ['opportunity.repairs', 52000]]) {
    await check(`${op}: pinned opportunity with exactly ${pinned} -> ok`, () => assert.deepEqual(valueDecision(op, PIN_OPP, pinned), { ok: true }));
    await check(`${op}: any other value is refused (near, string, null, the other field's value)`, () => {
      for (const v of [pinned + 0.01, pinned - 1, pinned + 1, String(pinned), null, undefined, op === 'opportunity.arv' ? 52000 : 485000]) {
        assert.deepEqual(valueDecision(op, PIN_OPP, v), { ok: false, code: 'OPERATION_NOT_PERMITTED' }, JSON.stringify(v));
      }
    });
    await check(`${op}: another opportunity -> TARGET_NOT_PINNED`, () => assert.deepEqual(valueDecision(op, OTHER_OPP, pinned), { ok: false, code: 'TARGET_NOT_PINNED' }));
  }

  // Real readiness decision and ARV approval note bodies.
  const readinessCarriers = load('seller-call-readiness-carriers');
  const DEAL_INPUTS = { sellingCostPct: null, closingCost: null, monthlyCarry: null, holdMonths: null, buyerProfitPct: null, standardMinimum: null, profitSharePct: null, assignmentMode: 'unresolved', assignmentAmount: null, financingKind: 'unresolved', financingLtv: null, financingRate: null, financingPoints: null };
  const BLANK_SNAPSHOT = {
    propertyIdentity: { confirmed: false, address: null }, repairsCondition: { amount: null, approved: false }, arv: { amount: null, evidenceState: null },
    dealEconomics: { status: 'unavailable', maxSupportedOffer: null, targetStatus: null, targetValue: null, inputs: DEAL_INPUTS },
    transactionAssumptions: null, sellerPricePosition: null,
  };
  /* INV-104: the server now checks a readiness decision against the deal's live evidence. The body's snapshot is the
     LIVE snapshot of a deal with no custom fields and no evidence notes (what these worlds hold), computed by the real
     shared derivation -- so it is current in those worlds. BLANK_SNAPSHOT stays as the round-trip shape check. */
  const readinessNote = (kind, opportunityId) => INV104.liveDecisionNote({ config: PRODUCTION, opportunity: { id: opportunityId, customFields: [] }, contact: { customFields: [] }, notes: [],
    kind, reason: kind === 'overridden' ? 'INV-98 pinned synthetic walkthrough' : null, at: '2026-09-29T12:00:00.000Z' });
  void BLANK_SNAPSHOT;
  const OVERRIDE_BODY = readinessNote('overridden', PIN_OPP);
  await check('real readiness note: the fixture snapshot round-trips (the body is a genuine ledger entry)', () => {
    const parsed = readinessCarriers.parseReadinessHumanActionNote(OVERRIDE_BODY);
    assert.ok(parsed, 'parses'); assert.equal(parsed.kind, 'overridden'); assert.equal(parsed.opportunityId, PIN_OPP);
  });
  await check('real readiness note: OVERRIDDEN on the pinned opportunity -> ok', () => assert.deepEqual(noteDecision(OVERRIDE_BODY), { ok: true }));
  await check('real readiness note: OVERRIDDEN naming another opportunity -> TARGET_NOT_PINNED', () => assert.deepEqual(noteDecision(readinessNote('overridden', OTHER_OPP)), { ok: false, code: 'TARGET_NOT_PINNED' }));
  await check('real readiness note: OVERRIDDEN written to another contact -> TARGET_NOT_PINNED', () => assert.deepEqual(noteDecision(OVERRIDE_BODY, OTHER_CONTACT), { ok: false, code: 'TARGET_NOT_PINNED' }));
  await check('real readiness note: APPROVED -> NOTE_NOT_PERMITTED', () => assert.deepEqual(noteDecision(readinessNote('approved', PIN_OPP)), { ok: false, code: 'NOTE_NOT_PERMITTED' }));
  await check('real readiness invalidation note -> NOTE_NOT_PERMITTED', () => {
    const body = readinessCarriers.formatReadinessDecisionInvalidationNote({ opportunityId: PIN_OPP, at: '2026-09-29T12:05:00.000Z', operator: null, decisionAt: '2026-09-29T12:00:00.000Z', reasons: ['evidence changed'] });
    assert.deepEqual(noteDecision(body), { ok: false, code: 'NOTE_NOT_PERMITTED' });
  });
  const arvPersist = load('arv-persist');
  const arvProvenance = (opportunityId) => ({ approvedAt: '2026-09-29T12:10:00.000Z', operator: 'Brad Thompson', opportunityId, evidenceState: 'INSUFFICIENT', reconciliationOutcome: 'INSUFFICIENT EVIDENCE', acceptedCompCount: 0, searchLevel: 'STANDARD', source: { kind: 'PROPSTREAM_COMPARABLE_CSV', version: 'propstream-comparable-csv-v1', fileName: 'offline-synthetic.csv', importedAt: '2026-09-29T12:09:00.000Z' } });
  const arvNote = (approval, opportunityId) => arvPersist.formatArvApprovalNote(approval, arvProvenance(opportunityId));
  const ARV_OVERRIDE_BODY = arvNote({ kind: 'overridden', amount: 485000, recommendedArv: null, revision: 1 }, PIN_OPP);
  await check('real ARV note: OVERRIDE 485000 on the pinned opportunity -> ok', () => assert.deepEqual(noteDecision(ARV_OVERRIDE_BODY), { ok: true }));
  await check('real ARV note: OVERRIDE of any other amount -> NOTE_NOT_PERMITTED', () => {
    for (const amount of [485001, 484999, 485000.5]) assert.deepEqual(noteDecision(arvNote({ kind: 'overridden', amount, recommendedArv: null, revision: 1 }, PIN_OPP)), { ok: false, code: 'NOTE_NOT_PERMITTED' }, String(amount));
  });
  await check('real ARV note: APPROVED (even at 485000) -> NOTE_NOT_PERMITTED', () => {
    assert.deepEqual(noteDecision(arvNote({ kind: 'approved', amount: 485000, recommendedArv: 485000, revision: 1 }, PIN_OPP)), { ok: false, code: 'NOTE_NOT_PERMITTED' });
  });
  await check('real ARV note: OVERRIDE 485000 naming another opportunity -> TARGET_NOT_PINNED', () => {
    assert.deepEqual(noteDecision(arvNote({ kind: 'overridden', amount: 485000, recommendedArv: null, revision: 1 }, OTHER_OPP)), { ok: false, code: 'TARGET_NOT_PINNED' });
  });

  // Paired ownership, pure.
  const SELLER_LEADS = PRODUCTION.pipelines.sellerLeads;
  const pinnedOpp = (over) => Object.assign({ id: PIN_OPP, contactId: PIN_CONTACT, pipelineId: SELLER_LEADS }, over || {});
  await check('ownership: Test deployment is always ok and never requires the check', () => {
    assert.deepEqual(scopeLib.evaluateProductionPairedOwnership(TEST, null), { ok: true });
    for (const op of scopeLib.PRODUCTION_PAIRED_OPERATIONS) assert.equal(scopeLib.requiresProductionPairedOwnership(TEST, op), false);
  });
  await check('ownership: required in Production for exactly the three paired operations', () => {
    for (const op of Object.keys(VALID_ARGS)) assert.equal(scopeLib.requiresProductionPairedOwnership(ready, op), ['contact.lastCallAttempt', 'opportunity.arv', 'opportunity.repairs'].includes(op), op);
  });
  await check('ownership: a disabled config refuses with PRODUCTION_WRITES_DISABLED', () => {
    assert.deepEqual(scopeLib.evaluateProductionPairedOwnership(variant('disabled'), pinnedOpp()), { ok: false, code: 'PRODUCTION_WRITES_DISABLED' });
  });
  await check('ownership: the exact pinned pair in Seller Leads -> ok', () => assert.deepEqual(scopeLib.evaluateProductionPairedOwnership(ready, pinnedOpp()), { ok: true }));
  await check('ownership: wrong opportunity id, another owner, another pipeline, missing fields or no read -> TARGET_NOT_PINNED', () => {
    for (const o of [pinnedOpp({ id: OTHER_OPP }), pinnedOpp({ contactId: OTHER_CONTACT }), pinnedOpp({ pipelineId: 'offline-other-pipeline' }), { id: PIN_OPP }, null, undefined]) {
      assert.deepEqual(scopeLib.evaluateProductionPairedOwnership(ready, o), { ok: false, code: 'TARGET_NOT_PINNED' }, JSON.stringify(o));
    }
  });

  // Paired ownership and the full write path, through the ghl-write handler.
  const F = { arv: PRODUCTION.opportunityFacts.arv, repairs: PRODUCTION.opportunityFacts.repairs, lca: PRODUCTION.fields.lastCallAttempt, lcaPrecise: PRODUCTION.fields.lastCallAttemptPrecise };
  function makeGhlWorld(opts = {}) {
    const world = {
      opportunity: { id: opts.opportunityId || PIN_OPP, locationId: PRODUCTION.locationId, contactId: opts.owner || PIN_CONTACT, pipelineId: opts.pipelineId || SELLER_LEADS, pipelineStageId: opts.stageId, customFields: (opts.oppFields || []).slice() },
      contacts: {
        [PIN_CONTACT]: Object.assign({ id: PIN_CONTACT, locationId: PRODUCTION.locationId, customFields: [] }, opts.contactExtra || {}),
        [OTHER_CONTACT]: { id: OTHER_CONTACT, locationId: PRODUCTION.locationId, customFields: [] },
      },
      notes: (opts.notes || []).map((n, i) => ({ id: `seed-note-${i}`, body: n.body })),
    };
    let oppGets = 0, noteSeq = 0;
    const res = (status, body) => new Response(JSON.stringify(body), { status });
    const apply = (list, fields, valueKey) => {
      for (const f of fields) {
        const i = list.findIndex((x) => x.id === f.id);
        if (i >= 0) list.splice(i, 1);
        if (f.field_value !== '' && f.field_value !== null) list.push({ id: f.id, [valueKey]: f.field_value });
      }
    };
    world.route = async (url, init) => {
      const u = new URL(url); const method = init.method || 'GET'; const p = u.pathname;
      if (p === `/opportunities/${world.opportunity.id}`) {
        if (method === 'GET') {
          oppGets++;
          if (opts.failOppGetAt && oppGets >= opts.failOppGetAt) return res(500, { message: 'unavailable' });
          // Ownership that changes between reads: the Nth opportunity GET reports ownerSequence[N-1] (the last entry repeats).
          if (opts.ownerSequence) world.opportunity.contactId = opts.ownerSequence[Math.min(oppGets, opts.ownerSequence.length) - 1];
          const copy = JSON.parse(JSON.stringify(world.opportunity));
          // Live GHL omits `customFields` entirely while an opportunity has no custom values.
          if (opts.omitEmptyOppFields && copy.customFields.length === 0) delete copy.customFields;
          if (Object.prototype.hasOwnProperty.call(opts, 'oppCustomFieldsRaw')) copy.customFields = opts.oppCustomFieldsRaw;
          return res(200, { opportunity: copy });
        }
        if (method === 'PUT') {
          if (opts.putFails === 'throw') throw new Error('socket hang up');
          if (opts.putFails === 'status') return res(500, { message: 'boom' });
          if (!opts.putNotApplied) apply(world.opportunity.customFields, JSON.parse(init.body).customFields, 'fieldValue');
          if (opts.readbackFails) opts.failOppGetAt = oppGets + 1;
          return res(200, { succeded: true });
        }
      }
      const c = p.match(/^\/contacts\/([^/]+)$/);
      if (c && world.contacts[c[1]]) {
        if (method === 'GET') return res(200, { contact: JSON.parse(JSON.stringify(world.contacts[c[1]])) });
        if (method === 'PUT') {
          if (opts.putFails === 'throw') throw new Error('socket hang up');
          if (!opts.putNotApplied) apply(world.contacts[c[1]].customFields, JSON.parse(init.body).customFields, 'value');
          // The write lands in GHL but the response is lost: the true indeterminate case.
          if (opts.contactPutAppliedThenThrow) throw new Error('response lost after the write landed');
          return res(200, { succeded: true });
        }
      }
      const n = p.match(/^\/contacts\/([^/]+)\/notes$/);
      if (n && n[1] === (opts.noteContact || PIN_CONTACT)) {
        if (method === 'GET') return res(200, { notes: [...world.inv104Seed, ...world.notes] });
        if (method === 'POST') { const note = { id: `offline-note-${++noteSeq}`, body: JSON.parse(init.body).body }; world.notes.push(note); return res(200, { note }); }
      }
      // INV-104: the server reads the underwriting policy before it records an agreement or a readiness decision.
      if (p === `/locations/${PRODUCTION.locationId}/customValues` && method === 'GET') return res(200, INV104.policyReply([]));
      throw new Error('unexpected mocked request ' + method + ' ' + p);
    };
    /* INV-104: opt-in -- the pinned synthetic deal carries a CURRENT readiness override (snapshot = its own live
       records), as the Board #9 walkthrough recorded before its agreement. Served by GET, never counted in world.notes. */
    world.inv104Seed = opts.inv104Override ? [{ id: 'inv104-override', body: INV104.liveDecisionNote({ config: PRODUCTION, opportunity: world.opportunity, contact: world.contacts[PIN_CONTACT], notes: [] }) }] : [];
    return world;
  }
  // requestId must satisfy ghl-write's identifier() rule; labels are sanitized, never widened.
  const fixedEvent = (operation, targetId, args, requestId) => ({ httpMethod: 'POST', headers: { origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ operation, targetId, args, requestId: requestId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) }) });
  /** Runs one handler call against a mocked world and returns the response plus the ordered events it produced. */
  async function runWorld(world, event) {
    const start = events.length;
    ghlRoute = world.route;
    try {
      const res = await writeHandler(event);
      return { res, body: JSON.parse(res.body), ev: events.slice(start) };
    } finally { ghlRoute = null; }
  }
  const isLockKey = (e) => typeof e.key === 'string' && e.key.startsWith('lock/');
  const claims = (ev) => ev.filter((e) => e.kind === 'blob.setJSON' && !isLockKey(e));
  const puts = (ev) => ev.filter((e) => e.kind === 'ghl' && (e.method === 'PUT' || e.method === 'POST'));
  const lockReleased = (ev) => ev.some((e) => e.kind === 'blob.setJSON' && isLockKey(e)) && ev.some((e) => e.kind === 'blob.delete' && isLockKey(e));
  const noLockHeld = () => ![...blobData.keys()].some((k) => k.includes(':lock/'));

  const FIELD_CASES = [
    ['opportunity.arv', PIN_OPP, 485000, `/opportunities/${PIN_OPP}`, [{ id: F.arv, field_value: 485000 }]],
    ['opportunity.repairs', PIN_OPP, 52000, `/opportunities/${PIN_OPP}`, [{ id: F.repairs, field_value: 52000 }]],
    ['contact.lastCallAttempt', PIN_CONTACT, '2026-09-29T12:00:00.000Z', `/contacts/${PIN_CONTACT}`, [{ id: F.lca, field_value: '2026-09-29T12:00:00.000Z' }, { id: F.lcaPrecise, field_value: '2026-09-29T12:00:00.000Z' }]],
  ];
  for (const [op, target, value, putPath, expectedFields] of FIELD_CASES) {
    await check(`handler ${op}: success -- ownership read under the lock BEFORE the claim, one PUT, confirmed readback, lock released`, async () => {
      const world = makeGhlWorld();
      const { res, body, ev } = await runWorld(world, fixedEvent(op, target, { value }, `ok-${op}`));
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(body.confirmed, true);
      const p = puts(ev);
      assert.equal(p.length, 1); assert.equal(p[0].path, putPath);
      assert.deepEqual(JSON.parse(p[0].body).customFields.map(({ id, field_value }) => ({ id, field_value })), expectedFields);
      const lockAt = ev.findIndex((e) => e.kind === 'blob.setJSON' && isLockKey(e));
      const claimAt = ev.findIndex((e) => e.kind === 'blob.setJSON' && !isLockKey(e));
      const oppReadsUnderLock = ev.map((e, i) => ({ e, i })).filter(({ e, i }) => i > lockAt && i < claimAt && e.kind === 'ghl' && e.method === 'GET' && e.path === `/opportunities/${PIN_OPP}`);
      assert.ok(lockAt >= 0 && claimAt > lockAt, 'lock precedes claim');
      assert.ok(oppReadsUnderLock.length >= 1, 'the pinned opportunity is read under the lock before the claim');
      assert.ok(ev.findIndex((e) => e.kind === 'ghl' && e.method === 'PUT') > claimAt, 'PUT only after the claim');
      assert.ok(lockReleased(ev) && noLockHeld(), 'lock released');
    });
    for (const [label, opts] of [['owned by ANOTHER contact', { owner: OTHER_CONTACT }], ['in ANOTHER pipeline', { pipelineId: 'offline-other-pipeline' }]]) {
      await check(`handler ${op}: pinned opportunity ${label} -> 403 TARGET_NOT_PINNED, no claim, no PUT, lock released`, async () => {
        const world = makeGhlWorld(opts);
        // For an opportunity-targeted write the lock is taken on the opportunity's recorded owner.
        const { res, body, ev } = await runWorld(world, fixedEvent(op, target, { value }, `own-${op}-${label}`));
        assert.equal(res.statusCode, 403, res.body);
        assert.equal(body.by, 'iaos-production-write-scope'); assert.equal(body.code, 'TARGET_NOT_PINNED');
        assert.equal(claims(ev).length, 0, 'no write claim'); assert.equal(puts(ev).length, 0, 'no PUT');
        assert.ok(ev.filter((e) => e.kind === 'ghl').every((e) => e.method === 'GET'), 'only read-only GETs');
        assert.ok(lockReleased(ev) && noLockHeld(), 'lock released');
      });
    }
  }
  // INV-98 Board #9 first-write 409 (2026-09-29): the pinned Production
  // opportunity had no custom values, so GHL's GET omitted `customFields`
  // and the boundary refused it as ambiguous before the lock. Omission is an
  // empty field list; identity, ownership and malformed values still refuse.
  for (const [op, value] of [['opportunity.arv', 485000], ['opportunity.repairs', 52000]]) {
    await check(`${op}: GET omits customFields on a new opportunity -> 200, one PUT, confirmed readback, lock released`, async () => {
      const world = makeGhlWorld({ omitEmptyOppFields: true });
      const { res, body, ev } = await runWorld(world, fixedEvent(op, PIN_OPP, { value }, `omitted-${op}`));
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(body.confirmed, true);
      assert.equal(puts(ev).length, 1); assert.equal(claims(ev).length, 1);
      assert.equal(world.opportunity.customFields.find((f) => f.id === (op === 'opportunity.arv' ? F.arv : F.repairs)).fieldValue, value);
      assert.ok(lockReleased(ev) && noLockHeld(), 'lock released');
    });
    for (const [label, opts] of [['owned by ANOTHER contact', { owner: OTHER_CONTACT }], ['in ANOTHER pipeline', { pipelineId: 'offline-other-pipeline' }]]) {
      await check(`${op}: GET omits customFields AND the pinned opportunity is ${label} -> 403 TARGET_NOT_PINNED, no claim, no PUT`, async () => {
        const world = makeGhlWorld(Object.assign({ omitEmptyOppFields: true }, opts));
        const { res, body, ev } = await runWorld(world, fixedEvent(op, PIN_OPP, { value }, `omitted-own-${op}-${label}`));
        assert.equal(res.statusCode, 403, res.body);
        assert.equal(body.code, 'TARGET_NOT_PINNED');
        assert.equal(claims(ev).length, 0); assert.equal(puts(ev).length, 0);
        assert.ok(noLockHeld(), 'no lock left held');
      });
    }
    for (const [label, raw] of [['null', null], ['an object', {}], ['a string', 'x'], ['a number', 0]]) {
      await check(`${op}: customFields present but ${label} -> still refused as ambiguous (409), no claim, no PUT, no lock held`, async () => {
        const world = makeGhlWorld({ oppCustomFieldsRaw: raw });
        const { res, body, ev } = await runWorld(world, fixedEvent(op, PIN_OPP, { value }, `malformed-${op}-${label}`));
        assert.equal(res.statusCode, 409, res.body);
        assert.deepEqual(body, { error: 'Write refused or unconfirmed; refresh and inspect before retrying' });
        assert.equal(claims(ev).length, 0); assert.equal(puts(ev).length, 0);
        assert.ok(noLockHeld(), 'no lock left held');
      });
    }
  }
  // Bones REVISE item 1: the lock is always the CONFIGURED pinned contact's,
  // whatever owner the first (unlocked) read reports; ownership is then
  // re-proven under that lock before any claim or PUT.
  const { digest: boundaryDigest } = require('../netlify/functions/lib/ghl-write-boundary.ts');
  const PINNED_LOCK_KEY = 'lock/' + boundaryDigest(PRODUCTION.locationId + PIN_CONTACT);
  const OTHER_LOCK_KEY = 'lock/' + boundaryDigest(PRODUCTION.locationId + OTHER_CONTACT);
  const lockKeysTaken = (ev) => ev.filter((e) => e.kind === 'blob.setJSON' && isLockKey(e)).map((e) => e.key);
  for (const [op, value] of [['opportunity.arv', 485000], ['opportunity.repairs', 52000]]) {
    await check(`${op}: first read says ANOTHER owner, locked re-read says the pinned contact -> the PINNED contact's lock is taken, ownership passes, one PUT`, async () => {
      const world = makeGhlWorld({ ownerSequence: [OTHER_CONTACT, PIN_CONTACT] });
      const { res, body, ev } = await runWorld(world, fixedEvent(op, PIN_OPP, { value }, `owner-flip-in-${op}`));
      assert.equal(res.statusCode, 200, res.body); assert.equal(body.confirmed, true);
      assert.deepEqual(lockKeysTaken(ev), [PINNED_LOCK_KEY], 'exactly the pinned contact lock, never the first-read owner');
      assert.ok(!lockKeysTaken(ev).includes(OTHER_LOCK_KEY));
      assert.equal(puts(ev).length, 1); assert.ok(lockReleased(ev) && noLockHeld());
    });
    await check(`${op}: first read says the pinned contact, locked re-read says ANOTHER owner -> pinned lock taken, 403 TARGET_NOT_PINNED, no claim, no PUT`, async () => {
      const world = makeGhlWorld({ ownerSequence: [PIN_CONTACT, OTHER_CONTACT] });
      const { res, body, ev } = await runWorld(world, fixedEvent(op, PIN_OPP, { value }, `owner-flip-out-${op}`));
      assert.equal(res.statusCode, 403, res.body); assert.equal(body.code, 'TARGET_NOT_PINNED');
      assert.deepEqual(lockKeysTaken(ev), [PINNED_LOCK_KEY]);
      assert.equal(claims(ev).length, 0); assert.equal(puts(ev).length, 0);
      assert.ok(lockReleased(ev) && noLockHeld());
    });
    await check(`${op}: owned by another contact on every read -> the lock is still the PINNED contact's, then 403`, async () => {
      const world = makeGhlWorld({ owner: OTHER_CONTACT });
      const { res, ev } = await runWorld(world, fixedEvent(op, PIN_OPP, { value }, `owner-other-${op}`));
      assert.equal(res.statusCode, 403, res.body);
      assert.deepEqual(lockKeysTaken(ev), [PINNED_LOCK_KEY]);
    });
  }
  await check('lock target in Test is unchanged: the paired-lock rule never applies outside Production', () => {
    for (const op of ['opportunity.arv', 'opportunity.repairs', 'opportunity.currentOffer']) assert.equal(scopeLib.requiresProductionPairedOwnership(TEST, op), false, op);
    const src = fs.readFileSync(path.join(APP, 'netlify/functions/ghl-write.ts'), 'utf8');
    assert.ok(/lockContact\(pairedProduction && isOpportunityTargeted \? config\.productionProofScope\.contactId : contactId\)/.test(src), 'every other case still locks the target-derived contact');
  });

  await check('handler contact.lastCallAttempt: the pinned opportunity cannot be read -> 409, no claim, no PUT, lock released', async () => {
    const world = makeGhlWorld({ failOppGetAt: 1 });
    const { res, ev } = await runWorld(world, fixedEvent('contact.lastCallAttempt', PIN_CONTACT, { value: '2026-09-29T12:00:00.000Z' }, 'lca-oppfail'));
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(claims(ev).length, 0); assert.equal(puts(ev).length, 0);
    assert.ok(lockReleased(ev) && noLockHeld());
  });
  await check('handler opportunity.arv: the locked re-read fails -> 409, no claim, no PUT, lock released', async () => {
    const world = makeGhlWorld({ failOppGetAt: 2 });
    const { res, ev } = await runWorld(world, fixedEvent('opportunity.arv', PIN_OPP, { value: 485000 }, 'arv-reread-fail'));
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(claims(ev).length, 0); assert.equal(puts(ev).length, 0);
    assert.ok(lockReleased(ev) && noLockHeld());
  });
  for (const [label, value, status] of [['485000.01', 485000.01, 403], ['485001', 485001, 403], ['52000 (the repairs value)', 52000, 403], ['the string "485000"', '485000', 400]]) {
    await check(`handler opportunity.arv ${label}: refused before connectLambda, the lock, any claim or GHL call (HTTP ${status})`, async () => {
      const world = makeGhlWorld(); const before = snapshot();
      const { res, ev } = await runWorld(world, fixedEvent('opportunity.arv', PIN_OPP, { value }, `bad-arv-${label}`));
      assert.equal(res.statusCode, status, res.body);
      if (status === 403) assert.equal(JSON.parse(res.body).code, 'OPERATION_NOT_PERMITTED');
      assert.equal(ev.length, 0, 'no Blob or GHL event'); assert.equal(blob.connections, before.connections);
    });
  }
  await check('handler opportunity.repairs 52000.5: refused OPERATION_NOT_PERMITTED, no Blob/GHL', async () => {
    const world = makeGhlWorld();
    const { res, ev } = await runWorld(world, fixedEvent('opportunity.repairs', PIN_OPP, { value: 52000.5 }, 'bad-rep'));
    assert.equal(res.statusCode, 403); assert.equal(JSON.parse(res.body).code, 'OPERATION_NOT_PERMITTED'); assert.equal(ev.length, 0);
  });
  // Readback and recovery.
  await check('readback: PUT accepted but the value did not land -> 200 confirmed:false (never reported as saved)', async () => {
    const world = makeGhlWorld({ putNotApplied: true });
    const { res, body } = await runWorld(world, fixedEvent('opportunity.arv', PIN_OPP, { value: 485000 }, 'rb-miss'));
    assert.equal(res.statusCode, 200); assert.equal(body.confirmed, false);
    assert.deepEqual(body.results, [{ id: F.arv, landed: false }]);
  });
  await check('readback: PUT accepted but the readback GET fails -> 409 indeterminate, lock released', async () => {
    const world = makeGhlWorld({ readbackFails: true });
    const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.repairs', PIN_OPP, { value: 52000 }, 'rb-fail'));
    assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'indeterminate');
    assert.equal(puts(ev).length, 1); assert.ok(lockReleased(ev) && noLockHeld());
  });
  await check('recovery: a PUT with no HTTP response -> 409 indeterminate, exactly one PUT, never retried', async () => {
    const world = makeGhlWorld({ putFails: 'throw' });
    const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.arv', PIN_OPP, { value: 485000 }, 'rec-throw'));
    assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'indeterminate');
    assert.equal(puts(ev).length, 1); assert.ok(lockReleased(ev) && noLockHeld());
  });
  await check('recovery: a rejected PUT (HTTP 500) -> 409 indeterminate, exactly one PUT', async () => {
    const world = makeGhlWorld({ putFails: 'status' });
    const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.repairs', PIN_OPP, { value: 52000 }, 'rec-500'));
    assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'indeterminate'); assert.equal(puts(ev).length, 1);
  });
  await check('recovery: repeating a completed requestId -> 409 indeterminate and NO second PUT (the claim holds)', async () => {
    const world = makeGhlWorld();
    const first = await runWorld(world, fixedEvent('opportunity.arv', PIN_OPP, { value: 485000 }, 'dup-1'));
    assert.equal(first.res.statusCode, 200);
    const again = await runWorld(world, fixedEvent('opportunity.arv', PIN_OPP, { value: 485000 }, 'dup-1'));
    assert.equal(again.res.statusCode, 409); assert.equal(again.body.outcome, 'indeterminate');
    assert.equal(puts(again.ev).length, 0); assert.ok(noLockHeld());
  });
  await check('recovery: a held contact lock refuses the write before any claim or PUT', async () => {
    const world = makeGhlWorld();
    const { digest } = require('../netlify/functions/lib/ghl-write-boundary.ts');
    const lockKey = 'iaos-write-receipts:lock/' + digest(PRODUCTION.locationId + PIN_CONTACT);
    blobData.set(lockKey, { claimedAt: 'held' });
    try {
      const { res, body, ev } = await runWorld(world, fixedEvent('contact.lastCallAttempt', PIN_CONTACT, { value: '2026-09-29T12:00:00.000Z' }, 'held-lock'));
      assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'indeterminate');
      assert.equal(claims(ev).length, 0); assert.equal(puts(ev).length, 0);
      assert.ok(blobData.has(lockKey), 'a lock held by another write is never removed');
    } finally { blobData.delete(lockKey); }
  });
  // The two walkthrough notes through the handler (real bodies, real ledger guard).
  await check('handler note.create: OVERRIDDEN readiness note on the pinned pair -> 200, created and read back', async () => {
    const world = makeGhlWorld();
    const { res, body, ev } = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: OVERRIDE_BODY }, 'note-ready'));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(world.notes.length, 1); assert.equal(world.notes[0].body, OVERRIDE_BODY);
    assert.ok(body.note && body.note.id); assert.ok(lockReleased(ev) && noLockHeld());
  });
  await check('handler note.create: ARV OVERRIDE 485000 once the opportunity ARV is confirmed at 485000 -> 200', async () => {
    const world = makeGhlWorld({ oppFields: [{ id: F.arv, fieldValue: 485000 }] });
    const { res } = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: ARV_OVERRIDE_BODY }, 'note-arv'));
    assert.equal(res.statusCode, 200, res.body); assert.equal(world.notes.length, 1);
  });
  await check('handler note.create: ARV OVERRIDE 485000 while the opportunity ARV is NOT 485000 -> refused by the ledger guard, nothing written', async () => {
    const world = makeGhlWorld({ oppFields: [{ id: F.arv, fieldValue: 300000 }] });
    const { res, ev } = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: ARV_OVERRIDE_BODY }, 'note-arv-mismatch'));
    assert.equal(res.statusCode, 409, res.body); assert.equal(world.notes.length, 0); assert.equal(puts(ev).length, 0);
  });
  for (const [label, body] of Object.entries(AUTOSAVE_BODIES)) {
    await check(`handler note.create: B14-13 autosave class OFF, ${label} note -> 403 NOTE_NOT_PERMITTED before any Blob/GHL, nothing written`, async () => {
      const saved = PRODUCTION.productionSellerCallAutosave;
      PRODUCTION.productionSellerCallAutosave = G.PRODUCTION_SELLER_CALL_AUTOSAVE_DISABLED;
      try {
        const world = makeGhlWorld();
        const { res, ev } = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body }, 'note-autosave-' + label.replace(/\W+/g, '-')));
        assert.equal(res.statusCode, 403); assert.equal(JSON.parse(res.body).code, 'NOTE_NOT_PERMITTED'); assert.equal(ev.length, 0); assert.equal(world.notes.length, 0);
      } finally { PRODUCTION.productionSellerCallAutosave = saved; }
    });
  }
  await check('handler note.create: APPROVED readiness note -> 403 NOTE_NOT_PERMITTED before any Blob/GHL', async () => {
    const world = makeGhlWorld();
    const { res, ev } = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: readinessNote('approved', PIN_OPP) }, 'note-approved'));
    assert.equal(res.statusCode, 403); assert.equal(JSON.parse(res.body).code, 'NOTE_NOT_PERMITTED'); assert.equal(ev.length, 0);
  });
  await check('handler note.create: OVERRIDDEN readiness note written to ANOTHER contact -> 403 TARGET_NOT_PINNED before any Blob/GHL', async () => {
    const world = makeGhlWorld();
    const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: OVERRIDE_BODY }, 'note-other-contact'));
    assert.equal(res.statusCode, 403); assert.equal(JSON.parse(res.body).code, 'TARGET_NOT_PINNED'); assert.equal(ev.length, 0);
  });

  // Confirm Accept recovery: the accept note lands, the final lastCallAttempt
  // write fails, a fresh reload still recognizes Agreement Reached, and no
  // retry can create a second accept note.
  await check('Confirm Accept recovery: accept saved + lastCallAttempt fails -> reload shows Agreement Reached; a retry cannot duplicate the accept', async () => {
    const CURRENT_OFFER = PRODUCTION.opportunityFacts.currentOffer;
    const opts = { oppFields: [{ id: CURRENT_OFFER, fieldValue: SNAPSHOT.currentOffer }], inv104Override: true };
    const world = makeGhlWorld(opts);
    const acceptAt = '2026-09-29T13:00:00.000Z';
    const acceptBody = outcome.formatOutcomeNote({ opportunityId: PIN_OPP, at: acceptAt, operator: 'brad', kind: 'accept', reason: null, followUpAt: null, snapshot: SNAPSHOT });

    // 1. The accept note is saved (Confirm Accept's second write).
    const saved = await sendOutcomeNote(world, acceptBody, 'recovery-accept');
    assert.equal(saved.res.statusCode, 200, saved.res.body);
    assert.equal(world.notes.length, 1);

    // 2. Confirm Accept's final write, lastCallAttempt, fails with no response.
    opts.putFails = 'throw';
    const lca = await runWorld(world, fixedEvent('contact.lastCallAttempt', PIN_CONTACT, { value: acceptAt }, 'recovery-lca'));
    assert.equal(lca.res.statusCode, 409, lca.res.body);
    assert.equal(lca.body.outcome, 'indeterminate');
    assert.equal(puts(lca.ev).length, 1, 'the failed PUT was attempted exactly once, not retried');
    assert.ok(noLockHeld(), 'lock released after the failure');
    delete opts.putFails;

    // 3. A fresh reload (notes read back from GHL) recognizes Agreement Reached.
    const reloaded = world.notes.map((n) => ({ body: n.body }));
    const latest = outcome.latestOutcomeNoteForOpportunity(reloaded, PIN_OPP);
    assert.equal(latest && latest.kind, 'accept');
    const view = load('contract-workspace-view').computeContractScreenState({
      loading: false, fetchError: null,
      candidates: [{ id: PIN_OPP, name: 'IAOS PROOF synthetic' }], selected: { id: PIN_OPP, name: 'IAOS PROOF synthetic' },
      notes: reloaded, propertyAddress: '742 Evergreen Terrace, Austin, TX 78701',
    });
    assert.equal(view.state, 'ready', 'Contract Workspace shows Agreement Reached after the reload: ' + JSON.stringify(view));
    assert.equal(view.agreedPrice, SNAPSHOT.currentOffer);

    // 4. Retries cannot create a second accept note -- neither the identical
    //    body (a blind retry) nor a fresh Confirm Accept with a new timestamp.
    const retrySame = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: acceptBody }, 'recovery-retry-same'));
    const freshBody = outcome.formatOutcomeNote({ opportunityId: PIN_OPP, at: '2026-09-29T13:05:00.000Z', operator: 'brad', kind: 'accept', reason: null, followUpAt: null, snapshot: SNAPSHOT });
    const retryFresh = await runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: freshBody }, 'recovery-retry-fresh'));
    for (const r of [retrySame, retryFresh]) {
      assert.equal(r.res.statusCode, 409, r.res.body);
      assert.equal(puts(r.ev).length, 0, 'no note POST');
      assert.equal(claims(r.ev).length, 0, 'refused before the write claim');
    }
    assert.equal(world.notes.length, 1, 'still exactly one accept note');
    assert.ok(noLockHeld());

    // 5. The recovery step itself -- retrying only lastCallAttempt -- succeeds.
    const lcaRetry = await runWorld(world, fixedEvent('contact.lastCallAttempt', PIN_CONTACT, { value: acceptAt }, 'recovery-lca-retry'));
    assert.equal(lcaRetry.res.statusCode, 200, lcaRetry.res.body);
    assert.equal(lcaRetry.body.confirmed, true);
  });

  // Bones REVISE item 2, end to end: Seller Call's OWN write sequence and
  // recovery (src/lib/seller-call-accept-writes.ts -- the functions the page
  // calls) driven against the real ghl-write handler, enabled + pinned.
  const acceptWrites = load('seller-call-accept-writes');
  const pageClient = (world, tag) => {
    const base = pageClientBase(world, tag);
    return { ...base, createNote: async (id, body) => {
      const outcomeKind = (outcome.parseOutcomeNote(body) || {}).kind;
      const r = outcomeKind ? await sendOutcomeNote(world, body, `${tag}-n${++pageNoteSeq}`) : await runWorld(world, fixedEvent('note.create', id, { body }, `${tag}-plain-${++pageNoteSeq}`));
      if (r.res.statusCode !== 200) throw new Error(r.body.error || 'refused'); return r.body;
    } };
  };
  const pageClientBase = (world, tag) => {
    let n = 0;
    const call = async (op, target, args) => runWorld(world, fixedEvent(op, target, args, `${tag}-${++n}`));
    return {
      setCurrentOffer: async (id, value) => {
        const requestId = `${tag}-offer-${++n}`;
        ghlRoute = world.route;
        try {
          const reserved = await barrierHandler({ httpMethod: 'POST', headers: { origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ action: 'begin', opportunityId: id, purpose: 'blur', steps: [{ step: 'offer', requestId }] }) });
          if (reserved.statusCode !== 200) throw new Error('reservation refused: ' + reserved.body);
        } finally { ghlRoute = null; }
        const r = await runWorld(world, fixedEvent('opportunity.currentOffer', id, { value }, requestId));
        if (r.res.statusCode !== 200) throw new Error(r.body.error || 'refused'); return { ok: r.body.confirmed === true };
      },
      createNote: async (id, body) => { const r = await call('note.create', id, { body }); if (r.res.statusCode !== 200) throw new Error(r.body.error || 'refused'); return r.body; },
      setLastCallAttempt: async (id, iso) => { const r = await call('contact.lastCallAttempt', id, { value: iso }); if (r.res.statusCode !== 200 || r.body.confirmed === false) throw new Error(r.body.error || 'Write was not confirmed'); return r.body; },
      readLastCallFields: async (id) => world.contacts[id].customFields.map((f) => ({ id: f.id, value: f.value })),
    };
  };
  const LCA_IDS = { date: F.lca, precise: F.lcaPrecise };
  const pageRecover = (world, tag, pending, now) => acceptWrites.recoverLastCallAttempt(pageClient(world, tag), { contactId: PIN_CONTACT, pendingTimestamp: pending, now, fieldIds: LCA_IDS });
  const pageAccept = (world, tag, at) => acceptWrites.runConfirmAcceptWrites(pageClient(world, tag), {
    contactId: PIN_CONTACT, opportunityId: PIN_OPP, offerValue: SNAPSHOT.currentOffer, at,
    note: outcome.formatOutcomeNote({ opportunityId: PIN_OPP, at, operator: 'brad', kind: 'accept', reason: null, followUpAt: null, snapshot: SNAPSHOT }),
  });
  await check('Seller Call path (real handler): Current Offer + accept note land, lastCallAttempt fails -> "Acceptance recorded", Confirm Accept no longer offered; timestamp recovery reads, finds nothing, writes a fresh one', async () => {
    const opts = { inv104Override: true };
    const world = makeGhlWorld(opts);
    opts.putFails = undefined;
    // Only the CONTACT PUT fails; the opportunity PUT must succeed.
    const origRoute = world.route;
    world.route = async (url, init) => {
      const p = new URL(url).pathname;
      if ((init.method || 'GET') === 'PUT' && p === `/contacts/${PIN_CONTACT}` && opts.contactPutFails) throw new Error('socket hang up');
      return origRoute(url, init);
    };
    opts.contactPutFails = true;
    const at = '2026-09-29T14:00:00.000Z';
    const result = await pageAccept(world, 'page-accept', at);
    assert.equal(result.stage, 'timestamp_failed', JSON.stringify(result));
    assert.equal(result.acceptanceRecorded, true);
    assert.ok(/^Acceptance recorded\./.test(result.message));
    assert.equal(world.opportunity.customFields.find((f) => f.id === PRODUCTION.opportunityFacts.currentOffer).fieldValue, SNAPSHOT.currentOffer, 'Current Offer landed');
    assert.equal(world.notes.length, 1, 'accept note landed');
    const reloadedKind = outcome.latestOutcomeNoteForOpportunity(world.notes, PIN_OPP).kind;
    assert.equal(reloadedKind, 'accept');
    assert.equal(acceptWrites.confirmAcceptOffered(reloadedKind), false, 'the page no longer offers Confirm Accept');
    // Were it pressed anyway, the server refuses at the FIRST write: the
    // Current Offer is frozen once an accept exists, so no second note is
    // ever attempted.
    const notesBefore = world.notes.length;
    const again = await pageAccept(world, 'page-accept-again', '2026-09-29T14:01:00.000Z');
    assert.equal(again.stage, 'offer_failed', JSON.stringify(again));
    assert.equal(again.acceptanceRecorded, false);
    assert.equal(world.notes.length, notesBefore, 'still exactly one accept note');
    // Recovery: read first -- nothing landed -- then one fresh write, which now succeeds.
    opts.contactPutFails = false;
    const now = '2026-09-29T14:05:00.000Z';
    const rec = await pageRecover(world, 'page-recover', result.pendingTimestamp, now);
    assert.deepEqual(rec, { kind: 'written', at: now });
    assert.equal(world.contacts[PIN_CONTACT].customFields.find((f) => f.id === F.lcaPrecise).value, now);
    assert.ok(noLockHeld());
  });
  await check('Seller Call path (real handler): the timestamp write LANDED but its response was lost -> recovery reads it back and writes NOTHING', async () => {
    const world = makeGhlWorld({ contactPutAppliedThenThrow: true, inv104Override: true });
    const at = '2026-09-29T15:00:00.000Z';
    const result = await pageAccept(world, 'page-lost', at);
    assert.equal(result.stage, 'timestamp_failed', JSON.stringify(result));
    assert.equal(world.contacts[PIN_CONTACT].customFields.find((f) => f.id === F.lcaPrecise).value, at, 'the write actually landed');
    const startEvents = events.length;
    const rec = await pageRecover(world, 'page-lost-recover', result.pendingTimestamp, '2026-09-29T15:05:00.000Z');
    assert.deepEqual(rec, { kind: 'confirmed', at, reason: 'pending_landed' });
    assert.equal(events.length, startEvents, 'no write request at all -- readback only');
    assert.ok(noLockHeld());
  });
  await check('Seller Call path (real handler): T0 fails; the T1 recovery write LANDS but loses its response -> T1 stays pending; the next recovery reads T1 in BOTH fields and makes zero requests', async () => {
    const opts = { inv104Override: true };
    const world = makeGhlWorld(opts);
    const origRoute = world.route;
    world.route = async (url, init) => {
      if ((init.method || 'GET') === 'PUT' && new URL(url).pathname === `/contacts/${PIN_CONTACT}` && opts.contactPutFails) throw new Error('socket hang up');
      return origRoute(url, init);
    };
    opts.contactPutFails = true;
    const T0 = '2026-09-29T16:00:00.000Z', T1 = '2026-09-29T16:05:00.000Z', T2 = '2026-09-29T16:10:00.000Z';
    const accept = await pageAccept(world, 'page-t0', T0);
    assert.equal(accept.stage, 'timestamp_failed'); assert.equal(accept.pendingTimestamp, T0);
    opts.contactPutFails = false; opts.contactPutAppliedThenThrow = true;
    const first = await pageRecover(world, 'page-t1', accept.pendingTimestamp, T1);
    assert.equal(first.kind, 'write_unconfirmed', JSON.stringify(first));
    assert.equal(first.pendingTimestamp, T1, 'the attempted T1 is kept as pending');
    const lca = world.contacts[PIN_CONTACT].customFields;
    assert.equal(lca.find((f) => f.id === F.lca).value, T1); assert.equal(lca.find((f) => f.id === F.lcaPrecise).value, T1, 'T1 landed in both fields');
    opts.contactPutAppliedThenThrow = false;
    const startEvents = events.length;
    const second = await pageRecover(world, 'page-t2', first.pendingTimestamp, T2);
    assert.deepEqual(second, { kind: 'confirmed', at: T1, reason: 'pending_landed' });
    assert.equal(events.length, startEvents, 'zero additional requests of any kind');
    assert.ok(noLockHeld());
  });

  // ===== 5d. Bones REVISE item 4: a real canonical disposition handoff
  // through the ghl-write handler under simulated ENABLED Production config.
  // The executed-contract chain is built with the same model builders the
  // ledger suite uses (manual send, as Production requires), pinned ids,
  // real preserved-artifact bytes in Blobs, and the live Under Contract stage.
  const H_AT = '2026-09-18T01:00:00.000Z';
  const H_DOC = 'offline-document';
  const requiredSet = load('contract-signer-mapping-model').buildRequiredSignerSet(fixture.report);
  assert.equal(requiredSet.ok, true, JSON.stringify(requiredSet));
  const hRequired = requiredSet.signers;
  const hRecipients = hRequired.map((s, i) => ({ id: i === 0 ? PIN_CONTACT : 'offline-recipient-' + i, hasCompleted: true, signedDate: H_AT, role: 'signer', contactName: s.displayName }));
  const hDocuments = [{ documentId: H_DOC, locationId: PRODUCTION.locationId, status: 'completed', documentRevision: 1, updatedAt: H_AT, deleted: false, recipients: hRecipients, links: [{ createdBy: PRODUCTION.documentsContracts.senderUserId }], fillableFields: [{ isRequired: true }] }];
  const hOutcome = () => ({ kind: 'http_response', status: 200, body: { documents: hDocuments } });
  const hSend = manualSend(PIN_OPP, { recipients: hRequired });
  const hMapping = load('contract-signer-mapping-model').buildSignerMappingAttestationRecordArgs({ opportunityId: PIN_OPP, version: fixture.version, agreementAt: fixture.version.agreementAt, providerDocumentId: H_DOC, providerDocumentRevision: 1, acceptedSendAttemptId: hSend.attemptId, attestedAt: H_AT, requiredSigners: hRequired, availableProviderRecipientIds: hRecipients.map((r) => r.id), assignments: hRequired.map((s, i) => ({ role: s.role, providerRecipientId: hRecipients[i].id })), evidenceSummary: 'Synthetic operator mapping' });
  assert.equal(hMapping.ok, true, JSON.stringify(hMapping));
  const H_BYTES = Buffer.from('%PDF-1.4 synthetic offline fixture');
  const H_HASH = require('node:crypto').createHash('sha256').update(H_BYTES).digest('hex');
  const hChecklist = load('contract-executed-terms-attestation-model').buildExecutedTermsChecklist({ agreement: { price: 190000, propertyAddress: '123 Main St, Austin, TX, 78701', parties: [] }, buyerIdentity: 'BTC LLC', expectedSigners: hRequired });
  const hAttestation = load('contract-executed-terms-attestation-model').buildExecutedTermsAttestationRecordArgs({ opportunityId: PIN_OPP, version: fixture.version, agreementAt: fixture.version.agreementAt, providerDocumentId: H_DOC, providerDocumentRevision: 1, selectedArtifactSha256: H_HASH, attestedAt: H_AT, requiredItems: hChecklist, responses: hChecklist.map((i) => ({ kind: i.kind, signerRole: i.signerRole, result: 'MATCHES' })), evidenceSummary: 'Synthetic visual comparison' });
  assert.equal(hAttestation.ok, true, JSON.stringify(hAttestation));
  const lifecycleModel = load('contract-lifecycle-model');
  const hObserved = lifecycleModel.buildProviderObservationRecordFromReadback({ opportunityId: PIN_OPP, version: fixture.version, expectedDocumentId: H_DOC, expectedLocationId: PRODUCTION.locationId, acceptedSend: hSend, outcome: hOutcome(), iaosObservedAt: H_AT, evidenceSummary: 'Synthetic provider evidence', relatedPriorRecordId: null });
  assert.equal(hObserved.ok, true, JSON.stringify(hObserved));
  const executionModel = load('contract-execution-model');
  const hRows = executionModel.extractProviderSignerRowsFromListDocumentsBody({ body: { documents: hDocuments }, expectedDocumentId: H_DOC, expectedLocationId: PRODUCTION.locationId });
  assert.equal(hRows.ok, true, JSON.stringify(hRows));
  const hExecution = executionModel.buildVerifiedUnderContractRecord({ opportunityId: PIN_OPP, agreementAt: fixture.version.agreementAt, version: fixture.version, acceptedSend: hSend, requiredSigners: hRequired, buyerSignerRole: requiredSet.buyerRole, authorizedBuyerName: requiredSet.buyerDisplayName, authorizedBuyerEmail: requiredSet.buyerEmail, signerMappingAttestation: hMapping.value, providerRecipients: hRows.rows, lifecycleHistory: [hObserved.value], manualArtifactOutcome: { kind: 'selected', sha256: H_HASH, fileName: 'fixture.pdf', mimeType: 'application/pdf', pageCount: 5 }, selectedForDocumentId: H_DOC, selectedForVersion: fixture.version, executedTermsAttestation: hAttestation.value, iaosVerifiedAt: H_AT, evidenceSummary: 'Synthetic joint verification', relatedPriorRecordId: null });
  assert.equal(hExecution.ok, true, JSON.stringify(hExecution));
  const H_BLOB_KEY = 'offline-executed-artifact-key';
  const hArtifactNote = { body: load('contract-executed-artifact-carriers').formatPreservedExecutedArtifactNote({ opportunityId: PIN_OPP, at: H_AT, operator: 'brad', agreementAt: fixture.version.agreementAt, version: fixture.version, originalFileName: 'fixture.pdf', byteCount: H_BYTES.byteLength, sha256: H_HASH, pageCount: 5, providerDocumentId: H_DOC, uploadedAt: H_AT, blobKey: H_BLOB_KEY }) };
  const hChainNotes = [
    ...fixture.notes.map((n) => ({ body: n.body })),
    { body: sendCarriers.formatContractSendNote(hSend) },
    { body: load('contract-signer-mapping-carriers').formatSignerMappingAttestationNote(hMapping.value) },
    { body: load('contract-executed-terms-attestation-carriers').formatExecutedTermsAttestationNote(hAttestation.value) },
    { body: load('contract-lifecycle-carriers').formatContractLifecycleNote(hObserved.value) },
    { body: load('contract-execution-carriers').formatUnderContractNote(hExecution.value) },
    hArtifactNote,
  ];
  const acceptSnapshot = fixture.notes.map((n) => outcome.parseOutcomeNote(n.body)).find((r) => r && r.kind === 'accept').snapshot;
  const H_CONTACT_EXTRA = { firstName: 'Jane', lastName: 'Seller', email: 'seller@example.com', address1: '123 Main St', city: 'Austin', state: 'TX', postalCode: '78701' };
  const hReport = fixture.report;
  const hBuilt = load('contract-disposition-handoff-model').buildDispositionHandoffRecordArgs({ handoffId: 'offline-handoff', createdAt: H_AT, opportunityId: PIN_OPP, contactId: PIN_CONTACT, agreementAt: fixture.version.agreementAt, version: fixture.version, eligibility: { eligible: true }, underContract: hExecution.value, propertyAddress: { kind: 'populated', value: '123 Main St, Austin, TX, 78701', authority: 'operator_attested', recordedAt: null }, propertyLegalDescription: hReport.propertyLegalDescription, sellerContractPrice: acceptSnapshot.currentOffer, approvedArv: acceptSnapshot.arv === null ? null : { amount: acceptSnapshot.arv, approvalEvidenceState: null, approvalDecision: null, approvedAt: null }, approvedRepairs: acceptSnapshot.repairs, closingDate: hReport.closingPossession.closingDate, possessionDetails: hReport.closingPossession.possessionDetails, accessShowingInformation: { kind: 'unresolved' }, sellerContact: { noticeAddress: hReport.noticeContact.sellerNoticeAddress, noticePhone: hReport.noticeContact.sellerNoticePhone, noticeEmail: hReport.noticeContact.sellerNoticeEmail }, requiredSigners: hRequired, documentReferences: [], documentReferencesNote: 'No upstream reference carrier', evidenceSummary: 'Synthetic canonical handoff' });
  assert.equal(hBuilt.ok, true, JSON.stringify(hBuilt));
  const handoffCarriers = load('contract-disposition-handoff-carriers');
  const HANDOFF_BODY = handoffCarriers.formatDispositionHandoffNote(hBuilt.value);
  const hWorld = (over = {}) => makeGhlWorld(Object.assign({ stageId: PRODUCTION.stages.underContract, contactExtra: H_CONTACT_EXTRA, notes: hChainNotes }, over));
  const withArtifactBytes = async (bytes, fn) => {
    const key = 'iaos-executed-artifacts:' + H_BLOB_KEY;
    if (bytes === null) blobData.delete(key); else blobData.set(key, bytes);
    try { return await fn(); } finally { blobData.delete(key); }
  };
  const notePosts = (ev) => ev.filter((e) => e.kind === 'ghl' && e.method === 'POST');
  const handoffRefused = async (label, world, body, bytes = H_BYTES) => {
    await check('Production handoff refused: ' + label + ' (409, no note POST, no claim)', async () => {
      const r = await withArtifactBytes(bytes, () => runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body }, 'handoff-' + label)));
      assert.equal(r.res.statusCode, 409, r.res.body);
      assert.equal(notePosts(r.ev).length, 0, 'no note POST'); assert.equal(claims(r.ev).length, 0, 'no claim');
      assert.ok(noLockHeld());
    });
  };
  await check('Production handoff: the live config is enabled, pinned and in the real handler path (sanity)', () => {
    assert.equal(PRODUCTION.productionProofScope.enabled, G.PRODUCTION_PROOF_SCOPE_ENABLED);
    assert.equal(PRODUCTION.contractProductionEnabled, G.CONTRACT_PRODUCTION_ENABLED);
    assert.deepEqual(noteDecision(HANDOFF_BODY), { ok: true });
  });
  await check('Production handoff success: canonical handoff accepted, POSTed once and read back exactly', async () => {
    const world = hWorld();
    const r = await withArtifactBytes(H_BYTES, () => runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: HANDOFF_BODY }, 'handoff-success')));
    assert.equal(r.res.statusCode, 200, r.res.body);
    assert.equal(notePosts(r.ev).length, 1);
    const created = world.notes.filter((n) => n.body === HANDOFF_BODY);
    assert.equal(created.length, 1, 'the exact handoff body is now in GHL notes');
    assert.equal(r.body.note.id, created[0].id, 'the response names the read-back note');
    assert.ok(lockReleased(r.ev) && noLockHeld());
  });
  await check('Production handoff: a duplicate of an existing canonical handoff is refused (409, no POST)', async () => {
    const world = hWorld({ notes: [...hChainNotes, { body: HANDOFF_BODY }] });
    const r = await withArtifactBytes(H_BYTES, () => runWorld(world, fixedEvent('note.create', PIN_CONTACT, { body: HANDOFF_BODY }, 'handoff-duplicate')));
    assert.equal(r.res.statusCode, 409, r.res.body); assert.equal(notePosts(r.ev).length, 0);
    assert.equal(world.notes.filter((n) => n.body === HANDOFF_BODY).length, 1);
  });
  await handoffRefused('preserved-artifact note missing', hWorld({ notes: hChainNotes.filter((n) => n !== hArtifactNote) }), HANDOFF_BODY);
  await handoffRefused('artifact bytes missing from Blobs', hWorld(), HANDOFF_BODY, null);
  const H_CORRUPTED = Buffer.from(H_BYTES); H_CORRUPTED[H_CORRUPTED.length - 1] ^= 0xff; // same length, one byte flipped -> hash check
  await handoffRefused('artifact bytes corrupted (same length, SHA-256 differs)', hWorld(), HANDOFF_BODY, H_CORRUPTED);
  await handoffRefused('artifact byte count differs', hWorld(), HANDOFF_BODY, Buffer.concat([H_BYTES, Buffer.from(' ')]));
  await handoffRefused('opportunity still in Seller Offer Sent (wrong stage)', hWorld({ stageId: PRODUCTION.stages.sellerOfferSent }), HANDOFF_BODY);
  await handoffRefused('opportunity in Seller Closed-Won (wrong stage)', hWorld({ stageId: PRODUCTION.stages.sellerClosedWon }), HANDOFF_BODY);
  const hRescission = lifecycleModel.buildRescissionRecord({ opportunityId: PIN_OPP, version: fixture.version, reason: 'Synthetic rescission', authorizedBy: 'brad', authorizedAt: '2026-09-18T02:00:00.000Z', acceptedSend: hSend, iaosObservedAt: '2026-09-18T02:00:00.000Z', evidenceSummary: 'Synthetic rescission', relatedPriorRecordId: null });
  assert.equal(hRescission.ok, true, JSON.stringify(hRescission));
  await handoffRefused('a Rescission lifecycle record exists (stale lifecycle)', hWorld({ notes: [...hChainNotes, { body: load('contract-lifecycle-carriers').formatContractLifecycleNote(hRescission.value) }] }), HANDOFF_BODY);
  await handoffRefused('a newer accepted agreement supersedes it (stale agreement)', hWorld({ notes: [...hChainNotes, { body: outcome.formatOutcomeNote({ opportunityId: PIN_OPP, at: '2026-09-18T03:00:00.000Z', operator: 'brad', kind: 'accept', reason: null, followUpAt: null, snapshot: acceptSnapshot }) }] }), HANDOFF_BODY);
  for (const [label, altered] of [
    ['snapshot price altered', { ...hBuilt.value, sellerContractPrice: hBuilt.value.sellerContractPrice + 1 }],
    ['snapshot repairs altered', { ...hBuilt.value, approvedRepairs: hBuilt.value.approvedRepairs + 1 }],
    ['snapshot property address altered', { ...hBuilt.value, propertyAddress: { ...hBuilt.value.propertyAddress, value: '124 Main St, Austin, TX, 78701' } }],
  ]) await handoffRefused(label, hWorld(), handoffCarriers.formatDispositionHandoffNote(altered));
  await check('Production handoff naming another contact -> 403 TARGET_NOT_PINNED at the scope gate, before any Blob/GHL access', async () => {
    const r = await runWorld(hWorld(), fixedEvent('note.create', PIN_CONTACT, { body: handoffCarriers.formatDispositionHandoffNote({ ...hBuilt.value, contactId: OTHER_CONTACT }) }, 'handoff-foreign-contact'));
    assert.equal(r.res.statusCode, 403); assert.equal(r.body.code, 'TARGET_NOT_PINNED'); assert.equal(r.ev.length, 0);
  });

  // ===== 5e. Bones REVISE item 3: sign-in and origin for all six allowances
  // under simulated ENABLED Production config. Every refusal must happen
  // before connectLambda, any Blob access or any GHL call.
  const ALLOWANCE_REQUESTS = [
    ['opportunity.arv 485000', 'opportunity.arv', PIN_OPP, { value: 485000 }],
    ['opportunity.repairs 52000', 'opportunity.repairs', PIN_OPP, { value: 52000 }],
    ['contact.lastCallAttempt', 'contact.lastCallAttempt', PIN_CONTACT, { value: '2026-09-29T12:00:00.000Z' }],
    ['readiness OVERRIDE note', 'note.create', PIN_CONTACT, { body: OVERRIDE_BODY }],
    ['ARV OVERRIDE 485000 note', 'note.create', PIN_CONTACT, { body: ARV_OVERRIDE_BODY }],
    ['canonical disposition handoff note', 'note.create', PIN_CONTACT, { body: HANDOFF_BODY }],
  ];
  const { createHmac } = require('node:crypto');
  const BRAD = 'brad@example.invalid';
  const validToken = () => auth.issueAppSession(BRAD).token;
  const signWith = (secret, claims) => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${h}.${p}.${createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
  };
  const nowS = () => Math.floor(Date.now() / 1000);
  const tamperedToken = () => { const [h, , s] = validToken().split('.'); const p = Buffer.from(JSON.stringify({ iss: 'iaos', aud: 'iaos-app-write', sub: 'other@example.invalid', iat: nowS(), exp: nowS() + 900 })).toString('base64url'); return `${h}.${p}.${s}`; };
  const AUTH_CASES = [
    ['no Authorization header', (h) => { delete h.authorization; }],
    ['empty bearer', (h) => { h.authorization = 'Bearer '; }],
    ['non-bearer scheme', (h) => { h.authorization = 'Basic ' + Buffer.from('brad:pw').toString('base64'); }],
    ['malformed token', (h) => { h.authorization = 'Bearer not-a-token'; }],
    ['payload tampered after signing', (h) => { h.authorization = 'Bearer ' + tamperedToken(); }],
    ['signed with another secret', (h) => { h.authorization = 'Bearer ' + signWith('another-offline-secret-that-is-long-enough-32', { iss: 'iaos', aud: 'iaos-app-write', sub: BRAD, iat: nowS(), exp: nowS() + 900 }); }],
    ['expired session', (h) => { h.authorization = 'Bearer ' + auth.issueAppSession(BRAD, process.env, Date.now() - 16 * 60 * 1000).token; }],
    ['wrong audience (e.g. a voice session)', (h) => { h.authorization = 'Bearer ' + signWith(process.env.IAOS_APP_WRITE_SESSION_SECRET, { iss: 'iaos', aud: 'iaos-voice', sub: BRAD, iat: nowS(), exp: nowS() + 900 }); }],
    ['disallowed identity (validly signed, not on the allowlist)', (h) => { h.authorization = 'Bearer ' + auth.issueAppSession('other@example.invalid', { ...process.env, IAOS_APP_WRITE_BRAD_EMAILS: 'other@example.invalid' }).token; }],
  ];
  const approved = process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN;
  const ORIGIN_CASES = [
    ['no Origin header', undefined], ['null origin', 'null'], ['wrong origin', 'https://wrong.example.invalid'],
    ['lookalike suffix', approved + '.attacker.invalid'], ['trailing slash', approved + '/'], ['plain http', approved.replace('https://', 'http://')],
    ['explicit port', approved + ':443'], ['Test deploy-preview origin (refused outside Test)', 'https://deploy-preview-85--iaos-app-test.netlify.app'],
  ];
  const refusalEvent = (op, target, args, mutateHeaders) => {
    const e = fixedEvent(op, target, args, 'auth-' + op);
    mutateHeaders(e.headers);
    return e;
  };
  for (const [label, op, target, args] of ALLOWANCE_REQUESTS) {
    await check(`sign-in/origin control: ${label} with a valid session and approved origin passes both gates`, async () => {
      const before = blob.connections;
      const res = await writeHandler(fixedEvent(op, target, args, 'auth-control-' + label));
      assert.notEqual(res.statusCode, 401, res.body);
      assert.ok(!/sign-in required|origin refused/i.test(res.body), res.body);
      assert.ok(blob.connections > before, 'past both gates: connectLambda reached');
    });
    for (const [caseLabel, mutate] of AUTH_CASES) {
      await check(`sign-in refused: ${label} -- ${caseLabel} -> 401, zero Lambda/Blob/GHL`, async () => {
        const before = { conn: blob.connections, stores: blob.stores, reads: blob.reads, writes: blob.writes, ghl: ghlCalls.length, ev: events.length };
        const res = await writeHandler(refusalEvent(op, target, args, mutate));
        assert.equal(res.statusCode, 401, res.body);
        assert.deepEqual({ conn: blob.connections, stores: blob.stores, reads: blob.reads, writes: blob.writes, ghl: ghlCalls.length, ev: events.length }, before);
      });
    }
    for (const [caseLabel, origin] of ORIGIN_CASES) {
      await check(`origin refused: ${label} -- ${caseLabel} -> 403, zero Lambda/Blob/GHL`, async () => {
        const before = { conn: blob.connections, stores: blob.stores, reads: blob.reads, writes: blob.writes, ghl: ghlCalls.length, ev: events.length };
        const res = await writeHandler(refusalEvent(op, target, args, (h) => { if (origin === undefined) delete h.origin; else h.origin = origin; }));
        assert.equal(res.statusCode, 403, res.body);
        assert.equal(JSON.parse(res.body).error, 'Application write origin refused');
        assert.deepEqual({ conn: blob.connections, stores: blob.stores, reads: blob.reads, writes: blob.writes, ghl: ghlCalls.length, ev: events.length }, before);
      });
    }
  }

  applyLive('default');
  await check('live Production config is restored to the committed default (both flags ON, pinned to the real synthetic fixture, real stage)', () => {
    assert.deepEqual(JSON.parse(JSON.stringify(PRODUCTION)), PRODUCTION_ORIGINAL);
    assert.equal(PRODUCTION_ORIGINAL.productionProofScope.enabled, G.PRODUCTION_PROOF_SCOPE_ENABLED);
    assert.equal(PRODUCTION_ORIGINAL.contractProductionEnabled, G.CONTRACT_PRODUCTION_ENABLED);
    assert.equal(PRODUCTION_ORIGINAL.productionProofScope.contactId, COMMITTED_FIXTURE_CONTACT);
    assert.equal(PRODUCTION_ORIGINAL.productionProofScope.opportunityId, COMMITTED_FIXTURE_OPP);
    assert.equal(PRODUCTION_ORIGINAL.stages.underContract, 'bf17076b-3830-4479-94bb-b8af70fe9163');
  });

  // ===== 5b. The COMMITTED config (INV-98 Board #9 enable commit): BOTH flags ON, pinned to the REAL synthetic
  // fixture. Only the six permitted operations on the pinned ids pass the scope gate; every other operation,
  // target, note kind and upload is refused before any Blob access or GHL call. (The disabled refusal matrix is
  // exercised above through the explicit `disabled` state.)
  const fixtureNotes = require('./write-contract-fixture.cjs').contractFixture(load, COMMITTED_FIXTURE_OPP).notes.filter((n) => !factsCarriers.parseRepresentationFactsNote(n.body));
  const committedArgs = (op) => (op === 'note.create' ? { body: fixtureNotes[0].body } : VALID_ARGS[op]);
  const committedTarget = (op) => (op.startsWith('opportunity.') ? COMMITTED_FIXTURE_OPP : COMMITTED_FIXTURE_CONTACT);
  const committedOther = (op) => (op.startsWith('opportunity.') ? OTHER_OPP : OTHER_CONTACT);
  // B14-12: the committed config also ENABLES the call-log class, which opens exactly these three
  // operations for ANY contact (call-log and callback NOTES are covered by the call-log section below).
  const CALL_LOG_OPEN = ['contact.callLogResult', 'contact.lastCallAttempt', 'contact.explicitCallback'];
  for (const op of Object.keys(VALID_ARGS)) {
    if (CALL_LOG_OPEN.includes(op)) {
      await check(`committed config: ${op} is open to ANY contact through the B14-12 call-log class`, () => {
        for (const target of [committedTarget(op), committedOther(op)]) assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(PRODUCTION, { operation: op, targetId: target, args: committedArgs(op) }), { ok: true }, target);
      });
      await check(`handler committed config: ghl-write ${op} on another contact passes the scope gate (call-log class)`, async () => {
        const before = snapshot();
        const res = await writeHandler(writeEvent(op, committedOther(op), committedArgs(op)));
        assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope', res.body);
        assert.ok(blob.connections > before.connections, 'connectLambda reached after the gate');
      });
      continue;
    }
    // B14-13: while the committed config ENABLES the negotiation class, these two operations pass the scope gate for
    // ANY target; the barrier then owns them (an unreserved request answers 409 not_sent before any GHL call).
    if (NEGOTIATION_COMMITTED === G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED && scopeLib.PRODUCTION_NEGOTIATION_OPERATIONS.has(op)) {
      await check(`committed config: ${op} is open to ANY target through the B14-13 negotiation class`, () => {
        for (const target of [committedTarget(op), committedOther(op)]) assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(PRODUCTION, { operation: op, targetId: target, args: committedArgs(op) }), { ok: true }, target);
      });
      await check(`handler committed config: ghl-write ${op} unreserved on another target passes the scope gate, barrier refuses not_sent, zero GHL`, async () => {
        const before = snapshot();
        const res = await writeHandler(writeEvent(op, committedOther(op), committedArgs(op)));
        const body = JSON.parse(res.body);
        assert.notEqual(body.by, 'iaos-production-write-scope', res.body);
        assert.equal(res.statusCode, 409, res.body);
        assert.equal(body.outcome, 'not_sent', res.body);
        assert.equal(ghlCalls.length, before.ghl, 'no GHL call');
      });
      continue;
    }
    const allowed = ALLOWED_OPERATIONS.includes(op);
    await check(`committed config: ${op} on the REAL pinned fixture -> ${allowed ? 'ok' : 'OPERATION_NOT_PERMITTED'}`, () => {
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(PRODUCTION, { operation: op, targetId: committedTarget(op), args: committedArgs(op) }), allowed ? { ok: true } : { ok: false, code: 'OPERATION_NOT_PERMITTED' });
    });
    await check(`committed config: ${op} on ANY other target -> ${allowed ? 'TARGET_NOT_PINNED' : 'OPERATION_NOT_PERMITTED'}`, () => {
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(PRODUCTION, { operation: op, targetId: committedOther(op), args: committedArgs(op) }), { ok: false, code: allowed ? 'TARGET_NOT_PINNED' : 'OPERATION_NOT_PERMITTED' });
    });
    if (allowed) await assertRefusedClean(`handler committed config: ghl-write ${op} on another target refused, zero Blob/GHL`, () => writeHandler(writeEvent(op, committedOther(op), committedArgs(op))), 'TARGET_NOT_PINNED');
    else if (PLAN_REFUSED_IN_PRODUCTION.has(op)) await assertPlanRefusedClean(`handler committed config: ghl-write ${op} on the REAL pinned fixture refused at planning (sentinel), zero Blob/GHL`, () => writeHandler(writeEvent(op, committedTarget(op), committedArgs(op))));
    else await assertRefusedClean(`handler committed config: ghl-write ${op} on the REAL pinned fixture refused, zero Blob/GHL`, () => writeHandler(writeEvent(op, committedTarget(op), committedArgs(op))), 'OPERATION_NOT_PERMITTED');
  }
  await check('committed config: every minimal-set note naming the REAL pinned opportunity is permitted on the REAL pinned contact', () => {
    assert.equal(fixtureNotes.length, 16);
    for (const n of fixtureNotes) assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(PRODUCTION, { operation: 'note.create', targetId: COMMITTED_FIXTURE_CONTACT, args: { body: n.body } }), { ok: true });
  });
  await check('committed config: ARV and repairs pass only at exactly 485000 / 52000 on the REAL pinned opportunity', () => {
    for (const [op, v] of [['opportunity.arv', 485001], ['opportunity.arv', '485000'], ['opportunity.repairs', 52001]]) {
      assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(PRODUCTION, { operation: op, targetId: COMMITTED_FIXTURE_OPP, args: { value: v } }), { ok: false, code: 'OPERATION_NOT_PERMITTED' }, `${op} ${JSON.stringify(v)}`);
    }
  });
  await assertRefusedClean('handler committed config: a refused note kind (representation) on the REAL pinned contact refused, zero Blob/GHL', () => writeHandler(writeEvent('note.create', COMMITTED_FIXTURE_CONTACT, { body: REPRESENTATION_BODY })), 'NOTE_NOT_PERMITTED');
  await assertRefusedClean('handler committed config: a plain note on the REAL pinned contact refused, zero Blob/GHL', () => writeHandler(writeEvent('note.create', COMMITTED_FIXTURE_CONTACT, { body: 'plain note' })), 'NOTE_NOT_PERMITTED');
  await assertRefusedClean('handler committed config: a permitted note kind naming ANOTHER opportunity refused, zero Blob/GHL', () => writeHandler(writeEvent('note.create', COMMITTED_FIXTURE_CONTACT, { body: MINIMAL_NOTES[0].body })), 'TARGET_NOT_PINNED');
  for (const phase of ['chunk', 'finalize']) {
    await assertRefusedClean(`handler committed config: upload ${phase} for another opportunity refused, zero Blob/GHL`, () => uploadHandler(uploadEvent(phase, OTHER_OPP)), 'TARGET_NOT_PINNED');
  }
  for (const op of ALLOWED_OPERATIONS) {
    await check(`handler committed config: ${op} on the REAL pinned fixture passes the scope gate (reaches Blob/GHL)`, async () => {
      const before = snapshot();
      const res = await writeHandler(writeEvent(op, committedTarget(op), committedArgs(op)));
      assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope');
      assert.ok(blob.connections > before.connections, 'connectLambda reached after the gate');
    });
  }
  const committedOwnedBy = (contactId) => (url) => {
    const p = new URL(url).pathname;
    if (p === `/opportunities/${COMMITTED_FIXTURE_OPP}`) return new Response(JSON.stringify({ opportunity: { id: COMMITTED_FIXTURE_OPP, contactId, locationId: PRODUCTION.locationId, customFields: [] } }), { status: 200 });
    if (p === `/contacts/${contactId}`) return new Response(JSON.stringify({ contact: { id: contactId, locationId: PRODUCTION.locationId, customFields: [] } }), { status: 200 });
    throw new Error('unexpected mocked request ' + p);
  };
  await check('handler committed config: upload for the REAL pinned opportunity owned by ANOTHER contact refused before any Blob read/write', async () => {
    ghlRoute = committedOwnedBy(OTHER_CONTACT);
    try {
      const before = snapshot();
      const res = await uploadHandler(uploadEvent('chunk', COMMITTED_FIXTURE_OPP));
      assert.equal(res.statusCode, 403, res.body); assert.equal(JSON.parse(res.body).code, 'TARGET_NOT_PINNED');
      assert.equal(blob.reads, before.reads); assert.equal(blob.writes, before.writes);
      assert.ok(ghlCalls.slice(before.ghl).every((c) => c.method === 'GET'), 'only read-only identity GETs');
    } finally { ghlRoute = null; }
  });
  await check('handler committed config: upload for the REAL pinned opportunity owned by the REAL pinned contact passes the scope gate', async () => {
    ghlRoute = committedOwnedBy(COMMITTED_FIXTURE_CONTACT);
    try { const res = await uploadHandler(uploadEvent('chunk', COMMITTED_FIXTURE_OPP)); assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope'); } finally { ghlRoute = null; }
  });
  await check('committed config: contract environment passes, and readiness is pinned to the REAL fixture', () => {
    assert.deepEqual(readiness.evaluateContractEnvironment(PRODUCTION), { ok: true, environment: 'production' });
    const r = (contactId, opportunityId) => readiness.evaluateContractProviderEvidenceReadiness({ config: PRODUCTION, contact: { id: contactId }, opportunity: { id: opportunityId, contactId }, operatorEmail: 'brad@example.invalid' });
    assert.deepEqual(r(COMMITTED_FIXTURE_CONTACT, COMMITTED_FIXTURE_OPP), { ok: true });
    const other = r(OTHER_CONTACT, OTHER_OPP);
    assert.equal(other.ok, false); assert.deepEqual(other.reasons.map((x) => x.code), ['PRODUCTION_PROOF_SCOPE_MISMATCH']);
  });

  // ===== 6. Readiness pin (PDF generation, readback, derived notes, transition).
  const evidence = (config, contactId, opportunityId) => readiness.evaluateContractProviderEvidenceReadiness({ config, contact: { id: contactId }, opportunity: { id: opportunityId, contactId }, operatorEmail: 'brad@example.invalid' });
  await check('readiness: Production ready + pinned contact/opportunity -> ok', () => assert.deepEqual(evidence(variant('ready'), PIN_CONTACT, PIN_OPP), { ok: true }));
  await check('readiness: Production ready + another contact/opportunity -> PRODUCTION_PROOF_SCOPE_MISMATCH', () => {
    const r = evidence(variant('ready'), OTHER_CONTACT, OTHER_OPP);
    assert.equal(r.ok, false); assert.deepEqual(r.reasons.map((x) => x.code), ['PRODUCTION_PROOF_SCOPE_MISMATCH']);
  });
  await check('readiness: scope ENABLED but pins still placeholders -> PRODUCTION_PROOF_SCOPE_NOT_PINNED', () => {
    const c = variant('ready'); c.productionProofScope = { enabled: G.PRODUCTION_PROOF_SCOPE_ENABLED, contactId: G.PRODUCTION_PROOF_CONTACT_NOT_PINNED, opportunityId: G.PRODUCTION_PROOF_OPPORTUNITY_NOT_PINNED };
    const r = evidence(c, PIN_CONTACT, PIN_OPP);
    assert.equal(r.ok, false); assert.deepEqual(r.reasons.map((x) => x.code), ['PRODUCTION_PROOF_SCOPE_NOT_PINNED']);
  });
  await check('readiness: scope NOT enabled adds no pin reason (no permanent allowlist; the write gate still refuses every write)', () => {
    const c = variant('ready'); c.productionProofScope = { enabled: G.PRODUCTION_PROOF_SCOPE_NOT_ENABLED, contactId: PIN_CONTACT, opportunityId: PIN_OPP };
    assert.deepEqual(evidence(c, OTHER_CONTACT, OTHER_OPP), { ok: true });
    assert.deepEqual(scopeLib.evaluateProductionGhlWriteScope(c, { operation: 'opportunity.underContractStage', targetId: OTHER_OPP, args: VALID_ARGS['opportunity.underContractStage'] }), { ok: false, code: 'PRODUCTION_WRITES_DISABLED' });
  });
  await check('readiness: Test is unchanged (approved Test contact ok, any other refused as before)', () => {
    const approved = TEST.documentsContracts.approvedTestContactId;
    assert.deepEqual(evidence(TEST, approved, 'offline-test-opportunity'), { ok: true });
    const r = evidence(TEST, OTHER_CONTACT, OTHER_OPP);
    assert.deepEqual(r.reasons.map((x) => x.code), ['TEST_CONTACT_MISMATCH']);
  });

  // ===== 7. Minimal contract-facts set, against the REAL currentContractContext.
  const { currentContractContext } = require('../netlify/functions/lib/write-contract-context.ts');
  const contactFixture = { id: PIN_CONTACT, firstName: 'Jane', lastName: 'Seller', email: 'seller@example.com', address1: '123 Main St', city: 'Austin', state: 'TX', postalCode: '78701' };
  const contextFor = (notes) => currentContractContext({
    opportunity: async () => ({ id: PIN_OPP, contactId: PIN_CONTACT }),
    contact: async () => contactFixture,
    notes: async () => notes,
  }, PIN_OPP);
  await check('minimal set (accept outcome + 15 facts, no representation/buyer override) -> complete projection', async () => {
    assert.equal(MINIMAL_NOTES.length, 16);
    const ctx = await contextFor(MINIMAL_NOTES);
    assert.equal(ctx.projection.ok, true, JSON.stringify(ctx.projection.blockingReasons));
  });
  await check('every minimal-set note is permitted by the write scope', () => {
    for (const n of MINIMAL_NOTES) assert.deepEqual(noteDecision(n.body), { ok: true });
  });
  for (let i = 0; i < MINIMAL_NOTES.length; i++) {
    const label = MINIMAL_NOTES[i].body.split(/\r?\n/)[0].slice(0, 48);
    await check('minimality: removing ' + label + ' blocks generation', async () => {
      const without = MINIMAL_NOTES.filter((_, j) => j !== i);
      let blocked;
      try { blocked = (await contextFor(without)).projection.ok === false; } catch { blocked = true; }
      assert.equal(blocked, true);
    });
  }
  await check('accept outcome with ARV and repairs null still yields a complete projection (no opportunity.arv/repairs write needed)', async () => {
    const nulled = MINIMAL_NOTES.map((n) => (outcome.parseOutcomeNote(n.body) ? { body: outcome.formatOutcomeNote({ opportunityId: PIN_OPP, at: fixture.version.agreementAt, operator: 'brad', kind: 'accept', reason: null, followUpAt: null, snapshot: Object.assign({}, SNAPSHOT, { arv: null, repairs: null }) }) } : n));
    const ctx = await contextFor(nulled);
    assert.equal(ctx.projection.ok, true, JSON.stringify(ctx.projection.blockingReasons));
  });

  // ===== 8. Manual-send evidence correction and compatibility.
  const manualModel = load('contract-manual-send-model');
  await check('manual send builder records the explicit no-GHL-template value, ignoring any caller template identity', () => {
    const v = manualSend(PIN_OPP, { templateName: 'PRODUCTION_SEND_NOT_AUTHORIZED_NO_TEMPLATE_CONFIGURED', requestedTemplateId: 'offline-template' });
    assert.equal(manualModel.MANUAL_SEND_NO_GHL_TEMPLATE, 'NONE_MANUAL_GHL_UPLOAD');
    assert.equal(v.requestedTemplateId, 'NONE_MANUAL_GHL_UPLOAD');
    assert.equal(v.templateName, 'NONE_MANUAL_GHL_UPLOAD');
    assert.equal(v.templateSource, 'manual_ghl_upload');
  });
  await check('manual send note round-trips with the no-template value and never carries the Production placeholder', () => {
    const parsed = sendCarriers.parseContractSendNote(MANUAL_SEND_BODY);
    assert.equal(parsed.requestedTemplateId, 'NONE_MANUAL_GHL_UPLOAD');
    assert.equal(parsed.templateName, 'NONE_MANUAL_GHL_UPLOAD');
    assert.ok(!MANUAL_SEND_BODY.includes('PRODUCTION_SEND_NOT_AUTHORIZED'));
  });
  await check('existing Test manual notes (legacy configured template id/name) still parse unchanged', () => {
    const legacy = Object.assign({}, manualSend(PIN_OPP), { templateName: TEST.documentsContracts.expectedTemplateName, requestedTemplateId: TEST.documentsContracts.templateId });
    const parsed = sendCarriers.parseContractSendNote(sendCarriers.formatContractSendNote(legacy));
    assert.ok(parsed, 'legacy note parses');
    assert.equal(parsed.requestedTemplateId, TEST.documentsContracts.templateId);
    assert.equal(parsed.templateName, TEST.documentsContracts.expectedTemplateName);
    assert.equal(parsed.status, 'accepted');
    assert.equal(parsed.providerResponse.documentId, 'offline-document');
  });
  await check('authorization record still carries the TREC form name (unaffected by the manual-send change)', () => {
    const { CONTRACT_DOCUMENT_TEMPLATE_NAME } = load('contract-document-model');
    assert.equal(fixture.authorization.templateName, CONTRACT_DOCUMENT_TEMPLATE_NAME);
    const parsed = load('contract-authorization-carriers').parseBradContractAuthorizationNote(AUTH_BODY);
    assert.equal(parsed.templateName, CONTRACT_DOCUMENT_TEMPLATE_NAME);
    assert.notEqual(CONTRACT_DOCUMENT_TEMPLATE_NAME, 'NONE_MANUAL_GHL_UPLOAD');
  });
  await check('ContractWorkspace no longer passes a template identity to the manual-send builder', () => {
    const src = fs.readFileSync(path.join(APP, 'src/pages/ContractWorkspace.tsx'), 'utf8');
    const call = src.match(/buildManualContractSendRecordArgs\(\{[\s\S]*?\}\);/)[0];
    assert.ok(!/templateName:|requestedTemplateId:/.test(call));
    assert.ok(/readbackLocationId: runtimeConfig\.locationId/.test(call));
  });

  // ===== B14-12 — Production call-log permission class (default DISABLED).
  {
    const callLogOn = (state) => ({ ...variant(state), productionCallLog: G.PRODUCTION_CALL_LOG_ENABLED });
    const decide = (cfg, operation, targetId, args) => scopeLib.evaluateProductionGhlWriteScope(cfg, { operation, targetId, args });
    const NOTE = (r, notes) => 'Call (reported by Brad in IAOS): ' + r + (notes ? '\n' + notes : '');
    const RESULTS = ['No Answer', 'Voicemail', 'Spoke with Seller', 'Follow Up', 'Not Interested', 'Incorrect Number'];

    await check('call log: committed config is ENABLED in Production and documentation-only DISABLED in Test', () => {
      assert.equal(PRODUCTION_ORIGINAL.productionCallLog, G.PRODUCTION_CALL_LOG_ENABLED);
      assert.equal(TEST.productionCallLog, G.PRODUCTION_CALL_LOG_DISABLED);
      assert.notEqual(G.PRODUCTION_CALL_LOG_DISABLED, G.PRODUCTION_CALL_LOG_ENABLED);
    });
    await check('call log: DISABLED -> every operation decides exactly as before, in every Board #9 state', () => {
      for (const state of [...Object.keys(EXPECTED_PRE), 'ready']) {
        const off = variant(state);
        for (const op of Object.keys(VALID_ARGS)) for (const target of [pinnedTarget(op), otherTarget(op)]) {
          assert.deepEqual(decide(off, op, target, VALID_ARGS[op]), decide({ ...off, productionCallLog: 'anything-else' }, op, target, VALID_ARGS[op]), op + ' ' + state);
        }
        assert.equal(decide(off, 'contact.callLogResult', OTHER_CONTACT, { value: 'No Answer' }).ok, false, state);
      }
    });
    for (const state of [...Object.keys(EXPECTED_PRE), 'ready']) {
      await check('call log ENABLED (' + state + '): result, last touch and the EXPLICIT callback allowed for ANY contact, independent of Board #9; generic contact.callback still refused', () => {
        const on = callLogOn(state);
        for (const target of [OTHER_CONTACT, PIN_CONTACT]) {
          for (const r of RESULTS) assert.deepEqual(decide(on, 'contact.callLogResult', target, { value: r }), { ok: true }, r);
          assert.deepEqual(decide(on, 'contact.lastCallAttempt', target, { value: '2026-10-02T12:00:00.000Z' }), { ok: true });
          assert.deepEqual(decide(on, 'contact.explicitCallback', target, { value: '2026-10-09T19:30:00.000Z' }), { ok: true });
          assert.deepEqual(decide(on, 'contact.explicitCallback', target, { value: null }), { ok: true });
          assert.equal(decide(on, 'contact.callback', target, { value: '2026-10-09T19:30:00.000Z' }).ok, false, 'generic contact.callback');
          assert.equal(decide(on, 'contact.callback', target, { value: null }).ok, false, 'generic contact.callback clear');
        }
      });
    }
    await check('call log ENABLED: exact call-log notes and callback notes allowed for any contact', () => {
      const on = callLogOn('disabled');
      for (const r of RESULTS) {
        assert.deepEqual(decide(on, 'note.create', OTHER_CONTACT, { body: NOTE(r) }), { ok: true }, r);
        assert.deepEqual(decide(on, 'note.create', OTHER_CONTACT, { body: NOTE(r, 'Wants 30 days.\nAsk about roof.') }), { ok: true }, r);
      }
      assert.deepEqual(decide(on, 'note.create', OTHER_CONTACT, { body: NOTE('Spoke with Seller', 'x'.repeat(4000)) }), { ok: true });
      for (const body of ['Callback scheduled for Oct 9, 2:30 PM', 'Callback scheduled for Oct 12, 10:00\u202fAM']) assert.deepEqual(decide(on, 'note.create', OTHER_CONTACT, { body }), { ok: true }, body);
    });
    await check('call log ENABLED: every other note is still refused for a non-pinned contact', () => {
      const on = callLogOn('ready');
      for (const body of [
        'plain operator note', 'Call: No Answer — 10s', NOTE('Requested Appointment'), NOTE('Do Not Call'), NOTE('no answer'),
        'Call (reported by Brad in IAOS):  No Answer', ' ' + NOTE('No Answer'), NOTE('No Answer') + ' — callback scheduled for Oct 6, 10:00 AM',
        NOTE('No Answer', '   '), NOTE('Spoke with Seller', 'x'.repeat(4001)), 'Callback scheduled for tomorrow', 'Callback scheduled for Oct 9, 2:30 PM extra',
        PASS_OUTCOME_BODY, MINIMAL_NOTES[0].body,
      ]) assert.equal(decide(on, 'note.create', OTHER_CONTACT, { body }).ok, false, JSON.stringify(body).slice(0, 80));
    });
    await check('call log ENABLED: nothing else opens — routing, trigger timestamp, old disposition, Board #9 and other ops decide exactly as when disabled', () => {
      for (const state of [...Object.keys(EXPECTED_PRE), 'ready']) {
        const off = variant(state), on = callLogOn(state);
        for (const op of Object.keys(VALID_ARGS)) {
          if (['contact.callLogResult', 'contact.lastCallAttempt', 'contact.explicitCallback'].includes(op)) continue;
          for (const target of [pinnedTarget(op), otherTarget(op)]) {
            if (op === 'note.create') continue;      // notes: covered by the exact-pattern checks above
            assert.deepEqual(decide(on, op, target, VALID_ARGS[op]), decide(off, op, target, VALID_ARGS[op]), op + ' ' + state);
          }
        }
        for (const op of ['contact.routing', 'contact.dispositionAt', 'contact.disposition']) assert.equal(decide(on, op, OTHER_CONTACT, VALID_ARGS[op]).ok, false, op);
        assert.deepEqual(decide(on, 'note.create', PIN_CONTACT, { body: PASS_OUTCOME_BODY }), decide(off, 'note.create', PIN_CONTACT, { body: PASS_OUTCOME_BODY }));
      }
    });
    await check('call log: paired-ownership check skipped only for a call-log last touch on a non-pinned contact', () => {
      const on = callLogOn('ready'), off = variant('ready');
      assert.equal(scopeLib.requiresProductionPairedOwnership(on, 'contact.lastCallAttempt', OTHER_CONTACT), false);
      assert.equal(scopeLib.requiresProductionPairedOwnership(on, 'contact.lastCallAttempt', PIN_CONTACT), true);
      assert.equal(scopeLib.requiresProductionPairedOwnership(off, 'contact.lastCallAttempt', OTHER_CONTACT), true);
      assert.equal(scopeLib.requiresProductionPairedOwnership(on, 'opportunity.arv', PIN_OPP), true);
      assert.equal(scopeLib.requiresProductionPairedOwnership(on, 'contact.lastCallAttempt'), true);
      assert.equal(scopeLib.requiresProductionPairedOwnership(TEST, 'contact.lastCallAttempt', OTHER_CONTACT), false);
    });

    // Handler: the live module config, call log ENABLED with Board #9 DISABLED.
    const savedCallLog = PRODUCTION.productionCallLog;
    applyLive('disabled');
    PRODUCTION.productionCallLog = G.PRODUCTION_CALL_LOG_ENABLED;
    try {
      for (const [op, args] of [
        ['contact.callLogResult', { value: 'Spoke with Seller' }], ['contact.lastCallAttempt', VALID_ARGS['contact.lastCallAttempt']],
        ['contact.explicitCallback', { value: '2026-10-09T19:30:00.000Z' }], ['note.create', { body: NOTE('Spoke with Seller', 'Wants 30 days.') }],
      ]) {
        await check('handler ghl-write ' + op + ': call log ENABLED, non-pinned contact passes the scope gate (reaches Blob/GHL)', async () => {
          const before = snapshot();
          const res = await writeHandler(writeEvent(op, OTHER_CONTACT, args));
          assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope', res.body);
          assert.ok(blob.connections > before.connections, 'connectLambda reached after the gate');
        });
      }
      for (const [op, args] of [['contact.routing', VALID_ARGS['contact.routing']], ['contact.dispositionAt', VALID_ARGS['contact.dispositionAt']], ['note.create', { body: 'plain note' }], ['contact.callback', { value: '2026-10-09T19:30:00.000Z' }], ['note.create', { body: PASS_OUTCOME_BODY }]]) {
        await assertRefusedClean('handler ghl-write ' + op + ': call log ENABLED still refuses it, zero Blob/GHL', () => writeHandler(writeEvent(op, OTHER_CONTACT, args)));
      }
    } finally {
      PRODUCTION.productionCallLog = savedCallLog;
    }
    {
      const saved = PRODUCTION.productionCallLog;
      PRODUCTION.productionCallLog = G.PRODUCTION_CALL_LOG_DISABLED;
      try {
        await assertRefusedClean('handler ghl-write contact.callLogResult: call log DISABLED refused, zero Blob/GHL', () => writeHandler(writeEvent('contact.callLogResult', OTHER_CONTACT, { value: 'Spoke with Seller' })));
      } finally { PRODUCTION.productionCallLog = saved; }
    }
    await check('handler ghl-write contact.callLogResult: the COMMITTED Production config (ENABLED) passes the scope gate for a real contact', async () => {
      const saved = PRODUCTION.productionCallLog;
      PRODUCTION.productionCallLog = PRODUCTION_ORIGINAL.productionCallLog;
      try {
        const before = snapshot();
        const res = await writeHandler(writeEvent('contact.callLogResult', OTHER_CONTACT, { value: 'Spoke with Seller' }));
        assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope', res.body);
        assert.ok(blob.connections > before.connections, 'connectLambda reached after the gate');
      } finally {
        PRODUCTION.productionCallLog = saved;
      }
    });
  }
  // ===== B14-13 — Production Seller Call autosave class (Bones's autosave finding #1). Committed DISABLED until its
  // own config-only enable commit. Covered: note.create of a Seller Position note, or a Transaction assumptions v2
  // note, for ANY Production contact. Everything else is decided exactly as before.
  {
    const autosaveOn = (state) => ({ ...variant(state), productionSellerCallAutosave: G.PRODUCTION_SELLER_CALL_AUTOSAVE_ENABLED });
    const decide = (cfg, operation, targetId, args) => scopeLib.evaluateProductionGhlWriteScope(cfg, { operation, targetId, args });
    const SPx = load('seller-call-seller-position-note');
    const TAx = load('seller-call-readiness-carriers');
    const at = '2026-10-10T16:00:00.000Z';
    const realBodies = (opp) => ({
      'Seller Position value': SPx.formatSellerPositionNote({ opportunityId: opp, at, operator: null, kind: 'value', value: 245000 }),
      'Seller Position cleared': SPx.formatSellerPositionNote({ opportunityId: opp, at, operator: null, kind: 'cleared' }),
      'Transaction assumptions v2 partial': TAx.formatTransactionAssumptionsNoteV2({ opportunityId: opp, at, operator: null,
        transactionStructure: { kind: 'value', value: 'Cash' }, closingPossession: { kind: 'unanswered' }, titleComplications: { kind: 'unanswered' } }),
      'Transaction assumptions v2 complete': TAx.formatTransactionAssumptionsNoteV2({ opportunityId: opp, at, operator: null,
        transactionStructure: { kind: 'value', value: 'Cash' }, closingPossession: { kind: 'none' }, titleComplications: { kind: 'none' } }),
    });
    const taV1 = TAx.formatTransactionAssumptionsNote({ opportunityId: OTHER_OPP, at, operator: null,
      transactionStructure: { kind: 'value', value: 'Cash' }, closingPossession: { kind: 'none' }, titleComplications: { kind: 'none' } });

    await check('autosave class: committed ENABLED in Production and documentation-only DISABLED in Test; the two values differ', () => {
      assert.equal(PRODUCTION_ORIGINAL.productionSellerCallAutosave, G.PRODUCTION_SELLER_CALL_AUTOSAVE_ENABLED);
      assert.equal(TEST.productionSellerCallAutosave, G.PRODUCTION_SELLER_CALL_AUTOSAVE_DISABLED);
      assert.notEqual(G.PRODUCTION_SELLER_CALL_AUTOSAVE_DISABLED, G.PRODUCTION_SELLER_CALL_AUTOSAVE_ENABLED);
    });
    await check('autosave class DISABLED: its notes on a real (non-pinned) contact are refused in every Board #9 state', () => {
      for (const state of ['disabled', 'ready']) {
        for (const [label, body] of Object.entries(realBodies(OTHER_OPP))) assert.equal(decide(variant(state), 'note.create', OTHER_CONTACT, { body }).ok, false, `${state} ${label}`);
      }
    });
    await check('autosave class ENABLED: Seller Position (value, cleared) and Transaction assumptions v2 (partial, complete) are permitted for ANY contact, in every Board #9 state', () => {
      for (const state of ['disabled', 'ready']) {
        for (const [target, opp] of [[OTHER_CONTACT, OTHER_OPP], [PIN_CONTACT, PIN_OPP]]) {
          for (const [label, body] of Object.entries(realBodies(opp))) assert.deepEqual(decide(autosaveOn(state), 'note.create', target, { body }), { ok: true }, `${state} ${target} ${label}`);
        }
      }
    });
    await check('autosave class ENABLED: Transaction assumptions v1, Seller price position, readiness, outcome, plain and malformed notes stay refused for a real contact', () => {
      const on = autosaveOn('disabled');
      const spBroken = realBodies(OTHER_OPP)['Seller Position value'].replace('245000', '245000.5x');
      const refusedBodies = { 'Transaction assumptions v1': taV1, 'readiness OVERRIDDEN': OVERRIDE_BODY, 'outcome pass': PASS_OUTCOME_BODY, plain: 'plain note',
        'malformed Seller Position': spBroken, 'Seller Position with an extra line': realBodies(OTHER_OPP)['Seller Position value'] + '\nExtra: 1', empty: '' };
      refusedBodies['Seller price position'] = TAx.formatSellerPricePositionNote({ opportunityId: OTHER_OPP, at, operator: null, kind: 'price', price: 250000 });
      assert.ok(TAx.parseSellerPricePositionNote(refusedBodies['Seller price position']), 'the Seller price position body is a real record');
      assert.ok(TAx.parseTransactionAssumptionsNote(taV1) && TAx.parseTransactionAssumptionsNote(taV1).version === 1, 'the v1 body is a real v1 record');
      for (const [label, body] of Object.entries(refusedBodies)) assert.equal(decide(on, 'note.create', OTHER_CONTACT, { body }).ok, false, label);
      for (const args of [{}, { body: null }, { body: 7 }, null]) assert.equal(decide(on, 'note.create', OTHER_CONTACT, args).ok, false, JSON.stringify(args));
    });
    await check('autosave class ENABLED: no other operation is opened (a Seller Position body on another operation, Current Offer, contact fields)', () => {
      const on = autosaveOn('disabled');
      const body = realBodies(OTHER_OPP)['Seller Position value'];
      for (const [op, target, args] of [['opportunity.currentOffer', OTHER_OPP, { value: 245000, body }], ['contact.propertyNotes', OTHER_CONTACT, { value: body }],
        ['contact.routing', OTHER_CONTACT, VALID_ARGS['contact.routing']], ['task.complete', OTHER_CONTACT, VALID_ARGS['task.complete']], ['note.delete', OTHER_CONTACT, { body }]]) {
        assert.equal(decide(on, op, target, args).ok, false, op);
      }
    });
    await check('autosave class: never applies to Test (Test stays unconditionally ok, as before)', () => {
      assert.equal(scopeLib.productionSellerCallAutosaveEnabled({ ...TEST, productionSellerCallAutosave: G.PRODUCTION_SELLER_CALL_AUTOSAVE_ENABLED }), false);
      assert.deepEqual(decide(TEST, 'note.create', OTHER_CONTACT, { body: 'plain note' }), { ok: true });
    });
    await check('autosave class: source evaluates every ledger parser and requires exactly one match (never first-match)', () => {
      const src = fs.readFileSync(path.join(APP, 'netlify/functions/lib/production-write-scope.ts'), 'utf8').replace(/\r\n/g, '\n');
      const fn = src.slice(src.indexOf('function evaluateProductionSellerCallAutosave'), src.indexOf('export function evaluateProductionGhlWriteScope'));
      assert.ok(/for \(const entry of PRODUCTION_NOTE_SCOPE\)/.test(fn) && /if \(matches\.length !== 1\) return null;/.test(fn));
      assert.ok(/parse === parseTransactionAssumptionsNote && record\.version === 2/.test(fn) && /parse === parseSellerPositionNote\) return \{ ok: true \}/.test(fn));
    });

    // Handler, real ledger guard: the live module config with the class ENABLED and Board #9 DISABLED.
    // On main's storage: the contact lock is a blob.setJSON on a lock/ key; the receipt claim is any other blob.setJSON.
    const lockAcquire = (e) => e.kind === 'blob.setJSON' && isLockKey(e);
    const isClaim = (e) => e.kind === 'blob.setJSON' && !isLockKey(e);
    const savedAutosave = PRODUCTION.productionSellerCallAutosave;
    const savedLive = { scope: PRODUCTION.productionProofScope, contract: PRODUCTION.contractProductionEnabled, stage: PRODUCTION.stages.underContract };
    applyLive('disabled');
    PRODUCTION.productionSellerCallAutosave = G.PRODUCTION_SELLER_CALL_AUTOSAVE_ENABLED;
    try {
      for (const [label, body] of Object.entries(realBodies(OTHER_OPP))) {
        await check(`handler note.create: autosave ENABLED, ${label} for a real contact that owns the opportunity -> 200, one note, receipt claimed, lock released`, async () => {
          const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT });
          const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body }, 'autosave-ok-' + label.replace(/\W+/g, '-')));
          assert.equal(res.statusCode, 200, res.body);
          assert.equal(world.notes.length, 1); assert.equal(world.notes[0].body, body);
          assert.equal(claims(ev).length, 1, 'the write receipt was claimed');
          assert.ok(ev.findIndex(lockAcquire) > -1 && ev.findIndex(lockAcquire) < ev.findIndex(isClaim), 'lock acquired before the claim');
          assert.ok(lockReleased(ev) && noLockHeld());
        });
      }
      await check('handler note.create: autosave ENABLED, Seller Position naming an opportunity owned by ANOTHER contact -> refused by the ledger guard under the lock, nothing written', async () => {
        const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: PIN_CONTACT, noteContact: OTHER_CONTACT });
        const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: realBodies(OTHER_OPP)['Seller Position value'] }, 'autosave-foreign-opp'));
        assert.notEqual(res.statusCode, 200, res.body); assert.notEqual(JSON.parse(res.body).by, 'iaos-production-write-scope', 'passed the scope; refused by the guard');
        assert.equal(world.notes.length, 0); assert.equal(puts(ev).length, 0); assert.equal(claims(ev).length, 0); assert.ok(noLockHeld());
      });
      await check('handler note.create: autosave ENABLED, Transaction assumptions v1 for a real contact -> 403 by the write scope before any Blob/GHL', async () => {
        const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT });
        const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: taV1 }, 'autosave-v1'));
        assert.equal(res.statusCode, 403); assert.equal(JSON.parse(res.body).by, 'iaos-production-write-scope'); assert.equal(ev.length, 0); assert.equal(world.notes.length, 0);
      });
      await check('handler note.create: autosave ENABLED, a plain note for a real contact -> 403 by the write scope before any Blob/GHL', async () => {
        const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT });
        const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: 'plain note' }, 'autosave-plain'));
        assert.equal(res.statusCode, 403); assert.equal(JSON.parse(res.body).by, 'iaos-production-write-scope'); assert.equal(ev.length, 0);
      });
      await check('handler note.create: autosave ENABLED, no session -> refused before the scope, nothing written', async () => {
        const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT });
        const event = fixedEvent('note.create', OTHER_CONTACT, { body: realBodies(OTHER_OPP)['Seller Position value'] }, 'autosave-noauth');
        delete event.headers.authorization;
        const { res, ev } = await runWorld(world, event);
        assert.ok(res.statusCode === 401 || res.statusCode === 403, res.body); assert.equal(world.notes.length, 0); assert.equal(puts(ev).length, 0);
      });
      await check('handler note.create: autosave ENABLED, wrong Origin -> refused before the scope, nothing written', async () => {
        const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT });
        const event = fixedEvent('note.create', OTHER_CONTACT, { body: realBodies(OTHER_OPP)['Seller Position value'] }, 'autosave-origin');
        event.headers.origin = 'https://evil.example';
        const { res, ev } = await runWorld(world, event);
        assert.equal(res.statusCode, 403, res.body); assert.equal(world.notes.length, 0); assert.equal(puts(ev).length, 0);
      });
      await check('handler note.create: the COMMITTED Production config (autosave ENABLED) passes the scope gate for a real contact and writes once', async () => {
        const saved = PRODUCTION.productionSellerCallAutosave;
        PRODUCTION.productionSellerCallAutosave = PRODUCTION_ORIGINAL.productionSellerCallAutosave;
        try {
          const world = makeGhlWorld({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT });
          const { res } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: realBodies(OTHER_OPP)['Seller Position cleared'] }, 'autosave-committed'));
          assert.equal(res.statusCode, 200, res.body); assert.equal(world.notes.length, 1);
        } finally { PRODUCTION.productionSellerCallAutosave = saved; }
      });
    } finally {
      PRODUCTION.productionSellerCallAutosave = savedAutosave;
      PRODUCTION.productionProofScope = savedLive.scope; PRODUCTION.contractProductionEnabled = savedLive.contract; PRODUCTION.stages.underContract = savedLive.stage;
    }
  }
  // ===== B14-13 — Production Seller Call negotiation class (Brad, 2026-10-11). Covered for ANY Production contact:
  // opportunity.currentOffer and contact.callback (both reservation-owned in ghl-write), and note.create of Seller
  // price position, a conversation outcome, the readiness decision OVERRIDDEN or its invalidation, or the above-Max
  // negotiation override. Plus the refusal fix: every Production scope refusal answers outcome "not_sent".
  {
    const negotiationOn = (state) => ({ ...variant(state), productionSellerCallNegotiation: G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED });
    const decide = (cfg, operation, targetId, args) => scopeLib.evaluateProductionGhlWriteScope(cfg, { operation, targetId, args });
    const RC = load('seller-call-readiness-carriers');
    const NO = load('seller-call-negotiation-override-note');
    const at = '2026-10-11T16:00:00.000Z';
    const outcomeBody = (opp, kind, extra) => outcome.formatOutcomeNote(Object.assign({ opportunityId: opp, at, operator: null, kind, reason: null, followUpAt: null, snapshot: SNAPSHOT }, extra || {}));
    const negBodies = (opp) => ({
      'Seller price position (price)': RC.formatSellerPricePositionNote({ opportunityId: opp, at, operator: null, kind: 'price', price: 500000 }),
      'Seller price position (refused)': RC.formatSellerPricePositionNote({ opportunityId: opp, at, operator: null, kind: 'refused' }),
      'outcome accept': outcomeBody(opp, 'accept'),
      'outcome pass': outcomeBody(opp, 'pass', { reason: 'Seller declined' }),
      'outcome follow_up': outcomeBody(opp, 'follow_up', { followUpAt: '2026-10-12T17:00:00.000Z' }),
      'readiness OVERRIDDEN': readinessNote('overridden', opp),
      'readiness invalidation': RC.formatReadinessDecisionInvalidationNote({ opportunityId: opp, at, operator: null, decisionAt: '2026-09-29T12:00:00.000Z', reasons: ['evidence changed'] }),
      'above-Max negotiation override': NO.formatNegotiationOverrideNote({ opportunityId: opp, at, operator: null, reason: 'Seller firm; deal still works', currentOfferAtOverride: 210000, maxSupportedOfferAtOverride: 200000, amountAboveMaxAtOverride: 10000 }),
    });
    const negOps = [['opportunity.currentOffer', OTHER_OPP, { value: 400000 }], ['contact.callback', OTHER_CONTACT, { value: '2026-10-12T17:00:00.000Z' }], ['contact.callback', OTHER_CONTACT, { value: null }]];

    await check('negotiation class: committed value in Production, documentation-only DISABLED in Test; the two flag values differ', () => {
      assert.equal(PRODUCTION_ORIGINAL.productionSellerCallNegotiation, NEGOTIATION_COMMITTED);
      assert.equal(TEST.productionSellerCallNegotiation, G.PRODUCTION_SELLER_CALL_NEGOTIATION_DISABLED);
      assert.notEqual(G.PRODUCTION_SELLER_CALL_NEGOTIATION_DISABLED, G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED);
    });
    await check('negotiation class: every body is a real record that exactly ONE ledger parser recognizes', () => {
      for (const [label, body] of Object.entries(negBodies(OTHER_OPP))) {
        const n = scopeLib.PRODUCTION_NOTE_SCOPE.filter((e) => { try { return !!e.parse(body); } catch { return false; } }).length;
        assert.equal(n, 1, label);
      }
    });
    await check('negotiation class DISABLED: its operations and notes on a real (non-pinned) contact are refused in every Board #9 state', () => {
      for (const state of ['disabled', 'ready']) {
        for (const [op, target, args] of negOps) assert.equal(decide(variant(state), op, target, args).ok, false, `${state} ${op}`);
        for (const [label, body] of Object.entries(negBodies(OTHER_OPP))) assert.equal(decide(variant(state), 'note.create', OTHER_CONTACT, { body }).ok, false, `${state} ${label}`);
      }
    });
    await check('negotiation class ENABLED: Current Offer, the Follow-Up callback (set or clear) and every covered note are permitted for ANY contact, in every Board #9 state', () => {
      for (const state of ['disabled', 'ready']) {
        for (const [op, target, args] of negOps) assert.deepEqual(decide(negotiationOn(state), op, target, args), { ok: true }, `${state} ${op}`);
        for (const [target, opp] of [[OTHER_CONTACT, OTHER_OPP], [PIN_CONTACT, PIN_OPP]]) {
          for (const [label, body] of Object.entries(negBodies(opp))) assert.deepEqual(decide(negotiationOn(state), 'note.create', target, { body }), { ok: true }, `${state} ${target} ${label}`);
        }
      }
    });
    await check('negotiation class ENABLED: readiness APPROVED, contract-path, Transaction assumptions v1, plain, malformed and two-record notes stay refused for a real contact', () => {
      const on = negotiationOn('disabled');
      const spp = negBodies(OTHER_OPP)['Seller price position (price)'];
      const refusedBodies = {
        'readiness APPROVED': readinessNote('approved', OTHER_OPP),
        'Brad contract authorization': AUTH_BODY, 'manual contract send': MANUAL_SEND_BODY, 'automated contract send': AUTOMATED_SEND_BODY,
        'Transaction assumptions v1': RC.formatTransactionAssumptionsNote({ opportunityId: OTHER_OPP, at, operator: null, transactionStructure: { kind: 'value', value: 'Cash' }, closingPossession: { kind: 'none' }, titleComplications: { kind: 'none' } }),
        plain: 'plain note', empty: '', 'malformed Seller price position': spp.replace('500000', '-5'),
        'Seller price position with an extra line': spp + '\nExtra: 1', 'two records in one body': spp + '\n' + outcomeBody(OTHER_OPP, 'pass', { reason: 'x' }),
      };
      for (const [label, body] of Object.entries(refusedBodies)) assert.equal(decide(on, 'note.create', OTHER_CONTACT, { body }).ok, false, label);
      for (const args of [{}, { body: null }, { body: 7 }, null]) assert.equal(decide(on, 'note.create', OTHER_CONTACT, args).ok, false, JSON.stringify(args));
    });
    await check('negotiation class ENABLED: no other operation is opened (stage, contract, routing, disposition, underwriting, other fields, tasks)', () => {
      const on = negotiationOn('disabled');
      for (const op of Object.keys(VALID_ARGS)) {
        if (scopeLib.PRODUCTION_NEGOTIATION_OPERATIONS.has(op) || op === 'note.create') continue;
        assert.equal(decide(on, op, otherTarget(op), VALID_ARGS[op]).ok, false, op);
      }
      assert.deepEqual([...scopeLib.PRODUCTION_NEGOTIATION_OPERATIONS].sort(), ['contact.callback', 'opportunity.currentOffer']);
    });
    await check('negotiation class: never applies to Test (Test stays unconditionally ok, as before)', () => {
      assert.equal(scopeLib.productionSellerCallNegotiationEnabled({ ...TEST, productionSellerCallNegotiation: G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED }), false);
      assert.equal(scopeLib.requiresProductionNegotiationPipeline({ ...TEST, productionSellerCallNegotiation: G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED }, 'opportunity.currentOffer', OTHER_OPP), false);
    });
    await check('negotiation class: the Seller Leads check is required for exactly a non-pinned Production Current Offer while ENABLED', () => {
      const on = negotiationOn('ready');
      assert.equal(scopeLib.requiresProductionNegotiationPipeline(on, 'opportunity.currentOffer', OTHER_OPP), true);
      assert.equal(scopeLib.requiresProductionNegotiationPipeline(on, 'opportunity.currentOffer', PIN_OPP), false, 'the pinned deal keeps its own rule');
      assert.equal(scopeLib.requiresProductionNegotiationPipeline(variant('ready'), 'opportunity.currentOffer', OTHER_OPP), false, 'DISABLED');
      for (const op of Object.keys(VALID_ARGS)) if (op !== 'opportunity.currentOffer') assert.equal(scopeLib.requiresProductionNegotiationPipeline(on, op, otherTarget(op)), false, op);
    });
    await check('negotiation class: source evaluates every ledger parser and requires exactly one match; readiness only "overridden"', () => {
      const src = fs.readFileSync(path.join(APP, 'netlify/functions/lib/production-write-scope.ts'), 'utf8').replace(/\r\n/g, '\n');
      const fn = src.slice(src.indexOf('function evaluateProductionSellerCallNegotiation'), src.indexOf('export function requiresProductionNegotiationPipeline'));
      assert.ok(/for \(const entry of PRODUCTION_NOTE_SCOPE\)/.test(fn) && /if \(matches\.length !== 1\) return null;/.test(fn));
      assert.ok(/parse === parseReadinessHumanActionNote && record\.kind === "overridden"/.test(fn));
    });

    // Handler: the live module config with the class ENABLED (or DISABLED where stated) and Board #9 DISABLED.
    const barrierLib = require('../netlify/functions/lib/current-offer-barrier.ts');
    const barrierStatus = (opp) => barrierLib.statusOf(require('@netlify/blobs').getStore('iaos-write-receipts'), barrierLib.barrierScope('production', PRODUCTION.locationId), opp);
    const realWorld = (extra) => makeGhlWorld(Object.assign({ opportunityId: OTHER_OPP, owner: OTHER_CONTACT, noteContact: OTHER_CONTACT }, extra || {}));
    const reserve = async (world, opp, purpose, steps) => {
      const r = await barrierCall(world, { action: 'begin', opportunityId: opp, purpose, steps });
      assert.equal(r.statusCode, 200, r.body);
    };
    const CO = PRODUCTION.opportunityFacts.currentOffer;
    const coClient = load('current-offer-save-coordinator');
    const savedNeg = PRODUCTION.productionSellerCallNegotiation;
    const savedLive = { scope: PRODUCTION.productionProofScope, contract: PRODUCTION.contractProductionEnabled, stage: PRODUCTION.stages.underContract, callLog: PRODUCTION.productionCallLog };
    applyLive('disabled');
    PRODUCTION.productionCallLog = G.PRODUCTION_CALL_LOG_ENABLED;      // as committed: Pass/Follow-Up's last touch and callback note
    try {
      // --- The refusal fix (Brad's Production screenshot): class DISABLED, a reserved blur Current Offer on a real deal.
      PRODUCTION.productionSellerCallNegotiation = G.PRODUCTION_SELLER_CALL_NEGOTIATION_DISABLED;
      await check('refusal fix: a scope-refused reserved Current Offer answers 403 outcome "not_sent" before any Blob/GHL; the page classifies it "refused", and its reconcile releases the deal with no receipt and no GHL write', async () => {
        const world = realWorld();
        await reserve(world, OTHER_OPP, 'blur', [{ step: 'offer', requestId: 'fix-offer-1' }]);
        assert.equal((await barrierStatus(OTHER_OPP)).state, 'blocked', 'held by the pending step, as in Production');
        const keysBefore = new Set(blobData.keys());
        const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: 400000 }, 'fix-offer-1'));
        assert.equal(res.statusCode, 403); assert.equal(body.outcome, 'not_sent'); assert.equal(body.by, 'iaos-production-write-scope');
        assert.equal(ev.length, 0, 'no Blob and no GHL call at all');
        assert.equal(coClient.classifyOfferWriteError(new Error(`setCurrentOffer PUT → 403: ${res.body}`)), 'refused');
        const rec = await barrierCall(world, { action: 'reconcile', opportunityId: OTHER_OPP });
        assert.equal(JSON.parse(rec.body).state, 'clear', rec.body);
        assert.equal((await barrierStatus(OTHER_OPP)).state, 'clear');
        assert.equal(world.opportunity.customFields.length, 0, 'no Current Offer in GHL');
        const added = [...blobData.keys()].filter((k) => !keysBefore.has(k));
        assert.ok(added.every((k) => k.includes('current-offer/')), 'only barrier records (the withdrawal); no receipt: ' + added.join(', '));
        // The withdrawn request can never be sent afterwards, even once permitted.
        PRODUCTION.productionSellerCallNegotiation = G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED;
        try {
          const late = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: 400000 }, 'fix-offer-1'));
          assert.equal(late.res.statusCode, 409, late.res.body); assert.equal(late.body.outcome, 'not_sent'); assert.equal(puts(late.ev).length, 0);
        } finally { PRODUCTION.productionSellerCallNegotiation = G.PRODUCTION_SELLER_CALL_NEGOTIATION_DISABLED; }
      });
      await check('refusal fix: the Seller price position refusal (class DISABLED) also answers outcome "not_sent", nothing written', async () => {
        const world = realWorld();
        const { res, body, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['Seller price position (price)'] }, 'fix-spp'));
        assert.equal(res.statusCode, 403); assert.equal(body.outcome, 'not_sent'); assert.equal(ev.length, 0); assert.equal(world.notes.length, 0);
      });
      await check('refusal fix: every Production scope refusal in ghl-write (scope gate, paired ownership, Seller Leads) answers outcome "not_sent"', () => {
        const src = fs.readFileSync(path.join(APP, 'netlify/functions/ghl-write.ts'), 'utf8');
        const refusals = src.split('\n').filter((l) => l.includes('"Production write refused by the proof write scope"'));
        assert.equal(refusals.length, 3, 'scope gate, paired ownership, Seller Leads');
        for (const l of refusals) assert.ok(l.includes('outcome: "not_sent"'), l.trim());
      });

      PRODUCTION.productionSellerCallNegotiation = G.PRODUCTION_SELLER_CALL_NEGOTIATION_ENABLED;
      await check('handler opportunity.currentOffer: ENABLED, reserved blur on a real Seller Leads deal -> 200 confirmed, one PUT, receipt claimed, deal released, lock released', async () => {
        const world = realWorld();
        await reserve(world, OTHER_OPP, 'blur', [{ step: 'offer', requestId: 'neg-offer-ok' }]);
        const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: 400000 }, 'neg-offer-ok'));
        assert.equal(res.statusCode, 200, res.body); assert.equal(body.confirmed, true);
        assert.equal(puts(ev).length, 1); assert.equal(world.opportunity.customFields.find((f) => f.id === CO).fieldValue, 400000);
        assert.equal(ev.filter((e) => e.kind === 'blob.setJSON' && /^[0-9a-f]{64}$/.test(String(e.key))).length, 1, 'exactly one write receipt claimed');
        assert.equal((await barrierStatus(OTHER_OPP)).state, 'clear');
        assert.ok(lockReleased(ev) && noLockHeld());
      });
      await check('handler opportunity.currentOffer: ENABLED, a deal in ANOTHER pipeline -> 403 not_sent OPPORTUNITY_NOT_SELLER_LEADS under the lock, no PUT, deal released', async () => {
        const world = realWorld({ pipelineId: 'offline-other-pipeline' });
        await reserve(world, OTHER_OPP, 'blur', [{ step: 'offer', requestId: 'neg-offer-pipe' }]);
        const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: 400000 }, 'neg-offer-pipe'));
        assert.equal(res.statusCode, 403, res.body); assert.equal(body.outcome, 'not_sent'); assert.equal(body.code, 'OPPORTUNITY_NOT_SELLER_LEADS');
        assert.equal(puts(ev).length, 0); assert.equal(world.opportunity.customFields.length, 0);
        assert.equal((await barrierStatus(OTHER_OPP)).state, 'clear', 'runOwnedWrite settled and released it');
        assert.ok(noLockHeld());
      });
      await check('handler opportunity.currentOffer: ENABLED, no reservation -> 409 not_sent, no PUT', async () => {
        const world = realWorld();
        const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: 400000 }, 'neg-offer-unreserved'));
        assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'not_sent'); assert.equal(puts(ev).length, 0);
      });
      await check('handler opportunity.currentOffer: ENABLED, frozen after a recorded Accept -> refused not_sent, no PUT (economic freeze kept)', async () => {
        const world = realWorld({ oppFields: [{ id: CO, fieldValue: 190000 }], notes: [{ body: outcomeBody(OTHER_OPP, 'accept') }] });
        await reserve(world, OTHER_OPP, 'blur', [{ step: 'offer', requestId: 'neg-offer-frozen' }]);
        const { res, body, ev } = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: 400000 }, 'neg-offer-frozen'));
        assert.equal(res.statusCode, 409, res.body); assert.equal(body.outcome, 'not_sent'); assert.equal(puts(ev).length, 0);
        assert.equal(world.opportunity.customFields.find((f) => f.id === CO).fieldValue, 190000);
        assert.equal((await barrierStatus(OTHER_OPP)).state, 'clear');
      });
      await check('handler note.create: ENABLED, Seller price position for a real contact that owns the deal -> 200, one note, receipt claimed', async () => {
        const world = realWorld();
        const body = negBodies(OTHER_OPP)['Seller price position (price)'];
        const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body }, 'neg-spp'));
        assert.equal(res.statusCode, 200, res.body); assert.equal(world.notes.length, 1); assert.equal(world.notes[0].body, body); assert.equal(claims(ev).length, 1);
      });
      await check('handler note.create: ENABLED, Seller price position naming a deal owned by ANOTHER contact -> refused by the ledger guard, nothing written', async () => {
        const world = realWorld({ owner: PIN_CONTACT });
        const { res, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['Seller price position (price)'] }, 'neg-spp-foreign'));
        assert.notEqual(res.statusCode, 200); assert.equal(world.notes.length, 0); assert.equal(puts(ev).length, 0);
      });
      for (const label of ['readiness OVERRIDDEN', 'readiness invalidation', 'above-Max negotiation override']) {
        await check(`handler note.create: ENABLED, ${label} for a real contact that owns the deal -> 200, one note`, async () => {
          const world = realWorld();
          const body = negBodies(OTHER_OPP)[label];
          const { res } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body }, 'neg-' + label.replace(/\W+/g, '-')));
          assert.equal(res.statusCode, 200, res.body); assert.equal(world.notes.length, 1);
        });
      }
      await check('handler note.create: ENABLED, readiness APPROVED for a real contact -> 403 not_sent by the scope, nothing written', async () => {
        const world = realWorld();
        const { res, body, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: readinessNote('approved', OTHER_OPP) }, 'neg-approved'));
        assert.equal(res.statusCode, 403); assert.equal(body.outcome, 'not_sent'); assert.equal(ev.length, 0);
      });
      await check('handler Pass: ENABLED, reserved note + last touch on a real contact -> both 200; reconcile clears; no stage, contract or other write', async () => {
        const world = realWorld();
        await reserve(world, OTHER_OPP, 'pass', [{ step: 'note', requestId: 'neg-pass-note' }, { step: 'touch', requestId: 'neg-pass-touch' }]);
        const body = negBodies(OTHER_OPP)['outcome pass'];
        const n = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body }, 'neg-pass-note'));
        assert.equal(n.res.statusCode, 200, n.res.body);
        const t = await runWorld(world, fixedEvent('contact.lastCallAttempt', OTHER_CONTACT, { value: at }, 'neg-pass-touch'));
        assert.equal(t.res.statusCode, 200, t.res.body);
        const writes = puts(n.ev.concat(t.ev)).map((e) => `${e.method} ${e.path}`);
        assert.deepEqual(writes, [`POST /contacts/${OTHER_CONTACT}/notes`, `PUT /contacts/${OTHER_CONTACT}`]);
        assert.equal(JSON.parse((await barrierCall(world, { action: 'reconcile', opportunityId: OTHER_OPP })).body).state, 'clear');
      });
      await check('handler note.create: ENABLED, an outcome note with NO reservation -> 409 not_sent, nothing written', async () => {
        const world = realWorld();
        const { res, body, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['outcome pass'] }, 'neg-pass-unreserved'));
        assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'not_sent'); assert.equal(puts(ev).length, 0); assert.equal(world.notes.length, 0);
      });
      await check('handler note.create: ENABLED, an outcome note under a reservation of ANOTHER kind -> 409 not_sent, nothing written', async () => {
        const world = realWorld();
        await reserve(world, OTHER_OPP, 'follow_up', [{ step: 'callback', requestId: 'neg-mix-cb' }, { step: 'callback_note', requestId: 'neg-mix-cbn' }, { step: 'touch', requestId: 'neg-mix-touch' }, { step: 'note', requestId: 'neg-mix-note' }]);
        const { res, body, ev } = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['outcome pass'] }, 'neg-mix-note'));
        assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'not_sent'); assert.equal(puts(ev).length, 0);
        assert.equal(JSON.parse((await barrierCall(world, { action: 'reconcile', opportunityId: OTHER_OPP })).body).state, 'clear');
      });
      await check('handler Follow-Up: ENABLED, reserved callback + callback note + last touch + outcome note on a real contact -> all 200; reconcile clears', async () => {
        const world = realWorld();
        await reserve(world, OTHER_OPP, 'follow_up', [{ step: 'callback', requestId: 'neg-fu-cb' }, { step: 'callback_note', requestId: 'neg-fu-cbn' }, { step: 'touch', requestId: 'neg-fu-touch' }, { step: 'note', requestId: 'neg-fu-note' }]);
        const cbIso = '2026-10-12T17:00:00.000Z';
        const r1 = await runWorld(world, fixedEvent('contact.callback', OTHER_CONTACT, { value: cbIso }, 'neg-fu-cb'));
        assert.equal(r1.res.statusCode, 200, r1.res.body);
        const cbNote = `Callback scheduled for ${load('callbackWrite').formatCallbackTime(cbIso)}`;
        const r2 = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: cbNote }, 'neg-fu-cbn'));
        assert.equal(r2.res.statusCode, 200, r2.res.body);
        const r3 = await runWorld(world, fixedEvent('contact.lastCallAttempt', OTHER_CONTACT, { value: at }, 'neg-fu-touch'));
        assert.equal(r3.res.statusCode, 200, r3.res.body);
        const r4 = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['outcome follow_up'] }, 'neg-fu-note'));
        assert.equal(r4.res.statusCode, 200, r4.res.body);
        assert.equal(world.notes.length, 2);
        assert.equal(JSON.parse((await barrierCall(world, { action: 'reconcile', opportunityId: OTHER_OPP })).body).state, 'clear');
      });
      await check('handler contact.callback: ENABLED, no reservation -> 409 not_sent, no PUT', async () => {
        const world = realWorld();
        const { res, body, ev } = await runWorld(world, fixedEvent('contact.callback', OTHER_CONTACT, { value: '2026-10-12T17:00:00.000Z' }, 'neg-cb-unreserved'));
        assert.equal(res.statusCode, 409); assert.equal(body.outcome, 'not_sent'); assert.equal(puts(ev).length, 0);
      });
      await check('handler Accept: ENABLED, reserved offer + accept note + last touch on a real deal -> all 200, accepted price equals the confirmed Current Offer; reconcile clears; no stage or contract write', async () => {
        const world = realWorld({ inv104Override: true });   // INV-104: a current readiness override, as the operator records first
        await reserve(world, OTHER_OPP, 'accept', [{ step: 'offer', requestId: 'neg-acc-offer' }, { step: 'note', requestId: 'neg-acc-note' }, { step: 'touch', requestId: 'neg-acc-touch' }]);
        const o = await runWorld(world, fixedEvent('opportunity.currentOffer', OTHER_OPP, { value: SNAPSHOT.currentOffer }, 'neg-acc-offer'));
        assert.equal(o.res.statusCode, 200, o.res.body);
        const n = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['outcome accept'] }, 'neg-acc-note'));
        assert.equal(n.res.statusCode, 200, n.res.body);
        const t = await runWorld(world, fixedEvent('contact.lastCallAttempt', OTHER_CONTACT, { value: at }, 'neg-acc-touch'));
        assert.equal(t.res.statusCode, 200, t.res.body);
        const writes = puts(o.ev.concat(n.ev, t.ev)).map((e) => `${e.method} ${e.path}`);
        assert.deepEqual(writes, [`PUT /opportunities/${OTHER_OPP}`, `POST /contacts/${OTHER_CONTACT}/notes`, `PUT /contacts/${OTHER_CONTACT}`], 'no stage, contract or other write');
        assert.equal(world.opportunity.pipelineStageId, undefined, 'stage untouched');
        assert.equal(JSON.parse((await barrierCall(world, { action: 'reconcile', opportunityId: OTHER_OPP })).body).state, 'clear');
      });
      await check('handler Accept: ENABLED, an accept note whose price differs from the confirmed Current Offer -> refused, nothing written', async () => {
        const world = realWorld({ oppFields: [{ id: CO, fieldValue: 400000 }] });
        await reserve(world, OTHER_OPP, 'accept', [{ step: 'offer', requestId: 'neg-accx-offer' }, { step: 'note', requestId: 'neg-accx-note' }, { step: 'touch', requestId: 'neg-accx-touch' }]);
        const n = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['outcome accept'] }, 'neg-accx-note'));
        assert.notEqual(n.res.statusCode, 200); assert.equal(world.notes.length, 0); assert.equal(puts(n.ev).length, 0);
        assert.equal(JSON.parse((await barrierCall(world, { action: 'reconcile', opportunityId: OTHER_OPP })).body).state, 'clear');
      });
      await check('handler: ENABLED still refuses a stage transition and a contract-send note on a real deal, before any Blob/GHL', async () => {
        const world = realWorld();
        const s = await runWorld(world, fixedEvent('opportunity.underContractStage', OTHER_OPP, VALID_ARGS['opportunity.underContractStage'], 'neg-stage'));
        assert.equal(s.res.statusCode, 403); assert.equal(s.ev.length, 0);
        const c = await runWorld(world, fixedEvent('note.create', OTHER_CONTACT, { body: MANUAL_SEND_BODY }, 'neg-send'));
        assert.equal(c.res.statusCode, 403); assert.equal(c.ev.length, 0);
      });
      await check('handler: ENABLED, no session or wrong Origin -> refused before the scope, nothing written', async () => {
        const world = realWorld();
        const e1 = fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['Seller price position (price)'] }, 'neg-noauth');
        delete e1.headers.authorization;
        const r1 = await runWorld(world, e1);
        assert.ok(r1.res.statusCode === 401 || r1.res.statusCode === 403); assert.equal(puts(r1.ev).length, 0);
        const e2 = fixedEvent('note.create', OTHER_CONTACT, { body: negBodies(OTHER_OPP)['Seller price position (price)'] }, 'neg-origin');
        e2.headers.origin = 'https://evil.example';
        const r2 = await runWorld(world, e2);
        assert.equal(r2.res.statusCode, 403); assert.equal(puts(r2.ev).length, 0); assert.equal(world.notes.length, 0);
      });
    } finally {
      PRODUCTION.productionSellerCallNegotiation = savedNeg;
      PRODUCTION.productionProofScope = savedLive.scope; PRODUCTION.contractProductionEnabled = savedLive.contract; PRODUCTION.stages.underContract = savedLive.stage; PRODUCTION.productionCallLog = savedLive.callLog;
    }
  }
  console.log(`production-write-scope checks=${checks} failures=${failures}`);
  process.exitCode = failures ? 1 : 0;
})();
