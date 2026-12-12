/**
 * B15-30 / INV-140 -- unit checks of lib/deal-next-step.ts (the pure step model). Offline, synthetic.
 * The readiness results are built with the REAL buildOfferReadinessInputs + computeOfferReadiness, so a category's
 * level means exactly what Seller Call means by it; the seller-price refusal is read with the REAL carrier reader.
 *
 *   M1  order: each step is chosen exactly when every earlier step is done
 *   M2  every category level: UNKNOWN and PRELIMINARY are not done, SUPPORTED is
 *   M3  an override with repairs or Assignment Mode missing names THAT input, never the offer review
 *   M4  every input in + override: the offer review is named, as Brad's decision; it is never "done"
 *   M5  completed steps are skipped and counted
 *   M6  a recorded seller-price REFUSAL counts as addressed (real carrier -> readiness)
 *   M7  loading, a failed read or an unread deal field never yields a step (no silent skip)
 *   M8  missing Investor Policy values: an honest GHL step with no IAOS link; PRELIMINARY economics too
 *   M9  repairs follow the shared approval rule (Captain D5): blank -> enter; recorded, unapproved -> confirm the
 *       displayed amount (Seller Call); approved -> advance; an override never replaces the confirmation
 *   M10 every label names its destination
 *   M12 a deal NAMED by a link opens exactly or reads "unavailable" (nothing selected); pending until loaded; a
 *       deliberate choice and the no-deal-named single-deal rule are unchanged (Bones R1)
 *   M13 Previous / Next over the guided field steps; M14 the agreement destination (Captain 2026-11-20)
 *   M15 ONE Repairs position: enter or confirm by the deal's approval state; exact cents, $0, clean wording (2026-11-21)
 *   M11 one consistent instruction: where Offer Ready would show, an open input step gives the Next action's own reason
 *       and label; only the offer review leaves Offer Ready; loading gives the checking message
 */
'use strict';
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const M = require(path.join(APP, 'src/lib/deal-next-step.ts'));
const { buildOfferReadinessInputs } = require(path.join(APP, 'src/lib/seller-call-readiness-inputs.ts'));
const { computeOfferReadiness } = require(path.join(APP, 'src/lib/underwriting/offer-readiness.ts'));
const C = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));

let checks = 0, failures = 0;
function check(name, ok, detail) { checks += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 400)}`}`); }

const CALC = { status: 'calculated', endBuyerMaxPrice: 400000, requiredBuyerProfit: 60000, maxSupportedOffer: 300000, standardMinimumAssignmentSpread: 5000, standardMinimumLevel: 'SUPPORTED',
  target: { status: 'calculated', targetWholesaleProfit: 10000, targetAcquisitionPrice: 290000, buyerProfitSharePct: 25 } };
const MISSING = (...m) => ({ status: 'unavailable', reason: 'underlying underwriting has not resolved', missing: m });
const HA = { none: { kind: 'none' }, over: { kind: 'overridden', at: '2026-11-19T15:00:00.000Z', operator: 'UNAVAILABLE', reason: 'fixture override' } };
/** A readiness result from the real engine. Defaults: everything supported. */
const readiness = ({ repairs = 40000, repairsApproved = true, economics = CALC, arvEvidence = 'HIGH', identity = true, ta = true, price = true, human = HA.none } = {}) =>
  computeOfferReadiness(buildOfferReadinessInputs({ known: { arv: 650000, repairs, askingPrice: null }, dealEconomics: economics, repairsApprovalProven: repairsApproved,
    arvEvidenceState: arvEvidence, propertyIdentityConfirmed: identity, transactionAssumptionsRecorded: ta, sellerPricePositionRecorded: price, humanAction: human }));
/** `dealRepairs` is the shared repairs approval rule's state (Captain D5, 2026-11-20); by default it follows the fixture:
 *  no repair amount -> blank, otherwise approved. */
const state = (o = {}) => ({ records: 'ready', readiness: readiness(o), economics: o.economics ?? CALC,
  dealRepairs: o.dealRepairs ?? (o.repairs === null ? 'blank' : 'approved'), dealRepairsAmountText: o.amountText ?? '$40,000', dealAssignmentModeRecorded: o.dealMode ?? true });
const stepOf = (s) => { const r = M.nextDealStep(s); return r.kind === 'step' ? r.step.id : r.kind; };

