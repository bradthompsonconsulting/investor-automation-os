/**
 * Repairs approval rule (Jess 2026-11-20; Captain GO 2026-11-20) -- unit and PARITY checks of lib/repair-approval-ledger.ts.
 * Offline, synthetic. The Test-only enabled path's evidence note is rendered and parsed by the REAL server module
 * (netlify/functions/lib/repair-evidence.ts, under Node with node:crypto): the client-side strict reader must accept
 * and reject exactly what the server does.
 *
 *   H   sha256Hex equals node:crypto on 300 strings (empty, ASCII, multi-byte, block-boundary lengths)
 *   E   Test evidence: every server-rendered note is accepted with the same facts; 2,000 single-character mutations and
 *       structural edits are accepted by the client exactly when the server accepts them (never a disagreement)
 *   L   ledger note: round trip ($0 included), strict rejection, a writer that refuses unreadable input
 *   M   matching: latest wins; another deal's or another contact's evidence is ignored; a same-instant contradiction
 *       proves nothing
 *   R   THE rule: approved only for the deal's own amount ($0 included); a direct GHL amount / a changed amount /
 *       another deal's approval are unconfirmed; blank is unknown (B15-14 R1); the legacy Contact seed stays approved
 *   S   the singular-read reader used by Confirm's stale check
 */
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const L = require(path.join(APP, 'src/lib/repair-approval-ledger.ts'));
const SERVER = require(path.join(APP, 'netlify/functions/lib/repair-evidence.ts'));

let checks = 0, failures = 0;
function check(name, ok, detail) { checks += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 500)}`}`); }
let seed = 20261120; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);

// H
{
  const samples = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'é—★ 💡 Ω', '{"schema":"x"}'];
  for (let i = 0; i < 291; i++) { let s = ''; const n = Math.floor(rnd() * 200); for (let j = 0; j < n; j++) s += String.fromCodePoint(rnd() < 0.9 ? 32 + Math.floor(rnd() * 95) : 0xa0 + Math.floor(rnd() * 0x2000)); samples.push(s); }
  const bad = samples.filter((s) => L.sha256Hex(s) !== crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
  check(`H sha256Hex equals node:crypto on ${samples.length} strings (block boundaries and multi-byte included)`, bad.length === 0, bad.slice(0, 2));
}

