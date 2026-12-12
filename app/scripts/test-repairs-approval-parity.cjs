/**
 * Repairs approval, client/server PARITY (Jeff's integration blocker; Captain 2026-11-21). Offline, synthetic.
 *
 * Seller Call (the page) and the server (B15-05 / INV-104 `deriveAuthoritativeReadiness`, used by the REAL write-note-guard
 * for Agreement accepts and readiness decisions) must agree whether the selected deal's EXACT repair amount is approved.
 * Both now call the one shared rule (lib/repair-approval-ledger.ts `repairApprovalState`).
 *
 *   A  for every case Jess named -- $0, cents, blank, a direct GHL amount, an amount edited after approval, another
 *      deal's approval, the legacy contact seed, valid Test evidence, Test evidence naming another contact -- the
 *      page's computation (the same parse and rule SellerCallWorkspace runs, list-shaped Opportunity fields) and the
 *      server's derivation (both field shapes) give the SAME approved flag, the expected one; and the server's
 *      readiness category follows it
 *   B  the decision that matters: on an otherwise Offer Ready deal with its repair total ON THE DEAL, the server
 *      ALLOWS the Agreement accept when that exact amount is approved ($40,000.49; $0), REFUSES it when it is not
 *      (acceptance_not_authorized, nothing sent), and the legacy contact-seed deal is unchanged (allowed)
 *
 *   node scripts/test-repairs-approval-parity.cjs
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
const L = require(path.join(APP, 'src/lib/repair-approval-ledger.ts'));
const R = require(path.join(APP, 'src/lib/underwriting/resolver.ts'));
const SERVER_EVIDENCE = require(path.join(APP, 'netlify/functions/lib/repair-evidence.ts'));
const CONFIG = cfg.getConfig('test');
const LOC = CONFIG.locationId;
const IDS = {
  customValues: CONFIG.customValues,
  opportunity: { arv: CONFIG.opportunityFacts.arv, repairs: CONFIG.opportunityFacts.repairs, askingPrice: CONFIG.opportunityFacts.askingPrice, assignmentMode: CONFIG.opportunityFields.assignmentMode },
  contact: { arv: CONFIG.fields.arv, repairs: CONFIG.fields.estimatedRepairs, askingPrice: CONFIG.fields.askingPrice },
};

let checks = 0, failures = 0;
async function check(name, fn) { checks += 1; try { await fn(); console.log('PASS  ' + name); } catch (e) { failures += 1; console.log('FAIL  ' + name + ' -- ' + (e && e.message)); } }

const T1 = '2026-11-20T15:00:00.000Z';
const ledger = (opp, amount, at = T1) => ({ id: `l-${opp}-${amount}`, dateAdded: at, body: L.formatRepairApprovalNote({ opportunityId: opp, amount, kind: 'underwriting_approve', at, operator: null }) });
const evidence = (opp, contact, total, at = T1) => ({ id: `e-${total}`, dateAdded: at, body: SERVER_EVIDENCE.renderEvidence({ opId: 'op-1', admittedAt: at },
  SERVER_EVIDENCE.validatePayload({ opportunityId: opp, contactId: contact, operator: 'brad', total, complete: true, lineCount: 3, basisDigest: 'c'.repeat(64) })) });

/** One synthetic deal: the fixture's OFFER_READY records, with the repairs moved as each case says. */
function world({ dealRepairs = undefined, seed = false, extraNotes = [], currentOffer = 400000, authority = {} } = {}) {
  FX.reset({ currentOffer });
  return {
    contactId: FX.CONTACT, oppId: FX.OPP, arv: FX.ARV, currentOffer, dealRepairs, authority,
    notes: [...FX.state.notes.map((n) => ({ ...n })), ...extraNotes],
    contactFields: seed ? FX.state.contactFields.map((f) => ({ ...f })) : [],
    sent: [],
  };
}
const oppFieldsSingular = (w) => [{ id: FX.IDS.oppArv, fieldValue: w.arv }, { id: FX.IDS.assignmentMode, fieldValue: 'Standard Minimum' },
  ...(w.dealRepairs === undefined ? [] : [{ id: IDS.opportunity.repairs, fieldValue: w.dealRepairs }]), { id: FX.IDS.currentOffer, fieldValue: w.currentOffer }];
