/**
 * B15-03 / INV-103 -- Revision 6 guided seller conversation, slices 1-2: the
 * pure data module `src/lib/seller-conversation.ts`. Offline; no browser, no GHL.
 *
 * Checks:
 *  - structure: the opening + nine questions in the Rev 6 final order, unique
 *    stable ids, every question has fields and a source, three openings;
 *  - wording: the settled W1-W6 lines and the Rev 6 candidates are the
 *    prototype's text verbatim; the removed permission/interest wording and
 *    the "If interested" cue are absent; no banned copy;
 *  - the eight approved lines in seller-call-script.ts are untouched (pinned
 *    by hash of the LF-normalized file);
 *  - never blocking: moves to any index work with every answer blank;
 *    unanswered stays unanswered (no zero/false/None); marks and text are
 *    independent; Return to unanswered finds Unanswered and Skipped only;
 *  - the engine's pick maps to a seller question only for seller categories;
 *  - the on-record projection shows only what it is given, with a source,
 *    and never merges the seller's stated price into the asking price.
 *
 *   node scripts/test-seller-conversation.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
require('./harness/ts-loader.cjs');

const APP = path.resolve(__dirname, '..');
const C = require(path.join(APP, 'src/lib/seller-conversation.ts'));

const FLOOR = 80;
let checks = 0;
let failures = 0;
function check(name, ok, detail) {
  checks += 1;
  if (ok) console.log(`PASS  ${name}`);
  else { failures += 1; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); }
}

/* ---------- structure (Seller Workspace Plan v3 Part 1: Version 3 order with the Captain's D4 rulings) ---------- */
const ORDER = ['opening', 'goal', 'reason', 'address', 'complications', 'condition', 'asis', 'price', 'summary'];
const ids = C.QUESTIONS.map((q) => q.id);
check('structure: Opening/Owner, the seller topics, Price expectations, then Summary (Captain 2026-11-25)', JSON.stringify(ids) === JSON.stringify(ORDER), ids);
check('structure: question ids are unique', new Set(ids).size === ids.length);
check('structure: QUESTION_INDEX matches the order', ORDER.every((id, i) => C.QUESTION_INDEX[id] === i));
check('structure: every question has at least one answer field with a known control kind',
  C.QUESTIONS.every((q) => q.fields.length > 0 && q.fields.every((f) => ['text', 'textarea', 'date', 'money', 'choice', 'combo', 'timing', 'yesno'].includes(f.kind))));
check('structure: field ids are unique within each question', C.QUESTIONS.every((q) => new Set(q.fields.map((f) => f.id)).size === q.fields.length));
check('structure: every question carries a known source label', C.QUESTIONS.every((q) => typeof C.SOURCE_LABEL[q.source] === 'string'));
check('structure: three openings, Cold Outreach / Inbound Inquiry / Follow-up',
  JSON.stringify(C.OPENINGS.map((o) => [o.id, o.label])) === JSON.stringify([['cold', 'Cold Outreach'], ['inbound', 'Inbound Inquiry'], ['follow_up', 'Follow-up']]));
const field = (qid, fid) => C.QUESTIONS.find((q) => q.id === qid).fields.find((f) => f.id === fid);
check('structure: occupancy choices are exactly the three values contact.occupancy permits (no "Other")',
  JSON.stringify(field('goal', 'occupancy').options) === JSON.stringify(['Owner Occupied', 'Tenant Occupied', 'Vacant']));
check('structure: Price expectations is its own activity, immediately before Summary (the last step)',
  C.QUESTIONS.every((q) => q.activity === (q.id === 'price' ? 'price' : 'talk')) && C.PRICE_INDEX === ORDER.length - 2 && C.SUMMARY_INDEX === ORDER.length - 1);
check('structure: the first step is "Opening/Owner"; the owner dropdown comes first, then the response',
  C.QUESTIONS[0].title === 'Opening/Owner' && C.QUESTIONS[0].fields.map((f) => f.id).join('|') === 'owners|response'
  && JSON.stringify(field('opening', 'owners').options) === JSON.stringify(['Owner', 'Multiple owners', 'Agent', 'Not owner'])
  && field('opening', 'owners').unconfirmedDefault === 'Owner' && field('opening', 'owners').store === 'ownership');

