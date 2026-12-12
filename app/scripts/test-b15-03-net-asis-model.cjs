/**
 * B15-03 / INV-147 (Captain GO 2026-12-04) -- what the seller needs to net, the as-is choices and their notes: the pure model.
 * $450,000 asked, $250,000 needed net and a $185,000 mortgage are three separate facts. No browser.
 *   node scripts/test-b15-03-net-asis-model.cjs
 */
'use strict';
const path = require('node:path');
const APP = path.resolve(__dirname, '..');
require(path.join(APP, 'scripts/harness/ts-loader.cjs'));
const C = require(path.join(APP, 'src/lib/seller-conversation.ts'));
const R = require(path.join(APP, 'src/lib/seller-call-research-callback.ts'));
const N = require(path.join(APP, 'src/lib/seller-conversation-note.ts'));
const D = require(path.join(APP, 'src/lib/seller-conversation-draft.ts'));
const FLOOR = 21;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 500)}`}`); } };
const step = (id) => C.QUESTIONS.find((q) => q.id === id);
const put = (d, q, f, v) => C.withAnswer(d, step(q), step(q).fields.find((x) => x.id === f), v);
const blank = C.EMPTY_CONVERSATION;
let calls = 0;
/** Saves a draft as the real v1 note and reads it back, as GHL would return it. */
const saved = (d, at) => N.parseSellerConversationNote(N.formatSellerConversationNote({ opportunityId: 'deal1', callId: `call-${++calls}`, at, operator: null, opening: 'cold', rows: C.noteFor(d) }));
const reopened = (...notes) => {
  const merged = R.mergeSavedCalls(notes);
  const onRecord = C.onRecordFor({ address: null, identityConfirmedAt: null, occupancy: { kind: 'empty' }, transaction: null, sellerPrice: null, askingPrice: null, repairs: null, outcome: null, savedCall: merged });
  const statuses = C.QUESTIONS.map((q) => C.questionStatus(q.id, blank, onRecord));
  return { merged, onRecord, status: (id) => statuses[C.QUESTIONS.findIndex((q) => q.id === id)],
    said: R.buildResumeBrief({ saved: merged, outcome: null, onRecord, statuses, stillOpen: [] }).said.map((s) => `${s.title} | ${s.text}`) };
};