// M1 order
const order = [
  ['property', state({ identity: false })],
  ['repairs', state({ repairs: null, economics: MISSING('repairs') })],
  ['arv', state({ arvEvidence: null })],
  ['assignment_mode', state({ economics: MISSING('assignmentMode'), dealMode: false })],
  ['policy', state({ economics: MISSING('sellingCostPct') })],
  ['transaction', state({ ta: false })],
  ['seller_price', state({ price: false })],
  ['offer_review', state()],
];
const got1 = order.map(([, s]) => stepOf(s));
check('M1 each step is chosen exactly when every earlier step is done (property, repairs, ARV, Assignment Mode, policy, transaction, seller price, offer review)', JSON.stringify(got1) === JSON.stringify(order.map(([id]) => id)), got1);
check('M1 with several open, the FIRST in order is named (property before repairs and ARV)', stepOf(state({ identity: false, repairs: null, economics: MISSING('repairs'), arvEvidence: null })) === 'property');

// M2 category levels
const r2 = readiness({ arvEvidence: 'LOW' });
check('M2 a PRELIMINARY category (ARV on LOW evidence) is not done', r2.categories.arv !== 'SUPPORTED' && stepOf(state({ arvEvidence: 'LOW' })) === 'arv', r2.categories.arv);
check('M2 an UNKNOWN category (no seller price) is not done; SUPPORTED everywhere reaches the offer review', stepOf(state({ price: false })) === 'seller_price' && stepOf(state()) === 'offer_review');

// M3 override never completes an input
const o3a = state({ repairs: null, economics: MISSING('repairs'), human: HA.over });
const o3b = state({ economics: MISSING('assignmentMode'), dealMode: false, human: HA.over });
check('M3 override recorded (readiness reads OFFER_READY) + repairs missing: the next step is Estimated Repairs, not the offer review', o3a.readiness.effectiveStatus === 'OFFER_READY' && stepOf(o3a) === 'repairs', { eff: o3a.readiness.effectiveStatus, step: stepOf(o3a) });
check('M3 override recorded + Assignment Mode missing: the next step is Assignment Mode, not the offer review', stepOf(o3b) === 'assignment_mode');
check('M3 the override is acknowledged in the reason, which says it does not replace the input', /override does not replace/i.test(M.nextDealStep(o3a).step.reason));

// M4 offer review is Brad's decision
const o4 = M.nextDealStep(state({ human: HA.over }));
check('M4 every input in + override: the offer review is named as Brad\'s decision', o4.kind === 'step' && o4.step.id === 'offer_review' && /your decision/i.test(o4.step.reason) && /your decision/i.test(o4.step.label), o4);
check('M4 the offer review is never counted done (7 of 8 at most)', o4.done === 7 && o4.total === 8, { done: o4.done, total: o4.total });

// M5 skip and count
const o5 = M.nextDealStep(state({ ta: false }));
check('M5 completed steps are skipped (transaction is next) and counted (6 of 8 done)', o5.step.id === 'transaction' && o5.done === 6 && o5.total === 8, { id: o5.step.id, done: o5.done });

// M6 refusal counts
const refusal = C.formatSellerPricePositionNote({ opportunityId: 'opp-x', at: '2026-11-19T15:00:00.000Z', operator: null, kind: 'refused' });
const rec = C.latestSellerPricePositionForOpportunity([{ id: 'n1', body: refusal, dateAdded: '2026-11-19T15:00:00.000Z' }], 'opp-x');
check('M6 a recorded seller-price refusal is a record (real carrier) and the seller-price step is then skipped', rec !== null && stepOf(state({ price: rec !== null })) === 'offer_review', rec);

// M7 never a silent skip
const loading = M.nextDealStep({ records: 'loading', readiness: null, economics: null, dealRepairs: null, dealAssignmentModeRecorded: null });
const unreadable = M.nextDealStep({ records: 'unreadable', readiness: readiness(), economics: CALC, dealRepairs: 'approved', dealAssignmentModeRecorded: true });
const unread = M.nextDealStep({ ...state(), dealRepairs: null });
check('M7 loading -> "checking"; a failed read -> "unreadable"; an unread deal field -> "checking": never a step', loading.kind === 'checking' && unreadable.kind === 'unreadable' && unread.kind === 'checking', { loading: loading.kind, unreadable: unreadable.kind, unread: unread.kind });

