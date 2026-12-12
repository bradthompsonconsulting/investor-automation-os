/**
 * B15-30 / INV-140 -- one callback per property (lib/deal-callbacks.ts), the Follow-Up reason (seller-call-outcome.ts)
 * and the single time field (seller-call-research-callback.ts). Offline, no browser.
 */
'use strict';
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const D = require(path.join(APP, 'src/lib/deal-callbacks.ts'));
const O = require(path.join(APP, 'src/lib/seller-call-outcome.ts'));
const R = require(path.join(APP, 'src/lib/seller-call-research-callback.ts'));

let checks = 0, failures = 0;
function check(name, ok, detail) { checks++; if (!ok) failures++; console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); }
const SNAP = { sellerPosition: null, currentOffer: null, targetAcquisitionPrice: null, maxSupportedOffer: null, expectedSpread: null, arv: null, repairs: null, readinessStatus: 'NOT_READY' };
const fu = (opp, at, followUpAt, reason = null) => ({ body: O.formatOutcomeNote({ opportunityId: opp, kind: 'follow_up', at, operator: null, snapshot: SNAP, reason, followUpAt }) });
const pass = (opp, at) => ({ body: O.formatOutcomeNote({ opportunityId: opp, kind: 'pass', at, operator: null, snapshot: SNAP, reason: 'Not selling', followUpAt: null }) });
const OPPS = [{ id: 'jun', contactId: 'c', name: '412 Juniper St' }, { id: 'ced', contactId: 'c', name: '88 Cedar Ct' }];
const run = (cb, notes, extra = {}) => D.dealCallbackRows({ contacts: [{ id: 'c', callbackIso: cb }], opportunities: OPPS, notesByContact: new Map([['c', notes]]), doNotCall: new Set(), ...extra });

{
  const notes = [fu('ced', '2026-11-20T10:00:00.000Z', '2026-11-25T16:00:00.000Z'), fu('jun', '2026-12-01T10:00:00.000Z', '2026-12-04T14:15:00.000Z', 'verify'), fu('jun', '2026-12-02T10:00:00.000Z', '2026-12-07T16:30:00.000Z', 'numbers')];
  const rows = run('2026-12-07T16:30:00.000Z', notes);
  check('one row per property from its LATEST Follow-Up (Juniper moved to Dec 7; Cedar keeps Nov 25)', rows.length === 2 && rows.find((r) => r.opportunityId === 'jun').at === '2026-12-07T16:30:00.000Z' && rows.find((r) => r.opportunityId === 'ced').at === '2026-11-25T16:00:00.000Z', rows);
  check('the superseded Juniper Dec 4 Follow-Up is not listed', !rows.some((r) => r.at === '2026-12-04T14:15:00.000Z'));
  check('the contact field at Juniper\'s instant is the same callback (listed once)', rows.filter((r) => r.at === '2026-12-07T16:30:00.000Z').length === 1);
  check('rows carry the property name and the reason', rows.find((r) => r.opportunityId === 'jun').property === '412 Juniper St' && rows.find((r) => r.opportunityId === 'jun').reason === 'numbers');
  check('a CLEARED contact callback field hides every callback of that contact', run(null, notes).length === 0);
  check('a do-not-call contact is skipped', run('2026-12-07T16:30:00.000Z', notes, { doNotCall: new Set(['c']) }).length === 0);
  check('notes not read: the contact callback alone (previous behaviour)', D.dealCallbackRows({ contacts: [{ id: 'c', callbackIso: '2026-12-07T16:30:00.000Z' }], opportunities: OPPS, notesByContact: new Map(), doNotCall: new Set() }).map((r) => r.source).join() === 'contact');
}
check('a Follow-Up superseded by a later Pass is not listed', run('2026-12-01T00:00:00.000Z', [fu('ced', '2026-11-20T10:00:00.000Z', '2026-11-25T16:00:00.000Z'), pass('ced', '2026-11-22T10:00:00.000Z')]).filter((r) => r.source === 'deal').length === 0);
check('a legacy contact-only callback (no IAOS Follow-Up) is listed once', (() => { const r = run('2026-12-01T15:00:00.000Z', []); return r.length === 1 && r[0].source === 'contact' && r[0].opportunityId === null; })());
check('notes are read for contacts with a callback set and not suppressed', JSON.stringify(D.contactsToRead([{ id: 'a', callbackIso: 'x' }, { id: 'b', callbackIso: null }, { id: 'c', callbackIso: 'y' }], new Set(['c']))) === '["a"]');

