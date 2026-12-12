import { requireSendOutcome } from "./write-receipts";
import { validateDerivedNote } from "./write-derived-note";
/** INV-95: validate existing ledger schemas before they can acquire business authority. */
import { parseArvApprovalNote } from "../../../src/lib/arv-approval-note";
import { parseOutcomeNote } from "../../../src/lib/seller-call-outcome";
import { latestPropertyIdentityNoteForOpportunity, parsePropertyIdentityConfirmationNote, parseTransactionAssumptionsNote, parseSellerPricePositionNote, parseReadinessHumanActionNote, parseReadinessDecisionInvalidationNote, parseContractReadyChecklistNote } from "../../../src/lib/seller-call-readiness-carriers";
import { parseNegotiationOverrideNote } from "../../../src/lib/seller-call-negotiation-override-note";
/** B14-13 autosave (Brad + Jess, 2026-10-10): Seller Position is its own opportunity-scoped ledger note, kept apart from
 *  the Seller price position readiness note and from conversation outcomes. It gets the common checks below (operator,
 *  identifier, opportunity owned by this contact). Production permits it, with Transaction assumptions v2, only through the
 *  Seller Call autosave class in production-write-scope.ts, and only while that class is enabled. */
import { parseSellerPositionNote } from "../../../src/lib/seller-call-seller-position-note";
/** B15-03 slice C: the structured seller conversation note (one per call, superseded by call id). Validated here like every
 *  carrier (operator, identifier, opportunity owned by this contact) plus its own call-id binding below. ghl-write.ts refuses it
 *  outright while `sellerConversationSave` is disabled; Production refuses it unconditionally (production-write-scope.ts). */
import { parseSellerConversationNote } from "../../../src/lib/seller-conversation-note";
import { parseBuyerEntityOverrideNote, parsePartySignerFactsNote, parsePropertyLegalDescriptionFactsNote, parseLeaseDisclosureFactsNote, parseEarnestMoneyOptionFactsNote, parseTitleSurveyFactsNote, parsePropertyConditionFactsNote, parseClosingPossessionFactsNote, parseSettlementExpenseFactsNote, parseRepresentationFactsNote, parseAddendaApplicabilityFactsNote, parseSellerEquitableInterestDisclosureNote, parseAttorneyManualFieldDispositionNote, parseSellerNoticeConfirmationFactsNote, parseBuyerBusinessConfigFactsNote, parseSellerSigningModelNote } from "../../../src/lib/seller-contract-facts-carriers";
import { parseBradContractAuthorizationNote } from "../../../src/lib/contract-authorization-carriers";
import { parseDispositionHandoffNote } from "../../../src/lib/contract-disposition-handoff-carriers";
import { parseExecutedTermsAttestationNote } from "../../../src/lib/contract-executed-terms-attestation-carriers";
import { parseContractLifecycleNote } from "../../../src/lib/contract-lifecycle-carriers";
import { parseUnderContractNote } from "../../../src/lib/contract-execution-carriers";
import { parseContractProjectionSyncNote } from "../../../src/lib/contract-projection-sync-carriers";
import { parseContractSendNote } from "../../../src/lib/contract-send-carriers";
import { parseSignerMappingAttestationNote } from "../../../src/lib/contract-signer-mapping-carriers";
import { MANUAL_SEND_TEMPLATE_SOURCE, MANUAL_SEND_NO_GHL_TEMPLATE } from "../../../src/lib/contract-manual-send-model";
import { isSameContractVersion } from "../../../src/lib/board9-contract-model";
import { identifier } from "./write-contracts";
import { fieldValue, type GhlBoundary } from "./ghl-write-boundary";
import { getConfig, DEAL_CALCULATION_SAVE_ENABLED } from "../../../shared/ghl-config";
/** B15-25 Phase 2 (Jess RULING 2026-10-30): the Deal Calculation ledger note -- a working calculation, never an approval. */
import { parseDealCalculationNote, latestDealCalculationForOpportunity, basisFromOpportunityFields, validateDealCalculationAgainst } from "../../../src/lib/deal-calculation-carrier";
import { latestOutcomeNoteForOpportunity } from "../../../src/lib/seller-call-outcome";
/** INV-104: the existing readiness rules, assembled from fresh records (shared with the Seller Call page's helpers). */
import { deriveAuthoritativeReadiness, type AuthoritativeReadiness, type ReadinessIds } from "../../../src/lib/authoritative-offer-readiness";
import type { ParsedReadinessHumanAction } from "../../../src/lib/seller-call-readiness-carriers";
/** Repairs approval (Jess D1/D4, Captain GO, 2026-11-20): the deal-and-amount approval note. Accepted only for a deal owned
 *  by this contact (the common check below) and only when its amount equals the deal's CURRENT repair total, read fresh
 *  here -- a stale deal or amount is refused before anything is sent. */