// M8 GHL policy step
const o8 = M.nextDealStep(state({ economics: MISSING('sellingCostPct', 'closingCost') }));
const o8b = M.nextDealStep(state({ economics: { ...CALC, target: { status: 'unavailable', reason: 'standard minimum is not configured' } } }));
check('M8 missing Investor Policy values: a GHL step naming them, with no IAOS link', o8.step.id === 'policy' && o8.step.destination.kind === 'ghl' && /sellingCostPct, closingCost/.test(o8.step.reason), o8.step);
check('M8 economics PRELIMINARY (Target not calculable): the policy step with the engine\'s own reason', o8b.step.id === 'policy' && /standard minimum is not configured/.test(o8b.step.reason), o8b.step);

// M9 repairs follow the shared approval rule (Captain D5, 2026-11-20; supersedes the 2026-11-19 "deal total counts")
const o9u = M.nextDealStep(state({ repairsApproved: false, dealRepairs: 'unconfirmed', amountText: '$40,000' }));
check('M9 D5 recorded without a matching approval: "Next: confirm the $40,000 repair total (Seller Call)", in place, focusing the Repairs panel',
  o9u.kind === 'step' && o9u.step.id === 'confirm_repairs' && o9u.step.label === 'Next: confirm the $40,000 repair total (Seller Call)' && o9u.step.destination.kind === 'seller_call' && o9u.step.destination.target === 'repairs-approval-panel', o9u);
const o9b = M.nextDealStep(state({ repairs: null, economics: MISSING('repairs'), dealRepairs: 'blank' }));
const o9a = M.nextDealStep(state({ dealRepairs: 'approved' }));
check('M9 D5 blank -> enter Estimated Repairs (Underwriting); approved for this deal and amount -> advance (offer review)', o9b.step.id === 'repairs' && o9a.step.id === 'offer_review', { blank: o9b.step.id, approved: o9a.step.id });
const o9o = M.nextDealStep(state({ repairsApproved: false, dealRepairs: 'unconfirmed', human: HA.over }));
check('M9 D5 an override does not replace the confirmation: still the confirm step, and the reason says so; the slot counts once (not done)',
  o9o.step.id === 'confirm_repairs' && /override does not replace/i.test(o9o.step.reason) && o9o.done === 6 && o9o.total === 8, { id: o9o.step.id, reason: o9o.step.reason, done: o9o.done });

// M10 labels
const labels = order.map(([, s]) => M.nextDealStep(s).step);
check('M10 every label names its destination: (Underwriting), (Seller Call) or GHL, matching the destination kind',
  labels.every((s) => (s.destination.kind === 'underwriting' && /\(Underwriting\)$/.test(s.label)) || (s.destination.kind === 'seller_call' && /\(Seller Call\)$/.test(s.label)) || (s.destination.kind === 'ghl' && /in GHL$/.test(s.label))), labels.map((s) => s.label));

// M11 consistent instruction (Captain REVISE 2026-11-19)
const i11a = M.openStepInstruction(M.nextDealStep(o3a));
const i11b = M.openStepInstruction(M.nextDealStep(state({ human: HA.over })));
const i11c = M.openStepInstruction(loading);
check('M11 override + repairs missing: the instruction is the Next action\'s own reason and label; at the offer review there is none (Offer Ready stands); loading says checking',
  i11a === `${M.nextDealStep(o3a).step.reason} Next: enter Estimated Repairs (Underwriting).` && i11b === null && i11c === loading.message, { i11a, i11b, i11c });

// M12 a deal NAMED by a link (Bones R1, 2026-11-20): lib/requested-deal.ts
const RD = require(path.join(APP, 'src/lib/requested-deal.ts'));
const dA = { id: 'deal-a', name: 'Deal A' }, dB = { id: 'deal-b', name: 'Deal B' };
const rUnavail = RD.resolveRequestedDeal([dB], 'deal-a', 'deal-a', true);
check('M12 the link names Deal A and only Deal B remains: NOTHING is selected and the request reads "unavailable" (never the other deal)',
  rUnavail.selected === null && rUnavail.requested === 'unavailable', rUnavail);
const rPending = RD.resolveRequestedDeal([dB], 'deal-a', 'deal-a', false);
const rFound = RD.resolveRequestedDeal([dA, dB], 'deal-a', 'deal-a', true);
check('M12 named and not yet loaded for this contact: "pending", nothing selected; named and present: exactly that deal',
  rPending.selected === null && rPending.requested === 'pending' && rFound.selected === dA && rFound.requested === 'found', { rPending, rFound });
