/**
 * Seller Workspace Part 3 (Captain GO 2026-11-29) -- the Offer Strategy rules (src/lib/offer-strategy.ts), C-D3. Pure.
 *   node scripts/test-offer-strategy.cjs
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const O = require(path.join(APP, 'src/lib/offer-strategy.ts'));
const FLOOR = 12;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

const cats = (over = {}) => ({ property_identity: 'SUPPORTED', repairs_condition: 'SUPPORTED', arv: 'SUPPORTED', deal_economics: 'SUPPORTED', transaction_assumptions: 'SUPPORTED', seller_price_position: 'SUPPORTED', ...over });
const READY = { status: 'OFFER_READY', effectiveStatus: 'OFFER_READY', categories: cats(), humanAction: { kind: 'none' } };
const NOT = { status: 'NOT_READY', effectiveStatus: 'NOT_READY', categories: cats({ property_identity: 'UNKNOWN' }), humanAction: { kind: 'none' } };
const OVERRIDDEN = { status: 'NOT_READY', effectiveStatus: 'OFFER_READY', categories: cats({ arv: 'PRELIMINARY' }), humanAction: { kind: 'overridden' } };

check('gate: OFFER READY is the existing effectiveStatus; nothing needs attention', O.readinessGate(READY).ready && O.readinessGate(READY).needs.length === 0);
check('gate: NOT READY names exactly what needs attention', !O.readinessGate(NOT).ready && JSON.stringify(O.readinessGate(NOT).needs) === JSON.stringify(['Property identity (unknown)']), O.readinessGate(NOT).needs);
check('gate: a recorded readiness override (effectiveStatus) counts, as it already does for Accept', O.readinessGate(OVERRIDDEN).ready);
check('gate: no readiness yet is never ready', !O.readinessGate(null).ready);
const r1 = O.recordCurrentOfferDecision('$400,000', NOT);
check('C-D3 1: NOT READY -> the Current Offer save is refused, with what needs attention, the figure kept', r1.kind === 'refused' && r1.reason === 'not_ready' && /Property identity/.test(r1.message) && /\$400,000 is kept/.test(r1.message), r1);
check('C-D3 2: decided at the click from readiness AS IT IS THEN (ready a moment ago is not enough)', O.recordCurrentOfferDecision('400000', READY).kind === 'record' && O.recordCurrentOfferDecision('400000', NOT).kind === 'refused');
check('record: an invalid figure is refused without guessing', O.recordCurrentOfferDecision('about 400k', READY).reason === 'invalid');
check('C-D3 5: Considering Offer is unrestricted: it is compared with Target and Max whatever readiness is', O.priceAgainstBoundaries(420000, 397455, 416830) === '$3,170 above Max · $22,545 above Target' && O.priceAgainstBoundaries(400000, null, 416830) === '$16,830 below Max');
const am = { amount: 3170, acknowledged: false };
check('C-D3 3: above Max + OFFER READY -> only the acknowledgement remains', JSON.stringify(O.acceptAvailability({ currentOffer: 420000, readiness: READY, aboveMax: am }).reasons) === JSON.stringify(['The Current Offer is $3,170 above Max: acknowledge it with a reason first.']));
check('C-D3 4: above Max + NOT READY -> the acknowledgement does not unblock', !O.acceptAvailability({ currentOffer: 420000, readiness: NOT, aboveMax: { ...am, acknowledged: true } }).available
  && O.acceptAvailability({ currentOffer: 420000, readiness: NOT, aboveMax: { ...am, acknowledged: true } }).reasons.length === 1);
check('accept: available only with a Current Offer, OFFER READY and no pending above-Max', O.acceptAvailability({ currentOffer: 400000, readiness: READY, aboveMax: null }).available && !O.acceptAvailability({ currentOffer: null, readiness: READY, aboveMax: null }).available
  && O.acceptAvailability({ currentOffer: 420000, readiness: READY, aboveMax: { ...am, acknowledged: true } }).available);
const src = fs.readFileSync(path.join(APP, 'src/lib/offer-strategy.ts'), 'utf8').split('*/').slice(1).join('');
check('pure: no I/O, no writes, no storage; no new readiness model (reads effectiveStatus and categories only)', !/fetch\(|ghl\.|localStorage|sessionStorage|notes\.create/.test(src));

if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
