/**
 * Seller Workspace Plan v3, Part 1 (Captain GO 2026-11-24) -- Confirm & Next (binding C-D2), offline and pure.
 * The REAL coordinator (SellerConversationSaveCoordinator) with a simulated client; no browser, no GHL.
 *
 * Acceptance (Docs/SELLER_WORKSPACE_PLAN_v3_20261124.md, Part 1):
 *   1. a forced save failure keeps the draft and does not advance;
 *   2. a forced uncertain save does not advance, is never re-sent, and needs reconciliation (Check again) before retry;
 *   3. a success advances exactly one question (the decision is "advance" only for the confirmed content);
 *   4. no new carrier or state: the identity write is the existing property identity note (it parses with the existing
 *      parser), the price write is the save plan's own Seller price position item, and the call note is unchanged v1.
 * Also: the identity is confirmed only for the contact's own address; the activity mapping follows deal-next-step.
 *
 *   node scripts/test-seller-workspace-p1.cjs
 */
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const C = require(path.join(APP, 'src/lib/seller-conversation.ts'));
const S = require(path.join(APP, 'src/lib/seller-conversation-save.ts'));
const R = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const A = require(path.join(APP, 'src/lib/seller-workspace-activity.ts'));
const N = require(path.join(APP, 'src/lib/seller-conversation-note.ts'));

const FLOOR = 48;
let checks = 0, failures = 0;
function check(name, ok, detail) {
  checks += 1;
  if (ok) console.log(`PASS  ${name}`);
  else { failures += 1; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); }
}

const OPP = 'opp-walk-1';
const KEY = 'contact-walk|opp-walk-1';
const CONTACT = { street: '123 Fixture Ln', city: 'Austin', state: 'TX', zip: '78701' };
const DISPLAY = '123 Fixture Ln, Austin, TX, 78701';
const identity = (draft, results, over = {}) => S.buildIdentityItem({ opportunityId: OPP, contactAddress: DISPLAY, contact: CONTACT, confirmed: false, draft, results, ...over });

/* A simulated client: each send answers with the next scripted outcome; `landed` records what reached the "record". */
function client(script) {
  const sent = []; const landed = []; let n = 0;
  return {
    sent, landed,
    requestId: () => `req-${++n}`,
    async send(op, target, args, requestId) {
      sent.push({ op, target, body: args.body, requestId });
      const next = script.shift() || 'ok';
      if (next === 'ok' || next === 'uncertain-landed') landed.push({ body: args.body });
      if (next === 'ok') return { kind: 'confirmed' };
      if (next === 'refuse') return { kind: 'refused', message: 'Walkthrough: forced refusal' };
      return { kind: 'uncertain', message: 'No answer within 30 seconds' };
    },
    async readNotes() { return landed.map((x) => ({ ...x })); },
    async readOccupancy() { return null; },
    now: () => '2026-11-24T20:00:00.000Z',
  };
}
/* What the component does on Confirm & Next, minus React: decide, send through the coordinator, decide again. */
async function confirmNext(co, cl, item) {
  const before = S.confirmNextDecision(item);
  if (before.kind !== 'send') return before;
  await co.save(KEY, 'contact-walk', S.singleItemPlan(before.item), cl);
  return S.confirmNextOutcome(before.item, co.results(KEY)[before.item.id]);
}