/* ---------- wording ---------- */
const say = (id) => C.QUESTIONS.find((q) => q.id === id).say;
const src = (id) => C.QUESTIONS.find((q) => q.id === id).source;
/* Version 3 (IAOS-Seller-Workspace-Chrome.html, sha256 39720696...): its topics and lines verbatim. */
const V3 = {
  goal: 'If everything worked out exactly the way you’d want, what would that look like for you?',
  address: "Just so I'm looking at the right place, can I confirm the property address?",
  complications: 'Is there anything with the property or ownership that you think could complicate a sale?',
  condition: 'Can you walk me through what you think the property needs?',
};
for (const [id, text] of Object.entries(V3)) {
  check(`wording: ${id} is the Version 3 line verbatim and is tagged Version 3`, say(id) === text && src(id) === 'v3-2026-11-24', say(id));
}
check('wording: size, bedrooms and bathrooms are asked under Property verification (Version 3 line)',
  C.QUESTIONS.find((q) => q.id === 'address').then === 'About how big is the house, and how many bedrooms and bathrooms does it have?');
/* Captain, hosted Test 2026-11-03 (INV-103): exact wording, kept. */
const CAPTAIN = {
  price: 'What price were you hoping to get for the property?',
};
for (const [id, text] of Object.entries(CAPTAIN)) {
  check(`wording: ${id} is the Captain's 2026-11-03 line verbatim and is tagged as his`, say(id) === text && src(id) === 'captain-2026-11-03', say(id));
}
check('wording: Price offers the Captain\'s alternate line', JSON.stringify(C.QUESTIONS.find((q) => q.id === 'price').alternates) === JSON.stringify(['What would you need to walk away with from the sale for this to make sense?']));
/* Captain 2026-12-04 (INV-147): the approved as-is question and six choices; his 2026-11-03 line stays as the alternate. */
check('wording: As-is asks the approved question, with the 2026-11-03 line kept as its alternate', say('asis') === 'Would selling the property exactly as it sits be something you\u2019d consider?' && src('asis') === 'captain-2026-12-04'
  && C.QUESTIONS.find((q) => q.id === 'asis').alternates.join('') === "What if you could sell it exactly as it sits, with no repairs or cleanup, leave behind anything you don't want, and close on a timeline that works for you? Would that take some weight off your shoulders?" && C.QUESTIONS.find((q) => q.id === 'asis').then === null);
check('wording: the as-is answer is exactly the six approved choices', JSON.stringify(field('asis', 'priorities').options) === JSON.stringify(C.ASIS_CHOICES) && C.ASIS_CHOICES.length === 6 && C.ASIS_CHOICES[0] === 'Prefers selling as-is');
check('wording: the Reason answer is labelled "Reason for selling"', C.QUESTIONS.find((q) => q.id === 'reason').fields.map((f) => f.label).join('|') === 'Reason for selling');
const CONTROLS = {
  opening: ['choice', 'textarea'], goal: ['textarea', 'choice', 'textarea', 'timing', 'yesno', 'date'], reason: ['textarea'],
  address: ['text', 'text', 'text', 'text', 'text', 'text', 'combo', 'combo'], complications: ['textarea'], condition: ['textarea'], asis: ['choice', 'textarea'],
  price: ['money', 'text', 'choice'], summary: ['textarea', 'date'],
};
check('controls: each question has exactly its controls', ORDER.every((id) => JSON.stringify(C.QUESTIONS.find((q) => q.id === id).fields.map((f) => f.kind)) === JSON.stringify(CONTROLS[id])),
  Object.fromEntries(ORDER.map((id) => [id, C.QUESTIONS.find((q) => q.id === id).fields.map((f) => f.kind)])));
check('controls: Property verification is street / unit / city / state / ZIP, then living area, bedrooms, bathrooms',
  C.QUESTIONS.find((q) => q.id === 'address').fields.map((f) => f.label).join('|') === 'Street|Unit|City|State|ZIP|Living area (sq ft)|Bedrooms|Bathrooms');
