'use strict';
/**
 * B15-30 / INV-140 -- finish-and-resume walkthrough fixture (LOCAL ONLY, fictional data, never deployed).
 *
 * One fictional seller, "Alex Morgan" (555 number, fictional Austin addresses), holding TWO deals:
 *   A  412 Juniper St  -- a FRESH deal: no ARV, no repairs, no comps, no seller price, no property confirmation, no notes.
 *                         The walkthrough call happens here.
 *   B  88 Cedar Ct     -- an EARLIER deal with its own saved call notes (a different reason and price) and an older
 *                         Follow-Up. It exists to prove nothing from one deal shows on the other.
 *
 * Same interface and the same write rules as seller-call-offer-ready-fixture.cjs (the server's rules, mirrored), plus
 * the two contact writes a Follow-Up makes (contact.callback, contact.lastCallAttempt) and the four reads the Dashboard
 * makes (contacts list, mailers, pipeline, unanswered). Nothing leaves this process.
 */
const path = require('node:path');
const APP = path.resolve(__dirname, '..', '..');
const { getConfig } = require(path.join(APP, 'shared/ghl-config.ts'));
const { parseOutcomeNote, latestOutcomeNoteForOpportunity, formatOutcomeNote } = require(path.join(APP, 'src/lib/seller-call-outcome.ts'));
const { currentOfferWriteGate } = require(path.join(APP, 'src/lib/current-offer-carrier.ts'));
const { formatSellerConversationNote } = require(path.join(APP, 'src/lib/seller-conversation-note.ts'));
const { noteFor, withField, EMPTY_CONVERSATION } = require(path.join(APP, 'src/lib/seller-conversation.ts'));

const CONFIG = getConfig('test');
const IDS = {
  currentOffer: CONFIG.opportunityFacts.currentOffer,
  oppArv: CONFIG.opportunityFacts.arv,
  assignmentMode: CONFIG.opportunityFields.assignmentMode,
  contactRepairs: CONFIG.fields.estimatedRepairs,
  lastCallAttempt: CONFIG.fields.lastCallAttempt,
  lastCallAttemptPrecise: CONFIG.fields.lastCallAttemptPrecise,
  callback: CONFIG.fields.callbackDatetime,
  callbackPrecise: CONFIG.fields.callbackDatetimePrecise,
};

const CONTACT = 'alexMorganContact';
const OPP = 'alexMorgan-juniper';      // deal A (the walkthrough call)
const OPP_B = 'alexMorgan-cedar';      // deal B (earlier, separate)
const FIRST = 'Alex';
const LAST = 'Morgan';
const ADDRESS = { address1: '412 Juniper St', city: 'Austin', state: 'TX', postalCode: '78704' };
const DEALS = [
  { id: OPP, name: '412 Juniper St' },
  { id: OPP_B, name: '88 Cedar Ct (rental)' },
];
const B_FOLLOW_UP_AT = '2026-11-25T16:00:00.000Z';

const POLICY_HUMAN = {
  sellingCostPct: '10', closingCost: '2500', monthlyCarry: '500', holdMonths: '5', buyerProfitPct: '15',
  financingEnabled: 'On', financingLtv: '70', financingRate: '12', financingPoints: '2', standardMinimum: '5000', profitSharePct: '25',
};
const POLICY_VALUES = Object.entries(POLICY_HUMAN).map(([k, value]) => ({ id: CONFIG.customValues[k], value }));

/** Deal B's own earlier call: saved notes, then a Follow-Up (past). */
function seedNotes() {
  let d = EMPTY_CONVERSATION;
  d = withField(d, 'reason', 'reason', 'Tenant is moving out in January; tired of being a landlord.');
  d = withField(d, 'price', 'amount', '310000');
  d = withField(d, 'summary', 'next', 'Call back after the tenant gives notice.');
  const bCall = formatSellerConversationNote({ opportunityId: OPP_B, callId: 'cedar-call-1', at: '2026-11-20T16:00:00.000Z', operator: null, opening: 'cold', rows: noteFor(d) });
  const bOutcome = formatOutcomeNote({
    opportunityId: OPP_B, kind: 'follow_up', at: '2026-11-20T16:05:00.000Z', operator: null,
    snapshot: { sellerPosition: null, currentOffer: null, targetAcquisitionPrice: null, maxSupportedOffer: null, expectedSpread: null, arv: null, repairs: null, readinessStatus: 'NOT_READY' },
    reason: null, followUpAt: B_FOLLOW_UP_AT,
  });
  return [
    { id: 'am-n-b-call', body: bCall, dateAdded: '2026-11-20T16:00:00.000Z' },
    { id: 'am-n-b-outcome', body: bOutcome, dateAdded: '2026-11-20T16:05:00.000Z' },
  ];
}