const rChosen = RD.resolveRequestedDeal([dB], 'deal-b', 'deal-a', true);
const rNone1 = RD.resolveRequestedDeal([dB], null, null, true);
const rNone2 = RD.resolveRequestedDeal([dA, dB], null, null, true);
check('M12 after a deliberate choice the chosen deal opens; with NO deal named the single-deal rule is unchanged (one deal opens, two need a choice)',
  rChosen.selected === dB && rChosen.requested === 'none' && rNone1.selected === dB && rNone2.selected === null, { rChosen, rNone1, rNone2 });
check('M12 the notice says the named deal is not available and that no other deal was opened in its place',
  /not available/i.test(RD.requestedDealNotice('unavailable').title) && /has not opened another one/i.test(RD.requestedDealNotice('unavailable').body) && RD.requestedDealNotice('none') === null);

// M13 Previous / Next (Captain 2026-11-20): pure navigation over the guided field steps
check('M13 Previous walks back over the guided field steps, skipping the GHL-only policy step, and stops at the first (null)',
  JSON.stringify(['offer_review', 'seller_price', 'transaction', 'assignment_mode', 'arv', 'repairs', 'property'].map((id) => M.previousGuidedStep(id)))
    === JSON.stringify(['seller_price', 'transaction', 'assignment_mode', 'arv', 'repairs', 'property', null]));
check('M13 Next from a review position moves forward one guided step (skipping policy) and returns null on reaching the live step',
  M.nextGuidedStep('assignment_mode', 'offer_review') === 'transaction' && M.nextGuidedStep('transaction', 'offer_review') === 'seller_price' && M.nextGuidedStep('seller_price', 'offer_review') === null
    && M.nextGuidedStep('contract_checklist', 'contract_ready') === null);
{
  const live = M.nextDealStep(state({ price: false }));   // live: seller_price
  check('M13 a review position is honoured only for a guided field step BEFORE the live step (not policy, not the live step, not later, not unknown)',
    M.reviewCursor(live, 'transaction') === 'transaction' && M.reviewCursor(live, 'policy') === null && M.reviewCursor(live, 'seller_price') === null
      && M.reviewCursor(live, 'offer_review') === null && M.reviewCursor(live, 'nonsense') === null && M.reviewCursor(live, null) === null && M.reviewCursor(loading, 'transaction') === null);
}
// M14 after an agreement (Captain 2026-11-20, IAOS Test Probe)
{
  const done = M.nextDealStep({ ...state({ price: false }), agreement: { kind: 'accepted', priceText: '$415,000', checklistDone: 5, checklistTotal: 5 } });
  const open = M.nextDealStep({ ...state({ price: false }), agreement: { kind: 'accepted', priceText: '$415,000', checklistDone: 3, checklistTotal: 5 } });
  const none = M.nextDealStep({ ...state({ price: false }), agreement: { kind: 'none' } });
  check('M14 agreement reached, checklist complete: "Next: open Contract Ready" with "Agreement reached at $415,000. Your contract checklist is complete." -- never the seller\'s price',
    done.step.id === 'contract_ready' && done.step.label === 'Next: open Contract Ready' && done.step.reason === 'Agreement reached at $415,000. Your contract checklist is complete.' && done.step.destination.kind === 'contract', done.step);
  // Seller Workspace Part 4 (Captain GO 2026-11-30, plan v3/v4 G9; supersedes 2026-11-20): after agreement Next opens the
  // Contract Workspace for the deal whatever the checklist progress; the progress stays in the reason.
  check('M14 agreement reached, checklist incomplete: "Next: open the Contract Workspace" ("3 of 5 contract checklist items done"); no agreement: the deal\'s own step (the seller\'s price)',
    open.step.id === 'contract_checklist' && open.step.label === 'Next: open the Contract Workspace' && /3 of 5 contract checklist items done/.test(open.step.reason) && open.step.destination.kind === 'contract' && none.step.id === 'seller_price', { open: open.step, none: none.step.id });
  check('M14 Previous from Contract Ready is the contract checklist; from the checklist, the offer review', M.previousGuidedStep('contract_ready') === 'contract_checklist' && M.previousGuidedStep('contract_checklist') === 'offer_review');
}