check('controls: occupancy, timing and the owner keep their existing answer buckets (asked inside "goal" / Opening)',
  field('goal', 'occupancy').store === 'occupancy' && field('goal', 'lease').store === 'occupancy' && field('goal', 'timing').store === 'timing'
  && C.QUESTIONS.every((q) => q.fields.every((f) => f.store === undefined || (q.id === 'goal' && ['occupancy', 'timing'].includes(f.store)) || (q.id === 'opening' && f.store === 'ownership'))));
check('controls: City/State/ZIP share a row; bedrooms 1-5 and bathrooms 1-3.5 are editable dropdowns; Price notes is gone',
  ['city', 'state', 'zip'].every((f) => field('address', f).row === 'csz') && JSON.stringify(field('address', 'beds').options) === JSON.stringify(['1', '2', '3', '4', '5'])
  && JSON.stringify(field('address', 'baths').options) === JSON.stringify(['1', '1.5', '2', '2.5', '3', '3.5']) && !C.QUESTIONS.some((q) => q.fields.some((f) => f.label === 'Price notes'))
  && field('price', 'amount').label === 'Seller price ($)');
const GHL = Object.fromEntries(C.QUESTIONS.map((q) => [q.id, q.fields.filter((f) => f.ghl).map((f) => `${f.id}=${f.ghl}`)]));
check('controls: GHL-backed fields name their GHL record (address, occupancy, reason, timing, price) and nothing else does',
  GHL.address.length === 5 && GHL.goal.join() === 'occupancy=Contact · Occupancy Status,timing=Transaction assumptions · Closing / possession' && GHL.reason.join() === 'reason=Deal · Seller Reason (Test)'
  && GHL.price.join() === 'amount=Seller price'
  && ['opening', 'complications', 'asis', 'condition', 'summary'].every((id) => GHL[id].length === 0), GHL);
const LOCAL = C.QUESTIONS.flatMap((q) => q.fields.filter((f) => f.local).map((f) => `${q.id}.${f.id}`));
check('controls: exactly the unmapped values are local drafts (no verified IAOS field), and none is GHL-backed',
  JSON.stringify(LOCAL) === JSON.stringify(['goal.goal', 'address.sqft', 'address.beds', 'address.baths', 'complications.complications', 'price.flex'])
  && C.QUESTIONS.every((q) => q.fields.every((f) => !(f.local && f.ghl))), LOCAL);
const CANDIDATE = {
  reason: 'Can you tell me the reason for wanting to move or sell?',
  summary: 'Let me make sure I’ve got everything right. Did I understand your situation correctly?',
};
for (const [id, text] of Object.entries(CANDIDATE)) {
  check(`wording: ${id} is the Rev 6 line verbatim (kept by the D4 ruling) and is tagged a Test candidate`, say(id) === text && src(id) === 'rev6-candidate', say(id));
}
check('wording: the Price follow-up transition is the R6:88 override', C.QUESTIONS.find((q) => q.id === 'price').then === 'And how did you arrive at that number?');
const OPEN = {
  cold: "Hey {firstName}, this is Brad Thompson. I'm a real estate investor calling about your property on {street}. Have you ever considered selling it?",
  inbound: "Hey {firstName}, this is Brad Thompson. I'm following up on your inquiry about selling your property on {street}. What are you hoping to accomplish with the sale?",
  follow_up: "Hey {firstName}, this is Brad Thompson. We spoke about your property on {street}, and I'm following up on our conversation. What's changed since we last talked?",
};
OPEN.cold = "Hey {firstName}, this is Brad Thompson. I'm a real estate investor calling about your property on {street}. Are you the owner and have you ever considered selling it?";
for (const o of C.OPENINGS) check(`wording: ${o.id} opening text and source`, o.say === OPEN[o.id] && o.source === (o.id === 'cold' ? 'captain-2026-11-25' : 'rev6-candidate'), o.say);
const ALL_TEXT = [
  ...C.OPENINGS.map((o) => o.say), C.OPENING_THEN.say,
  ...C.QUESTIONS.flatMap((q) => [q.say, q.then || '', ...q.followUps, ...q.fields.map((f) => `${f.label} ${f.hint || ''}`)]),
].join('\n');
check('wording: no permission-to-talk wording ("good time", "okay time")', !/good time|okay time|good time to talk/i.test(ALL_TEXT));
check('wording: no "If interested" cue', !/if interested/i.test(ALL_TEXT));
check('wording: no banned copy ("just checking in", "we buy", "cash", "24 hours")', !/just checking in|we buy|\bcash\b|24 hours/i.test(ALL_TEXT));
check('wording: the opening transition is now asked as the first seller topic ("goal"), not repeated',
  C.OPENING_THEN.say === say('goal'));