(async () => {
  /* ---------- identity: only the contact's own address ---------- */
  let d = C.EMPTY_CONVERSATION;
  check('identity: nothing typed -> the contact address is confirmed (write)', identity(d, {}).action === 'write' && identity(d, {}).signature === `identity:${DISPLAY}`);
  d = C.withField(d, 'address', 'street', '123 fixture ln.');
  d = C.withField(d, 'address', 'zip', '78701-1234');
  check('identity: matching parts (case, punctuation, ZIP+4) -> write', identity(d, {}).action === 'write');
  const other = C.withField(d, 'address', 'street', '9 Other Rd');
  const mis = identity(other, {});
  check('identity: a corrected street is never confirmed; it says why and names the contact address', mis.action === 'not_saved' && mis.write === null && /NOT confirmed/.test(mis.text) && /street/.test(mis.text) && mis.text.includes(DISPLAY), mis.text);
  {
    const dec = S.confirmNextDecision(mis);
    const co = new S.SellerConversationSaveCoordinator(); const cl = client(['ok']);
    const out = await confirmNext(co, cl, mis);
    check('identity (changed-address path, Captain 2026-11-25): Confirm & Next moves on with a "NOT confirmed" notice and sends NOTHING',
      dec.kind === 'advance' && /NOT confirmed/.test(dec.notice) && out.kind === 'advance' && cl.sent.length === 0, { dec, sent: cl.sent.length });
    check('identity: the correction is kept in the draft exactly as typed', other.answers.address.fields.street === '9 Other Rd');
  }
  check('identity: a typed unit the contact address does not carry is a mismatch', identity(C.withField(d, 'address', 'unit', '4B'), {}).action === 'not_saved');
  check('identity: no contact address -> nothing is confirmed; moves on with a notice', identity(d, {}, { contactAddress: '—' }).action === 'not_saved' && S.confirmNextDecision(identity(d, {}, { contactAddress: null })).kind === 'advance' && /NOT confirmed/.test(S.confirmNextDecision(identity(d, {}, { contactAddress: null })).notice));
  check('identity: already confirmed for this deal -> nothing to save (plain advance)', identity(d, {}, { confirmed: true }).action === 'none' && S.confirmNextDecision(identity(d, {}, { confirmed: true })).kind === 'advance');
  check('identity: size, bedrooms and bathrooms are local drafts -- never part of the identity write', identity(C.withField(d, 'address', 'sqft', '1500'), {}).signature === `identity:${DISPLAY}`);
  const body = identity(d, {}).write.body('2026-11-24T20:00:00.000Z');
  const parsed = R.parsePropertyIdentityConfirmationNote(body);
  check('no new carrier: the identity write IS the existing property identity note (parses, confirmed, this deal, contact address)',
    !!parsed && parsed.status === 'confirmed' && parsed.opportunityId === OPP && parsed.address === DISPLAY, body);

  /* ---------- 3. success advances ---------- */
  {
    const co = new S.SellerConversationSaveCoordinator();
    const cl = client(['ok']);
    const out = await confirmNext(co, cl, identity(d, co.results(KEY)));
    check('3: a confirmed save advances', out.kind === 'advance', out);
    check('3: exactly one write was sent, the identity note', cl.sent.length === 1 && cl.sent[0].op === 'note.create' && cl.sent[0].body.startsWith('IAOS PROPERTY IDENTITY CONFIRMATION'));
    const again = identity(d, co.results(KEY));
    check('3: pressing Confirm & Next again does not re-send the confirmed content (done -> advance)', again.action === 'done' && S.confirmNextDecision(again).kind === 'advance');
  }

  /* ---------- 1. refused keeps the draft, stays ---------- */
  {
    const co = new S.SellerConversationSaveCoordinator();
    const cl = client(['refuse', 'ok']);
    const before = JSON.stringify(d);
    const out = await confirmNext(co, cl, identity(d, co.results(KEY)));
    check('1: a refused save does not advance and shows the reason', out.kind === 'refused' && /forced refusal/.test(out.message), out);
    check('1: the draft is exactly as typed', JSON.stringify(d) === before);
    const retry = identity(d, co.results(KEY));
    check('1: after a refusal, the same answer may be sent again (a new operation)', retry.action === 'write', retry);
    const out2 = await confirmNext(co, cl, retry);
    check('1: the retry, confirmed, advances; two sends in all', out2.kind === 'advance' && cl.sent.length === 2 && cl.sent[0].requestId !== cl.sent[1].requestId);
  }

  /* ---------- 2. uncertain: never re-sent, Check again reconciles ---------- */
  for (const how of ['uncertain-landed', 'uncertain-lost']) {
    const co = new S.SellerConversationSaveCoordinator();
    const cl = client([how]);
    const out = await confirmNext(co, cl, identity(d, co.results(KEY)));
    check(`2 (${how}): an uncertain save does not advance`, out.kind === 'uncertain', out);
    const blocked = identity(d, co.results(KEY));
    const dec = S.confirmNextDecision(blocked);
    check(`2 (${how}): pressing Confirm & Next again sends nothing (blocked -> uncertain)`, blocked.action === 'blocked' && dec.kind === 'uncertain');
    await co.save(KEY, 'contact-walk', S.singleItemPlan(blocked), cl);
    check(`2 (${how}): even a stale plan cannot re-send it (coordinator barrier)`, cl.sent.length === 1);
    await co.check(KEY, 'identity', cl);
    const r = co.results(KEY).identity;
    if (how === 'uncertain-landed') {
      check('2 (landed): Check again finds it on the record -> confirmed', r.status === 'confirmed', r);
      check('2 (landed): then Confirm & Next advances without sending', S.confirmNextDecision(identity(d, co.results(KEY))).kind === 'advance' && cl.sent.length === 1);
    } else {
      check('2 (lost): Check again does not find it -> still uncertain (an empty read proves nothing)', r.status === 'uncertain', r);
      check('2 (lost): still blocked: Confirm & Next sends nothing', S.confirmNextDecision(identity(d, co.results(KEY))).kind === 'uncertain' && cl.sent.length === 1);
    }
  }

  /* ---------- price: the plan's own Seller price position item ---------- */
  const planInput = (draft, results, sellerPrice = null) => ({ opportunityId: OPP, callId: 'call-1', draft, previewAt: '2026-11-24T20:00:00.000Z',
    record: { transaction: null, sellerPrice, sellerPosition: null, occupancy: null }, sections: null, results });
  const priceItem = (draft, results, rec) => S.buildSavePlan(planInput(draft, results, rec)).items.find((i) => i.id === 'price') || null;
  let p = C.withField(C.EMPTY_CONVERSATION, 'price', 'amount', '$125,000');
  check('price: blank -> no item -> plain advance', priceItem(C.EMPTY_CONVERSATION, {}) === null && S.confirmNextDecision(null).kind === 'advance');
  check('price: an invalid price is refused before sending, and stays', S.confirmNextDecision(priceItem(C.withField(p, 'price', 'amount', 'about 125'), {})).kind === 'refused');
  check('price: equal to the record -> nothing to save (advance)', S.confirmNextDecision(priceItem(p, {}, { kind: 'price', price: 125000 })).kind === 'advance');
  {
    const co = new S.SellerConversationSaveCoordinator();
    const cl = client(['ok']);
    const out = await confirmNext(co, cl, priceItem(p, co.results(KEY)));
    check('price: a new price is sent as the existing Seller price position note and advances',
      out.kind === 'advance' && cl.sent.length === 1 && cl.sent[0].body === R.formatSellerPricePositionNote({ opportunityId: OPP, at: '2026-11-24T20:00:00.000Z', operator: null, kind: 'price', price: 125000 }));
    check('price: Save at Summary later sees it confirmed (done), never sends it twice', S.buildSavePlan(planInput(p, co.results(KEY))).items.find((i) => i.id === 'price').action === 'done');
  }
  check('price: flexibility is a local draft only -- never in the price write or the note', (() => {
    const f = C.withField(p, 'price', 'flex', 'Firm on price');
    return priceItem(f, {}).signature === 'price:125000' && !JSON.stringify(C.noteFor(f)).includes('Firm on price');
  })());

  /* ---------- 4. no new carrier/state ---------- */
  check('4: Save at Summary never sends the identity (it is not in the plan unless a Confirm & Next result exists)',
    !S.buildSavePlan(planInput(d, {})).items.some((i) => i.id === 'identity'));
  check('4: the call note is the unchanged v1 schema', JSON.stringify(C.noteFor(d).filter((r) => r.kind === 'question').map((r) => r.id)) === JSON.stringify(N.SELLER_CONVERSATION_V1_SCHEMA.map((s) => s.id)));
  check('4: SaveItemId adds only a result slot ("identity"); write kinds are still note / occupancy only',
    JSON.stringify(S.SAVE_ITEM_ORDER) === JSON.stringify(['note', 'timing', 'price', 'sellerPosition', 'occupancy', 'identity', 'address', 'reason']));

  /* ---------- navigation facts ---------- */
  check('nav: Price expectations is immediately before Summary (confirming a price advances to Summary; Previous from Summary is Price)', C.QUESTIONS[C.PRICE_INDEX].id === 'price' && C.QUESTIONS[C.PRICE_INDEX + 1].id === 'summary' && C.SUMMARY_INDEX === C.QUESTIONS.length - 1);
  check('nav: Previous keeps edits (moving never changes answers)', JSON.stringify(C.moveTo(C.moveTo(p, 5), 2).answers) === JSON.stringify(p.answers));

  /* ---------- ONE Seller price across the existing records (Captain 2026-11-25) ---------- */
  {
    const P = require(path.join(APP, 'src/lib/seller-price.ts'));
    const SP = require(path.join(APP, 'src/lib/seller-call-seller-position-note.ts'));
    const notes = [
      { body: R.formatSellerPricePositionNote({ opportunityId: OPP, at: '2026-11-25T15:00:00.000Z', operator: null, kind: 'price', price: 150000 }) },
      { body: R.formatSellerPricePositionNote({ opportunityId: 'other-opp', at: '2026-11-25T18:00:00.000Z', operator: null, kind: 'price', price: 999 }) },
    ];
    const h1 = P.sellerPriceHistory(notes, OPP, null);
    check('seller price: $150,000 confirmed in the conversation IS the Seller price (header and negotiation read this)', P.currentSellerPrice(h1) === 150000 && P.earlierSellerPrices(h1).length === 0);
    const counter = [...notes, { body: SP.formatSellerPositionNote({ opportunityId: OPP, at: '2026-11-25T16:00:00.000Z', operator: null, kind: 'value', value: 160000 }) }];
    const h2 = P.sellerPriceHistory(counter, OPP, { at: '2026-11-20T00:00:00.000Z', sellerPosition: 140000 });
    check('seller price: a later counter becomes the Seller price; earlier figures stay in history, newest first',
      P.currentSellerPrice(h2) === 160000 && JSON.stringify(P.earlierSellerPrices(h2).map((e) => e.price)) === JSON.stringify([150000, 140000]));
    const cleared = [...counter, { body: SP.formatSellerPositionNote({ opportunityId: OPP, at: '2026-11-25T17:00:00.000Z', operator: null, kind: 'cleared' }) }];
    check('seller price: a latest "cleared" entry means no current figure (never an older one silently)', P.currentSellerPrice(P.sellerPriceHistory(cleared, OPP, null)) === null);
    check('seller price: only this deal entries; the Current Offer is never read', P.sellerPriceHistory(notes, 'other-opp', null).length === 1 && !require('node:fs').readFileSync(path.join(APP, 'src/lib/seller-price.ts'), 'utf8').split('*/').slice(1).join('').includes('currentOffer'));
  }

  check('timing: a chosen timing is the existing timing answer the Save plan reads (no new carrier)', (() => {
    const tt = C.withField(C.EMPTY_CONVERSATION, 'timing', 'timing', C.formatTiming({ kind: 'asap', date: '2026-12-15' }));
    const it = S.buildSavePlan(planInput(tt, {})).items.find((i) => i.id === 'timing');
    const none = S.buildSavePlan(planInput(C.EMPTY_CONVERSATION, {})).items.find((i) => i.id === 'timing');
    return !!it && it.action === 'write' && it.text.includes('ASAP; preferred closing date: 2026-12-15') && !none;
  })());

  {
    /* Captain 2026-11-25: foreclosure sale date and preferred closing are DIFFERENT facts, entered once each. */
    let fx = C.withField(C.EMPTY_CONVERSATION, 'timing', 'timing', C.formatTiming({ kind: 'asap', date: '2026-12-15' }));
    fx = C.withField(fx, 'goal', 'foreclosureRisk', 'Yes');
    fx = C.withField(fx, 'goal', 'foreclosure', '2027-01-10');
    fx = { ...fx, notes: 'Dog on site' };
    const plan = S.buildSavePlan(planInput(fx, {}));
    const note = plan.items.find((i) => i.id === 'note');
    const parsed = N.parseSellerConversationNote(note.write.body('2026-11-25T20:00:00.000Z'));
    check('foreclosure: saved through the EXISTING call note as one labelled line after the operator General notes; the note format is unchanged v1',
      !!parsed && parsed.general === 'Dog on site\nForeclosure risk (seller-reported): Yes\nForeclosure sale date (seller-reported): 2027-01-10' && (note.write.body('2026-11-25T20:00:00.000Z').match(/Foreclosure sale date/g) || []).length === 1
      && fx.notes === 'Dog on site');
    const timing = plan.items.find((i) => i.id === 'timing');
    check('foreclosure: preferred timing stays separate (timing writes 2026-12-15 only; the foreclosure date is not timing)',
      timing.action === 'write' && timing.text.includes('ASAP; preferred closing date: 2026-12-15') && !timing.text.includes('2027-01-10') && parsed.questions.find((x) => x.id === 'timing').answers.timing === 'ASAP; preferred closing date: 2026-12-15');
  }

  /* ---------- activity bar follows deal-next-step ---------- */
  const step = (id) => ({ kind: 'step', step: { id }, done: 0, total: 8 });
  check('activity: property and transaction -> Talk to Seller; seller price -> Price Expectations',
    A.currentActivity(step('property')) === 'talk' && A.currentActivity(step('transaction')) === 'talk' && A.currentActivity(step('seller_price')) === 'price');
  check('activity: repairs -> Property Condition; ARV -> Comparable Sales; offer review -> Offer Strategy; contract -> Contract',
    A.currentActivity(step('repairs')) === 'condition' && A.currentActivity(step('confirm_repairs')) === 'condition' && A.currentActivity(step('arv')) === 'comps'
    && A.currentActivity(step('offer_review')) === 'offer' && A.currentActivity(step('contract_ready')) === 'contract');
  check('activity: loading or unreadable records name no activity', A.currentActivity({ kind: 'checking', message: '' }) === null && A.currentActivity({ kind: 'unreadable', message: '' }) === null);

  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exit(1); });