// Cancelling ONE property's callback (Captain GO 2026-12-02)
const X = require(path.join(APP, 'src/lib/callback-cancel-note.ts'));
{
  const cancel = (opp, at, cb) => ({ body: X.formatCallbackCancelNote({ opportunityId: opp, at, cancelledCallback: cb }) });
  const base = [fu('ced', '2026-11-20T10:00:00.000Z', '2026-11-25T16:00:00.000Z'), fu('jun', '2026-12-01T10:00:00.000Z', '2026-12-04T14:15:00.000Z')];
  const parsed = X.parseCallbackCancelNote(cancel('ced', '2026-12-02T15:00:00.000Z', '2026-11-25T16:00:00.000Z').body);
  check('cancellation note round-trips (deal + exact callback)', parsed && parsed.opportunityId === 'ced' && parsed.cancelledCallback === '2026-11-25T16:00:00.000Z' && parsed.operator === null, parsed);
  const NL = String.fromCharCode(10);
  check('a malformed cancellation note is refused whole', X.parseCallbackCancelNote(X.CALLBACK_CANCEL_HEADER + NL + 'Cancelled at: x') === null && X.parseCallbackCancelNote(cancel('ced', '2026-12-02T15:00:00.000Z', '2026-11-25T16:00:00.000Z').body + NL + 'Extra: 1') === null);
  const afterCancel = [...base, cancel('ced', '2026-12-02T15:00:00.000Z', '2026-11-25T16:00:00.000Z')];
  const r1 = run('2026-12-04T14:15:00.000Z', afterCancel);
  check('cancelling Cedar removes Cedar only; Juniper keeps its callback', r1.length === 1 && r1[0].opportunityId === 'jun', r1);
  const moved = [...afterCancel, fu('jun', '2026-12-03T10:00:00.000Z', '2026-12-07T16:30:00.000Z')];
  const r2 = run('2026-12-07T16:30:00.000Z', moved);
  check('Juniper moves; Cedar stays cancelled', r2.length === 1 && r2[0].opportunityId === 'jun' && r2[0].at === '2026-12-07T16:30:00.000Z', r2);
  const again = [...moved, fu('ced', '2026-12-04T10:00:00.000Z', '2026-12-08T15:00:00.000Z')];
  const r3 = run('2026-12-08T15:00:00.000Z', again);
  check('scheduling Cedar again returns it ONCE (a newer Follow-Up is not cancelled by the older note)', r3.filter((r) => r.opportunityId === 'ced').length === 1 && r3.length === 2, r3);
  const sameTime = [...afterCancel, fu('ced', '2026-12-03T10:00:00.000Z', '2026-11-25T16:00:00.000Z')];
  check('re-scheduling Cedar at the SAME time after cancelling makes it active again', run('2026-12-04T14:15:00.000Z', sameTime).some((r) => r.opportunityId === 'ced'));
  check('the contact field still at the cancelled instant is not shown as a contact-only callback', run('2026-11-25T16:00:00.000Z', afterCancel).every((r) => !(r.source === 'contact' && r.at === '2026-11-25T16:00:00.000Z')) && run('2026-11-25T16:00:00.000Z', afterCancel).length === 1);
  const rows = run('2026-12-08T15:00:00.000Z', again);
  const cedRow = rows.find((r) => r.opportunityId === 'ced');
  check('contact field after cancelling: unchanged when it holds another time', D.contactFieldAfterCancel(rows, 'c', '2026-12-07T16:30:00.000Z', cedRow).change === false);
  const plan = D.contactFieldAfterCancel(rows, 'c', '2026-12-08T15:00:00.000Z', cedRow);
  check('contact field after cancelling: moves to the soonest other active property when it held the cancelled time', plan.change === true && plan.value === '2026-12-07T16:30:00.000Z', plan);
  const only = run('2026-12-04T14:15:00.000Z', base.slice(1));
  check('contact field after cancelling the last property callback: emptied', JSON.stringify(D.contactFieldAfterCancel(only, 'c', '2026-12-04T14:15:00.000Z', only[0])) === JSON.stringify({ change: true, value: null }));
  check('contact-only behaviour preserved: a legacy callback with no IAOS Follow-Up is listed (no cancellation applies)', (() => { const r = run('2026-12-01T15:00:00.000Z', [cancel('ced', '2026-12-02T15:00:00.000Z', '2026-11-25T16:00:00.000Z')]); return r.length === 1 && r[0].source === 'contact'; })());
}