// E
const payload = (o = {}) => ({ opportunityId: 'opp-1', contactId: 'contact-1', operator: 'Test Operator', total: 40000, complete: true, lineCount: 3, basisDigest: 'a'.repeat(64), ...o });
const op = { opId: 'op-1', admittedAt: '2026-11-20T15:00:00.000Z' };
{
  const variants = [payload(), payload({ total: 0 }), payload({ total: 12500.5 }), payload({ total: 0.05, lineCount: 1 }), payload({ operator: 'Ann O\'Neil', basisDigest: 'f'.repeat(64) })];
  const rows = variants.map((p) => { const body = SERVER.renderEvidence(op, SERVER.validatePayload(p)); const s = SERVER.parseEvidence(body); const c = L.parseTestEvidenceNote(body); return { s: !!s, c, total: p.total }; });
  check('E every server-rendered evidence note ($0, cents, one line) is accepted by both, with the same deal, contact and total',
    rows.every((r) => r.s && r.c && r.c.total === r.total && r.c.opportunityId === 'opp-1' && r.c.contactId === 'contact-1' && r.c.recordedAt === op.admittedAt), rows);
  const base = SERVER.renderEvidence(op, SERVER.validatePayload(payload()));
  const alphabet = 'abcdef0123456789 :-.TZx\n';
  const disagreements = []; let serverAccepts = 0;
  const trial = (body) => { const s = !!SERVER.parseEvidence(body); const c = !!L.parseTestEvidenceNote(body); if (s) serverAccepts += 1; if (s !== c) disagreements.push(body.slice(0, 80)); };
  for (let i = 0; i < 2000; i++) {
    const at = Math.floor(rnd() * base.length); const r = rnd();
    const ch = alphabet[Math.floor(rnd() * alphabet.length)];
    trial(r < 0.4 ? base.slice(0, at) + ch + base.slice(at + 1) : r < 0.7 ? base.slice(0, at) + base.slice(at + 1) : base.slice(0, at) + ch + base.slice(at));
  }
  [base + '\n', base.replace(/\n/g, '\r\n'), ' ' + base, base.replace('Total: 40000', 'Total: 40000.00'), base.replace('Total: 40000', 'Total: 30000'),
    base.split('\n').reverse().join('\n'), base.replace('IAOS REPAIR', 'iaos repair'), base, base.replace(/Payload digest: [0-9a-f]+/, `Payload digest: ${'0'.repeat(64)}`)].forEach(trial);
  check('E 2,000 random mutations plus structural edits: the client accepts exactly when the server accepts (zero disagreements)', disagreements.length === 0, { disagreements: disagreements.slice(0, 3), serverAccepts });
  /* Captain 2026-11-21: an estimate approved with untouched "Not asked" rows is recorded "Complete: false". Both parsers
     accept it with the same total; flipping the line alone (true <-> false) breaks the digest for both; any other value
     is rejected by both. */
  {
    const partial = SERVER.renderEvidence(op, SERVER.validatePayload(payload({ total: 5000, complete: false })));
    const s = SERVER.parseEvidence(partial); const c = L.parseTestEvidenceNote(partial);
    const flipped = partial.replace('Complete: false', 'Complete: true'); const other = partial.replace('Complete: false', 'Complete: no');
    check('E "Complete: false" (approved with Not asked rows): both parsers accept it with total 5000; a flipped Complete line fails the digest for both; any other value is rejected by both',
      partial.split('\n').includes('Complete: false') && s && s.payload.complete === false && c && c.total === 5000
        && !SERVER.parseEvidence(flipped) && !L.parseTestEvidenceNote(flipped) && !SERVER.parseEvidence(other) && !L.parseTestEvidenceNote(other), { s: !!s, c });
  }
  check('E a changed total or a forged digest is rejected by both (the digest really is checked)',
    !SERVER.parseEvidence(base.replace('Total: 40000', 'Total: 30000')) && !L.parseTestEvidenceNote(base.replace('Total: 40000', 'Total: 30000'))
      && !L.parseTestEvidenceNote(base.replace(/Payload digest: [0-9a-f]+/, `Payload digest: ${'0'.repeat(64)}`)));
}

// L
{
  const n = { opportunityId: 'opp-1', amount: 0, kind: 'confirmed_existing', at: '2026-11-20T15:00:00.000Z', operator: null };
  const body = L.formatRepairApprovalNote(n);
  const back = L.parseRepairApprovalNote(body);
  check('L ledger round trip: $0, confirmed_existing, operator UNAVAILABLE (never fabricated)', back && back.amount === 0 && back.kind === 'confirmed_existing' && back.operator === null && body.includes('Operator: UNAVAILABLE') && body.split('\n')[0] === L.REPAIR_APPROVAL_HEADER, { body, back });
  const bad = [body + '\n', body.replace('Approved repairs: 0', 'Approved repairs: 0.00'), body.replace('confirmed_existing', 'approved'), body.replace('Opportunity: opp-1', 'Opportunity:  opp-1'),
    body.replace(/\n/g, '\r\n'), body.split('\n').slice(0, 5).join('\n'), body.replace('2026-11-20T15:00:00.000Z', '2026-11-20T15:00:00Z')];
  check('L strict: trailing line, non-canonical amount, unknown kind, extra space, CRLF, missing line, non-canonical time are all rejected', bad.every((b) => L.parseRepairApprovalNote(b) === null));
  const throwsFor = (o) => { try { L.formatRepairApprovalNote({ ...n, ...o }); return false; } catch { return true; } };
  check('L the writer refuses what would not read back (negative, NaN, sub-cent, bad time, unknown kind, empty deal id)',
    throwsFor({ amount: -1 }) && throwsFor({ amount: NaN }) && throwsFor({ amount: 1.005 }) && throwsFor({ at: 'now' }) && throwsFor({ kind: 'x' }) && throwsFor({ opportunityId: '' }));
}