// M15 ONE Repairs position (Board 15-30 integration, Captain 2026-11-21): "repairs" and "confirm_repairs" are two
//     screens for the same place in Previous / Next; which one opens follows the deal's repairs approval state.
{
  const U = state({ repairsApproved: false, dealRepairs: 'unconfirmed', amountText: '$40,000' });
  const B = state({ repairs: null, economics: MISSING('repairs'), dealRepairs: 'blank' });
  const A = state({ dealRepairs: 'approved' });
  const liveU = M.nextDealStep(U), liveB = M.nextDealStep(B);
  check('M15 Previous from the confirm screen is the property (one Repairs position); Previous from the ARV is that Repairs position',
    liveU.step.id === 'confirm_repairs' && M.previousGuidedStep('confirm_repairs') === 'property' && M.previousGuidedStep('arv') === 'repairs', { live: liveU.step.id, prev: M.previousGuidedStep('confirm_repairs') });
  check('M15 while confirming, the property is a review position; the Repairs position itself (either name) is the live step, never a review',
    M.reviewCursor(liveU, 'property') === 'property' && M.reviewCursor(liveU, 'repairs') === null && M.reviewCursor(liveU, 'confirm_repairs') === null && M.reviewCursor(liveU, 'arv') === null);
  check('M15 Next from the property returns to the live Repairs screen for THAT deal: unconfirmed -> "Next: confirm the $40,000 repair total (Seller Call)"; blank -> "Next: enter Estimated Repairs (Underwriting)"',
    M.nextGuidedStep('property', 'confirm_repairs') === null && liveU.step.label === 'Next: confirm the $40,000 repair total (Seller Call)' && liveU.step.destination.kind === 'seller_call'
      && M.nextGuidedStep('property', 'repairs') === null && liveB.step.id === 'repairs' && liveB.step.label === 'Next: enter Estimated Repairs (Underwriting)' && liveB.step.destination.kind === 'underwriting',
    { u: liveU.step.label, b: liveB.step.label });
  const atU = M.dealStepAt(U, 'repairs'), atU2 = M.dealStepAt(U, 'confirm_repairs'), atB = M.dealStepAt(B, 'repairs'), atA = M.dealStepAt(A, 'confirm_repairs');
  check('M15 the Repairs position opens the screen the approval state calls for: unconfirmed -> confirm (either name), blank or approved -> Estimated Repairs',
    atU.id === 'confirm_repairs' && atU2.id === 'confirm_repairs' && atU.label === 'Next: confirm the $40,000 repair total (Seller Call)' && atB.id === 'repairs' && atA.id === 'repairs',
    { atU: atU.label, atB: atB.id, atA: atA.id });
  const cents = M.dealStepAt(state({ repairsApproved: false, dealRepairs: 'unconfirmed', amountText: '$40,000.49' }), 'repairs');
  const zeroS = state({ repairs: 0, repairsApproved: false, dealRepairs: 'unconfirmed', amountText: '$0' });
  const zero = M.dealStepAt(zeroS, 'repairs'), zeroLive = M.nextDealStep(zeroS);
  check('M15 exact cents and an explicit $0: "confirm the $40,000.49 repair total", "confirm the $0 repair total" (a recorded $0 is confirmed, never treated as blank)',
    cents.label === 'Next: confirm the $40,000.49 repair total (Seller Call)' && /\$40,000\.49 in repairs/.test(cents.reason)
      && zero.label === 'Next: confirm the $0 repair total (Seller Call)' && /\$0 in repairs/.test(zero.reason) && zeroLive.step.id === 'confirm_repairs' && zeroLive.step.label === zero.label,
    { cents: cents.label, zero: zero.label, zeroLive: zeroLive.step.id });
  const noAmt = M.dealStepAt({ ...U, dealRepairsAmountText: null }, 'repairs');
  check('M15 with no amount text the wording is clean: "Next: confirm the recorded repair total (Seller Call)", never "the the" or "repair total repair total"',
    noAmt.label === 'Next: confirm the recorded repair total (Seller Call)' && !/the the|repair total repair total/.test(noAmt.label + ' ' + noAmt.reason), { label: noAmt.label, reason: noAmt.reason });
  const ids = [...M.NAV_ORDER, 'confirm_repairs'];
  check('M15 every step has a "Reviewing" title, including the confirm screen ("the repair total")',
    ids.every((id) => typeof M.STEP_TITLE[id] === 'string' && M.STEP_TITLE[id].length > 0) && M.STEP_TITLE.confirm_repairs === 'the repair total', ids.filter((id) => !M.STEP_TITLE[id]));
  const agreedU = { ...U, agreement: { kind: 'accepted', priceText: '$415,000', checklistDone: 3, checklistTotal: 5 } };
  const liveAg = M.nextDealStep(agreedU);
  check('M15 after an agreement, Next from the property reaches the Repairs position on its confirm screen, and a "confirm_repairs" review position names that same position',
    liveAg.step.id === 'contract_checklist' && M.nextGuidedStep('property', liveAg.step.id) === 'repairs' && M.dealStepAt(agreedU, 'repairs').id === 'confirm_repairs'
      && M.reviewCursor(liveAg, 'confirm_repairs') === 'repairs' && M.reviewCursor(liveAg, 'repairs') === 'repairs', { live: liveAg.step.id });
}