let state;
function reset() {
  state = {
    currentOffer: { [OPP]: null, [OPP_B]: null },
    notes: seedNotes(),
    contactFields: [{ id: IDS.callback, value: B_FOLLOW_UP_AT.slice(0, 10) }, { id: IDS.callbackPrecise, value: B_FOLLOW_UP_AT }],
    createdNotes: 0,
    writeLog: [],
  };
  return state;
}
reset();

const field = (id) => (state.contactFields.find((f) => f.id === id) || {}).value ?? null;
const oppFields = (id, key) => (state.currentOffer[id] === null ? [] : [{ id: IDS.currentOffer, [key]: state.currentOffer[id] }]);
const oppListRow = (d) => ({
  id: d.id, contactId: CONTACT, contactName: `${FIRST} ${LAST}`, opportunityName: d.name, phone: '+15555550142', email: '', stageId: 'fixture-stage',
  status: 'open', monetaryValue: 0,
  customFields: [{ id: IDS.assignmentMode, fieldValueString: 'Standard Minimum' }, ...oppFields(d.id, 'fieldValueNumber')],
});
const oppSingular = (id) => ({ id, contactId: CONTACT, customFields: [{ id: IDS.assignmentMode, fieldValue: 'Standard Minimum' }, ...oppFields(id, 'fieldValue')] });

function contactRow() {
  return {
    id: CONTACT, firstName: FIRST, lastName: LAST, phone: '+15555550142', email: '', ...ADDRESS,
    dateAdded: '2026-11-15T15:00:00.000Z', tags: [], dndSettings: {},
    motivationScore: null, dealScore: null, combinedScore: null, completenessScore: null,
    callbackDatetime: field(IDS.callback), callbackDatetimePrecise: field(IDS.callbackPrecise),
    lastCallAttempt: field(IDS.lastCallAttempt), lastCallAttemptPrecise: field(IDS.lastCallAttemptPrecise),
    propertyAddress: '', phoneStatus: '', callDisposition: '', callRouting: '', dispositionAt: null, customFields: [],
  };
}

function classify(url, method, post) {
  const u = new URL(url);
  const fn = u.pathname.replace('/.netlify/functions/', '');
  if (fn === 'ghl-write' && method === 'POST') return { kind: 'write', op: post && post.operation, target: post && post.targetId, args: post && post.args };
  if (fn === 'ghl-proxy') {
    const p = u.searchParams.get('path') || '';
    let m;
    if ((m = p.match(/^\/contacts\/([^/?]+)\/notes$/))) return { kind: 'notes', contact: m[1] };
    if ((m = p.match(/^\/contacts\/([^/?]+)$/))) return { kind: 'detail', contact: m[1] };
    if ((m = p.match(/^\/opportunities\/([^/?]+)$/))) return { kind: 'opp-read', target: m[1] };
    return { kind: 'proxy-other', path: p };
  }
  if (fn === 'ghl-contact') return { kind: 'row', contact: u.searchParams.get('id') };
  return { kind: fn };
}

const refuse = (status, error) => ({ status, body: { error } });
const isDeal = (id) => id === OPP || id === OPP_B;

