/**
 * B15-06 / INV-151 -- the short callback brief's content (src/lib/callback-brief.ts). Pure: no browser, no server.
 *   node scripts/test-b15-06-callback-brief-model.cjs
 */
'use strict';
const path = require('node:path');
const APP = path.resolve(__dirname, '..');
require(path.join(APP, 'scripts/harness/ts-loader.cjs'));
const { shortBrief, openTopic } = require(path.join(APP, 'src/lib/callback-brief.ts'));
const { buildResumeBrief, suggestResearch } = require(path.join(APP, 'src/lib/seller-call-research-callback.ts'));
const { QUESTIONS } = require(path.join(APP, 'src/lib/seller-conversation.ts'));
const FLOOR = 11;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

const saved = (answers) => ({ at: '2026-12-02T18:00:00.000Z', callId: 'c1', opening: 'cold', general: '', questions: Object.entries(answers).map(([id, a]) => ({ id, dontKnow: a.dontKnow === true, answers: a.answers ?? {} })) });
const brief = (o) => {
  const statuses = QUESTIONS.map(() => o.status ?? 'unanswered');
  const stillOpen = suggestResearch({ statuses, conditionWords: '', arvApproved: false, repairsApproved: false, addressConfirmed: o.addressConfirmed === true });
  return buildResumeBrief({ saved: o.saved, outcome: null, onRecord: o.onRecord ?? {}, statuses, stillOpen: o.stillOpen ?? stillOpen, addressConfirmed: o.addressConfirmed === true });
};
const call = saved({ reason: { answers: { reason: 'Inherited from her aunt.' } }, price: { answers: { amount: '450000' } } });

{
  const b = shortBrief(brief({ saved: call }), call);
  check('an unconfirmed property is the destination, and the reason says so', b.destination.question === 'address' && /not confirmed/.test(b.destination.why), b.destination);
  check('the reason for selling is the saved answer', b.reason === 'Inherited from her aunt.', b.reason);
  check('a price only in the call notes is shown as not on record', b.price.text === '$450,000' && b.price.onRecord === false, b.price);
  check('the destination is not repeated under "Also open"', !b.open.includes(b.destination.title) && b.open.length > 0, b.open);
  check('each open topic appears once', new Set(b.open).size === b.open.length, b.open);
}
{
  const onRecord = { price: [{ label: 'Seller price', value: '$460,000', source: 'Seller price note' }] };
  const b = shortBrief(brief({ saved: call, onRecord }), call);
  check('the price on record wins over the call notes', b.price.text === '$460,000' && b.price.onRecord === true, b.price);
}
{
  const s = saved({ price: { answers: { amount: 'around four fifty' } } });
  const b = shortBrief(brief({ saved: s }), s);
  check('a price that is not a number is shown as typed, never turned into a figure', b.price.text === 'around four fifty', b.price);
  check('a missing reason stays missing', b.reason === null, b.reason);
}
{
  const b = shortBrief(brief({ saved: call, status: 'on_record', addressConfirmed: true, stillOpen: [] }), call);
  check('every question answered: the destination is Summary, with its own title', b.destination.question === 'summary' && b.destination.title === QUESTIONS[QUESTIONS.length - 1].title, b.destination);
  check('nothing open: no topics', b.open.length === 0, b.open);
}
check('topics: the part before the colon, or the question named by "Ask next call"',
  openTopic('Repairs: no approved repair estimate yet.') === 'Repairs' && openTopic('Ask next call: As-is sale fit.') === 'As-is sale fit');

console.log(`\nB15-06 callback brief model: ${checks - failures}/${checks} checks passed`);
if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran`); failures++; }
process.exit(failures ? 1 : 0);
