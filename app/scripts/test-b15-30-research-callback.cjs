/**
 * B15-30 / INV-140 -- finish-and-resume, the pure model (lib/seller-call-research-callback.ts) and the on-record
 * extension (seller-conversation.ts onRecordFor `savedCall`). Offline, no browser.
 */
'use strict';
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const R = require(path.join(APP, 'src/lib/seller-call-research-callback.ts'));
const C = require(path.join(APP, 'src/lib/seller-conversation.ts'));
const N = require(path.join(APP, 'src/lib/seller-conversation-note.ts'));

let checks = 0, failures = 0;
function check(name, ok, detail) { checks++; if (!ok) failures++; console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); }
const idx = (id) => C.QUESTIONS.findIndex((q) => q.id === id);
const statuses = (over = {}) => C.QUESTIONS.map((q) => over[q.id] ?? 'on_record');

// time
check('Central input -> instant (CST, December)', R.centralLocalToIso('2026-12-04T10:00') === '2026-12-04T16:00:00.000Z', R.centralLocalToIso('2026-12-04T10:00'));
check('Central input -> instant (CDT, July)', R.centralLocalToIso('2026-07-10T10:00') === '2026-07-10T15:00:00.000Z', R.centralLocalToIso('2026-07-10T10:00'));
check('malformed input is null', R.centralLocalToIso('Friday 10am') === null && R.centralLocalToIso('') === null);
check('formatted in Central whatever the zone', R.formatCallbackCT('2026-12-04T16:00:00.000Z') === 'Fri, Dec 4, 10:00 AM CT', R.formatCallbackCT('2026-12-04T16:00:00.000Z'));
check('callback date in Central', R.callbackDateCT('2026-12-05T03:00:00.000Z') === '2026-12-04');

// suggestions
const sug = R.suggestResearch({ statuses: statuses({ condition: 'seller_doesnt_know', asis: 'unanswered', complications: 'skipped' }), conditionWords: 'never had the foundation checked', arvApproved: false, repairsApproved: false, addressConfirmed: true });
check('unknown condition names the seller\'s words', sug[0] === 'Condition: the seller doesn\'t know ("never had the foundation checked"). Verify before estimating repairs.', sug);
check('missing ARV and repairs are named', sug.includes('Comparable sales: not enough qualifying sales for an approved ARV yet.') && sug.includes('Repairs: no approved repair estimate yet.'));
check('unasked and skipped questions become "Ask next call"', sug.includes('Ask next call: As-is sale fit.') && sug.includes('Ask next call: Sale complications.'));
check('nothing open -> nothing suggested', R.suggestResearch({ statuses: statuses(), conditionWords: '', arvApproved: true, repairsApproved: true, addressConfirmed: true }).length === 0);

// summary block
const composed = R.composeSummaryBlock('Alex wants a fair price.', ['Condition: unknown', '  ', 'Comps'], { kind: 'agreed', at: '2026-12-04T16:00:00.000Z' });
check('compose: recap, research list, agreed time', composed === 'Alex wants a fair price.\n\nStill to research:\n- Condition: unknown\n- Comps\n\nCallback agreed: Fri, Dec 4, 10:00 AM CT', composed);
const parsed = R.parseSummaryBlock(composed);
check('parse round-trips', parsed.recap === 'Alex wants a fair price.' && parsed.research.join('|') === 'Condition: unknown|Comps' && parsed.callback && parsed.callback.kind === 'agreed' && parsed.callback.text === 'Fri, Dec 4, 10:00 AM CT', parsed);
const again = R.composeSummaryBlock(composed, ['Comps'], { kind: 'declined' });
check('re-composing replaces the block and keeps the recap once', again === 'Alex wants a fair price.\n\nStill to research:\n- Comps\n\n' + R.CALLBACK_DECLINED_LINE, again);
check('operator text with no block is all recap', R.parseSummaryBlock('Just a note').recap === 'Just a note' && R.parseSummaryBlock('Just a note').callback === null);

