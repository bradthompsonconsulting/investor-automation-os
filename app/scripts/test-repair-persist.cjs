/**
 * Repair Estimation persistence boundary -- test runner. INV-13, extended
 * INV-70 / B9-07A Phase 2, and rewritten Phase 2 correction round 3.
 *
 * Compiles the boundary module to a temp directory, loads the emitted
 * JavaScript, and runs deterministic table-driven cases against an injected
 * mock client. NO GHL, no network, no fixture, no Production mutation.
 *
 * CORRECTION ROUND 3 REWRITE. This file previously tested TWO boundaries
 * (Contact via `persistApprovedRepairTotal`, and Opportunity via
 * `persistApprovedRepairTotalToOpportunity`). The Contact boundary --
 * function, interface, and its dynamic mock tests -- is DELETED, not
 * merely untested: `contact.estimated_repairs` is now Family 3's
 * read-only legacy fallback/migration input, and no application code may
 * write it (see `test-legacy-repairs-writer-removed.cjs` for the
 * repository-wide proof). This file now tests the ONE remaining boundary,
 * `persistApprovedRepairTotalToOpportunity`, with the SAME dynamic
 * mock-based rigor the deleted Contact tests had -- gate interaction,
 * exactly-once write, member isolation, and both failure modes (a thrown
 * error and a resolved `{ok: false}`) -- which the Opportunity path had
 * NOT previously received (only static source-shape checks and the live
 * inert-proof cycle, recorded in the canonicalization document).
 *
 * REPAIRS APPROVAL (Jess D1/D6, Bones D6 ruling, 2026-11-20). After a CONFIRMED save the boundary appends the
 * deal-and-amount approval note (lib/repair-approval-ledger.ts, iaos-repair-approval-v1, Kind underwriting_approve)
 * for exactly the stored amount ($0 included) to the deal's contact from the setter's readback. Section 10 proves the
 * note is written only after confirmed persistence and that no failure ever claims approval. Section 11 (Bones REVISE)
 * holds the save PENDING (no note), then resolves it (exactly the expected note) or rejects it (no note, no claim),
 * asserting the exact ordered side effects each time. Two earlier static
 * assertions changed on purpose, with this delta (B15-22 S8-RA): 'notes.create' left the forbidden-needle list (the
 * note is now the boundary's job), replaced by section 10's exact call-site and ordering checks.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..');
const TMP = path.join(APP, '.tmp-repair-persist-test');
const SRC = path.join(APP, 'src', 'lib', 'repair-estimation');
const PAGE = path.join(APP, 'src', 'pages', 'UnderwritingWorkspace.tsx');
const DEAL_CALC = path.join(APP, 'src', 'pages', 'DealCalculator.tsx');
const GHL = path.join(APP, 'src', 'lib', 'ghl.ts');

function cleanup() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
}

cleanup();
fs.mkdirSync(TMP, { recursive: true });
fs.writeFileSync(path.join(TMP, 'package.json'), JSON.stringify({ type: 'commonjs' }), 'utf8');

try {
  execSync(
    'npx tsc "' + path.join(SRC, 'persist.ts') +
    '" --rootDir "' + path.join(APP, 'src', 'lib') + '" --outDir "' + TMP + '" --module commonjs --target es2020 --strict',
    { cwd: APP, stdio: 'inherit' }
  );
} catch (e) {
  console.error('ABORT: TypeScript compilation failed. Nothing tested.');
  cleanup();
  process.exit(10);
}

const compiled = path.join(TMP, 'repair-estimation', 'persist.js');
const { parseRepairApprovalNote } = require(path.join(TMP, 'repair-approval-ledger.js'));
if (!fs.existsSync(compiled)) {
  console.error('ABORT: expected compiled output at ' + compiled);
  cleanup();
  process.exit(11);
}

const { persistGate, persistApprovedRepairTotalToOpportunity } = require(compiled);

/** Literal call-site count taken from the finished file, never back-filled from a passing run. */
const FLOOR = 66;
let failures = 0;
let checks = 0;