check('wording: fillLine fills a known name and street', C.fillLine(OPEN.cold, { firstName: 'Ready', street: '123 Fixture Ln' }).startsWith('Hey Ready,') && C.fillLine(OPEN.cold, { firstName: 'Ready', street: '123 Fixture Ln' }).includes('on 123 Fixture Ln.'));
check('wording: fillLine never guesses a missing name or street', C.fillLine(OPEN.cold, { firstName: '', street: null }).includes('Hey [first name],') && C.fillLine(OPEN.cold, { firstName: '', street: null }).includes('on [street].'));

/* ---------- the eight approved lines are untouched ---------- */
const scriptLf = fs.readFileSync(path.join(APP, 'src/lib/seller-call-script.ts'), 'utf8').replace(/\r\n/g, '\n');
const scriptHash = crypto.createHash('sha256').update(scriptLf, 'utf8').digest('hex');
check('history: seller-call-script.ts (the eight approved lines) is byte-unchanged from main 768c7b1',
  scriptHash === 'd2aecfc1b059c1f271cf353e518fb7ab8d54dcfa13a40caeb105fc00d01c4b1f', scriptHash);
const moduleSrc = fs.readFileSync(path.join(APP, 'src/lib/seller-conversation.ts'), 'utf8');
check('history: the conversation module does not import or edit the approved-script module', !/seller-call-script/.test(moduleSrc.split('*/').slice(1).join('*/')));
check('isolation: the module has no I/O, GHL or React import', !/from\s+["'](\.\.\/)*(lib\/)?ghl|from\s+["']react|fetch\(|localStorage/.test(moduleSrc.split('*/').slice(1).join('*/')));

/* ---------- never blocking ---------- */
const NONE = {};
let d = C.EMPTY_CONVERSATION;
let visited = [];
for (let i = 0; i < C.QUESTIONS.length + 3; i++) { visited.push(d.current); d = C.moveTo(d, d.current + 1); }
check('navigation: Next walks every question with every answer blank and stops at the last', JSON.stringify([...new Set(visited)]) === JSON.stringify(ORDER.map((_, i) => i)) && d.current === ORDER.length - 1);
check('navigation: a jump to any question works with nothing answered', ORDER.every((_, i) => C.moveTo(C.EMPTY_CONVERSATION, i).current === i));
check('navigation: out-of-range moves are clamped, never refused', C.moveTo(C.EMPTY_CONVERSATION, -5).current === 0 && C.moveTo(C.EMPTY_CONVERSATION, 99).current === ORDER.length - 1);
check('status: with nothing typed and nothing on record, every question is Unanswered', ORDER.every((id) => C.questionStatus(id, C.EMPTY_CONVERSATION, NONE) === 'unanswered'));
let e = C.withField(C.EMPTY_CONVERSATION, 'price', 'amount', '   ');
check('status: whitespace is not an answer (stays Unanswered, never zero)', C.questionStatus('price', e, NONE) === 'unanswered');
e = C.withField(e, 'price', 'amount', '250000');
check('status: typed text is Draft', C.questionStatus('price', e, NONE) === 'draft');
e = C.withMark(e, 'price', 'skipped');
check('status: typed text outranks a mark, and the mark does not discard the text', C.questionStatus('price', e, NONE) === 'draft' && e.answers.price.fields.amount === '250000' && e.answers.price.mark === 'skipped');
e = C.withField(e, 'price', 'amount', '');
check('status: clearing the text reveals the mark (Skipped)', C.questionStatus('price', e, NONE) === 'skipped');
e = C.withMark(e, 'price', 'seller_doesnt_know');
check('status: Seller doesn\'t know is its own state', C.questionStatus('price', e, NONE) === 'seller_doesnt_know');
e = C.withMark(e, 'price', null);
const rec = { price: [{ label: 'x', value: 'y', source: 'z' }] };
check('status: with no draft and no mark, a record shows On Record; without one, Unanswered', C.questionStatus('price', e, rec) === 'on_record' && C.questionStatus('price', e, NONE) === 'unanswered');
check('status: a draft on a recorded question shows Draft (this call first)', C.questionStatus('price', C.withField(e, 'price', 'flex', 'Firm on price'), rec) === 'draft');
const st = ['draft', 'on_record', 'seller_doesnt_know', 'skipped', 'unanswered', 'on_record', 'draft', 'unanswered', 'on_record'];
check('return-to-unanswered: finds the next Skipped or Unanswered after the current one', C.nextOpenQuestion(0, st) === 3 && C.nextOpenQuestion(3, st) === 4 && C.nextOpenQuestion(4, st) === 7);
check('return-to-unanswered: wraps around, and skips Seller doesn\'t know / Draft / On Record', C.nextOpenQuestion(7, st) === 3);
check('return-to-unanswered: null when nothing is left open', C.nextOpenQuestion(0, ['draft', 'on_record', 'seller_doesnt_know']) === null);
check('drafts: EMPTY_CONVERSATION is frozen (no shared mutation between deals)', Object.isFrozen(C.EMPTY_CONVERSATION));

/* ---------- guidance mapping ---------- */
const q = (category) => ({ kind: 'question', source: { kind: 'category', category, level: 'UNKNOWN' } });
check('guidance: seller categories map to their questions',
  C.recommendedQuestion(q('property_identity')) === 'address' && C.recommendedQuestion(q('repairs_condition')) === 'condition'
  && C.recommendedQuestion(q('transaction_assumptions')) === 'goal' && C.recommendedQuestion(q('seller_price_position')) === 'price');
check('guidance: ARV and deal economics are never a seller question', C.recommendedQuestion(q('arv')) === null && C.recommendedQuestion(q('deal_economics')) === null);
check('guidance: offer_ready / operator_only / material unknown / none mark nothing',
  [{ kind: 'offer_ready', message: '' }, { kind: 'operator_only', message: '' }, { kind: 'question', source: { kind: 'material_unknown', unknownCode: 'x' } }, null].every((n) => C.recommendedQuestion(n) === null));

/* ---------- on-record projection ---------- */
const empty = { address: null, identityConfirmedAt: null, occupancy: { kind: 'empty' }, transaction: null, sellerPrice: null, askingPrice: null, repairs: null, outcome: null };
check('on record: nothing given, nothing shown', Object.keys(C.onRecordFor(empty)).length === 0);
const full = C.onRecordFor({
  address: '123 Fixture Ln, Austin, TX, 78701', identityConfirmedAt: '2026-09-30T15:01:00.000Z', occupancy: { kind: 'value', value: 'Vacant' },
  transaction: { at: '2026-09-30T15:02:00.000Z', transactionStructure: { kind: 'value', value: 'Assignment of contract' }, closingPossession: { kind: 'value', value: 'Close in 30 days' }, titleComplications: { kind: 'none' } },
  sellerPrice: { at: '2026-09-30T15:03:00.000Z', kind: 'price', price: 425000, source: 'Seller price (conversation)' }, askingPrice: 450000,
  sellerPriceEarlier: [{ at: '2026-09-29T15:03:00.000Z', price: 400000, source: 'Seller price (negotiation)' }],
  repairs: { amount: 40000, provenance: 'On file, not verified as operator-approved' },
  outcome: { kind: 'follow_up', at: '2026-10-01T15:00:00.000Z', followUpAt: '2026-10-08T15:00:00.000Z' },
});
check('on record: every item names its source', Object.values(full).flat().every((i) => typeof i.source === 'string' && i.source.length > 3));
check('on record: the seller\'s stated price and the asking price are two separate items with their own sources',
  full.price.length === 3 && full.price[0].label === 'Seller price' && full.price[0].value === '$425,000' && full.price[1].label === 'Earlier seller price' && full.price[1].value === '$400,000' && full.price[2].label === 'Asking price' && full.price[2].value === '$450,000' && full.price[0].source !== full.price[2].source);
check('on record: a recorded None is shown as None (recorded), not dropped and not blank', full.complications.some((i) => i.label === 'Title complications' && i.value === 'None (recorded)'));
const partial = C.onRecordFor({ ...empty, transaction: { at: '2026-09-30T15:02:00.000Z', transactionStructure: { kind: 'unanswered' }, closingPossession: { kind: 'unanswered' }, titleComplications: { kind: 'unanswered' } } });
check('on record: a v2 "not yet answered" item is not shown as an answer', Object.keys(partial).length === 0, partial);
const unrec = C.onRecordFor({ ...empty, occupancy: { kind: 'unrecognised', raw: 'Squatters' } });
check('on record: an unrecognised occupancy value is shown as unrecognised, never mapped (on the question that asks it)', unrec.goal[0].value === 'Unrecognised value "Squatters"');

/* ---------- The structured call note (Captain C8 / plan A7; replaces the superseded P2-2 recap) ---------- */
let r = C.withField(C.EMPTY_CONVERSATION, 'price', 'amount', '410000');
r = C.withField(r, 'opening', 'response', 'Open to talking');
r = C.withField(r, 'summary', 'next', 'Send numbers Friday');
r = C.withField(r, 'summary', 'followup', '2026-11-10');
r = C.withMark(r, 'asis', 'seller_doesnt_know');
r = { ...r, notes: 'Dog on site' };
const note = C.noteFor(r);
const row = (id) => note.find((x) => x.id === id);
const N = require(path.join(APP, 'src/lib/seller-conversation-note.ts'));
const V1 = ['opening', 'address', 'ownership', 'occupancy', 'reason', 'timing', 'price', 'asis', 'condition', 'summary'];
check('note: every v1 bucket in the FROZEN v1 order (whatever order the questions are asked in), then General notes',
  JSON.stringify(note.map((x) => x.id)) === JSON.stringify([...V1, 'general']), note.map((x) => x.id));
check('note: each row lists exactly the v1 schema fields (local drafts are never in the note)', note.filter((x) => x.kind === 'question').every((x, i) => JSON.stringify(x.answers.map((a) => a.fieldId)) === JSON.stringify(N.SELLER_CONVERSATION_V1_SCHEMA[i].fields.map((f) => f.id))));
check('note: Opening, Summary + follow-up date and General notes carry their drafts',
  row('opening').answers[0].value === 'Open to talking' && row('summary').answers.map((a) => a.value).join('|') === 'Send numbers Friday|2026-11-10' && row('general').value === 'Dog on site');
check('note: a blank answer is the empty string (shown blank), never a word like "Unanswered"',
  row('reason').answers[0].value === '' && !JSON.stringify(note).includes('Unanswered'));
check('note: "Seller doesn\'t know" is a flag on that question only', row('asis').dontKnow === true && note.filter((x) => x.kind === 'question' && x.dontKnow).length === 1);
check('note: values are exactly the draft text (no formatting, no recorded GHL value mixed in)', row('price').answers[0].value === '410000' && !note.some((x) => x.kind === 'question' && x.answers.some((a) => a.value.includes('$'))));
check('note: headings are the frozen v1 headings', row('opening').heading === 'Opening' && row('price').heading === '6. Price expectations' && row('general').heading === 'General notes');
let lr = C.withField(C.EMPTY_CONVERSATION, 'address', 'sqft', '1500');
lr = C.withField(lr, 'goal', 'goal', 'Sell as-is');
lr = C.withField(lr, 'occupancy', 'occupancy', 'Vacant');
const rb = C.readBackFor(lr);
check('read-back: every step in the order asked, with local drafts flagged; the note never carries them',
  JSON.stringify(rb.map((x) => x.id)) === JSON.stringify(ORDER) && rb.find((x) => x.id === 'address').answers.find((a) => a.fieldId === 'sqft').local === true
  && rb.find((x) => x.id === 'goal').answers.map((a) => a.value).join('|') === 'Sell as-is|Vacant||||'
  && !JSON.stringify(C.noteFor(lr)).includes('1500') && !JSON.stringify(C.noteFor(lr)).includes('Sell as-is') && C.noteFor(lr).find((x) => x.id === 'occupancy').answers[0].value === 'Vacant');
check('status: a step is Draft when any of its fields holds text, in whichever bucket', C.questionStatus('goal', lr, NONE) === 'draft' && C.questionStatus('goal', C.withField(C.EMPTY_CONVERSATION, 'timing', 'timing', '60 days'), NONE) === 'draft');
{
  const known = { 'address.street': '123 Fixture Ln', 'address.city': 'Austin', 'address.unit': '', 'price.amount': '150000' };
  const k0 = C.withKnown(C.EMPTY_CONVERSATION, known);
  const typed = C.withField(C.withField(C.EMPTY_CONVERSATION, 'address', 'street', '125 Fixture Ln'), 'address', 'city', '');
  const k1 = C.withKnown(typed, known);
  check('known: an untouched field shows the known value; an unknown unit stays blank; a typed (even emptied) field keeps the typing',
    k0.answers.address.fields.street === '123 Fixture Ln' && k0.answers.address.fields.unit === undefined && k0.answers.price.fields.amount === '150000'
    && k1.answers.address.fields.street === '125 Fixture Ln' && k1.answers.address.fields.city === '' && C.questionStatus('address', C.EMPTY_CONVERSATION, NONE) === 'unanswered');
  check('known: withoutField drops a typed value so the known one shows again', C.withKnown(C.withoutField(C.withField(C.EMPTY_CONVERSATION, 'price', 'amount', '9'), 'price', 'amount'), known).answers.price.fields.amount === '150000');
}
check('controls (Captain 2026-11-25 second walkthrough): Preferred timing asks the new line and is the four-choice control; occupancy and price flexibility start blank with no "Not answered" choice; owner shows Owner once',
  field('goal', 'timing').kind === 'timing' && field('goal', 'timing').ask === 'Ideally, when would you like to have the property sold?' && JSON.stringify(C.TIMING_CHOICES) === JSON.stringify(['ASAP', 'Flexible']) && JSON.stringify(C.FLEXIBLE_WINDOWS) === JSON.stringify(['Within 3 months', 'Within 6 months', '6 months or longer'])
  && JSON.stringify(field('price', 'flex').options) === JSON.stringify(['Open to discussing price', 'Firm on price']) && !field('opening', 'owners').hint && !field('goal', 'foreclosure').local && field('goal', 'foreclosure').noteLine === 'Foreclosure sale date (seller-reported)'
  && field('goal', 'foreclosureRisk').kind === 'yesno' && field('goal', 'foreclosureRisk').ask === 'Is there a risk of foreclosure?' && field('goal', 'foreclosureRisk').noteLine === 'Foreclosure risk (seller-reported)');
check('timing: ASAP (+ optional preferred closing date) and Flexible (+ window) parse and format; earlier dates preserved; other earlier text kept',
  JSON.stringify(C.parseTiming('')) === JSON.stringify({ kind: 'none' }) && C.parseTiming('ASAP').kind === 'asap' && C.parseTiming('ASAP; preferred closing date: 2026-12-15').date === '2026-12-15'
  && C.parseTiming('Specific date: 2026-12-15').kind === 'asap' && C.parseTiming('Specific date: 2026-12-15').date === '2026-12-15'
  && C.parseTiming('Flexible: Within 6 months').window === 'Within 6 months' && C.parseTiming('Flexible').window === '' && C.parseTiming('Flexible: someday').kind === 'earlier'
  && C.parseTiming('Not established').kind === 'earlier' && C.parseTiming('Within 60 days').text === 'Within 60 days'
  && C.formatTiming({ kind: 'asap', date: '2026-12-15' }) === 'ASAP; preferred closing date: 2026-12-15' && C.formatTiming({ kind: 'asap', date: '' }) === 'ASAP'
  && C.formatTiming({ kind: 'flexible', window: '6 months or longer' }) === 'Flexible: 6 months or longer');
check('drafts: an older kept draft (Who else decides, Price notes) still loads whole', (() => {
  const D = require(path.join(APP, 'src/lib/seller-conversation-draft.ts'));
  return !!D.parseConversationDraft(JSON.stringify({ opening: 'cold', current: 2, answers: { authority: { fields: { who: 'Sister' }, mark: null }, price: { fields: { basis: 'agent' }, mark: null }, ownership: { fields: { owners: 'Alex' }, mark: null } }, notes: '' }));
})());
check('note: the projection is the draft only (EMPTY gives all blanks and no marks)', C.noteFor(C.EMPTY_CONVERSATION).every((x) => x.kind === 'general' ? x.value === '' : (!x.dontKnow && x.answers.every((a) => a.value === ''))));

if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