// on record from the saved call
let d = C.EMPTY_CONVERSATION;
d = C.withField(d, 'reason', 'reason', 'Inherited');
d = C.withField(d, 'condition', 'overall', 'Foundation unknown');
d = C.withMark(d, 'condition', 'seller_doesnt_know');
d = C.withField(d, 'summary', 'next', composed);
const body = N.formatSellerConversationNote({ opportunityId: 'oppA', callId: 'call-1', at: '2026-12-01T20:00:00.000Z', operator: null, opening: 'cold', rows: C.noteFor(d) });
const saved = N.parseSellerConversationNote(body);
const base = { address: null, identityConfirmedAt: null, occupancy: { kind: 'empty' }, transaction: null, sellerPrice: null, askingPrice: null, repairs: null, outcome: null };
const without = C.onRecordFor(base);
const withSaved = C.onRecordFor({ ...base, savedCall: saved });
check('absent savedCall: onRecordFor unchanged', JSON.stringify(C.onRecordFor({ ...base, savedCall: null })) === JSON.stringify(without));
check('saved answers are on record (reason, summary), sourced to the saved call', (withSaved.reason || []).some((i) => i.value === 'Inherited' && i.source.startsWith(C.SAVED_CALL_SOURCE)) && (withSaved.summary || []).length > 0);
check('a bucket the seller did not know stays open', (withSaved.condition || []).length === 0);
check('status: reason On Record, condition not', C.questionStatus('reason', C.EMPTY_CONVERSATION, withSaved) === 'on_record' && C.questionStatus('condition', C.EMPTY_CONVERSATION, withSaved) !== 'on_record');

// resume brief
const st = C.QUESTIONS.map((q) => C.questionStatus(q.id, C.EMPTY_CONVERSATION, withSaved));
const brief = R.buildResumeBrief({ saved, outcome: { kind: 'follow_up', at: '2026-12-01T20:01:00.000Z', followUpAt: '2026-12-04T16:00:00.000Z' }, onRecord: withSaved, statuses: st, stillOpen: ['Comps'] });
check('brief: callback from the deal\'s own Follow-Up', brief.callback && brief.callback.kind === 'agreed' && brief.callback.text === 'Fri, Dec 4, 10:00 AM CT', brief.callback);
check('brief: what was said includes the reason and the unknown condition', brief.said.some((r) => r.question === 'reason' && /Inherited/.test(r.text)) && brief.said.some((r) => r.question === 'condition' && r.dontKnow));
check('brief: the summary recap, not the block, is "said"; the block\'s list is "noted"', brief.said.some((r) => r.question === 'summary' && r.text === 'Alex wants a fair price.') && brief.researchNoted.join('|') === 'Condition: unknown|Comps');
check('brief: confirmed excludes the saved call\'s own items', brief.confirmed.every((c) => !c.source.startsWith(C.SAVED_CALL_SOURCE)));
check('brief: next is the question the seller did not know', brief.next && brief.next.question === 'condition', brief.next);
const unconfirmed = R.buildResumeBrief({ saved, outcome: null, onRecord: withSaved, statuses: st, stillOpen: [], addressConfirmed: false });
check('brief: an unconfirmed property makes Property verification the one next step', unconfirmed.next && unconfirmed.next.question === 'address', unconfirmed.next);
const confirmed = R.buildResumeBrief({ saved, outcome: null, onRecord: withSaved, statuses: st, stillOpen: [], addressConfirmed: true });
check('brief: a confirmed property leaves the next open question', confirmed.next && confirmed.next.question === 'condition', confirmed.next);
const older = R.buildResumeBrief({ saved, outcome: { kind: 'follow_up', at: '2026-11-01T00:00:00.000Z', followUpAt: '2026-11-05T16:00:00.000Z' }, onRecord: withSaved, statuses: st, stillOpen: [] });
check('brief: a Follow-Up older than the saved call is not shown as this call\'s callback', older.callback && older.callback.kind === 'agreed' ? false : true, older.callback);
let dd = C.withField(C.EMPTY_CONVERSATION, 'summary', 'next', R.composeSummaryBlock('', [], { kind: 'declined' }));
const declinedSaved = N.parseSellerConversationNote(N.formatSellerConversationNote({ opportunityId: 'oppA', callId: 'call-2', at: '2026-12-01T21:00:00.000Z', operator: null, opening: 'cold', rows: C.noteFor(dd) }));
const bd = R.buildResumeBrief({ saved: declinedSaved, outcome: null, onRecord: {}, statuses: st, stillOpen: [] });
check('brief: a decline is shown as declined', bd.callback && bd.callback.kind === 'declined');
check('brief: nothing saved and no Follow-Up -> no brief', R.buildResumeBrief({ saved: null, outcome: null, onRecord: {}, statuses: st, stillOpen: [] }) === null);
check('latest saved call by timestamp', R.latestSavedCall([{ at: '2026-12-01T00:00:00.000Z', id: 1 }, { at: '2026-12-02T00:00:00.000Z', id: 2 }]).id === 2);