function check(name, actual, expected, tol) {
  checks++;
  const ok = (typeof expected === 'number' && typeof actual === 'number')
    ? Math.abs(actual - expected) <= (tol === undefined ? 1e-6 : tol)
    : JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    console.log('PASS  ' + name);
  } else {
    failures++;
    console.error('FAIL  ' + name);
    console.error('      expected: ' + JSON.stringify(expected));
    console.error('      actual:   ' + JSON.stringify(actual));
  }
}

const OPPORTUNITY = 'opportunity_under_test';

const APPROVED = (total, revision) => ({ kind: 'approved', total: total, revision: revision });
const NOT_APPROVED = { kind: 'none' };

/**
 * A client exposing exactly the one member the Opportunity boundary is
 * allowed to use. The Proxy records every property read, so a reach for
 * any other setter -- setEstimatedRepairs, notes.create, a Contact
 * method, anything offer_-shaped -- shows up as a touched key even if the
 * call itself would have thrown.
 */
function mockOpportunityClient(opts) {
  const options = opts || {};
  const touched = [];
  const calls = [];
  const notes = [];
  const events = [];
  const target = {
    setRepairEstimate: function (id, value) {
      calls.push({ id: id, value: value });
      events.push('setRepairEstimate:start');
      if (options.throws) { events.push('setRepairEstimate:rejected'); return Promise.reject(new Error('PUT 500')); }
      const ok = options.ok === undefined ? true : options.ok;
      events.push(ok ? 'setRepairEstimate:confirmed' : 'setRepairEstimate:unconfirmed');
      /* The real setter's readback facts: the stored (rounded) value and the deal's contact. */
      return Promise.resolve({ ok: ok, sent: options.sent === undefined ? value : options.sent,
        contactId: options.contactId === undefined ? 'contact_under_test' : options.contactId });
    },
  };
  const noteMember = {
    create: function (contactId, body) {
      events.push('notes.create');
      notes.push({ contactId: contactId, body: body });
      if (options.noteThrows) return Promise.reject(new Error('note POST 409'));
      return Promise.resolve({ confirmed: true });
    },
  };
  const opportunities = new Proxy(target, {
    get: function (t, prop) {
      if (typeof prop === 'string') touched.push(prop);
      return t[prop];
    },
  });
  return {
    client: { opportunities: opportunities, notes: noteMember },
    touched: touched,
    calls: calls,
    notes: notes,
    events: events,
  };
}

// ---- 1. The gate: unapproved state cannot produce a write decision.
{
  check('no approval is blocked', persistGate(NOT_APPROVED, 0, 41000).kind, 'blocked');
  check('no approval names the reason',
    persistGate(NOT_APPROVED, 0, 41000).reason.indexOf('no operator approval') === 0, true);
  check('no approval carries no value', persistGate(NOT_APPROVED, 0, 41000).value, undefined);
}

// ---- 2. The gate: a stale approval cannot write.
{
  const stale = persistGate(APPROVED(41000, 3), 4, 41000);
  check('approval from an earlier revision is blocked', stale.kind, 'blocked');
  check('stale approval explains itself', stale.reason.indexOf('changed after approval') !== -1, true);

  const drifted = persistGate(APPROVED(41000, 3), 3, 46000);
  check('approved total no longer matching is blocked', drifted.kind, 'blocked');
  check('drifted approval explains itself', drifted.reason.indexOf('no longer matches') !== -1, true);
}

// ---- 3. The gate: an invalid amount cannot write.
{
  check('NaN total is blocked', persistGate(APPROVED(Number.NaN, 1), 1, Number.NaN).kind, 'blocked');
  check('Infinity total is blocked', persistGate(APPROVED(Number.POSITIVE_INFINITY, 1), 1, Number.POSITIVE_INFINITY).kind, 'blocked');
  check('negative total is blocked', persistGate(APPROVED(-1, 1), 1, -1).kind, 'blocked');
}

// ---- 4. The gate: a current approval authorizes exactly its own number.
{
  const ok = persistGate(APPROVED(41000, 2), 2, 41000);
  check('current approval is allowed', ok.kind, 'allowed');
  check('allowed value is the approved total', ok.value, 41000);
  check('zero is a legitimate approved total', persistGate(APPROVED(0, 0), 0, 0).kind, 'allowed');
  check('zero allowed value', persistGate(APPROVED(0, 0), 0, 0).value, 0);
}

