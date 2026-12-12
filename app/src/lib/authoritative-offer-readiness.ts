/**
 * INV-104 (Bones 2026-11-10 minimum correction scope, Jess GO) -- Offer Readiness derived from FRESH, authoritative
 * records, for the server's acceptance boundary.
 *
 * Pure. No I/O, no React, no GHL. It assembles exactly what the Seller Call page assembles (SellerCallWorkspace.tsx:
 * `pipeline`, `board8`, the evidence carriers, `readinessDecisionCurrency`, `readinessHumanAction`, `readiness`) from
 * the SAME imported functions, so the server applies the existing readiness rules -- it adds no rule of its own:
 *
 *   policy (custom values) -> parsePolicy; opportunity -> parseOpportunityValues / parseDealOverrides; contact seeds ->
 *   parseContactSeeds; resolveDealFacts -> resolveInputs -> computeUnderwriting -> computeBoard8Economics;
 *   ARV: matchingArvApprovalForOpportunity (amount-matched); property identity: current confirmation for the
 *   contact's displayed address; transaction assumptions: latest COMPLETE record; seller price position: latest;
 *   the human decision: latestReadinessHumanActionForOpportunity, made { kind: "none" } when it is durably
 *   invalidated or not current (isReadinessDecisionCurrent); then buildOfferReadinessInputs -> computeOfferReadiness.
 *
 * The page's within-session "observed stale" backstop has no server equivalent (a server has no session); the
 * durable invalidation and the live comparison apply exactly as on the page.
 *
 * Anything that cannot be read or computed is `{ ok: false }` -- callers refuse (fail closed). Nothing is guessed.
 */
import { parsePolicy, parseOpportunityValues, parseContactSeeds, parseDealOverrides, resolveDealFacts, resolveInputs } from "./underwriting/resolver";
import { computeUnderwriting } from "./underwriting/compute";
import { computeBoard8Economics, type Board8Economics } from "./underwriting/board8-economics";
import { computeOfferReadiness, type HumanAction, type ReadinessResult } from "./underwriting/offer-readiness";
import type { UnderwritingInputs } from "./underwriting/types";
import { buildOfferReadinessInputs } from "./seller-call-readiness-inputs";
import { repairApprovalState, type RepairAuthorityVerdict } from "./repair-approval-ledger";
import { latestArvApprovalForOpportunity, matchingArvApprovalForOpportunity } from "./arv-approval-note";
import {
  currentPropertyIdentityConfirmationForOpportunity, latestPropertyIdentityNoteForOpportunity,
  latestTransactionAssumptionsForOpportunity, completeTransactionAssumptions, latestSellerPricePositionForOpportunity,
  latestReadinessHumanActionForOpportunity, isReadinessDecisionCurrent, isReadinessDecisionInvalidated,
  type ReadinessEvidenceSnapshot, type DealEconomicsInputsSnapshot, type ResolvedInputSnapshot, type ParsedReadinessHumanAction,
} from "./seller-call-readiness-carriers";

type RawField = unknown;
export type ReadinessContact = { id?: string | null; address1?: string | null; city?: string | null; state?: string | null; postalCode?: string | null; customFields?: RawField[] | null };
export type ReadinessIds = {
  customValues: Record<string, string>;
  opportunity: { arv: string; repairs: string; askingPrice: string; assignmentMode: string };
  contact: { arv: string; repairs: string; askingPrice: string };
};

