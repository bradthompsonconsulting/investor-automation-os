/**
 * INV-104 (Bones 2026-11-10 minimum correction scope) -- an unsupported or unauthorized Current Offer is never recorded
 * as accepted merely because its amount matches the saved offer. Offline.
 *
 * The REAL write-note-guard `validateLedgerNote` (server acceptance and readiness-decision boundary), the REAL shared
 * readiness derivation (lib/authoritative-offer-readiness.ts) and the REAL Seller Call accept-write and write-command
 * modules run against an in-memory GHL boundary seeded from the existing OFFER_READY fixture
 * (scripts/harness/seller-call-offer-ready-fixture.cjs: every evidence note built by the app's own formatters, the real
 * policy values). Synthetic records only. Nothing leaves the process.
 *
 *   T1  unsupported $918,273 Current Offer, NOT_READY                         -> accept REFUSED (acceptance_not_authorized)
 *   T2  the same with a browser snapshot claiming OFFER_READY                 -> REFUSED (the claim is never consulted)
 *   T3  evidence becomes stale: ARV moves after approval / a newer seller-price note after an override -> REFUSED
 *   T4  override missing, mismatched or durably invalidated                    -> REFUSED
 *   T5  a CURRENT override on a NOT_READY deal                                 -> accept ALLOWED (existing path)
 *   T6  "approved" without objective readiness: the decision write is REFUSED; "approved" never elevates an accept
 *   T7  objectively ready deal                                                 -> accept ALLOWED
 *   T8  wrong ownership / wrong price / agreement already recorded             -> REFUSED (existing guards, unchanged)
 *   T9  contact or policy read failure                                         -> REFUSED (fail closed)
 *   T10 Current Offer saved, acceptance refused -> stage acceptance_refused: "saved ... NOT recorded"; other failures unchanged
 *   D   readiness decision writes: current approved / override accepted; stale / reasonless / mismatched refused
 */
'use strict';
process.env.IAOS_ENV = 'test';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const APP = path.resolve(__dirname, '..');
Module._extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);
Module._resolveFilename = ((original) => function (name, parent, ...rest) {
  if (name.startsWith('.') && parent) {
    for (const ext of ['.ts', '.tsx']) { const c = path.resolve(path.dirname(parent.filename), name + ext); if (fs.existsSync(c)) return c; }
  }
  return original.call(this, name, parent, ...rest);
})(Module._resolveFilename);
global.window = global.window || { location: { origin: 'https://proof.example.invalid' } };

const FX = require('./harness/seller-call-offer-ready-fixture.cjs');
const cfg = require(path.join(APP, 'shared/ghl-config.ts'));
const guard = require(path.join(APP, 'netlify/functions/lib/write-note-guard.ts'));
const AR = require(path.join(APP, 'src/lib/authoritative-offer-readiness.ts'));
const OUT = require(path.join(APP, 'src/lib/seller-call-outcome.ts'));
const CAR = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const ACC = require(path.join(APP, 'src/lib/seller-call-accept-writes.ts'));
const WC = require(path.join(APP, 'src/lib/write-command.ts'));
const CONFIG = cfg.getConfig('test');
const LOC = CONFIG.locationId;
const IDS = {
  customValues: CONFIG.customValues,
  opportunity: { arv: CONFIG.opportunityFacts.arv, repairs: CONFIG.opportunityFacts.repairs, askingPrice: CONFIG.opportunityFacts.askingPrice, assignmentMode: CONFIG.opportunityFields.assignmentMode },
  contact: { arv: CONFIG.fields.arv, repairs: CONFIG.fields.estimatedRepairs, askingPrice: CONFIG.fields.askingPrice },
};

let checks = 0, failures = 0;
async function check(name, fn) {
  checks += 1;
  try { await fn(); console.log('PASS  ' + name); } catch (e) { failures += 1; console.log('FAIL  ' + name + ' -- ' + (e && e.message)); }
}