// M16 a PENDING Underwriting repair save (Board 15-05 x 15-30 integration; Jess 2026-11-22): the Repairs position must
//     open the pending-specific screen -- "Next: finish the repair approval (Underwriting)" -- wherever Previous / Next
//     reach it (dealStepAt), not only as the live step; an ordinary missing-repairs deal is the control.
{
  const PENDING_LABEL = 'Next: finish the repair approval (Underwriting)';
  const ENTER_LABEL = 'Next: enter Estimated Repairs (Underwriting)';
  const P = state({ repairsApproved: false, dealRepairs: 'pending', amountText: '$5,000' });
  const B = state({ repairs: null, economics: MISSING('repairs'), dealRepairs: 'blank' });
  const isUW = (st) => st && st.destination.kind === 'underwriting' && st.destination.target === 'underwriting-repair-estimator';
  const liveP = M.nextDealStep(P), liveB = M.nextDealStep(B);
  check('M16a live path: the pending deal\'s own step is the Repairs position with the pending label and its Underwriting destination; Previous goes to Property, and Next from Property returns to that same live step (control: blank -> "enter Estimated Repairs")',
    liveP.step.id === 'repairs' && liveP.step.label === PENDING_LABEL && isUW(liveP.step) && M.previousGuidedStep(liveP.step.id) === 'property' && M.reviewCursor(liveP, 'property') === 'property'
      && M.nextGuidedStep('property', liveP.step.id) === null && liveB.step.label === ENTER_LABEL && isUW(liveB.step), { p: liveP.step, b: liveB.step });
  const atP = M.dealStepAt(P, 'repairs'), atP2 = M.dealStepAt(P, 'confirm_repairs'), atB = M.dealStepAt(B, 'repairs');
  check('M16b the Repairs position as Previous / Next look it up (dealStepAt, either name) on the pending deal: the pending label and the Underwriting destination -- never "enter Estimated Repairs"; control: the blank deal keeps "enter Estimated Repairs"',
    atP && atP.id === 'repairs' && atP.label === PENDING_LABEL && isUW(atP) && atP2 && atP2.label === PENDING_LABEL && atB && atB.label === ENTER_LABEL && isUW(atB), { atP, atP2, atB });
  const agreement = { kind: 'accepted', priceText: '$415,000', checklistDone: 3, checklistTotal: 5 };
  const AP = { ...P, agreement }, AB = { ...B, agreement };
  const liveAP = M.nextDealStep(AP), liveAB = M.nextDealStep(AB);
  const fwdP = M.reviewCursor(liveAP, 'property') === 'property' ? M.nextGuidedStep('property', liveAP.step.id) : null;
  const fwdB = M.reviewCursor(liveAB, 'property') === 'property' ? M.nextGuidedStep('property', liveAB.step.id) : null;
  const nextP = fwdP && M.dealStepAt(AP, fwdP), nextB = fwdB && M.dealStepAt(AB, fwdB);
  check('M16c Previous to Property, then Next, on the SAME pending deal past its live step (agreement reached, checklist open): Next reaches the Repairs position with the pending label and the Underwriting destination; control: the blank deal reaches "enter Estimated Repairs"',
    liveAP.step.id === 'contract_checklist' && fwdP === 'repairs' && nextP && nextP.label === PENDING_LABEL && isUW(nextP) && fwdB === 'repairs' && nextB && nextB.label === ENTER_LABEL && isUW(nextB), { fwdP, nextP, nextB });
}

const FLOOR = 40;   // + M16a-c (pending Underwriting repair save on the Repairs position; Jess 2026-11-22)
console.log(`\nB15-30 deal next-step model: ${checks - failures}/${checks} checks passed`);
if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran (floor ${FLOOR})`); process.exit(1); }
process.exit(failures === 0 ? 0 : 1);
