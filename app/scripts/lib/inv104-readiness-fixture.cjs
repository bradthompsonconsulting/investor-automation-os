/**
 * INV-104 test helper -- the server now derives Offer Readiness from fresh records before it records an agreement or
 * a readiness decision (lib/write-note-guard.ts + src/lib/authoritative-offer-readiness.ts). A suite whose synthetic
 * deal records an accept must therefore establish readiness the way an operator would. This helper builds an Offer
 * Readiness decision note (default: an override with its reason) whose evidence snapshot is the LIVE snapshot of the
 * suite's own fake GHL records, computed by the REAL shared derivation -- so the decision is current by construction,
 * never a placeholder. It also gives the GHL reply for the policy read the server now makes.
 *
 * Usage (the caller has already installed its .ts loader):
 *   const R = require('./lib/inv104-readiness-fixture.cjs');
 *   const body = R.liveDecisionNote({ config, opportunity, contact, notes, kind: 'overridden', reason: '...' });
 *   ... answer GET /locations/<locationId>/customValues with R.policyReply(policyValues) ...
 */
'use strict';
const path = require('node:path');
const APP = path.resolve(__dirname, '..', '..');
const AR = require(path.join(APP, 'src/lib/authoritative-offer-readiness.ts'));
const CAR = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));

function idsFor(config) {
  return {
    customValues: config.customValues,
    opportunity: { arv: config.opportunityFacts.arv, repairs: config.opportunityFacts.repairs, askingPrice: config.opportunityFacts.askingPrice, assignmentMode: config.opportunityFields.assignmentMode },
    contact: { arv: config.fields.arv, repairs: config.fields.estimatedRepairs, askingPrice: config.fields.askingPrice },
  };
}

/** The shared derivation on a suite's raw GHL records (opportunity in the singular GET shape, as the server reads it). */
function live({ config, opportunity, contact, notes = [], policyValues = [] }) {
  const r = AR.deriveAuthoritativeReadiness({ opportunity, contact: contact || {}, notes, policyValues, ids: idsFor(config), opportunityFieldShape: 'singular' });
  if (!r.ok) throw new Error('inv104 fixture: readiness could not be derived: ' + r.reason);
  return r;
}

/** A readiness decision note bound to the live evidence of these records. */
function liveDecisionNote({ config, opportunity, contact, notes = [], policyValues = [], kind = 'overridden', reason = 'Synthetic fixture: operator override with a reason', at = '2026-09-29T12:00:00.000Z', operator = null }) {
  const snapshot = live({ config, opportunity, contact, notes, policyValues }).snapshot;
  return CAR.formatReadinessHumanActionNote(kind === 'overridden'
    ? { opportunityId: opportunity.id, at, operator, kind, reason, snapshot }
    : { opportunityId: opportunity.id, at, operator, kind, reason: null, snapshot });
}

/** GHL's GET /locations/:id/customValues reply for these policy values (id/value pairs). */
function policyReply(policyValues = []) { return { customValues: policyValues.map((v) => ({ id: v.id, value: v.value })) }; }

module.exports = { live, liveDecisionNote, policyReply, idsFor };