function precheckWrite(req) {
  const args = req.args || {};
  if (req.op === 'opportunity.currentOffer') {
    if (!isDeal(req.target)) return refuse(400, `fixture: unknown opportunity ${req.target}`);
    const outcome = latestOutcomeNoteForOpportunity(state.notes, req.target);
    if (currentOfferWriteGate({ value: args.value, agreementAlreadyReached: outcome && outcome.kind === 'accept' }).kind !== 'allowed') return refuse(409, 'Current Offer is frozen or invalid');
    return null;
  }
  if (req.op === 'note.create') {
    if (req.target !== CONTACT) return refuse(400, `fixture: unknown contact ${req.target}`);
    const outcome = parseOutcomeNote(args.body);
    if (outcome) {
      if (!isDeal(outcome.opportunityId)) return refuse(409, 'Write refused or unconfirmed; refresh and inspect before retrying');
      const previous = latestOutcomeNoteForOpportunity(state.notes, outcome.opportunityId);
      if (previous && previous.kind === 'accept') return refuse(409, 'Write refused or unconfirmed; refresh and inspect before retrying');
      if (outcome.kind === 'accept') return refuse(409, 'Walkthrough: no agreement is modelled on this fixture. Nothing was saved.');
    }
    return null;
  }
  if (req.op === 'contact.lastCallAttempt') {
    if (req.target !== CONTACT || typeof args.value !== 'string') return refuse(400, 'fixture: bad lastCallAttempt');
    return null;
  }
  if (req.op === 'contact.callback' || req.op === 'contact.explicitCallback') {
    if (req.target !== CONTACT || !(args.value === null || (typeof args.value === 'string' && Number.isFinite(Date.parse(args.value))))) return refuse(400, 'fixture: bad callback');
    return null;
  }
  return refuse(400, `fixture does not model ${req.op}`);
}
function applyWrite(req) {
  const args = req.args || {};
  state.writeLog.push({ op: req.op, target: req.target });
  if (req.op === 'opportunity.currentOffer') { state.currentOffer[req.target] = args.value; return { status: 200, body: { confirmed: true } }; }
  if (req.op === 'note.create') {
    state.createdNotes += 1;
    const note = { id: `am-created-${state.createdNotes}`, body: args.body, dateAdded: new Date().toISOString() };
    state.notes.push(note);
    return { status: 200, body: { confirmed: true, note: { id: note.id } } };
  }
  const set = (id, value) => { state.contactFields = state.contactFields.filter((f) => f.id !== id); if (value !== null) state.contactFields.push({ id, value }); };
  if (req.op === 'contact.callback' || req.op === 'contact.explicitCallback') {
    set(IDS.callback, args.value === null ? null : args.value.slice(0, 10));
    set(IDS.callbackPrecise, args.value);
    return { status: 200, body: { confirmed: true } };
  }
  set(IDS.lastCallAttempt, args.value.slice(0, 10));
  set(IDS.lastCallAttemptPrecise, args.value);
  return { status: 200, body: { confirmed: true } };
}

const EMPTY_DIGEST = { weekStartCT: '2026-11-30', weekEndCT: '2026-12-06', thisWeekReady: [], thisWeekBusiness: [], overdue: [], noAddress: [], totals: { ready: 0, business: 0, overdue: 0, noAddress: 0, byMailerType: {} } };

function answer(req) {
  switch (req.kind) {
    case 'opp-read':
      if (!isDeal(req.target)) return refuse(404, 'fixture: unknown opportunity');
      return { status: 200, body: { opportunity: oppSingular(req.target) } };
    case 'notes':
      return { status: 200, body: { notes: req.contact === CONTACT ? state.notes.map((x) => ({ ...x })) : [] } };
    case 'detail':
      if (req.contact !== CONTACT) return refuse(404, 'fixture: unknown contact');
      return { status: 200, body: { contact: { id: CONTACT, firstName: FIRST, lastName: LAST, phone: '+15555550142', ...ADDRESS, customFields: state.contactFields.map((f) => ({ ...f })) } } };
    case 'row': return { status: 200, body: { id: req.contact, firstName: FIRST, lastName: LAST, phone: '+15555550142', tags: [] } };
    case 'ghl-opportunities': return { status: 200, body: { pipelineId: 'fixture-pipeline', stages: [{ id: 'fixture-stage', name: 'Seller Leads' }], opportunities: DEALS.map(oppListRow) } };
    case 'ghl-underwriting-policy': return { status: 200, body: { values: POLICY_VALUES } };
    case 'ghl-contact-conversations': return { status: 200, body: { messages: [], conversations: [] } };
    case 'ghl-contacts': return { status: 200, body: [contactRow()] };
    case 'ghl-mailers': return { status: 200, body: EMPTY_DIGEST };
    case 'ghl-conversations': return { status: 200, body: [] };
    default: return refuse(404, `fixture does not model ${req.kind}`);
  }
}

module.exports = {
  CONTACT, OPP, OPP_B, FIRST, LAST, DEALS, IDS, POLICY_VALUES, B_FOLLOW_UP_AT, REPAIRS: null,
  reset, classify, answer, precheckWrite, applyWrite,
  get state() { return state; },
};