const oppFieldsList = (w) => [{ id: FX.IDS.oppArv, fieldValueNumber: w.arv }, { id: FX.IDS.assignmentMode, fieldValueString: 'Standard Minimum' },
  ...(w.dealRepairs === undefined ? [] : [{ id: IDS.opportunity.repairs, fieldValueNumber: w.dealRepairs }]), { id: FX.IDS.currentOffer, fieldValueNumber: w.currentOffer }];
const contactOf = (w) => ({ id: w.contactId, locationId: LOC, firstName: FX.FIRST, lastName: 'Fixture', address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701', customFields: w.contactFields.map((f) => ({ ...f })) });
function boundaryOf(w) {
  return {
    async contact() { return contactOf(w); },
    async opportunity(id) { if (id !== w.oppId) throw new Error('unknown opportunity'); return { id: w.oppId, contactId: w.contactId, locationId: LOC, customFields: oppFieldsSingular(w) }; },
    async notes() { return w.notes.map((n) => ({ ...n })); },
    async policyValues() { return FX.POLICY_VALUES.map((v) => ({ ...v })); },
    /* Bones R3 ACCEPT: the deal's Underwriting authority verdict, per deal id (default: no Underwriting operation). */
    async repairAuthority(id) { return w.authority[id] ?? { kind: 'clear' }; },
    async note(id, body) { w.sent.push(body); return { id: 'sent' }; },
    async call() { throw new Error('unmodelled call'); },
  };
}
/** The PAGE's computation: SellerCallWorkspace parses the list-shaped Opportunity row and the contact seeds, then calls
 *  the shared rule with the selected deal, the page's contact and the contact's notes -- exactly these calls. */
function pageApproved(w) {
  const oppValues = R.parseOpportunityValues(oppFieldsList(w), IDS.opportunity);
  const seeds = R.parseContactSeeds(w.contactFields, IDS.contact);
  return L.repairApprovalState({ opportunityId: w.oppId, contactId: w.contactId, oppRepairs: oppValues.repairs.kind === 'value' ? oppValues.repairs.value : null, seedRepairs: seeds.repairs, notes: w.notes,
    ...(w.authority[w.oppId] ? { authority: w.authority[w.oppId] } : {}) }).kind === 'approved';
}
const server = (w, shape) => AR.deriveAuthoritativeReadiness({ opportunity: { id: w.oppId, contactId: w.contactId, customFields: shape === 'singular' ? oppFieldsSingular(w) : oppFieldsList(w) },
  contact: contactOf(w), notes: w.notes, policyValues: FX.POLICY_VALUES, ids: IDS, opportunityFieldShape: shape, ...(w.authority[w.oppId] ? { repairAuthority: w.authority[w.oppId] } : {}) });
const acceptNote = (w) => OUT.formatOutcomeNote({ opportunityId: w.oppId, kind: 'accept', at: '2026-11-21T16:00:00.000Z', operator: null, followUpAt: null, reason: null,
  snapshot: { sellerPosition: null, currentOffer: w.currentOffer, targetAcquisitionPrice: null, maxSupportedOffer: null, expectedSpread: null, arv: w.arv, repairs: null, readinessStatus: 'OFFER_READY' } });
const validate = (w) => guard.validateLedgerNote(boundaryOf(w), w.contactId, acceptNote(w), 'brad@example.invalid');

(async () => {
  const O = FX.OPP, C = FX.CONTACT;
  const CASES = [
    ['approved $40,000.49 on the deal', { dealRepairs: 40000.49, extraNotes: [ledger(O, 40000.49)] }, true],
    ['approved $0 on the deal', { dealRepairs: 0, extraNotes: [ledger(O, 0)] }, true],
    ['blank (no deal total, no seed)', {}, false],
    ['a direct GHL amount ($40,000, no approval)', { dealRepairs: 40000 }, false],
    ['edited after approval ($45,000 now, $40,000 approved)', { dealRepairs: 45000, extraNotes: [ledger(O, 40000)] }, false],
    ["another deal's approval of the same amount", { dealRepairs: 40000, extraNotes: [ledger('other-opp', 40000)] }, false],
    ['the legacy contact seed ($40,000, no deal total)', { seed: true }, true],
    ['valid Test evidence for this deal and $40,000', { dealRepairs: 40000, extraNotes: [evidence(O, C, 40000)] }, true],
    ['Test evidence naming another contact', { dealRepairs: 40000, extraNotes: [evidence(O, 'someone-else', 40000)] }, false],
  ];
  for (const [name, opts, expected] of CASES) {
    await check(`A ${name}: page and server agree (approved=${expected}); the server's repairs category follows`, async () => {
      const w = world(opts);
      const page = pageApproved(w);
      const s1 = server(w, 'singular'); const s2 = server(w, 'list');
      assert.ok(s1.ok && s2.ok, 'server derivation ok');
      assert.deepEqual([page, s1.snapshot.repairsCondition.approved, s2.snapshot.repairsCondition.approved], [expected, expected, expected]);
      const amount = s1.snapshot.repairsCondition.amount;
      assert.equal(s1.readiness.categories.repairs_condition, expected && amount !== null ? 'SUPPORTED' : 'UNKNOWN');
    });
  }
  /* P -- same-deal precedence (Bones R3 ACCEPT): an unresolved Underwriting save on THIS deal, or an unreadable
     authority, keeps repairs unapproved on the page AND in the actual acceptance path, whatever is on file; another
     deal's unresolved save changes nothing here; Test evidence counts only when the reader says checked for that total. */
  const refusedAccept = async (w) => { let e = null; try { await validate(w); } catch (x) { e = x; } return e instanceof guard.LedgerNoteRefused && e.code === guard.ACCEPTANCE_NOT_AUTHORIZED && w.sent.length === 0; };
  const PREC = [
    ['an unresolved save (Verification pending) beats an OLDER ledger approval of the same amount', { dealRepairs: 40000.49, extraNotes: [ledger(O, 40000.49)], authority: { [O]: { kind: 'unresolved', stage: 'verification' } } }],
    ['an unresolved save (Saving) beats a NEWER Seller Call confirmation', { dealRepairs: 40000, extraNotes: [{ id: 'l-newer-confirm', dateAdded: '2026-11-22T23:59:00.000Z', body: L.formatRepairApprovalNote({ opportunityId: O, amount: 40000, kind: 'confirmed_existing', at: '2026-11-22T23:59:00.000Z', operator: null }) }], authority: { [O]: { kind: 'unresolved', stage: 'saving' } } }],
    ['Needs review beats the legacy contact seed', { seed: true, authority: { [O]: { kind: 'unresolved', stage: 'review' } } }],
    ['an unreadable authority (active environment) is unverified, even with an approval on file', { dealRepairs: 0, extraNotes: [ledger(O, 0)], authority: { [O]: { kind: 'unreadable' } } }],
    ['valid Test evidence for $40,000 while the reader says checked for ANOTHER total ($30,000) does not approve', { dealRepairs: 40000, extraNotes: [evidence(O, C, 40000)], authority: { [O]: { kind: 'checked', total: 30000 } } }],
    ['valid Test evidence for $40,000 with NO verified Underwriting record (clear) does not approve', { dealRepairs: 40000, extraNotes: [evidence(O, C, 40000)], authority: { [O]: { kind: 'clear' } } }],
  ];
  for (const [name, opts] of PREC) {
    await check(`P ${name}: page and server both NOT approved; the accept is REFUSED, nothing sent`, async () => {
      const w = world(opts);
      assert.equal(pageApproved(w), false); assert.equal(server(w, 'singular').snapshot.repairsCondition.approved, false);
      assert.ok(await refusedAccept(w), 'refused');
    });
  }
  await check('P valid Test evidence for $40,000 with the reader CHECKED at $40,000: page and server approved; the accept is ALLOWED', async () => {
    const w = world({ dealRepairs: 40000, extraNotes: [evidence(O, C, 40000)], authority: { [O]: { kind: 'checked', total: 40000 } } });
    assert.equal(pageApproved(w), true); assert.equal(server(w, 'singular').objectiveStatus, 'OFFER_READY'); await validate(w);
  });
  await check("P ANOTHER deal's unresolved save does not affect this deal: approved, the accept is ALLOWED", async () => {
    const w = world({ dealRepairs: 40000.49, extraNotes: [ledger(O, 40000.49)], authority: { 'other-opp': { kind: 'unresolved', stage: 'verification' } } });
    assert.equal(pageApproved(w), true); await validate(w);
  });
  await check('P the reader\'s answers map to verdicts: saving / pending_verification / needs_review unresolved; checked; ONLY none and no_recorded_approval clear; every other not_verified (a current Underwriting approval that does not validate) unverified; garbage unreadable (Bones REVISE on 48a08bf)', async () => {
    const V = L.repairAuthorityVerdict;
    assert.deepEqual([V({ kind: 'saving' }), V({ kind: 'pending_verification' }), V({ kind: 'needs_review' }), V({ kind: 'checked', total: 5000 }), V({ kind: 'none' }),
      V({ kind: 'not_verified', reason: 'no_recorded_approval' }), V({ kind: 'not_verified', reason: 'evidence_mismatch' }), V({ kind: 'not_verified', reason: 'evidence_ambiguous' }),
      V({ kind: 'not_verified', reason: 'evidence_unavailable' }), V({ kind: 'not_verified', reason: 'record_changed' }), V(null), V({ kind: 'checked' })],
    [{ kind: 'unresolved', stage: 'saving' }, { kind: 'unresolved', stage: 'verification' }, { kind: 'unresolved', stage: 'review' }, { kind: 'checked', total: 5000 }, { kind: 'clear' },
      { kind: 'clear' }, { kind: 'unverified' }, { kind: 'unverified' }, { kind: 'unverified' }, { kind: 'unverified' }, { kind: 'unreadable' }, { kind: 'unreadable' }]);
  });
  /* Bones REVISE on 48a08bf -- his exact case: an EARLIER $5,000 Seller Call confirmation on the deal, then a CURRENT $5,000
     Underwriting approval (its evidence note), then the approval id changed in GHL. The reader then answers exactly
     { kind: not_verified, reason: evidence_mismatch, total: 5000 } (proven on the real handlers in
     test-repair-approval-integration.cjs R3-K). Here that answer drives the REAL acceptance guard on a deal that is
     otherwise Offer Ready; the controls show repairs is the only cause and that confirmations stand without a conflict. */
  const BONES_EARLY = '2026-11-20T10:00:00.000Z', BONES_UW = '2026-11-21T10:00:00.000Z';
  const bonesNotes = () => [{ id: 'bones-confirm', dateAdded: BONES_EARLY, body: L.formatRepairApprovalNote({ opportunityId: O, amount: 5000, kind: 'confirmed_existing', at: BONES_EARLY, operator: null }) }, evidence(O, C, 5000, BONES_UW)];
  const READER_MISMATCH = { kind: 'not_verified', reason: 'evidence_mismatch', text: 'Repair approval could not be verified', total: 5000 };
  await check('P-BONES his exact case (earlier $5,000 confirmation, current $5,000 Underwriting approval, approval id changed): page and server readiness NOT approved (unverified); the REAL acceptance guard REFUSES the Agreement (acceptance_not_authorized) naming repairs, with ZERO writes', async () => {
    const w = world({ dealRepairs: 5000, extraNotes: bonesNotes(), authority: { [O]: L.repairAuthorityVerdict(READER_MISMATCH) } });
    assert.equal(pageApproved(w), false); const s1 = server(w, 'singular');
    assert.equal(s1.snapshot.repairsCondition.approved, false); assert.notEqual(s1.objectiveStatus, 'OFFER_READY');
    let e = null; try { await validate(w); } catch (x) { e = x; }
    assert.ok(e instanceof guard.LedgerNoteRefused, 'refused'); assert.equal(e.code, guard.ACCEPTANCE_NOT_AUTHORIZED); assert.match(e.message, /Repairs/); assert.deepEqual(w.sent, []);
  });
  await check('P-BONES control: the SAME deal and notes with the current Underwriting approval VERIFIED ($5,000 checked): approved, OFFER_READY, the accept is ALLOWED -- repairs was the only cause', async () => {
    const w = world({ dealRepairs: 5000, extraNotes: bonesNotes(), authority: { [O]: L.repairAuthorityVerdict({ kind: 'checked', text: 'Recorded repair approval — checked as of x', checkedAt: 'x', total: 5000 }) } });
    assert.equal(pageApproved(w), true); assert.equal(server(w, 'singular').objectiveStatus, 'OFFER_READY'); await validate(w);
  });
  await check('P-BONES preservation: the earlier $5,000 Seller Call confirmation with NO Underwriting record (reader: no_recorded_approval): approved, the accept is ALLOWED', async () => {
    const w = world({ dealRepairs: 5000, extraNotes: [bonesNotes()[0]], authority: { [O]: L.repairAuthorityVerdict({ kind: 'not_verified', reason: 'no_recorded_approval', text: 'x', total: 5000 }) } });
    assert.equal(pageApproved(w), true); assert.equal(server(w, 'singular').objectiveStatus, 'OFFER_READY'); await validate(w);
  });
  await check('B approved $40,000.49 on the deal, otherwise Offer Ready: the server derives OFFER_READY and ALLOWS the Agreement accept', async () => {
    const w = world({ dealRepairs: 40000.49, extraNotes: [ledger(O, 40000.49)] });
    assert.equal(server(w, 'singular').objectiveStatus, 'OFFER_READY'); await validate(w);
  });
  await check('B approved $0 on the deal: OFFER_READY, the accept is ALLOWED', async () => {
    const w = world({ dealRepairs: 0, extraNotes: [ledger(O, 0)] });
    assert.equal(server(w, 'singular').objectiveStatus, 'OFFER_READY'); await validate(w);
  });
  await check('B the same deal total WITHOUT approval (a direct GHL amount): NOT_READY, the accept is REFUSED (acceptance_not_authorized), nothing sent', async () => {
    const w = world({ dealRepairs: 40000 });
    assert.notEqual(server(w, 'singular').objectiveStatus, 'OFFER_READY');
    let e = null; try { await validate(w); } catch (x) { e = x; }
    assert.ok(e instanceof guard.LedgerNoteRefused, 'refused'); assert.equal(e.code, guard.ACCEPTANCE_NOT_AUTHORIZED); assert.deepEqual(w.sent, []);
  });
  await check('B edited after approval ($45,000 now): the accept is REFUSED', async () => {
    const w = world({ dealRepairs: 45000, extraNotes: [ledger(O, 40000)] });
    let e = null; try { await validate(w); } catch (x) { e = x; }
    assert.ok(e instanceof guard.LedgerNoteRefused); assert.equal(e.code, guard.ACCEPTANCE_NOT_AUTHORIZED);
  });
  await check('B the legacy contact-seed deal is unchanged: OFFER_READY, the accept is ALLOWED', async () => {
    const w = world({ seed: true });
    assert.equal(server(w, 'singular').objectiveStatus, 'OFFER_READY'); await validate(w);
  });

  const FLOOR = 26;   // + 9 P (same-deal precedence, Bones R3 ACCEPT) + 3 P-BONES (Bones REVISE on 48a08bf)
  console.log(`\nRepairs approval client/server parity: ${checks - failures}/${checks} checks passed`);
  if (checks !== FLOOR) { console.log(`FAIL  expected exactly ${FLOOR} checks, ran ${checks}`); process.exit(2); }
  process.exit(failures === 0 ? 0 : 1);
})();