/** The page's own address string (moved here unchanged from SellerCallWorkspace.tsx): what the header shows. */
export function formatReadinessAddress(c: ReadinessContact | null): string {
  if (!c) return "—";
  const cityStateZip = [c.city, [c.state, c.postalCode].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  return [c.address1, cityStateZip].filter(Boolean).join(", ") || "—";
}

/** Moved here unchanged from SellerCallWorkspace.tsx. */
export function resolvedInputSnapshot(r: { kind: "value"; value: number; level: string } | { kind: "unresolved"; reason: string } | undefined): ResolvedInputSnapshot {
  if (!r || r.kind !== "value") return null;
  return { value: r.value, level: r.level };
}

/** Moved here unchanged from SellerCallWorkspace.tsx: the raw policy inputs a readiness decision is bound to. */
export function buildDealEconomicsInputsSnapshot(inputs: UnderwritingInputs | null): DealEconomicsInputsSnapshot {
  if (!inputs) {
    return {
      sellingCostPct: null, closingCost: null, monthlyCarry: null, holdMonths: null, buyerProfitPct: null,
      standardMinimum: null, profitSharePct: null, assignmentMode: "unresolved", assignmentAmount: null,
      financingKind: "unresolved", financingLtv: null, financingRate: null, financingPoints: null,
    };
  }
  return {
    sellingCostPct: resolvedInputSnapshot(inputs.sellingCostPct),
    closingCost: resolvedInputSnapshot(inputs.closingCost),
    monthlyCarry: resolvedInputSnapshot(inputs.monthlyCarry),
    holdMonths: resolvedInputSnapshot(inputs.holdMonths),
    buyerProfitPct: resolvedInputSnapshot(inputs.buyerProfitPct),
    standardMinimum: resolvedInputSnapshot(inputs.standardMinimum),
    profitSharePct: resolvedInputSnapshot(inputs.profitSharePct),
    assignmentMode: inputs.assignment.kind,
    assignmentAmount: inputs.assignment.kind === "manual" ? inputs.assignment.amount : null,
    financingKind: inputs.financing.kind,
    financingLtv: inputs.financing.kind === "on" ? resolvedInputSnapshot(inputs.financing.ltv) : null,
    financingRate: inputs.financing.kind === "on" ? resolvedInputSnapshot(inputs.financing.rate) : null,
    financingPoints: inputs.financing.kind === "on" ? resolvedInputSnapshot(inputs.financing.points) : null,
  };
}

/**
 * The server reads one opportunity (GET /opportunities/:id), whose custom fields carry every value under `fieldValue`;
 * the resolver reads the list shape strictly (fieldValueNumber for numbers, fieldValueString for text). A number maps
 * to fieldValueNumber, a string to fieldValueString; anything else is absent -- so an unexpected shape reads as
 * missing evidence and fails closed, never as a guessed value.
 */
function singularToListField(f: any): any {
  if (!f || typeof f !== "object" || typeof f.id !== "string") return { id: "" };
  const v = f.fieldValue;
  return { id: f.id, ...(typeof v === "number" ? { fieldValueNumber: v } : {}), ...(typeof v === "string" ? { fieldValueString: v } : {}) };
}

export type AuthoritativeReadiness =
  | {
      ok: true;
      /** computeOfferReadiness's result: `status` (objective) and `effectiveStatus` (with a CURRENT human action only). */
      readiness: ReadinessResult;
      /** The objective status with no human action at all. */
      objectiveStatus: ReadinessResult["status"];
      /** The live evidence snapshot a readiness decision is bound to (the page's liveReadinessEvidenceSnapshot). */
      snapshot: ReadinessEvidenceSnapshot;
      /** The latest decision on record and whether it is current (null when none). */
      decision: { record: ParsedReadinessHumanAction; current: boolean; staleBecause: string[] } | null;
      board8: Board8Economics;
    }
  | { ok: false; reason: string };

/**
 * `opportunity` and `contact` are fresh GHL reads; `notes` the contact's fresh notes; `policyValues` the location's
 * underwriting custom values (id/value pairs, as the policy endpoint serves them).
 */
export function deriveAuthoritativeReadiness(args: {
  opportunity: { id: string; contactId?: string | null; customFields?: RawField[] | null };
  contact: ReadinessContact;
  notes: { body: string }[];
  policyValues: { id: string; value: string }[];
  ids: ReadinessIds;
  /** "list" (the page: ghl-opportunities rows, fieldValueNumber / fieldValueString) or "singular" (the server boundary:
   *  GHL GET /opportunities/:id, every value under fieldValue). */
  opportunityFieldShape?: "list" | "singular";
  /** For tests of the decision-write path: evaluate a decision that is not yet on record (it must be the latest). */
  candidateDecision?: ParsedReadinessHumanAction;
  /** Bones R3 ACCEPT: this deal's Underwriting authority verdict from the server reader (omitted = inactive). */
  repairAuthority?: RepairAuthorityVerdict;
}): AuthoritativeReadiness {
  try {
    if (!args.opportunity || typeof args.opportunity.id !== "string" || !args.opportunity.id) return { ok: false, reason: "the deal could not be read" };
    if (!Array.isArray(args.notes)) return { ok: false, reason: "the deal's notes could not be read" };
    if (!Array.isArray(args.policyValues)) return { ok: false, reason: "the underwriting policy could not be read" };
    const oppId = args.opportunity.id;
    const rawOpp = (args.opportunity.customFields ?? []) as any[];
    const oppFields = args.opportunityFieldShape === "singular" ? rawOpp.map(singularToListField) : rawOpp;
    const contactFields = (args.contact?.customFields ?? []) as any[];
    const { policy } = parsePolicy(args.policyValues as any, args.ids.customValues as any);
    const oppValues = parseOpportunityValues(oppFields, args.ids.opportunity as any);
    const seeds = parseContactSeeds(contactFields, args.ids.contact as any);
    const overrides = parseDealOverrides(oppFields);
    const facts = resolveDealFacts(oppValues, seeds);
    const inputs = resolveInputs(facts, overrides, policy);
    const result = computeUnderwriting(inputs);
    const board8 = computeBoard8Economics(result);
    /* Repairs approval (Jess D1-D4; Bones core ACCEPT 90c7edf): the ONE shared rule Seller Call uses
       (lib/repair-approval-ledger.ts), on the same fresh records -- so client and server agree whether the selected deal's
       EXACT repair amount is approved: the latest approval evidence for this deal with this amount ($0 included); the
       legacy Contact seed when the deal has no total; blank is unknown (B15-14 R1). Replaces the pre-INV-70 rule
       `oppValues.repairs.kind !== "value"`, which read every Underwriting-approved deal total as unapproved. */
    const repairApproval = repairApprovalState({
      opportunityId: oppId,
      contactId: (typeof args.contact?.id === "string" && args.contact.id) ? args.contact.id : (args.opportunity.contactId ?? ""),
      oppRepairs: oppValues.repairs.kind === "value" ? oppValues.repairs.value : null,
      seedRepairs: seeds.repairs,
      notes: args.notes,
      authority: args.repairAuthority,
    });
    const repairsSourceIsApprovalGated = repairApproval.kind === "approved";
    const known = {
      arv: facts.arv.kind === "value" ? facts.arv.value : null,
      repairs: facts.repairs.kind === "value" ? facts.repairs.value : null,
      askingPrice: facts.askingPrice,
    };
    const notes = args.notes;
    const matchedArv = matchingArvApprovalForOpportunity(notes, oppId, known.arv);
    const latestArv = latestArvApprovalForOpportunity(notes, oppId);
    const identity = currentPropertyIdentityConfirmationForOpportunity(notes, oppId, formatReadinessAddress(args.contact));
    const newestIdentityNote = latestPropertyIdentityNoteForOpportunity(notes, oppId);
    const transactionLatest = latestTransactionAssumptionsForOpportunity(notes, oppId);
    const transaction = completeTransactionAssumptions(transactionLatest);
    const sellerPrice = latestSellerPricePositionForOpportunity(notes, oppId);
    const snapshot: ReadinessEvidenceSnapshot = {
      propertyIdentity: { confirmed: identity !== null, address: identity?.address ?? null },
      repairsCondition: { amount: known.repairs, approved: repairsSourceIsApprovalGated },
      arv: { amount: known.arv, evidenceState: matchedArv?.evidenceState ?? null },
      dealEconomics: board8.status === "calculated"
        ? { status: "calculated", maxSupportedOffer: board8.maxSupportedOffer, targetStatus: board8.target.status,
            targetValue: board8.target.status === "calculated" ? board8.target.targetAcquisitionPrice : null, inputs: buildDealEconomicsInputsSnapshot(inputs) }
        : { status: "unavailable", maxSupportedOffer: null, targetStatus: null, targetValue: null, inputs: buildDealEconomicsInputsSnapshot(inputs) },
      transactionAssumptions: transaction ? { structure: transaction.structure, closing: transaction.closing, title: transaction.title } : null,
      sellerPricePosition: sellerPrice ? (sellerPrice.kind === "price" ? { kind: "price", price: sellerPrice.price } : { kind: "refused" }) : null,
    } as ReadinessEvidenceSnapshot;
    const record = args.candidateDecision ?? latestReadinessHumanActionForOpportunity(notes, oppId);
    let decision: { record: ParsedReadinessHumanAction; current: boolean; staleBecause: string[] } | null = null;
    let humanAction: HumanAction = { kind: "none" };
    if (record) {
      const currency = isReadinessDecisionCurrent(record, {
        snapshot,
        newestPropertyIdentityNoteAt: newestIdentityNote?.at ?? null,
        newestTransactionAssumptionsNoteAt: transactionLatest?.at ?? null,
        newestSellerPricePositionNoteAt: sellerPrice?.at ?? null,
        newestArvApprovalNoteAt: latestArv?.approvedAt ?? null,
        durablyInvalidated: isReadinessDecisionInvalidated(notes, oppId, record.at),
      });
      decision = { record, current: currency.current, staleBecause: currency.current ? [] : currency.staleBecause };
      if (currency.current) {
        humanAction = record.kind === "approved"
          ? { kind: "approved", at: record.at, operator: record.operator ?? "UNAVAILABLE", reason: record.reason ?? undefined }
          : { kind: "overridden", at: record.at, operator: record.operator ?? "UNAVAILABLE", reason: record.reason };
      }
    }
    const base = { known, dealEconomics: board8, repairsApprovalProven: repairsSourceIsApprovalGated, arvEvidenceState: matchedArv?.evidenceState ?? null,
      propertyIdentityConfirmed: identity !== null, transactionAssumptionsRecorded: transaction !== null, sellerPricePositionRecorded: sellerPrice !== null };
    const readiness = computeOfferReadiness(buildOfferReadinessInputs({ ...base, humanAction }));
    const objective = computeOfferReadiness(buildOfferReadinessInputs({ ...base, humanAction: { kind: "none" } }));
    return { ok: true, readiness, objectiveStatus: objective.status, snapshot, decision, board8 };
  } catch {
    return { ok: false, reason: "the deal's readiness could not be computed from its records" };
  }
}