// M
const ledger = (opp, amount, at, kind = 'confirmed_existing') => ({ body: L.formatRepairApprovalNote({ opportunityId: opp, amount, kind, at, operator: null }) });
const evidence = (opp, contact, total, at) => ({ body: SERVER.renderEvidence({ opId: `op-${at}`, admittedAt: at }, SERVER.validatePayload(payload({ opportunityId: opp, contactId: contact, total }))) });
const T1 = '2026-11-20T15:00:00.000Z', T2 = '2026-11-20T16:00:00.000Z', T3 = '2026-11-20T17:00:00.000Z';
{
  const notes = [ledger('opp-1', 30000, T1), evidence('opp-1', 'contact-1', 40000, T2), ledger('opp-2', 50000, T3), evidence('opp-1', 'contact-9', 99000, T3), { body: 'unrelated' }];
  const latest = L.latestRepairApprovalForOpportunity(notes, 'opp-1', 'contact-1');
  check('M latest wins across both kinds; another deal\'s ledger and Test evidence naming another contact are ignored', latest && latest.amount === 40000 && latest.source === 'test_evidence', latest);
  const tie = L.latestRepairApprovalForOpportunity([ledger('opp-1', 30000, T1), ledger('opp-1', 40000, T1)], 'opp-1', 'contact-1');
  const agree = L.latestRepairApprovalForOpportunity([ledger('opp-1', 40000, T1), evidence('opp-1', 'contact-1', 40000, T1)], 'opp-1', 'contact-1');
  check('M two records at the same instant: contradictory amounts prove nothing; agreeing amounts stand', tie === null && agree && agree.amount === 40000, { tie, agree });
}

// R
const state = (o) => L.repairApprovalState({ opportunityId: 'opp-1', contactId: 'contact-1', oppRepairs: null, seedRepairs: null, notes: [], ...o });
{
  const rows = {
    blank: state({}),
    legacySeed: state({ seedRepairs: 25000 }),
    directGhl40k: state({ oppRepairs: 40000 }),
    approved40k: state({ oppRepairs: 40000, notes: [ledger('opp-1', 40000, T1)] }),
    approved0: state({ oppRepairs: 0, notes: [ledger('opp-1', 0, T1)] }),
    blankButOld0: state({ oppRepairs: 0 }),
    changedAfter: state({ oppRepairs: 45000, notes: [ledger('opp-1', 40000, T1)] }),
    reApproved: state({ oppRepairs: 30000, notes: [ledger('opp-1', 40000, T1), ledger('opp-1', 30000, T2)] }),
    backToOld: state({ oppRepairs: 40000, notes: [ledger('opp-1', 40000, T1), ledger('opp-1', 30000, T2)] }),
    otherDeal: state({ oppRepairs: 40000, notes: [ledger('opp-2', 40000, T1)] }),
    testEvidence: state({ oppRepairs: 40000, notes: [evidence('opp-1', 'contact-1', 40000, T1)] }),
    oppAndSeed: state({ oppRepairs: 40000, seedRepairs: 40000 }),
  };
  const k = (s) => `${s.kind}${s.kind === 'approved' ? `:${s.source}` : ''}`;
  const want = { blank: 'blank', legacySeed: 'approved:legacy_contact', directGhl40k: 'unconfirmed', approved40k: 'approved:ledger', approved0: 'approved:ledger', blankButOld0: 'unconfirmed',
    changedAfter: 'unconfirmed', reApproved: 'approved:ledger', backToOld: 'unconfirmed', otherDeal: 'unconfirmed', testEvidence: 'approved:test_evidence', oppAndSeed: 'unconfirmed' };
  const got = Object.fromEntries(Object.entries(rows).map(([n, s]) => [n, k(s)]));
  check('R the rule: approved only for this deal\'s own amount ($0 included); direct GHL amount, changed amount, superseded approval and another deal\'s approval are unconfirmed; the legacy seed is approved; blank is unknown',
    JSON.stringify(got) === JSON.stringify(want), { got, want });
  check('R B15-14 R1: with nothing on file, repairs are NOT approved (the old rule said approved:true with no amount)', rows.blank.kind === 'blank');
  check('R a deal amount outranks the legacy seed: a seed of the same amount does not approve the deal\'s own total', rows.oppAndSeed.kind === 'unconfirmed' && rows.oppAndSeed.amount === 40000);
}