{
  const net = put(blank, 'price', 'net', 'Needs to clear about $250k after the mortgage');
  check('net alone leaves the Seller price blank', C.fieldValue(net, step('price'), step('price').fields.find((f) => f.id === 'amount')) === '');
  check('net alone leaves Price expectations unanswered', C.questionStatus('price', net, {}) === 'unanswered', C.questionStatus('price', net, {}));
  const r = reopened(saved(net, '2026-12-02T18:00:00.000Z'));
  check('after reopening, the price is still asked', r.status('price') === 'unanswered' && !r.onRecord.price, r.onRecord);
  check('after reopening, the net figure is shown in the seller\'s words', r.said.includes('General notes | Seller needs to net: Needs to clear about $250k after the mortgage'), r.said);
}
{
  let d = put(blank, 'price', 'amount', '450000'); d = put(d, 'price', 'net', '$250,000');
  d = { ...d, notes: 'Says the mortgage balance is about $185,000.' };
  const n = saved(d, '2026-12-02T18:00:00.000Z'); const price = n.questions.find((q) => q.id === 'price').answers;
  check('the saved Seller price is $450,000 only', price.amount === '450000' && !JSON.stringify(n.questions).includes('250'), price);
  check('net and the reported mortgage are each saved in their own words', n.general === 'Says the mortgage balance is about $185,000.\nSeller needs to net: $250,000', n.general);
  const r = reopened(n);
  check('reopening shows all three, each on its own', r.said.some((s) => /Seller price: 450000/.test(s)) && r.said.includes('General notes | Says the mortgage balance is about $185,000.\nSeller needs to net: $250,000'), r.said);
  check('the price is on record and is not asked again', r.status('price') === 'on_record');
  const later = reopened(n, saved({ ...blank, notes: 'Called back, brother on the line.' }, '2026-12-04T16:00:00.000Z'));
  check('a later call without a net figure keeps the earlier one', later.said.some((s) => s.startsWith('General notes, Dec 2 | ') && s.includes('Seller needs to net: $250,000')) && later.said.includes('General notes, Dec 4 | Called back, brother on the line.'), later.said);
  const changed = reopened(n, saved(put(blank, 'price', 'net', '$240,000'), '2026-12-04T16:00:00.000Z'));
  check('a later net figure comes first, each with its date', changed.said.findIndex((s) => s.includes('net: $240,000')) < changed.said.findIndex((s) => s.includes('net: $250,000')), changed.said);
  check('a repeated Finish with the same answers adds nothing', R.addsNothingToSavedCall(d, R.mergeSavedCalls([n])) === true);
}
{
  const f = step('asis').fields[0];
  check('as-is: the approved question and exactly the six approved choices, then optional notes', step('asis').say === 'Would selling the property exactly as it sits be something you’d consider?'
    && JSON.stringify(f.options) === JSON.stringify(['Prefers selling as-is', 'Open to either option, depending on price', 'Considering making some repairs', 'Prefers to complete repairs before selling', 'Undecided', 'Other'])
    && step('asis').fields[1].label === 'Additional notes (optional)' && step('asis').fields[1].placeholder === 'Anything else the seller mentioned...');
  const only = put(blank, 'asis', 'notes', 'Wants to leave the furniture');
  check('as-is notes alone leave the question open', C.questionStatus('asis', only, {}) === 'unanswered');
  const r = reopened(saved(put(only, 'asis', 'priorities', 'Undecided'), '2026-12-02T18:00:00.000Z'));
  check('the choice is on record, and the notes are shown again', r.onRecord.asis?.[0].value === 'Undecided' && r.said.includes('General notes | As-is additional notes: Wants to leave the furniture'), r);
}
{
  // An answer typed before the choices existed.
  const old = C.withField(blank, 'asis', 'priorities', 'Maybe, if she can leave the piano');
  const kept = D.parseConversationDraft(D.serializeConversationDraft(old));
  check('an earlier free-text draft still loads', kept && kept.answers.asis.fields.priorities === 'Maybe, if she can leave the piano', kept);
  const chosen = put(kept, 'asis', 'priorities', 'Prefers selling as-is');
  check('picking a choice moves the earlier words to Additional notes', chosen.answers.asis.fields.priorities === 'Prefers selling as-is' && chosen.answers.asis.fields.notes === 'Maybe, if she can leave the piano', chosen.answers.asis);
  check('changing the choice again does not copy a choice into the notes', put(chosen, 'asis', 'priorities', 'Other').answers.asis.fields.notes === 'Maybe, if she can leave the piano');
  const r = reopened(saved(old, '2026-11-20T18:00:00.000Z'), saved(put(blank, 'asis', 'priorities', 'Undecided'), '2026-12-02T18:00:00.000Z'));
  check('an earlier saved answer is still shown after a later choice', r.said.some((s) => /Undecided/.test(s)) && r.said.some((s) => /Maybe, if she can leave the piano/.test(s)), r.said);
}
{
  /* Cloud Bones REVISE on 6f317fd: ordinary notes that look like a labelled answer. */
  const prose = 'Seller needs to net: ask next time.\nSeller prefers mornings.';
  const both = { ...put(blank, 'price', 'net', 'about $250k'), notes: prose };
  const r = reopened(saved(both, '2026-12-02T18:00:00.000Z'));
  check('label-like notes and their next line survive beside a dedicated net answer', r.said.includes(`General notes | ${prose}\nSeller needs to net: about $250k`), r.said);
  check('...and neither becomes a price', r.status('price') === 'unanswered' && !r.onRecord.price, r.onRecord);
  const legacy = reopened(saved({ ...blank, notes: `${prose}\nAs-is additional notes: none yet` }, '2026-11-20T18:00:00.000Z'));
  check('an older note with no dedicated answer is shown word for word, and claims no net, price or as-is answer', legacy.said.length === 1 && legacy.said[0] === `General notes | ${prose}\nAs-is additional notes: none yet`
    && !legacy.onRecord.price && !legacy.onRecord.asis, legacy);
}

console.log(`\nB15-03 net and as-is model: ${checks - failures}/${checks} checks passed`);
if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran`); failures++; }
process.exit(failures ? 1 : 0);