/** One synthetic deal: the fixture's OFFER_READY records, mutable per case. */
function world({ ready = true, currentOffer = null, arv = FX.ARV } = {}) {
  FX.reset({ currentOffer });
  const w = {
    contactId: FX.CONTACT, oppId: FX.OPP, arv, currentOffer,
    notes: FX.state.notes.map((n) => ({ ...n })),
    contactFields: FX.state.contactFields.map((f) => ({ ...f })),
    oppContact: FX.CONTACT,
    failContact: false, failPolicy: false, sent: [],
  };
  if (!ready) {   // T1's deal: no ARV approval, no repairs, no carriers -- nothing established
    w.notes = w.notes.filter((n) => n.id === 'ready-n-seed');
    w.contactFields = [];
  }
  return w;
}
function boundaryOf(w) {
  const opp = () => ({ id: w.oppId, contactId: w.oppContact, locationId: LOC, customFields: [
    ...(w.arv === null ? [] : [{ id: FX.IDS.oppArv, fieldValue: w.arv }]),
    { id: FX.IDS.assignmentMode, fieldValue: 'Standard Minimum' },
    ...(w.currentOffer === null ? [] : [{ id: FX.IDS.currentOffer, fieldValue: w.currentOffer }]),
  ] });
  return {
    async contact(id) {
      if (w.failContact) throw new Error('GHL request refused (503)');
      return { id, locationId: LOC, firstName: FX.FIRST, lastName: 'Fixture', address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701', customFields: w.contactFields.map((f) => ({ ...f })) };
    },
    async opportunity(id) { if (id !== w.oppId) throw new Error('unknown opportunity'); return opp(); },
    async notes() { return w.notes.map((n) => ({ ...n })); },
    async policyValues() { if (w.failPolicy) throw new Error('Policy readback is ambiguous'); return FX.POLICY_VALUES.map((v) => ({ ...v })); },
    /* Bones R3 ACCEPT: no Underwriting operation on this deal (same-deal precedence is covered in test-repairs-approval-parity). */
    async repairAuthority() { return { kind: 'clear' }; },
    async note(id, body) { w.sent.push(body); return { id: 'sent' }; },
    async call() { throw new Error('unmodelled call'); },
  };
}
const live = (w) => AR.deriveAuthoritativeReadiness({ opportunity: { id: w.oppId, customFields: [
  ...(w.arv === null ? [] : [{ id: FX.IDS.oppArv, fieldValue: w.arv }]), { id: FX.IDS.assignmentMode, fieldValue: 'Standard Minimum' },
  ...(w.currentOffer === null ? [] : [{ id: FX.IDS.currentOffer, fieldValue: w.currentOffer }])] },
  contact: { address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701', customFields: w.contactFields }, notes: w.notes, policyValues: FX.POLICY_VALUES, ids: IDS, opportunityFieldShape: 'singular' });
const acceptNote = (w, claim = 'NOT_READY', at = '2026-11-10T16:00:00.000Z') => OUT.formatOutcomeNote({ opportunityId: w.oppId, kind: 'accept', at, operator: null, followUpAt: null, reason: null,
  snapshot: { sellerPosition: null, currentOffer: w.currentOffer, targetAcquisitionPrice: null, maxSupportedOffer: null, expectedSpread: null, arv: w.arv, repairs: null, readinessStatus: claim } });
const decisionNote = (w, kind, reason, at = '2026-11-10T15:30:00.000Z', snapshot) => CAR.formatReadinessHumanActionNote({ opportunityId: w.oppId, at, operator: null, kind, reason,
  snapshot: snapshot ?? live(w).snapshot });
const addNote = (w, id, body, dateAdded = '2026-11-10T15:31:00.000Z') => w.notes.push({ id, body, dateAdded });
async function refusedWith(promise, code) {
  try { await promise; } catch (e) {
    assert.ok(e instanceof guard.LedgerNoteRefused, 'a LedgerNoteRefused, got: ' + (e && e.message));
    assert.equal(e.code, code); return e;
  }
  throw new Error('expected a refusal; the note was allowed');
}
const validate = (w, body) => guard.validateLedgerNote(boundaryOf(w), w.contactId, body, 'brad@example.invalid');

(async () => {
  await check('T0 fixture: the seeded deal is objectively OFFER_READY on the shared derivation; the stripped deal is NOT_READY', async () => {
    const r = live(world({ currentOffer: 400000 })); assert.ok(r.ok); assert.equal(r.objectiveStatus, 'OFFER_READY'); assert.equal(r.readiness.effectiveStatus, 'OFFER_READY');
    const n = live(world({ ready: false, currentOffer: 918273, arv: null })); assert.ok(n.ok); assert.equal(n.objectiveStatus, 'NOT_READY');
  });
  await check('T1 unsupported $918,273 Current Offer on a NOT_READY deal: the matching-price accept is REFUSED (acceptance_not_authorized), nothing written', async () => {
    const w = world({ ready: false, currentOffer: 918273, arv: null });
    const e = await refusedWith(validate(w, acceptNote(w, 'NOT_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
    assert.match(e.message, /not Offer Ready on its current records/); assert.ok(e.reasons.length > 0); assert.deepEqual(w.sent, []);
  });
  await check('T2 the same accept with the browser snapshot claiming OFFER_READY is REFUSED: the submitted status is never authority', async () => {
    const w = world({ ready: false, currentOffer: 918273, arv: null });
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T3a stale evidence: the opportunity ARV moved after its approval (approval no longer matches) -> REFUSED', async () => {
    const w = world({ currentOffer: 400000, arv: 700000 });
    assert.equal(live(w).objectiveStatus, 'NOT_READY');
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T3b stale decision: a current override, then a NEWER seller-price note -> the override is stale and the accept is REFUSED', async () => {
    const w = world({ currentOffer: 400000 });
    w.notes = w.notes.filter((n) => n.id !== 'ready-n-arv');   // NOT_READY: no ARV approval on record
    addNote(w, 'ov', decisionNote(w, 'overridden', 'Seller confirmed verbally; recorded later'));
    assert.equal(live(w).readiness.effectiveStatus, 'OFFER_READY');
    addNote(w, 'sp2', CAR.formatSellerPricePositionNote({ opportunityId: w.oppId, at: '2026-11-10T15:45:00.000Z', operator: null, kind: 'price', price: 430000 }), '2026-11-10T15:45:00.000Z');
    const r = live(w); assert.equal(r.decision.current, false); assert.equal(r.objectiveStatus, 'NOT_READY');
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T4a no override at all on a NOT_READY deal -> REFUSED', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T4b an override whose evidence snapshot does not match the current records -> not current -> REFUSED', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    const s = live(w).snapshot; const wrong = { ...s, repairsCondition: { ...s.repairsCondition, amount: 99999 } };
    addNote(w, 'ov', decisionNote(w, 'overridden', 'reason', undefined, wrong));
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T4c a durably invalidated override -> REFUSED, even though its snapshot matches again', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    const at = '2026-11-10T15:30:00.000Z';
    addNote(w, 'ov', decisionNote(w, 'overridden', 'reason', at));
    addNote(w, 'inv', CAR.formatReadinessDecisionInvalidationNote({ opportunityId: w.oppId, at: '2026-11-10T15:40:00.000Z', operator: null, decisionAt: at, reasons: ['observed mismatch'] }));
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T5 a CURRENT override on a NOT_READY deal: the existing authorized path -- the accept is ALLOWED', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    addNote(w, 'ov', decisionNote(w, 'overridden', 'Seller confirmed verbally; recorded later'));
    await validate(w, acceptNote(w, 'OFFER_READY'));
  });
  await check('T6a "approved" on a NOT_READY deal: the decision write is REFUSED (approved never manufactures readiness)', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    const e = await refusedWith(validate(w, decisionNote(w, 'approved', null)), guard.READINESS_DECISION_REFUSED);
    assert.match(e.message, /approved/);
  });
  await check('T6b an "approved" note already on record never elevates a NOT_READY accept -> REFUSED', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    addNote(w, 'ap', decisionNote(w, 'approved', null));
    await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('T7 an objectively ready deal: the matching-price accept is ALLOWED (with or without a current "approved")', async () => {
    const w = world({ currentOffer: 400000 }); await validate(w, acceptNote(w, 'OFFER_READY'));
    const w2 = world({ currentOffer: 400000 }); addNote(w2, 'ap', decisionNote(w2, 'approved', null)); await validate(w2, acceptNote(w2, 'OFFER_READY'));
  });
  await check('T8 existing guards unchanged: wrong ownership, a non-matching price and an already-recorded agreement are REFUSED on a ready deal', async () => {
    const w = world({ currentOffer: 400000 }); w.oppContact = 'someoneElse';
    await assert.rejects(validate(w, acceptNote(w)), /another contact/);
    const w2 = world({ currentOffer: 400000 }); const body = acceptNote({ ...w2, currentOffer: 399999 });
    await assert.rejects(validate(w2, body), /must match confirmed Current Offer/);
    const w3 = world({ currentOffer: 400000 }); addNote(w3, 'acc', acceptNote(w3, 'OFFER_READY', '2026-11-10T15:00:00.000Z'));
    await assert.rejects(validate(w3, acceptNote(w3)), /already recorded/);
  });
  await check('T9 evidence read failure fails closed: the contact or the policy cannot be read -> REFUSED on a ready deal', async () => {
    const w = world({ currentOffer: 400000 }); w.failContact = true;
    const e = await refusedWith(validate(w, acceptNote(w, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED); assert.match(e.message, /contact could not be read/);
    const w2 = world({ currentOffer: 400000 }); w2.failPolicy = true;
    const e2 = await refusedWith(validate(w2, acceptNote(w2, 'OFFER_READY')), guard.ACCEPTANCE_NOT_AUTHORIZED); assert.match(e2.message, /policy could not be read/);
  });
  await check('T9b unreadable records fail closed in the derivation itself (no notes array / no policy array / no deal)', async () => {
    for (const bad of [{ notes: null }, { policyValues: null }, { opportunity: null }]) {
      const r = AR.deriveAuthoritativeReadiness({ opportunity: { id: 'x', customFields: [] }, contact: {}, notes: [], policyValues: [], ids: IDS, ...bad });
      assert.equal(r.ok, false, JSON.stringify(Object.keys(bad)));
    }
  });
  await check('T10 Current Offer saved, acceptance refused: stage acceptance_refused -- "saved ... NOT recorded", Agreement Reached not recorded, nothing else sent', async () => {
    const calls = [];
    const refused = new WC.WriteRefusedError('The agreement was not recorded: the deal is not Offer Ready on its current records (Seller price position is UNKNOWN).', 'acceptance_not_authorized', ['Seller price position is UNKNOWN']);
    const r = await ACC.runConfirmAcceptWrites({
      setCurrentOffer: async (o, v) => { calls.push(['offer', v]); return { ok: true }; },
      createNote: async () => { calls.push(['note']); throw refused; },
      setLastCallAttempt: async () => { calls.push(['touch']); return {}; },
    }, { contactId: 'c', opportunityId: 'o', offerValue: 918273, note: 'n', at: '2026-11-10T16:00:00.000Z' });
    assert.equal(r.stage, 'acceptance_refused'); assert.equal(r.acceptanceRecorded, false); assert.equal(r.offerSaved, true);
    assert.match(r.message, /Current Offer \$918,273 is saved on this deal, but the agreement was NOT recorded\./);
    assert.match(r.message, /Agreement Reached was not recorded and nothing else was sent\./);
    assert.deepEqual(calls.map((c) => c[0]), ['offer', 'note'], 'no call timestamp after a refused acceptance');
  });
  await check('T10b other note failures are unchanged: a plain error or another refusal code stays note_failed ("may or may not")', async () => {
    for (const err of [new Error('network down'), new WC.WriteRefusedError('Nothing was sent', 'something_else', [])]) {
      const r = await ACC.runConfirmAcceptWrites({ setCurrentOffer: async () => ({ ok: true }), createNote: async () => { throw err; }, setLastCallAttempt: async () => ({}) },
        { contactId: 'c', opportunityId: 'o', offerValue: 1, note: 'n', at: 'x' });
      assert.equal(r.stage, 'note_failed'); assert.match(r.message, /may or may not have been recorded/);
    }
  });
  await check('T10c write client: a 409 not_sent reply with a code becomes WriteRefusedError (same message, still an Error); other failures stay plain Errors', async () => {
    const realFetch = global.fetch;
    require(path.join(APP, 'src/lib/app-write-session.ts')).setAppWriteSession({ token: 'h.' + Buffer.from(JSON.stringify({ sub: 'brad@example.invalid' })).toString('base64url') + '.s', expiresAt: '2099-01-01T00:00:00.000Z' });
    const reply = (status, body) => { global.fetch = async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }); };
    try {
      reply(409, { outcome: 'not_sent', error: 'The agreement was not recorded: x.', code: 'acceptance_not_authorized', reasons: ['a', 7] });
      const e = await WC.confirmedCommand('note.create', 'c', { body: 'b' }, 'rid-1').then(() => null, (x) => x);
      assert.ok(e instanceof WC.WriteRefusedError && e instanceof Error); assert.equal(e.message, 'The agreement was not recorded: x.'); assert.equal(e.code, 'acceptance_not_authorized'); assert.deepEqual(e.reasons, ['a']);
      reply(409, { outcome: 'indeterminate', error: 'maybe' });
      const e2 = await WC.confirmedCommand('note.create', 'c', { body: 'b' }, 'rid-2').then(() => null, (x) => x);
      assert.ok(e2 instanceof Error && !(e2 instanceof WC.WriteRefusedError)); assert.equal(e2.message, 'maybe');
    } finally { global.fetch = realFetch; }
  });
  await check('D1 readiness decision writes: a CURRENT "approved" on a ready deal and a CURRENT override with its reason on a NOT_READY deal are accepted', async () => {
    const w = world({ currentOffer: 400000 }); await validate(w, decisionNote(w, 'approved', null));
    const w2 = world({ currentOffer: 400000 }); w2.notes = w2.notes.filter((n) => n.id !== 'ready-n-seller-price'); await validate(w2, decisionNote(w2, 'overridden', 'Seller confirmed verbally'));
  });
  await check('D2 a decision whose snapshot does not match the current records is REFUSED (stale at write time)', async () => {
    const w = world({ currentOffer: 400000 }); const s = live(w).snapshot;
    await refusedWith(validate(w, decisionNote(w, 'approved', null, undefined, { ...s, arv: { ...s.arv, amount: 1 } })), guard.READINESS_DECISION_REFUSED);
  });
  await check('D3 a decision older than an evidence note on record is REFUSED (newer evidence makes it stale)', async () => {
    const w = world({ currentOffer: 400000 });
    await refusedWith(validate(w, decisionNote(w, 'approved', null, '2026-09-30T14:00:00.000Z')), guard.READINESS_DECISION_REFUSED);
  });
  await check('D4 an override with a blank reason is REFUSED (by the parser or the guard -- never accepted)', async () => {
    const w = world({ currentOffer: 400000 }); w.notes = w.notes.filter((n) => n.id !== 'ready-n-seller-price');
    const body = decisionNote(w, 'overridden', '   ');
    await assert.rejects(validate(w, body));
  });
  await check('D5 Production still refuses an "approved" readiness note first (production-write-scope, unchanged)', async () => {
    const src = fs.readFileSync(path.join(APP, 'netlify/functions/lib/production-write-scope.ts'), 'utf8');
    assert.ok(/parseReadinessHumanActionNote[^\n]*allow:[^\n]*overridden/.test(src) || /"approved" stays refused/.test(src), 'the Production approved refusal is still in place');
  });
  await check('S static: the acceptance check reads fresh contact + policy + notes and never consults the browser snapshot readinessStatus', async () => {
    const src = fs.readFileSync(path.join(APP, 'netlify/functions/lib/write-note-guard.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.ok(!/readinessStatus/.test(src), 'the guard never reads snapshot.readinessStatus');
    assert.ok(/authority\.readiness\.effectiveStatus !== "OFFER_READY"/.test(src));
    assert.ok(/boundary\.contact\(contactId\)/.test(src) && /boundary\.policyValues\(\)/.test(src));
  });

  const FLOOR = 24;
  if (checks < FLOOR) { failures += 1; console.log(`FAIL  check floor -- ${checks} checks ran, the floor is ${FLOOR}`); }
  console.log(`INV-104 acceptance safety: ${checks - failures}/${checks} checks passed`);
  process.exitCode = failures ? 1 : 0;
})().catch((e) => { console.log('FAIL  suite aborted -- ' + (e && e.stack)); process.exitCode = 1; });