// S
{
  const F = 'repairs-field';
  const r = (cf) => L.readSingularRepairs(cf, F);
  const got = [r([{ id: F, fieldValue: 40000 }]), r([{ id: F, fieldValue: 0 }]), r([{ id: F, fieldValue: '' }]), r(undefined), r([]), r([{ id: F, fieldValue: 1 }, { id: F, fieldValue: 1 }]), r('x'), r([{ id: F, fieldValue: 'abc' }]), r([{ id: F, fieldValue: '12500.5' }])];
  const want = ['value:40000', 'value:0', 'blank', 'blank', 'blank', 'unreadable', 'unreadable', 'unreadable', 'value:12500.5'];
  const k = got.map((x) => (x.kind === 'value' ? `value:${x.value}` : x.kind));
  check('S the stale-check reader: $0 is a value, empty is blank, duplicates and garbage are unreadable (never picked)', JSON.stringify(k) === JSON.stringify(want), { k, want });
}

// C095: CAP-095 (INV-115; Bones 02 REVISE 6ae798b2). The exact evidence_unavailable body the status handler returns on BOTH
// logged branches still holds the deal at pending/unverifiable -- never approved, never legacy_contact -- with a legacy
// $40,000 contact seed, a blank or a populated deal total, and an otherwise valid same-deal confirmation on file. The
// controls (authority inactive) show the same inputs DO approve, so the precedence -- not bad inputs -- is what holds.
{
  const O = 'opp-c095'; const C = 'con-c095';
  const body = JSON.parse('{"kind":"not_verified","reason":"evidence_unavailable","text":"Repair approval could not be verified","total":null}');
  const verdict = L.repairAuthorityVerdict(body);
  check('C095 the evidence_unavailable response is an UNVERIFIED verdict (not clear, not checked)', verdict.kind === 'unverified', verdict);
  const notes = [ledger(O, 40000, '2026-12-14T15:00:00.000Z')];
  const st = (oppRepairs, authority) => L.repairApprovalState({ opportunityId: O, contactId: C, oppRepairs, seedRepairs: 40000, notes, ...(authority ? { authority } : {}) });
  const blank = st(null, verdict); const populated = st(40000, verdict);
  check('C095 blank deal total + legacy $40,000 seed + evidence_unavailable -> pending/unverifiable (never legacy_contact)', blank.kind === 'pending' && blank.stage === 'unverifiable' && blank.amount === null, blank);
  check('C095 populated $40,000 deal total + a valid same-deal confirmation + evidence_unavailable -> pending/unverifiable (never approved)', populated.kind === 'pending' && populated.stage === 'unverifiable' && populated.amount === 40000, populated);
  const cBlank = st(null); const cPop = st(40000);
  check('C095 controls: the SAME inputs with the authority inactive approve (legacy_contact; ledger), so only the precedence holds them', cBlank.kind === 'approved' && cBlank.source === 'legacy_contact' && cPop.kind === 'approved' && cPop.source !== 'legacy_contact', { cBlank, cPop });
}

const FLOOR = 18; // +4 C095 (CAP-095)
console.log(`\nRepairs approval ledger: ${checks - failures}/${checks} checks passed`);
if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran (floor ${FLOOR})`); process.exit(1); }
process.exit(failures === 0 ? 0 : 1);