// Captain walkthrough 2026-12-02: one shared time model; merged saved calls; a Finish that adds nothing
check('exactly four minute choices', JSON.stringify(R.CALLBACK_MINUTES) === JSON.stringify(['00', '15', '30', '45']));
check('any agreed hour can be chosen (the 9 AM - 7 PM window is for suggested times only)', R.CALLBACK_HOURS.length === 24 && R.CALLBACK_HOURS[0].label === '12 AM' && R.CALLBACK_HOURS[8].label === '8 AM' && R.CALLBACK_HOURS[8].value === '8' && R.CALLBACK_HOURS[23].label === '11 PM');
check('an agreed 8:15 AM Central is that instant', R.centralLocalToIso('2026-12-04T08:15') === '2026-12-04T14:15:00.000Z' && R.formatCallbackCT('2026-12-04T14:15:00.000Z') === 'Fri, Dec 4, 8:15 AM CT');
{
  const mk = (at, callId, qs, general = '') => ({ at, callId, opening: 'cold', general, questions: qs });
  const first = mk('2026-12-01T20:00:00.000Z', 'c1', [{ id: 'reason', dontKnow: false, answers: { reason: 'Inherited' } }, { id: 'condition', dontKnow: true, answers: { overall: 'Foundation unknown' } }]);
  const second = mk('2026-12-04T16:30:00.000Z', 'c2', [{ id: 'reason', dontKnow: false, answers: { reason: '' } }, { id: 'condition', dontKnow: false, answers: { overall: 'Foundation inspected: fine' } }]);
  const m = R.mergeSavedCalls([second, first]);
  check('merge: a later blank answer never erases an earlier one', m.questions.find((q) => q.id === 'reason').answers.reason === 'Inherited');
  check('merge: a later answer replaces "seller does not know"', m.questions.find((q) => q.id === 'condition').dontKnow === false && m.questions.find((q) => q.id === 'condition').answers.overall === 'Foundation inspected: fine');
  check('merge: identity is the latest call', m.callId === 'c2' && m.at === second.at);
  check('merge: none -> null', R.mergeSavedCalls([]) === null);
}
{
  let dr = C.withField(C.EMPTY_CONVERSATION, 'reason', 'reason', 'Inherited');
  dr = C.withField(dr, 'summary', 'next', composed);
  const sv = N.parseSellerConversationNote(N.formatSellerConversationNote({ opportunityId: 'oppA', callId: 'call-9', at: '2026-12-01T20:00:00.000Z', operator: null, opening: 'cold', rows: C.noteFor(dr) }));
  check('adds nothing: the same answers and block', R.addsNothingToSavedCall(dr, sv) === true);
  check('adds nothing: a fresh draft with the same block (blank fields are not answers)', R.addsNothingToSavedCall(C.withField(C.EMPTY_CONVERSATION, 'summary', 'next', composed), sv) === true);
  check('adds something: an edited answer', R.addsNothingToSavedCall(C.withField(dr, 'reason', 'reason', 'Inherited; moving in March'), sv) === false);
  check('adds something: a new callback time', R.addsNothingToSavedCall(C.withField(dr, 'summary', 'next', R.composeSummaryBlock('Alex wants a fair price.', ['Condition: unknown', 'Comps'], { kind: 'agreed', at: '2026-12-04T16:15:00.000Z' })), sv) === false);
  check('adds something: a new "seller does not know" mark', R.addsNothingToSavedCall(C.withMark(dr, 'asis', 'seller_doesnt_know'), sv) === false);
}

// which deal a callback belongs to
const m = new Map([['A', { kind: 'follow_up', at: 'x', followUpAt: '2026-12-04T16:00:00.000Z' }], ['B', { kind: 'follow_up', at: 'x', followUpAt: '2026-11-25T16:00:00.000Z' }], ['C', null]]);
check('callback -> the one deal whose latest Follow-Up is at that instant', R.dealForCallback(m, '2026-12-04T16:00:00.000Z') === 'A');
check('no match or no callback -> null (the rep chooses)', R.dealForCallback(m, '2026-12-05T16:00:00.000Z') === null && R.dealForCallback(m, null) === null);
const amb = new Map([['A', { kind: 'follow_up', at: 'x', followUpAt: '2026-12-04T16:00:00.000Z' }], ['B', { kind: 'follow_up', at: 'y', followUpAt: '2026-12-04T16:00:00.000Z' }]]);
check('two deals at the same instant -> null (never a guess)', R.dealForCallback(amb, '2026-12-04T16:00:00.000Z') === null);
const notFollow = new Map([['A', { kind: 'pass', at: 'x', followUpAt: null }]]);
check('a deal whose latest outcome is not Follow-Up is never the callback deal', R.dealForCallback(notFollow, '2026-12-04T16:00:00.000Z') === null);

console.log(`\nB15-30 research & callback model: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