function stripCommentsEarly(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

(async function () {
  // ---- 5. Unapproved -> NO WRITE. Nothing reaches the carrier at all.
  {
    const m = mockOpportunityClient({});
    const r = await persistApprovedRepairTotalToOpportunity(
      m.client, OPPORTUNITY, persistGate(NOT_APPROVED, 0, 41000));
    check('unapproved result is not ok', r.ok, false);
    check('unapproved stage is blocked', r.stage, 'blocked');
    check('unapproved reports nothing written', r.written, false);
    check('unapproved issued no write call', m.calls.length, 0);
    check('unapproved touched no client member', m.touched, []);
  }
  {
    const stale = mockOpportunityClient({});
    const r2 = await persistApprovedRepairTotalToOpportunity(
      stale.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 2, 41000));
    check('stale approval issued no write call', stale.calls.length, 0);
    check('stale approval stage is blocked', r2.stage, 'blocked');
  }

  // ---- 6. Approved -> WRITE ALLOWED, once, with exactly the approved value.
  {
    const w = mockOpportunityClient({ ok: true });
    const ok = await persistApprovedRepairTotalToOpportunity(
      w.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 1, 41000));
    check('approved write succeeds', ok.ok, true);
    check('approved write is confirmed (setRepairEstimate already verified the readback internally)', ok.confidence, 'saved');
    check('approved write reports the value', ok.value, 41000);
    check('exactly one write call was issued', w.calls.length, 1);
    check('the write carried the approved opportunity id', w.calls[0].id, OPPORTUNITY);
    check('the write carried the approved total', w.calls[0].value, 41000);
    check('the write carried a number, not a string', typeof w.calls[0].value, 'number');

    // ---- 7. Only the one permitted member is ever touched.
    const unique = w.touched.filter(function (v, i, a) { return a.indexOf(v) === i; }).sort();
    check('only setRepairEstimate was touched', unique, ['setRepairEstimate']);
  }

  // ---- 8. Failure behaviour is explicit, and says whether a write left --
  // BOTH failure modes: a thrown error, and a resolved {ok: false}.
  {
    const putFail = mockOpportunityClient({ throws: true });
    const pf = await persistApprovedRepairTotalToOpportunity(
      putFail.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 1, 41000));
    check('a thrown write error is not ok', pf.ok, false);
    check('a thrown write error stage is write', pf.stage, 'write');
    check('a thrown write error reports nothing written', pf.written, false);
    check('a thrown write error surfaces the transport error', pf.error.indexOf('PUT 500') !== -1, true);
  }
  {
    const unconfirmed = mockOpportunityClient({ ok: false });
    const uc = await persistApprovedRepairTotalToOpportunity(
      unconfirmed.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 1, 41000));
    check('a resolved {ok: false} is not ok', uc.ok, false);
    check('a resolved {ok: false} stage is unverified', uc.stage, 'unverified');
    check('a resolved {ok: false} admits a write DID leave (the PUT itself succeeded; only readback confirmation failed)', uc.written, true);
    check('a resolved {ok: false} names the opportunity readback specifically', /opportunity readback/.test(uc.error), true);
  }

  // ---- 10. Repairs approval note: written ONLY after confirmed persistence; failures never claim approval.
  {
    const w = mockOpportunityClient({ ok: true });
    const r = await persistApprovedRepairTotalToOpportunity(w.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 1, 41000));
    const parsed = w.notes.length === 1 ? parseRepairApprovalNote(w.notes[0].body) : null;
    check('10a a confirmed save appends exactly one approval note, to the deal\'s contact from the readback', [r.ok, w.notes.length, w.notes[0] && w.notes[0].contactId], [true, 1, 'contact_under_test']);
    check('10a the note is written only AFTER the save was confirmed (event order)', w.events, ['setRepairEstimate:start', 'setRepairEstimate:confirmed', 'notes.create']);
    check('10a the note binds this deal, the saved amount and Kind underwriting_approve; operator UNAVAILABLE, never fabricated',
      parsed && [parsed.opportunityId, parsed.amount, parsed.kind, parsed.operator], [OPPORTUNITY, 41000, 'underwriting_approve', null]);
  }
  {
    const z = mockOpportunityClient({ ok: true });
    const r = await persistApprovedRepairTotalToOpportunity(z.client, OPPORTUNITY, persistGate(APPROVED(0, 0), 0, 0));
    const parsed = z.notes.length === 1 ? parseRepairApprovalNote(z.notes[0].body) : null;
    check('10b an explicit $0 total is approved the same way: one note, amount 0', [r.ok, r.value, parsed && parsed.amount], [true, 0, 0]);
  }
  {
    const rounded = mockOpportunityClient({ ok: true, sent: 41000 });
    const r = await persistApprovedRepairTotalToOpportunity(rounded.client, OPPORTUNITY, persistGate(APPROVED(41000.004, 1), 1, 41000.004));
    const parsed = rounded.notes.length === 1 ? parseRepairApprovalNote(rounded.notes[0].body) : null;
    check('10c the note and the result carry the STORED value from the readback (the setter rounds), never the unrounded input', [r.value, parsed && parsed.amount], [41000, 41000]);
  }
  {
    const results = {};
    const cases = {
      blocked: [{}, persistGate(NOT_APPROVED, 0, 41000)],
      thrown: [{ throws: true }, persistGate(APPROVED(41000, 1), 1, 41000)],
      unconfirmed: [{ ok: false }, persistGate(APPROVED(41000, 1), 1, 41000)],
    };
    for (const [name, [opts, gate]] of Object.entries(cases)) {
      const m = mockOpportunityClient(opts);
      const r = await persistApprovedRepairTotalToOpportunity(m.client, OPPORTUNITY, gate);
      results[name] = [r.ok, m.notes.length];
    }
    check('10d no note when the save is blocked, throws or is not confirmed by the readback (and none of them is ok)', results, { blocked: [false, 0], thrown: [false, 0], unconfirmed: [false, 0] });
  }
  {
    const nf = mockOpportunityClient({ ok: true, noteThrows: true });
    const r = await persistApprovedRepairTotalToOpportunity(nf.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 1, 41000));
    check('10e the note write fails after a confirmed save: NOT ok, says the total was saved but is not yet approved, never claims approval',
      [r.ok, r.stage, r.written, /saved/.test(r.error || ''), /not yet approved/.test(r.error || ''), r.confidence], [false, 'unverified', true, true, true, undefined]);
    const nc = mockOpportunityClient({ ok: true, contactId: null });
    const r2 = await persistApprovedRepairTotalToOpportunity(nc.client, OPPORTUNITY, persistGate(APPROVED(41000, 1), 1, 41000));
    check('10f the readback names no contact: no note is attempted, NOT ok, not approved', [r2.ok, nc.notes.length, /not yet approved/.test(r2.error || '')], [false, 0, true]);
  }
  {
    const code = stripCommentsEarly(fs.readFileSync(path.join(SRC, 'persist.ts'), 'utf8'));
    const writeAt = code.indexOf('client.opportunities.setRepairEstimate(');
    const okGuardAt = code.indexOf('if (!result.ok)');
    const noteAt = code.indexOf('client.notes.create(');
    check('10g exactly one note call site, placed after the write and after its confirmation check, writing only the approval note',
      [(code.match(/client\.notes\.create\(/g) || []).length, writeAt !== -1 && okGuardAt > writeAt && noteAt > okGuardAt, /formatRepairApprovalNote\(\{[^}]*kind: "underwriting_approve"/.test(code)], [1, true, true]);
  }

  // ---- 11. D6 deferred save (Bones REVISE 2026-11-20): while the save is PENDING no approval note exists; resolved
  // successfully -> exactly the expected note; rejected -> no note and no approval claim. Each case asserts the EXACT
  // ordered side effects (every client call) and the exact result.
  function deferredClient() {
    const events = []; const notes = []; const touched = [];
    let settle;
    const pending = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    const opportunities = new Proxy({
      setRepairEstimate: function (id, value) { events.push(`setRepairEstimate(${id},${value})`); return pending.then(
        (v) => { events.push('setRepairEstimate:resolved'); return v; },
        (e) => { events.push('setRepairEstimate:rejected'); throw e; }); },
    }, { get: function (t, prop) { if (typeof prop === 'string') touched.push(prop); return t[prop]; } });
    const noteMember = { create: function (contactId, body) { events.push(`notes.create(${contactId})`); notes.push({ contactId: contactId, body: body }); return Promise.resolve({ confirmed: true }); } };
    return { client: { opportunities: opportunities, notes: noteMember }, events: events, notes: notes, touched: touched, settle: () => settle };
  }
  const flush = () => new Promise((r) => setTimeout(r, 25));
  const run = (d, total) => { let settled = false; const p = persistApprovedRepairTotalToOpportunity(d.client, OPPORTUNITY, persistGate(APPROVED(total, 1), 1, total)).then((r) => { settled = true; return r; }); return { p: p, settled: () => settled }; };
  {
    const d = deferredClient(); const job = run(d, 41000); await flush();
    check('11a PENDING save: exactly one setRepairEstimate call and nothing else -- no approval note, no result yet',
      [d.events, d.notes.length, job.settled()], [['setRepairEstimate(' + OPPORTUNITY + ',41000)'], 0, false]);
    d.settle().resolve({ ok: true, sent: 41000, contactId: 'contact_under_test' });
    const r = await job.p;
    const parsed = d.notes.length === 1 ? parseRepairApprovalNote(d.notes[0].body) : null;
    check('11b resolved successfully: exactly [save, resolved, ONE note to the deal\'s contact], the note binds this deal and 41000 (underwriting_approve), result saved',
      [d.events, parsed && [parsed.opportunityId, parsed.amount, parsed.kind, parsed.operator], r, d.touched.filter((v, i, a) => a.indexOf(v) === i)],
      [['setRepairEstimate(' + OPPORTUNITY + ',41000)', 'setRepairEstimate:resolved', 'notes.create(contact_under_test)'], [OPPORTUNITY, 41000, 'underwriting_approve', null],
        { ok: true, value: 41000, confidence: 'saved' }, ['setRepairEstimate']]);
  }
  {
    const d = deferredClient(); const job = run(d, 0); await flush();
    const pendingEvents = d.events.slice();
    d.settle().resolve({ ok: true, sent: 0, contactId: 'contact_under_test' });
    const r = await job.p;
    const parsed = d.notes.length === 1 ? parseRepairApprovalNote(d.notes[0].body) : null;
    check('11c an explicit $0 save: nothing while pending; resolved -> exactly one note for 0, result saved 0',
      [pendingEvents, d.events.length, parsed && parsed.amount, r], [['setRepairEstimate(' + OPPORTUNITY + ',0)'], 3, 0, { ok: true, value: 0, confidence: 'saved' }]);
  }
  {
    const d = deferredClient(); const job = run(d, 41000); await flush();
    check('11d PENDING (before a rejection): no approval note, no result', [d.notes.length, job.settled()], [0, false]);
    d.settle().reject(new Error('PUT 502'));
    const r = await job.p;
    check('11e REJECTED save: exactly [save, rejected] -- NO note, not ok, nothing written, and no approval claim in the result',
      [d.events, d.notes.length, r.ok, r.stage, r.written, /approv/i.test(r.error || ''), 'confidence' in r],
      [['setRepairEstimate(' + OPPORTUNITY + ',41000)', 'setRepairEstimate:rejected'], 0, false, 'write', false, false, false]);
  }
  {
    const d = deferredClient(); const job = run(d, 41000); await flush();
    d.settle().resolve({ ok: false, sent: 41000, contactId: 'contact_under_test' });
    const r = await job.p;
    check('11f resolved but NOT confirmed by the readback: exactly [save, resolved] -- NO note, not ok, no approval claim',
      [d.events, d.notes.length, r.ok, r.stage, /approv/i.test(r.error || '')], [['setRepairEstimate(' + OPPORTUNITY + ',41000)', 'setRepairEstimate:resolved'], 0, false, 'unverified', false]);
  }

  // ---- 9. Static contract checks against the shipped source.
  const stripComments = function (s) {
    return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  };
  const persistCode = stripComments(fs.readFileSync(path.join(SRC, 'persist.ts'), 'utf8'));
  const pageCode = stripComments(fs.readFileSync(PAGE, 'utf8'));
  const dealCalcCode = stripComments(fs.readFileSync(DEAL_CALC, 'utf8'));
  const ghlCode = stripComments(fs.readFileSync(GHL, 'utf8'));

  check('the Contact boundary function no longer exists in persist.ts', /persistApprovedRepairTotal\(/.test(persistCode.replace(/persistApprovedRepairTotalToOpportunity/g, '')), false);
  check('the Contact boundary interface no longer exists in persist.ts', /RepairPersistGhl\b/.test(persistCode.replace(/RepairPersistGhlOpportunity/g, '')), false);
  check('the ONE remaining boundary reaches no other carrier or write', [
    'setARV', 'setEstimatedRepairs', 'setCallDisposition', 'setCallRouting', 'setDispositionAt',
    'setLastCallAttempt', 'setCallbackDatetime', 'setPropertyNotes', 'getDetail',
    '_putMonetaryField', '_putStringField', 'offer_', 'workflow',
    'OQnud97MfdxMcTgMVTgf', 'SU4n8ylrXnUm8xDi729R',
  ].filter(function (t) { return persistCode.indexOf(t) !== -1; }), []);
  check('the boundary names exactly one setter',
    (persistCode.match(/setRepairEstimate/g) || []).length, 2);
  check('the boundary issues exactly one write call site',
    (persistCode.match(/client\.opportunities\.setRepairEstimate\(/g) || []).length, 1);

  check('the named setter resolves the opportunity repairs id itself, in ghl.ts',
    /setRepairEstimate:\s*async[\s\S]{0,200}CONFIG\.opportunityFacts\.repairs/.test(ghlCode), true);

  check('UnderwritingWorkspace.tsx (the real, Opportunity-bound flow) calls the Opportunity boundary with no field id of its own',
    pageCode.indexOf('ghl, opportunityId,') !== -1, true);
  check('UnderwritingWorkspace.tsx no longer references the Contact repairs carrier id',
    pageCode.indexOf('ESTIMATED_REPAIRS_ID') !== -1, false);
  check('UnderwritingWorkspace.tsx still makes only its expected client calls',
    (pageCode.match(/ghl\.(contacts|opportunities|notes|underwriting)\.[a-zA-Z_]+/g) || [])
      .filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(),
    [
      'ghl.contacts.getDetail',
      'ghl.opportunities.listPipeline',
      'ghl.underwriting.policy',
      'ghl.underwriting.saveUnderwritingFields',
      'ghl.underwriting.setAssignmentMode',
    ]);

  check('DealCalculator.tsx (the standalone scratchpad, no Opportunity context) makes NO repair-persistence call of any kind',
    /persistApprovedRepairTotal|persistGate|setEstimatedRepairs|setRepairEstimate/.test(dealCalcCode), false);

  check('the boundary carries no line, risk or itemization',
    /\blines\b|unpricedRisks|byProvenance|components/.test(persistCode), false);
  check('the approved value is a single number',
    /kind: "allowed"; value: number/.test(fs.readFileSync(path.join(SRC, 'persist.ts'), 'utf8')), true);

  /* The harness itself never touches the real client or the network. */
  const selfCode = fs.readFileSync(__filename, 'utf8');
  check('this harness never imports the real ghl client',
    /require\([^)]*lib[\/\\]ghl/.test(selfCode), false);
  const netNeedles = ['ht' + 'tp://', 'ht' + 'tps://', 'fet' + 'ch(', 'ax' + 'ios', 'node-' + 'fetch'];
  const selfStripped = stripComments(selfCode);
  check('this harness opens no network client',
    netNeedles.filter(function (n) { return selfStripped.indexOf(n) !== -1; }), []);

  cleanup();

  console.log('');
  console.log('checksRun=' + checks + ' failures=' + failures + ' floor=' + FLOOR);
  if (checks !== FLOOR) {
    console.error('FAILED: expected exactly ' + FLOOR + ' checks, ran ' + checks + '. A case was added or removed without updating FLOOR.');
    process.exit(2);
  }
  if (failures > 0) {
    console.error('FAILED');
    process.exit(1);
  }
  console.log('OK');
})().catch(function (e) {
  console.error('ABORT: harness threw: ' + (e && e.stack ? e.stack : e));
  cleanup();
  process.exit(12);
});