// An unresolved cancellation (Bones REVISE on 68ec21e): kept with its exact note, settled only by the record.
const P = require(path.join(APP, 'src/lib/callback-cancel-pending.ts'));
{
  const body = X.formatCallbackCancelNote({ opportunityId: 'ced', at: '2026-12-02T15:00:00.000Z', cancelledCallback: '2026-11-25T16:00:00.000Z' });
  const entry = { contactId: 'c', opportunityId: 'ced', property: '88 Cedar Ct', cancelledCallback: '2026-11-25T16:00:00.000Z', body };
  check('a stored pending cancellation round-trips', P.parsePending(JSON.stringify([entry])).length === 1);
  check('a pending entry whose note does not match its deal/callback is dropped whole', P.parsePending(JSON.stringify([{ ...entry, opportunityId: 'jun' }])).length === 0 && P.parsePending('nope').length === 0);
  check('landed only when the record holds that EXACT note (an empty read proves nothing)', P.pendingLanded(entry, [{ body }]) === true && P.pendingLanded(entry, []) === false && P.pendingLanded(entry, [{ body: body.replace('15:00:00', '15:00:01') }]) === false);
  check('one key per contact + deal + callback instant', P.pendingKey(entry) === P.pendingKey({ ...entry, cancelledCallback: '2026-11-25T10:00:00.000-06:00' }) && P.pendingKey(entry) !== P.pendingKey({ ...entry, opportunityId: 'jun' }));
}

// The reason on the existing Follow-Up note
const rec = O.attemptRecordOutcome({ kind: 'follow_up', opportunityId: 'jun', operator: null, at: '2026-12-02T15:00:00.000Z', snapshot: SNAP, reason: '  Verify the\nfoundation  ', followUpAt: '2026-12-04T14:15:00.000Z' });
const parsed = rec.ok && O.parseOutcomeNote(rec.note);
check('a Follow-Up keeps its reason on the existing Reason line, folded to one line', parsed && parsed.kind === 'follow_up' && parsed.reason === 'Verify the foundation', parsed);
const noReason = O.attemptRecordOutcome({ kind: 'follow_up', opportunityId: 'jun', operator: null, at: '2026-12-02T15:00:00.000Z', snapshot: SNAP, reason: '   ', followUpAt: '2026-12-04T14:15:00.000Z' });
check('a Follow-Up without a reason still writes Reason: UNAVAILABLE (as before)', noReason.ok && /\nReason: UNAVAILABLE\n/.test(noReason.note) && O.parseOutcomeNote(noReason.note).reason === null);
const passRec = O.attemptRecordOutcome({ kind: 'pass', opportunityId: 'jun', operator: null, at: '2026-12-02T15:00:00.000Z', snapshot: SNAP, reason: 'Not selling', followUpAt: '' });
check('a Pass keeps its reason exactly as before', passRec.ok && O.parseOutcomeNote(passRec.note).reason === 'Not selling');
const acc = O.attemptRecordOutcome({ kind: 'accept', opportunityId: 'jun', operator: null, at: '2026-12-02T15:00:00.000Z', snapshot: { ...SNAP, currentOffer: 400000, readinessStatus: 'OFFER_READY' }, reason: 'ignored', followUpAt: '' });
check('an Accept never carries a reason', acc.ok && O.parseOutcomeNote(acc.note).reason === null);
check('a long reason is capped at 200 characters', (() => { const r = O.attemptRecordOutcome({ kind: 'follow_up', opportunityId: 'jun', operator: null, at: '2026-12-02T15:00:00.000Z', snapshot: SNAP, reason: 'x'.repeat(300), followUpAt: '2026-12-04T14:15:00.000Z' }); return r.ok && O.parseOutcomeNote(r.note).reason.length === 200; })());

// The single time field
check('96 time choices: every hour, minutes 00/15/30/45', R.CALLBACK_TIMES.length === 96 && R.CALLBACK_TIMES.every((t) => /:(00|15|30|45)$/.test(t.value)));
check('labels read naturally (8:15 AM, 12:00 PM, 11:45 PM)', R.CALLBACK_TIMES.find((t) => t.value === '08:15').label === '8:15 AM' && R.CALLBACK_TIMES.find((t) => t.value === '12:00').label === '12:00 PM' && R.CALLBACK_TIMES.find((t) => t.value === '23:45').label === '11:45 PM');
check('a saved instant maps back to its Central time choice', R.callbackTimeCT('2026-12-04T14:15:00.000Z') === '08:15' && R.callbackTimeCT('2026-07-10T15:00:00.000Z') === '10:00' && R.callbackTimeCT('2026-12-04T14:17:00.000Z') === '');

console.log(`\nB15-30 deal callbacks: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