import { parseRepairApprovalNote } from "../../../src/lib/repair-approval-ledger";
/** B15-30 / INV-140: one property's callback cancellation (Captain GO 2026-12-02). Common checks only: the deal must be this contact's. */
import { parseCallbackCancelNote } from "../../../src/lib/callback-cancel-note";
const parsers: ((body: string) => any)[] = [parseArvApprovalNote, parseOutcomeNote, parsePropertyIdentityConfirmationNote, parseTransactionAssumptionsNote, parseSellerPricePositionNote, parseSellerPositionNote, parseSellerConversationNote, parseReadinessHumanActionNote, parseReadinessDecisionInvalidationNote, parseContractReadyChecklistNote, parseNegotiationOverrideNote, parseBuyerEntityOverrideNote, parsePartySignerFactsNote, parsePropertyLegalDescriptionFactsNote, parseLeaseDisclosureFactsNote, parseEarnestMoneyOptionFactsNote, parseTitleSurveyFactsNote, parsePropertyConditionFactsNote, parseClosingPossessionFactsNote, parseSettlementExpenseFactsNote, parseRepresentationFactsNote, parseAddendaApplicabilityFactsNote, parseSellerEquitableInterestDisclosureNote, parseAttorneyManualFieldDispositionNote, parseSellerNoticeConfirmationFactsNote, parseBuyerBusinessConfigFactsNote, parseSellerSigningModelNote, parseBradContractAuthorizationNote, parseDispositionHandoffNote, parseExecutedTermsAttestationNote, parseContractLifecycleNote, parseUnderContractNote, parseContractProjectionSyncNote, parseContractSendNote, parseSignerMappingAttestationNote, parseRepairApprovalNote, parseCallbackCancelNote, parseDealCalculationNote];
/** INV-104: a definite refusal decided before anything is sent; ghl-write returns it as `outcome: "not_sent"` with `code`. */
export const ACCEPTANCE_NOT_AUTHORIZED = "acceptance_not_authorized" as const;
export const READINESS_DECISION_REFUSED = "readiness_decision_refused" as const;
export class LedgerNoteRefused extends Error {
  constructor(readonly code: typeof ACCEPTANCE_NOT_AUTHORIZED | typeof READINESS_DECISION_REFUSED, message: string, readonly reasons: string[] = []) { super(message); }
}
const READINESS_IDS = (): ReadinessIds => {
  const c = getConfig(process.env.IAOS_ENV);
  return {
    customValues: c.customValues as unknown as Record<string, string>,
    opportunity: { arv: c.opportunityFacts.arv, repairs: c.opportunityFacts.repairs, askingPrice: c.opportunityFacts.askingPrice, assignmentMode: c.opportunityFields.assignmentMode },
    contact: { arv: c.fields.arv, repairs: c.fields.estimatedRepairs, askingPrice: c.fields.askingPrice },
  };
};
/** Fresh contact and policy reads, then the shared derivation. Any read failure is `{ ok: false }` (fail closed). */
async function authoritativeReadiness(boundary: GhlBoundary, contactId: string, opportunity: any, notes: { body: string }[], candidateDecision?: ParsedReadinessHumanAction): Promise<AuthoritativeReadiness> {
  let contact: any, policyValues: { id: string; value: string }[];
  try { contact = await boundary.contact(contactId); } catch { return { ok: false, reason: "the contact could not be read" }; }
  try { policyValues = await boundary.policyValues(); } catch { return { ok: false, reason: "the underwriting policy could not be read" }; }
  /* Bones R3 ACCEPT: the actual acceptance path applies same-deal precedence too -- an unresolved Underwriting save,
     or an unreadable authority where the path is active, keeps repairs unapproved here, whatever the notes say. */
  const repairAuthority = await boundary.repairAuthority(String(opportunity?.id ?? ""));
  return deriveAuthoritativeReadiness({ opportunity, contact, notes, policyValues, ids: READINESS_IDS(), opportunityFieldShape: "singular", candidateDecision, repairAuthority });
}
function readinessReasons(a: AuthoritativeReadiness): string[] {
  if (!a.ok) return [a.reason];
  return a.readiness.reasons.map((r) => r.message).slice(0, 6);
}
export async function validateLedgerNote(boundary: GhlBoundary, contactId: string, body: string, operatorEmail: string) {
  const record = parsers.map(parse => parse(body)).find(Boolean);
  if (!record) {
    if (/^IAOS (?:ARV|OFFER|CONTRACT|BRAD|SELLER|PROPERTY|TRANSACTION|READINESS|UNDER|DISPOSITION|EXECUTED|SIGNER|NEGOTIATION|BUYER|PARTY|LEASE|EARNEST|TITLE|CLOSING|SETTLEMENT|REPRESENTATION|ADDENDA|REPAIR|ATTORNEY|DEAL)/.test(body)) throw new Error("Malformed or undeclared ledger note");
    return;
  }
  if (record.operator !== undefined && record.operator !== null && record.operator !== "brad" && !(parseArvApprovalNote(body) && record.operator === "Brad Thompson")) throw new Error("Ledger operator does not match authenticated Brad");
  if (record.authorizedBy !== undefined && record.authorizedBy !== "brad") throw new Error("Invalid authorizer");
  identifier(record.opportunityId);
  const opportunity = await boundary.opportunity(record.opportunityId);
  if (opportunity.contactId !== contactId) throw new Error("Ledger opportunity belongs to another contact");
  const notes = await boundary.notes(contactId);
  const conversation = parseSellerConversationNote(body);
  if (conversation) {
    // A call id belongs to ONE opportunity: a re-save may supersede it only on the same deal.
    identifier(conversation.callId);
    if (notes.some((n) => { const p = parseSellerConversationNote(n.body); return p !== null && p.callId === conversation.callId && p.opportunityId !== conversation.opportunityId; })) throw new Error("Conversation call id belongs to another opportunity");
  }
  const repairApproval = parseRepairApprovalNote(body);
  if (repairApproval) {
    const current = fieldValue(opportunity.customFields, getConfig(process.env.IAOS_ENV).opportunityFacts.repairs, "opportunity").value;
    const amount = typeof current === "number" ? current : typeof current === "string" && /^\d+(\.\d+)?$/.test(current.trim()) ? Number(current) : null;
    if (amount === null || amount !== repairApproval.amount) throw new Error("Repair approval must match the deal's current repair total");
  }
  const arv = parseArvApprovalNote(body);
  if (arv && fieldValue(opportunity.customFields, getConfig(process.env.IAOS_ENV).opportunityFacts.arv, "opportunity").value !== arv.approvedArv) throw new Error("ARV approval must match confirmed opportunity ARV");
  const outcome = parseOutcomeNote(body);
  if (outcome) {
    const previous = latestOutcomeNoteForOpportunity(notes, record.opportunityId);
    if (previous?.kind === "accept") throw new Error("Agreement is already recorded");
    if (outcome.kind === "accept") {
      const value = fieldValue(opportunity.customFields, getConfig(process.env.IAOS_ENV).opportunityFacts.currentOffer, "opportunity").value;
      if (typeof value !== "number" || value <= 0 || outcome.snapshot.currentOffer !== value) throw new Error("Accepted price must match confirmed Current Offer");
      /* INV-104 (Bones 2026-11-10): a matching price is not authority. Readiness is derived HERE from fresh records
         with the existing rules (lib/authoritative-offer-readiness.ts); whatever the browser's snapshot claims is
         never consulted. Only objective OFFER_READY, or a CURRENT override (effectiveStatus), may record an agreement. */
      const authority = await authoritativeReadiness(boundary, contactId, opportunity, notes);
      if (!authority.ok) throw new LedgerNoteRefused(ACCEPTANCE_NOT_AUTHORIZED, `The agreement was not recorded: ${authority.reason}.`);
      if (authority.readiness.effectiveStatus !== "OFFER_READY") {
        const reasons = readinessReasons(authority);
        throw new LedgerNoteRefused(ACCEPTANCE_NOT_AUTHORIZED, `The agreement was not recorded: the deal is not Offer Ready on its current records${reasons.length ? ` (${reasons.join("; ")})` : ""}.`, reasons);
      }
    }
  }
  /* INV-104 (Bones 2026-11-10): a readiness decision must agree with the deal's current records. Evaluated as the
     latest decision against fresh evidence with the existing currency rule (isReadinessDecisionCurrent): its snapshot
     must match the live evidence. "approved" only agrees with an objective OFFER_READY (it never manufactures one);
     "overridden" needs its reason. Production still refuses "approved" first (production-write-scope.ts). The
     above-Max negotiation override is a different note and is not touched here. */
  const decision = parseReadinessHumanActionNote(body);
  if (decision) {
    const authority = await authoritativeReadiness(boundary, contactId, opportunity, notes, decision);
    if (!authority.ok) throw new LedgerNoteRefused(READINESS_DECISION_REFUSED, `The readiness decision was not recorded: ${authority.reason}.`);
    if (!authority.decision || !authority.decision.current) {
      throw new LedgerNoteRefused(READINESS_DECISION_REFUSED, "The readiness decision was not recorded: its evidence does not match the deal's current records. Reload and decide again.", authority.decision?.staleBecause ?? []);
    }
    if (decision.kind === "overridden" && (typeof decision.reason !== "string" || decision.reason.trim() === "")) {
      throw new LedgerNoteRefused(READINESS_DECISION_REFUSED, "The readiness decision was not recorded: an override needs its reason.");
    }
    if (decision.kind === "approved" && authority.objectiveStatus !== "OFFER_READY") {
      throw new LedgerNoteRefused(READINESS_DECISION_REFUSED, "The readiness decision was not recorded: \"approved\" needs the deal to be Offer Ready on its own evidence; use an override with a reason instead.", readinessReasons(authority));
    }
  }
  /* B15-25 Phase 2 (Jess RULING 2026-10-30; Captain approved P2-1..P2-5). A Deal Calculation note is a working
     calculation, never an approval: it is accepted only while the committed switch is ENABLED, only as a NEW note
     that names the latest saved calculation for the deal (no silent overwrite), only with a fresh `Saved`, and
     only when its basis snapshot equals the opportunity's own approved facts and the latest Property Identity
     Confirmation, read fresh here. Nothing else is written; ARV, repairs and Current Offer are never touched. */
  const calculation = parseDealCalculationNote(body);
  if (calculation) {
    const config = getConfig(process.env.IAOS_ENV);
    if (config.dealCalculationSave.enabled !== DEAL_CALCULATION_SAVE_ENABLED) throw new Error("Deal calculation saving is disabled");
    const refusal = validateDealCalculationAgainst(calculation, {
      latest: latestDealCalculationForOpportunity(notes, calculation.opportunityId),
      basis: basisFromOpportunityFields(opportunity.customFields, { arv: config.opportunityFacts.arv, repairs: config.opportunityFacts.repairs, currentOffer: config.opportunityFacts.currentOffer }),
      propertyIdentity: latestPropertyIdentityNoteForOpportunity(notes, calculation.opportunityId)?.at ?? null,
      nowMs: Date.now(),
    });
    if (refusal) throw new Error(`Deal calculation refused: ${refusal}`);
  }
  await validateDerivedNote(boundary, body, operatorEmail);
  const send = parseContractSendNote(body);
  if (send) {
    if (send.status === "in_progress") throw new Error("Send reservations require the dedicated server operation");
    const isManualBridge = send.templateSource === MANUAL_SEND_TEMPLATE_SOURCE;
    if (isManualBridge) {
      // The manual bridge writes directly at status "accepted" -- Brad's
      // own attestation that he already completed the upload/send GHL
      // performed himself. It has no separate POST/readback pair to stage
      // through (see contract-manual-send-model.ts's own header), so
      // neither a server send receipt (requireSendOutcome, which exists to
      // bind a ledger claim to IAOS's OWN automated POST attempt) nor an
      // `in_progress` reservation note (which exists to prevent a second
      // concurrent AUTOMATED attempt) applies to it.
      if (send.status !== "accepted") throw new Error("The manual GHL send bridge records only a completed (accepted) send");
    } else {
      await requireSendOutcome(send.attemptId,send.status,send.providerResponse?.documentId??null);
    }
    const existing = notes.map(n => parseContractSendNote(n.body)).filter(Boolean);
    if (existing.some(n=>n!.attemptId===send.attemptId && n!.status==="accepted")) throw new Error("Accepted send cannot be overwritten or duplicated");
    // INV-98 manual-send evidence correction: a manual GHL upload used no
    // GHL template, so its record must say exactly that. The automated
    // path keeps its configured-template check unchanged.
    if (isManualBridge) {
      if (send.requestedTemplateId !== MANUAL_SEND_NO_GHL_TEMPLATE || send.templateName !== MANUAL_SEND_NO_GHL_TEMPLATE) throw new Error("Wrong send template");
    } else if (send.requestedTemplateId !== getConfig(process.env.IAOS_ENV).documentsContracts.templateId) throw new Error("Wrong send template");
    if (isManualBridge) {
      // A second, DIFFERENT attemptId accepted for the same exact contract
      // version is a genuine conflicting duplicate -- refuse it, the same
      // idempotency guarantee the automated path's reservation gives it.
      if (existing.some(n => n!.opportunityId === send.opportunityId && n!.attemptId !== send.attemptId && n!.status === "accepted" && isSameContractVersion(n!.version, send.version))) {
        throw new Error("An accepted send already exists for this exact contract version");
      }
    } else if (!existing.some(n => n!.attemptId === send.attemptId && n!.opportunityId === send.opportunityId && n!.status === "in_progress")) {
      throw new Error("No matching send reservation");
    }
  }
  // Gate-review closure -- narrow post-attestation safety repair. A
  // second "Record attestation" click (before the client's own hydrated
  // currency check could disable the button) previously had nothing
  // stopping a second, duplicate durable note for the SAME exact
  // evidence -- unlike `send` above, this note kind had no server-side
  // duplicate guard at all. "Same exact evidence" mirrors
  // `verifyExecutedTermsAttestationCurrency`'s own definition of current:
  // opportunity, contract version, provider document, its revision, and
  // the selected artifact hash, all identical.
  const executedTermsAttestation = parseExecutedTermsAttestationNote(body);
  if (executedTermsAttestation) {
    const existing = notes.map(n => parseExecutedTermsAttestationNote(n.body)).filter(Boolean);
    if (existing.some(n =>
      n!.opportunityId === executedTermsAttestation.opportunityId &&
      isSameContractVersion(n!.version, executedTermsAttestation.version) &&
      n!.providerDocumentId === executedTermsAttestation.providerDocumentId &&
      n!.providerDocumentRevision === executedTermsAttestation.providerDocumentRevision &&
      n!.selectedArtifactSha256 === executedTermsAttestation.selectedArtifactSha256
    )) throw new Error("An executed-terms attestation already exists for this exact evidence");
  }
}
