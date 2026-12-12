import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import RefreshReadError from "../components/RefreshReadError";
import { isLifecycleBlur } from "../lib/lifecycle-blur";
import { useReadRecovered } from "../components/access-status";
import { UNNAMED_CONTACT } from "../lib/operator-display";
import { formatPhone } from "../lib/format";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import NoDealYet from "../components/NoDealYet";
import { ArrowLeft, AlertCircle, Loader2, ShieldCheck, ShieldAlert, ShieldQuestion, Copy, ExternalLink, Home, AlertTriangle } from "lucide-react";
import { ghl, type ContactDetail } from "../lib/ghl";
import { getRuntimeConfig } from "../../shared/ghl-config";
import { draftOperator, isUncertainFailure, useRecordDraft, contactDraftStore, contactDraftKey, CONTACT_DRAFT_VERSION, type ContactDraftIdentity } from "../lib/contact-drafts";
import { DraftNotice } from "../components/DraftNotice";
import {
  parsePolicy,
  parseOpportunityValues,
  parseContactSeeds,
  parseDealOverrides,
  resolveDealFacts,
  resolveInputs,
} from "../lib/underwriting/resolver";
import { computeUnderwriting } from "../lib/underwriting/compute";
import { toViewModel, type ScreenState, type SelectedOpportunity } from "../lib/underwriting/view-model";
import { opportunitiesForContact, opportunityCandidates } from "../lib/underwriting/selectOpportunity";
import type { DealFacts, PolicyParseIssue } from "../lib/underwriting/resolver-types";
import type { AssignmentResolution, UnderwritingResult, UnderwritingInputs } from "../lib/underwriting/types";
import { computeBoard8Economics, computeExpectedSpread, type Board8Economics, type ExpectedSpread } from "../lib/underwriting/board8-economics";
import { computeOfferReadiness, CATEGORY_LABEL, type ReadinessResult, type MaterialCategory, type HumanAction } from "../lib/underwriting/offer-readiness";
import { computeNextBestQuestion, computeQuestionQueue, computeOperatorChecklist, CATEGORY_PRIORITY, type NextBestQuestion } from "../lib/underwriting/next-best-question";
import { FullScriptDrawer } from "../components/FullScriptDrawer";
import { SellerCallNotesPanel } from "../components/SellerCallNotesPanel";
import { SavedSalesDialog, SeeSalesButton } from "../components/SavedSalesDialog";
import { SellerConversation, type BriefState, type ConversationNav, type ConversationSave, type FinishResume, type FinishedCall, type WorkspaceActivity } from "../components/SellerConversation";
import { latestSellerConversationsForOpportunity } from "../lib/seller-conversation-note";
import { createLocalUnresolvedStore } from "../lib/conversation-unresolved-store";
import { mergeSavedCalls, dealForCallback, formatCallbackCT } from "../lib/seller-call-research-callback";
import { isCallbackCancelled } from "../lib/callback-cancel-note";
import { PropertyConditionPanel } from "../components/PropertyConditionPanel";
import { OfferStrategyPanel } from "../components/OfferStrategyPanel";
import { ContractTabPanel } from "../components/ContractTabPanel";
import { CallLogControl } from "../components/CallLogControl";
import { contractTab, contractWorkspaceHref, type ContractMissing } from "../lib/contract-tab";
import { acceptAvailability, readinessGate, recordCurrentOfferDecision } from "../lib/offer-strategy";
import ArvCompsWorkspace from "../components/ArvCompsWorkspace";
import { buildSavePlan, buildIdentityItem, sellerConversationSaveAvailable, SellerConversationSaveCoordinator, SAVE_ITEM_LABEL, type PlanItem, type SaveItemId, type SentRecord } from "../lib/seller-conversation-save";
import { currentActivity, type ActivityId } from "../lib/seller-workspace-activity";
import { sellerPriceHistory, latestSellerPriceEntry, currentSellerPrice, earlierSellerPrices } from "../lib/seller-price";
import { createSellerConversationSaveClient } from "../lib/seller-conversation-save-client";
import type { ConversationDraft, QuestionId } from "../lib/seller-conversation";
import { onRecordFor, recommendedQuestion, type OnRecordInput } from "../lib/seller-conversation";
import { OCCUPANCY_STATUS_ID, OCCUPANCY_OPTIONS } from "../lib/ghl";
import { useRailClearance } from "../lib/rail-clearance";
import { SellerCallVoiceControls } from "../components/SellerCallVoiceControls";
import { buildDealBarCells, type DealBarCell } from "../lib/seller-call-deal-bar";
import { buildSpreadStatus, SPREAD_STATUS_COLOR, type SpreadStatus } from "../lib/deal-calculator-bar";
import { buildOfferReadinessInputs } from "../lib/seller-call-readiness-inputs";
import { buildDealEconomicsInputsSnapshot, formatReadinessAddress } from "../lib/authoritative-offer-readiness";
import { repairApprovalState, repairAuthorityVerdict, formatRepairApprovalNote, readSingularRepairs, type RepairApprovalState, type RepairAuthorityVerdict } from "../lib/repair-approval-ledger";
import { fetchRepairApprovalStatus, repairApprovalAvailable } from "../lib/repair-approval-client";
import { latestArvApprovalForOpportunity, matchingArvApprovalForOpportunity } from "../lib/arv-approval-note";
import { readinessForNewOffer, useOfferSales } from "../lib/use-offer-sales";
import {
  subjectAddress, handoffToPropStream, copyAddressAgain, browserHandoffEnvironment,
  PROPSTREAM_LOGIN_URL, NO_SUBJECT_ADDRESS_REASON, type HandoffResult,
} from "../lib/propstream";
import {
  computeNegotiationPosition, attemptOverride, isOverrideCurrent, requiresOverrideDecision,
  parseAcquisitionPriceInput, type NegotiationPosition, type NegotiationOverride,
} from "../lib/seller-call-negotiation";
import {
  latestOutcomeNoteForOpportunity, attemptRecordOutcome,
  type CallOutcomeKind, type OutcomeSnapshot,
} from "../lib/seller-call-outcome";
import {
  CONVERSATION_OUTCOME_HEADING, CONVERSATION_OUTCOME_SUBHEADING, CONVERSATION_OUTCOME_PURPOSE, FINISH_CALL_HEADING, FINISH_CALL_PURPOSE, FINISH_CALL_LOG_POINTER, GHL_CALL_LOGGING_LINE,
  SELLER_CALL_FOLLOW_UP_CONSEQUENCE, sellerCallPassConsequence, resolveScheduledCallback,
} from "../lib/call-outcome-copy";
import {
  formatNegotiationOverrideNote, latestNegotiationOverrideNoteForOpportunity,
} from "../lib/seller-call-negotiation-override-note";
import { resolveResumeHydration, type DealHydrationRef } from "../lib/seller-call-resume";
import { formatSellerPositionNote, latestSellerPositionForOpportunity } from "../lib/seller-call-seller-position-note";
import { AutosaveCoordinator, type AutosaveStatus, type AutosaveTarget } from "../lib/seller-call-autosave";
import {
  formatPropertyIdentityConfirmationNote, currentPropertyIdentityConfirmationForOpportunity,
  latestPropertyIdentityNoteForOpportunity,
  formatTransactionAssumptionsNoteV2, latestTransactionAssumptionsForOpportunity, completeTransactionAssumptions,
  isReservedTransactionAssumptionText, type TransactionAssumptionDraftField,
  formatSellerPricePositionNote, latestSellerPricePositionForOpportunity,
  formatReadinessHumanActionNote, latestReadinessHumanActionForOpportunity, isReadinessDecisionCurrent,
  type ReadinessEvidenceSnapshot, type DealEconomicsInputsSnapshot, type ResolvedInputSnapshot,
  formatReadinessDecisionInvalidationNote, isReadinessDecisionInvalidated,
  latestLegacyReadinessHumanActionV1ForOpportunity,
  formatContractReadyChecklistNote, currentContractReadyChecklistForOpportunity,
  CONTRACT_READY_ITEM_KEYS, type ContractReadyItemKey, type ContractReadyItems,
} from "../lib/seller-call-readiness-carriers";
import { scheduleCallbackGated, formatCallbackTime } from "../lib/callbackWrite";
/* INV-70 / B9-07A Phase 2 — Family 5's approved ruling. The pure gate/
   freeze logic lives in its own module so "frozen after Agreement
   Reached" is provable without a network call, mirroring how
   `seller-call-negotiation.ts`'s pure functions already work. */
import { currentOfferWriteGate, acceptedPriceFreezeValue, readCurrentOfferFromOpportunity, checkCurrentOfferIntegrity } from "../lib/current-offer-carrier";
import { runConfirmAcceptWrites, confirmAcceptOffered, recoverLastCallAttempt } from "../lib/seller-call-accept-writes";
import { createOfferSaveCoordinator, classifyOfferWriteError, OfferSaveBlocked, UNRESOLVED_ACCEPT_MESSAGE, type OfferSaveCoordinator } from "../lib/current-offer-save-coordinator";
import { beginReservation, reconcileReservation, readReservationStatus, newRequestIds, RESERVATION_FAILED_MESSAGE } from "../lib/current-offer-barrier-client";
import { AppWriteSignInRequired } from "../lib/app-write-session";
import { nextDealStep, openStepInstruction, dealStepAt, nextGuidedStep, previousGuidedStep, reviewCursor, STEP_TITLE, type DealStepId, type DealStepState, type NextDealStep } from "../lib/deal-next-step";
import { focusTestId, focusPriceField } from "../lib/focus-target";
import DealNextStepPanel, { type GuidedNav } from "../components/DealNextStepPanel";
import { resolveRequestedDeal, requestedDealNotice } from "../lib/requested-deal";
import "./SellerCallWorkspace.css";

/**
 * Seller Call Workspace -- B8-05 / INV-48, extended by B8-06 / INV-49,
 * B8-07 / INV-50, B8-08 / INV-51, B8-10 / INV-53, and B8-12 / INV-55.
 *
 * Route: /contacts/:id/seller-call. Same Contact-context sub-route
 * pattern UNDERWRITING_WORKSPACE_SPEC.md chose for /contacts/:id/underwriting
 * (decided 2026-08-14) and for the same reason: the deal bar is a
 * guardrail during a live call, and a guardrail that scrolls away is not
 * one. SELLER_ACQUISITION_WORKFLOW.md names this workspace as the surface
 * underwriting is one section of; B8-05 built the foundation and the
 * bar, B8-06 added the single adaptive Next Best Question, B8-07 added
 * the Repairs/ARV entry points, B8-08 added the live negotiation
 * experience, and B8-10 (below) adds resume context and the three
 * bounded call outcomes (Accept / Follow-Up / Pass) plus the Contract
 * Ready handoff. The standalone calculator (INV-52) is its own separate
 * page and remains out of scope here, as does durable negotiation-state
 * persistence (INV-54).
 *
 * NEXT BEST QUESTION (B8-06). `computeNextBestQuestion` (imported, never
 * reimplemented) picks ONE of B8-04's own readiness reasons to surface,
 * deterministically, from current facts alone -- no history, no script
 * pointer, no assumption about call order. See that module's own header
 * for the exact priority rule.
 *
 * CONVERSATION-FIRST HIERARCHY (B8-12 / INV-55, Brad-approved usability
 * correction locked 2026-09-07). "The script guides the conversation. MSK
 * governs readiness." This board changes PRESENTATION only, never the
 * engine: `computeQuestionQueue` (`next-best-question.ts`, same module,
 * same priority rule as `computeNextBestQuestion`) supplies "Other Useful
 * Questions" as everything past index 0 of the identical ordered list;
 * `OfferReadinessChecklist` renders the SAME `readiness.categories`
 * ReadinessBadge already reads, just as a compact six-item checklist
 * (satisfied categories checkmarked rather than omitted) instead of
 * paragraph text; and `FullScriptDrawer` renders Brad's approved script
 * verbatim from the new, pure `seller-call-script.ts` data module. No new
 * tracked fact, no new readiness input, no new write: `readiness.
 * effectiveStatus` remains the only Offer Ready authority, exactly as
 * B8-04 built it. See `seller-call-script.ts`'s own header for why most of
 * Brad's approved lines live ONLY in the Full Script drawer and are not
 * wired into live MSK-driven question selection.
 *
 * NO LONGER READ-ONLY, AS OF B8-10 / INV-53. Every prior board on this
 * page (B8-05 through B8-08) was correctly read-only; recording a bounded
 * call outcome is this page's first write of any kind. It performs
 * EXACTLY the three sanctioned writes AGENTS.md names, through EXISTING,
 * unmodified helpers -- `ghl.notes.create` (directly, and via the
 * unmodified `scheduleCallbackGated` for Follow-Up), `ghl.contacts.
 * setLastCallAttempt`, and `ghl.contacts.setCallbackDatetime` (via
 * `scheduleCallbackGated` only) -- never a fourth, and never
 * `iaos_call_disposition`/`iaos_call_routing`/`iaos_disposition_at`
 * (Board 4's cold-outreach fields; see `seller-call-outcome.ts`'s own
 * header for why those are never touched from here). `ghl.notes.list`
 * (B8-07 / INV-50) is a read of the contact's existing note history --
 * the same already-approved, already-used call `ContactWorkspace.tsx`
 * and `Conversations.tsx` already make -- to recover Board #7's own ARV
 * approval ledger entries via `arv-approval-note.ts`'s strict parser, and
 * now also this page's own outcome ledger entries via
 * `seller-call-outcome.ts`'s equally strict parser.
 *
 * CONSUME, DO NOT RECOMPUTE. The fetch-resolve-compute pipeline below
 * (contact + opportunities + policy -> parse -> resolve -> compute) is
 * copied verbatim in shape from UnderwritingWorkspace.tsx, because that
 * pipeline IS the one authoritative deal engine
 * (DEAL_ECONOMICS_OFFER_READINESS_V1.md's "one deal engine, three faces"),
 * and Board #6 (repairs) and Board #7 (ARV) already feed it through the
 * same resolver this page calls. computeBoard8Economics and
 * computeExpectedSpread (B8-03) and computeOfferReadiness (B8-04) are
 * imported and called, never reimplemented.
 *
 * START / RESUME. There is no separate call-session carrier to start or
 * resume -- SELLER_ACQUISITION_WORKFLOW.md is explicit that IAOS is
 * "stage-driven, not call-count-driven" and every interaction "resumes
 * from the last verified state." Because this page is a stateless-fresh
 * read of current GHL state on every visit, opening it always IS
 * resuming: there is nothing stale to catch up on and nothing to
 * explicitly "start." The entry links elsewhere are labelled
 * "Start / Resume Seller Call" for the operator's benefit; this page
 * itself does not distinguish the two.
 *
 * SELLER POSITION AND CURRENT OFFER, B8-08 / INV-51. INV-48 (above)
 * described a state that no longer holds: this issue is the "later
 * authorized implementation" that comment named. Both are now
 * OPERATOR-ENTERED SESSION STATE -- plain React state, initialized to
 * `null`/empty, changed ONLY by a human typing into the two negotiation
 * inputs below. IAOS assigns neither a default, a derived, or a
 * calculated value at any point; there is no code path that sets
 * `currentOffer` except the input's own `onChange`. This is still not a
 * GHL carrier of any kind -- it does not survive a page reload, and
 * `B8-11` (INV-54) remains the issue authorized to persist it durably.
 *
 * LIVE RECALCULATION, NO NEW ECONOMICS. Changing Current Offer only ever
 * changes what is fed into `computeExpectedSpread`'s existing
 * `referencePrice` parameter (B8-03, unchanged) -- Target Acquisition
 * Price and Max Supported Offer are read verbatim from `board8` and never
 * vary with negotiation strategy, exactly as `DEAL_ECONOMICS_OFFER_
 * READINESS_V1.md`'s "Opening offer... recalculates nothing upstream"
 * and `SELLER_ACQUISITION_WORKFLOW.md`'s "Negotiation pressure never
 * changes underwriting facts" both require.
 *
 * ABOVE-MAX OVERRIDE IS NOT OFFER READINESS'S HumanAction. This page's
 * `readiness` above stays wired exactly as B8-04 built it (`humanAction:
 * { kind: "none" }`, unchanged) -- it answers "is the evidence good
 * enough." The NEW `NegotiationOverride` (`seller-call-negotiation.ts`)
 * answers a different question, "does the operator want to proceed at a
 * PRICE above Max," and is tracked entirely separately. See that
 * module's own header for why the two must never merge.
 *
 * RESUME, B8-10 / INV-53. Opening this page always performs the full
 * fetch-resolve-compute pipeline above -- there is nothing additional to
 * "resume" for Known Facts, Offer Readiness, or Next Best Question, all
 * three already live-derived from current GHL state on every load. What
 * B8-10 adds is `latestOutcome` below: the most recent bounded call
 * outcome (Accept / Follow-Up / Pass), read back through
 * `seller-call-outcome.ts`'s strict parser from the SAME notes this page
 * already fetches. This is what lets "what was last discussed" resume
 * durably -- Seller Position and Current Offer at the moment of that
 * outcome are part of its recorded snapshot, even though the LIVE
 * negotiation inputs above them remain B8-08's session-only state and do
 * not themselves survive a reload (a real, already-documented gap; see
 * `seller-call-outcome.ts`'s header for exactly what is and is not
 * durable, and why closing the rest is INV-54's scope, not invented here).
 *
 * BOUNDED CALL OUTCOMES ARE NOT A NEW CALL-STATUS UNIVERSE. Accept,
 * Follow-Up, and Pass are `docs/SELLER_ACQUISITION_WORKFLOW.md`'s own
 * three words from its master flow, recorded through the three EXISTING
 * sanctioned writes only (see the module's write-boundary note above).
 * No pipeline stage is read or written by any of the three -- moving an
 * Opportunity's stage has unproven workflow side effects (AGENTS.md: "no
 * field is written before its own inert-proof") and is not attempted.
 *
 * ACCEPTED PRICE IS THE EXISTING CURRENT OFFER. Accept records whatever
 * `currentOffer` already holds at the moment it is clicked -- there is no
 * second "accepted price" input, and this page invents no new field for
 * it. The write is a durable, resumable NOTE (an authoritative existing
 * mechanism, per `seller-call-outcome.ts`'s own header), not a new
 * carrier; a pipeline-level, bulk-queryable "Agreement Reached" field
 * does not exist and is not created here -- that gap is named explicitly
 * for INV-54 rather than closed by inventing one.
 *
 * AGREEMENT REACHED IS NOT UNDER CONTRACT, AND OFFER READY IS NOT
 * CONTRACT READY. `ReadinessBadge` above continues to render B8-04's
 * OFFER_READY/REVIEW_NEEDED/NOT_READY exactly as before -- Accept does
 * not change it, hide it, or fold into it. `AgreementBanner` and the
 * Contract Ready checklist below are a SEPARATE, ADDITIONAL surface,
 * shown only once the latest outcome is `accept`, and both remain purely
 * informational: no checklist item is required before anything else on
 * this page works, and Contract Readiness's own detailed definition
 * remains "distinct, detail deferred" to Board #9, unimplemented here.
 * The checklist's own check-state is session-only (never persisted) --
 * only the fact that agreement was reached, and the price it was reached
 * at, durably resume via the outcome note itself.
 */

/* Captain 2026-11-30: use the extra width when the browser is maximized (was 1200px). */
const CONTENT_MAX_WIDTH = "1680px";
const CONFIG = getRuntimeConfig();

const CV_IDS = CONFIG.customValues;
const OPP_IDS = {
  arv: CONFIG.opportunityFacts.arv,
  repairs: CONFIG.opportunityFacts.repairs,
  askingPrice: CONFIG.opportunityFacts.askingPrice,
  assignmentMode: CONFIG.opportunityFields.assignmentMode,
};
const CONTACT_IDS = {
  arv: CONFIG.fields.arv,
  repairs: CONFIG.fields.estimatedRepairs,
  askingPrice: CONFIG.fields.askingPrice,
};

/** Shared small-button style for the B8-07 compact entry points, matching ContactWorkspace.tsx's own Underwriting/Get Comps button styling. */
const COMPACT_LINK_STYLE: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600,
  padding: "6px 10px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.35)",
  background: "rgba(30,200,255,0.08)", color: "#1EC8FF", textDecoration: "none",
};
const COMPACT_BUTTON_STYLE: React.CSSProperties = { ...COMPACT_LINK_STYLE };

/** Page-local, one consumer -- same convention Dashboard.tsx and UnderwritingWorkspace.tsx each already follow for their own copies. */
/** B15-27b -- the key of one deal on this page: its contact and its opportunity. */
const dealKeyOf = (contactId: string, opportunityId: string) => JSON.stringify([contactId, opportunityId]);
/**
 * B15-27b P4 -- a setter that applies only while `shown()` holds. This page
 * is reused across contacts and deals; a delayed result for one that is no
 * longer shown is dropped instead of landing on the one that is.
 */
function onlyWhile<T>(shown: () => boolean, set: (v: T) => void): (v: T) => void {
  return (v) => { if (shown()) set(v); };
}

function contactName(c: ContactDetail | null): string {
  if (!c) return "—";
  return [c.firstName, c.lastName].filter(Boolean).join(" ") || UNNAMED_CONTACT;
}

/** INV-104: the ONE address rule, shared with the server acceptance check (lib/authoritative-offer-readiness.ts). */
function formatAddress(c: ContactDetail | null): string {
  return formatReadinessAddress(c);
}

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

/** Repairs approval (Bones REVISE 2026-11-20): the EXACT amount -- cents shown whenever there are any -- so the Next
 *  label, the Confirm button and the approval record name the same figure ($40,000.49, never a rounded $40,000). */
function exactMoney(n: number): string {
  const cents = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
}

/** `null`-safe money, for a snapshot field that may have been unavailable at the moment of the outcome. */
function moneyOrUnknown(n: number | null): string {
  return n === null ? "unknown" : money(n);
}

/**
 * Jess Gate correction, 2026-09-08 -- adapts B8-03's `UnderwritingInputs`
 * (the RESOLVED policy assumptions `pipeline` already computed via
 * `resolveInputs`, imported, never reimplemented) into the plain,
 * JSON-serializable shape `seller-call-readiness-carriers.ts`'s
 * `DealEconomicsInputsSnapshot` expects. "Include the material economics
 * inputs AND outputs" -- this is the inputs half; `board8` supplies the
 * outputs half in `liveReadinessEvidenceSnapshot` below. Pure adaptation
 * only: no value here is computed, only read and reshaped.
 */
/* INV-104: resolvedInputSnapshot and buildDealEconomicsInputsSnapshot now live, unchanged, in
   lib/authoritative-offer-readiness.ts, shared with the server acceptance check. */

const OUTCOME_LABEL: Record<CallOutcomeKind, string> = {
  accept: "Accepted",
  follow_up: "Follow-Up scheduled",
  pass: "Passed",
};

// B14-13: `side` (the open Full Script panel) sits beside the workspace, never over it. The element tree is
// the same with or without it, so opening or closing the script never remounts the workspace or loses its state.
function Shell({ contactId, children, side }: { contactId: string; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <div
      className={side ? "seller-call-shell--with-script" : undefined}
      data-testid="seller-call-shell"
      style={{ maxWidth: side ? `calc(${CONTENT_MAX_WIDTH} + 420px)` : CONTENT_MAX_WIDTH }}
    >
      <div className="seller-call-shell__main">
        <Link to={`/contacts/${contactId}`} style={{
          display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "12px",
          color: "#64748B", marginBottom: "14px", textDecoration: "none",
        }}>
          <ArrowLeft size={13} /> Contact
        </Link>
        {children}
      </div>
      {side}
    </div>
  );
}

/**
 * Board 14-13 autosave: one truthful line per editable section. "Saved" only
 * after a confirmed save this visit; a failure keeps the text and says how to
 * retry; a value that cannot be saved as typed says why.
 */
function SaveStatusLine({ testid, status, dirty, problem, kept = "Your text is kept.", unsaved = "Not saved yet." }: { testid: string; status: AutosaveStatus; dirty: boolean; problem: string | null; kept?: string; unsaved?: string }) {
  const base: React.CSSProperties = { fontSize: "10px", lineHeight: 1.35 };
  if (status.kind === "saving") return <span data-testid={testid} data-state="saving" style={{ ...base, color: "#94A3B8" }}>Saving…</span>;
  if (problem) return <span data-testid={testid} data-state="invalid" style={{ ...base, color: "#F59E0B" }}>Not saved: {problem}</span>;
  if (status.kind === "error") {
    return (
      <span data-testid={testid} data-state="error" role="alert" style={{ ...base, color: "#EF4444" }}>
        Couldn&apos;t save: {status.message}{dirty ? ` ${kept} Use Save changes to try again.` : ""}
      </span>
    );
  }
  if (dirty) return <span data-testid={testid} data-state="unsaved" style={{ ...base, color: "#F59E0B" }}>{unsaved}</span>;
  if (status.kind === "saved") return <span data-testid={testid} data-state="saved" style={{ ...base, color: "#22C55E" }}>Saved</span>;
  return <span data-testid={testid} data-state="idle" style={{ ...base, display: "none" }} />;
}

/** Slice C: with Save enabled, the Board 14-13 sections are saved with the call, never on their own. */
const SAVED_AT_SUMMARY = "Not saved yet: saved with the call by Save at Summary & next step.";

function Notice({ tone, title, body }: { tone: "error" | "warn" | "info"; title: string; body?: string }) {
  const color = tone === "error" ? "#EF4444" : tone === "warn" ? "#F59E0B" : "#64748B";
  return (
    <div style={{
      display: "flex", gap: "12px", alignItems: "flex-start", padding: "18px 20px",
      background: `${color}0F`, border: `1px solid ${color}33`, borderRadius: "10px",
    }}>
      <AlertCircle size={20} style={{ color, flexShrink: 0, marginTop: "1px" }} />
      <div>
        <div style={{ fontSize: "14px", fontWeight: 600, color: "#E2E8F0" }}>{title}</div>
        {body ? <div style={{ fontSize: "13px", color: "#94A3B8", marginTop: "5px", lineHeight: 1.5 }}>{body}</div> : null}
      </div>
    </div>
  );
}

/** Renders exactly what `buildDealBarCells` returns -- no formatting decision is made here.
 *  B15-26: `spreadStatus` colors the Spread figure by the shared classification (never color alone: the
 *  status text renders beside the strip). */
function DealBar({ cells, compact = false, spreadStatus = null }: { cells: DealBarCell[]; compact?: boolean; spreadStatus?: SpreadStatus | null }) {
  /* B15-03 slice A (Captain 2026-11-03): `compact` is the thin deal strip -- same cells, labels and values
     from buildDealBarCells, smaller spacing and type. Nothing is computed or reformatted here. */
  return (
    <div data-testid="seller-call-deal-strip" data-compact={compact ? "true" : undefined} style={{
      display: "flex", gap: compact ? "6px 16px" : "24px", flexWrap: "wrap", alignItems: "flex-start",
      padding: compact ? "6px 12px" : "16px 20px", background: "#0F172A", border: "1px solid #1E293B",
      borderRadius: "10px", marginBottom: compact ? "6px" : "16px",
    }}>
      {cells.map((cell) => (
        <div key={cell.key} style={{ display: "flex", flexDirection: "column", gap: compact ? "1px" : "3px", minWidth: compact ? "96px" : "128px" }}>
          <span style={{ fontSize: "9px", color: "#475569", textTransform: "uppercase", letterSpacing: "0.06em" }}>
            {cell.label}
          </span>
          {cell.value.kind === "value" ? (
            <span style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              <span
                data-testid={cell.key === "spread" ? "deal-bar-value-spread" : undefined}
                style={{ fontSize: compact ? "13px" : "18px", fontWeight: 700, fontFamily: "Space Grotesk, monospace",
                  color: cell.key === "spread" && spreadStatus && spreadStatus.kind !== "neutral" ? SPREAD_STATUS_COLOR[spreadStatus.kind] : "#E2E8F0" }}>
                {cell.value.text}
              </span>
              {/* Board 15 / Pass 1 F31: a recorded Current Offer says whether it is supported. */}
              {cell.value.note ? (
                <span data-testid={`deal-bar-note-${cell.key}`} style={{ fontSize: "10px", color: "#F59E0B", maxWidth: "200px", lineHeight: 1.3 }}>
                  {cell.value.note}
                </span>
              ) : null}
            </span>
          ) : (
            <span style={{ fontSize: "11px", color: "#F59E0B", fontWeight: 600, paddingTop: "4px", lineHeight: 1.4 }} title={cell.value.text}>
              {cell.value.text}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

const READINESS_STYLE: Record<ReadinessResult["effectiveStatus"], { color: string; label: string; Icon: typeof ShieldCheck }> = {
  OFFER_READY: { color: "#22C55E", label: "OFFER READY", Icon: ShieldCheck },
  REVIEW_NEEDED: { color: "#F59E0B", label: "REVIEW NEEDED", Icon: ShieldAlert },
  NOT_READY: { color: "#EF4444", label: "NOT READY", Icon: ShieldQuestion },
};

/**
 * Offer Ready state, adjacent to the bar rather than inside it -- INV-48
 * is explicit that this is not another dollar tile. Renders exactly what
 * B8-04 (`computeOfferReadiness`) returned; no local readiness logic.
 */
function ReadinessBadge({ readiness, compact = false }: { readiness: ReadinessResult; compact?: boolean }) {
  /* B15-03 slice A: `compact` is a small chip (Captain: no duplicate NOT READY prominence). Same engine output. */
  const style = READINESS_STYLE[readiness.effectiveStatus];
  const Icon = style.Icon;
  return (
    <div data-testid="seller-call-readiness-chip" style={{ marginBottom: compact ? "4px" : "20px", display: compact ? "flex" : undefined, alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
      <div style={{
        display: "inline-flex", alignItems: "center", gap: compact ? "5px" : "8px", padding: compact ? "2px 8px" : "8px 14px",
        borderRadius: compact ? "999px" : "8px", background: `${style.color}1A`, border: `1px solid ${style.color}44`,
      }}>
        <Icon size={compact ? 12 : 16} style={{ color: style.color }} />
        <span style={{ fontSize: compact ? "11px" : "13px", fontWeight: 700, color: style.color, letterSpacing: "0.02em" }}>
          {style.label}
        </span>
        {readiness.status !== readiness.effectiveStatus ? (
          <span style={{ fontSize: "11px", color: "#94A3B8" }}>
            (raw evidence: {readiness.status.replace("_", " ")} -- {readiness.humanAction.kind})
          </span>
        ) : null}
      </div>
      {/* Pass 1 F32: the same open items were listed three times on this
          screen. The badge now gives the count; the items themselves are one
          click away here and listed in full under "What We Still Need". */}
      {readiness.reasons.length > 0 ? (
        <details data-testid="readiness-reasons" style={{ marginTop: compact ? 0 : "8px" }}>
          <summary style={{ fontSize: "12px", color: "#94A3B8", cursor: "pointer" }}>
            {readiness.reasons.length} open {readiness.reasons.length === 1 ? "item" : "items"} — details below under What We Still Need
          </summary>
          <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none" }}>
            {readiness.reasons.map((r, i) => (
              <li key={i} style={{ fontSize: "12px", color: "#94A3B8", padding: "3px 0" }}>
                {r.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/**
 * B8-12 / INV-55 — "What We Still Need / Offer Readiness", as a compact
 * list rather than paragraph text. Renders ALL SIX `MaterialCategory`
 * keys (unlike `ReadinessBadge.reasons`, which omits a category the
 * moment it reaches SUPPORTED) so a satisfied objective is shown
 * checkmarked rather than disappearing — the ticket's own "showing
 * satisfied and unresolved objectives" wording. Reads `readiness.
 * categories` verbatim; computes no evidence level of its own.
 */
function OfferReadinessChecklist({ readiness }: { readiness: ReadinessResult }) {
  return (
    <ul data-testid="offer-readiness-checklist" style={{ margin: 0, padding: 0, listStyle: "none" }}>
      {CATEGORY_PRIORITY.map((category: MaterialCategory) => {
        const level = readiness.categories[category];
        const satisfied = level === "SUPPORTED";
        return (
          <li
            key={category}
            data-testid={`offer-readiness-item-${category}`}
            style={{
              display: "flex", alignItems: "center", gap: "8px", padding: "4px 0",
              fontSize: "12px", color: satisfied ? "#64748B" : "#E2E8F0",
              textDecoration: satisfied ? "line-through" : "none",
            }}
          >
            <span aria-hidden="true" style={{ color: satisfied ? "#22C55E" : "#475569", fontWeight: 700, width: "14px" }}>
              {satisfied ? "✓" : "○"}
            </span>
            <span>
              {CATEGORY_LABEL[category]}
              {!satisfied ? ` — ${level === "UNKNOWN" ? "not yet established" : "preliminary, not yet defensible"}` : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

/* PR #126 (Bones / Jess, 2026-10-05): ONE Current Offer save coordinator for
   the whole loaded app -- not per page instance -- so an unresolved deal stays
   blocked when the operator leaves Seller Call or switches deals, and a save
   that completes after the page unmounts is still recorded against its deal.
   See lib/current-offer-save-coordinator.ts. */
let sharedOfferSaves: OfferSaveCoordinator | null = null;
/* PR #126 stacked server PR: every Current Offer save is reserved with the
   durable server barrier first (lib/current-offer-barrier-client.ts), and the
   write carries the reserved request id. Confirm Accept reserves its own three
   steps and passes its offer request id. A refused or unknown reservation
   sends nothing and blocks the deal. */
async function saveCurrentOfferReserved(oppId: string, amount: number, requestId?: string) {
  if (requestId) return ghl.opportunities.setCurrentOffer(oppId, amount, { requestId });
  const ids = newRequestIds(["offer"] as const);
  let reserved: Awaited<ReturnType<typeof beginReservation>>;
  try { reserved = await beginReservation(oppId, "blur", [{ step: "offer", requestId: ids.offer }]); }
  catch (e) {
    if (e instanceof AppWriteSignInRequired) throw e;           // nothing reserved, nothing sent
    throw new OfferSaveBlocked(RESERVATION_FAILED_MESSAGE);
  }
  if (reserved.state !== "reserved") throw new OfferSaveBlocked(reserved.message);
  try {
    return await ghl.opportunities.setCurrentOffer(oppId, amount, { requestId: ids.offer });
  } catch (e) {
    /* B14-13 (Brad, 2026-10-11): a refusal that provably sent nothing (e.g. the
       Production write scope, which refuses before the barrier is consulted)
       leaves this save's own step pending. Release it at once with the server's
       evidence-based reconcile -- it withdraws only never-sent steps and clears
       only when every step is settled -- so the deal is not left blocked. A
       failed or blocked reconcile leaves the server barrier in place, and the
       next save reports it. The refusal itself is reported unchanged. */
    if (classifyOfferWriteError(e) === "refused") {
      try { await reconcileReservation(oppId); } catch { /* the barrier stays; nothing was sent */ }
    }
    throw e;
  }
}
function offerSaveCoordinator(): OfferSaveCoordinator {
  if (sharedOfferSaves === null) sharedOfferSaves = createOfferSaveCoordinator(saveCurrentOfferReserved);
  return sharedOfferSaves;
}

/* Pass 1 F33 (Brad, 2026-10-24) -- the operator's open/closed choice for the
   Offer Readiness decision panel, per contact and deal, for this browser
   session (in memory only; a reload starts again from the default). Kept
   outside the component so returning to a contact or deal visited earlier
   finds the choice made there. Presentation only: nothing here is read by
   readiness, gating or any write. */
const decisionPanelOpenByDeal = new Map<string, boolean>();

export default function SellerCallWorkspace() {
  const { id } = useParams<{ id: string }>();
  const contactId = id ?? "";

  const [contact, setContact] = useState<ContactDetail | null>(null);
  const [opps, setOpps] = useState<import("../lib/ghl").OpportunityRow[] | null>(null);
  const [policyValues, setPolicyValues] = useState<{ id: string; value: string }[] | null>(null);
  const [notes, setNotes] = useState<{ id: string; body: string; dateAdded: string }[] | null>(null);
  /* Pass 1 F33 (Brad, 2026-10-24): the contact whose four reads below were
     ALL stored last. Set after them, so it never names a contact whose data
     is still partly the previous contact's -- whether or not React batches
     those updates into one render. */
  const [loadCompleteFor, setLoadCompleteFor] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  /* B15-30: `?deal=<opportunityId>` (the guided return from Underwriting) reopens that deal -- only when it is one of
     this contact's deals: selectOpportunity returns null for anything else, so the picker shows. */
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const dealParam = searchParams.get("deal");
  const [chosenId, setChosenId] = useState<string | null>(() => dealParam);
  useEffect(() => { if (dealParam !== null) setChosenId(dealParam); }, [dealParam]);

  /* B7-02 — Get Comps handoff state. SESSION-ONLY, same as
     ContactWorkspace.tsx's own copy: no note, no field, nothing persisted.
     This is the SAME `propstream.ts` module and the SAME functions that
     surface calls, reused verbatim -- not a second handoff implementation. */
  const [comps, setComps] = useState<HandoffResult | null>(null);
  const [compsBusy, setCompsBusy] = useState(false);

  /* B8-08 / INV-51 — live negotiation. SESSION-ONLY, operator-entered,
     cleared on reload. Raw string state (not `number | null` directly) so
     the input reflects exactly what was typed, including a mid-edit
     partial value. IAOS sets neither field except through these two
     inputs' own `onChange` -- there is no other assignment to either
     state setter anywhere in this component.

     Jess Gate, 2026-09-06: `parseAcquisitionPriceInput` (imported, never
     reimplemented) is the ONE place either raw string becomes a
     classified result -- `empty` (nothing typed), `invalid` (malformed,
     NaN, non-finite, zero, or negative -- never reaches economics), or
     `value` (a strictly positive, finite number). `sellerPosition`/
     `currentOffer` below collapse `empty` and `invalid` to `null` for
     every economics-consuming callsite (buildDealBarCells,
     computeNegotiationPosition, computeExpectedSpread) -- an invalid
     value is withheld from all of them exactly like an absent one -- while
     the parsed result itself is kept separately so the UI can show
     truthful, DISTINCT feedback for the two cases rather than one silent
     `null`. */
  const [sellerPositionInput, setSellerPositionInput] = useState("");
  const [currentOfferInput, setCurrentOfferInput] = useState("");
  const sellerPositionParsed = useMemo(() => parseAcquisitionPriceInput(sellerPositionInput), [sellerPositionInput]);
  const currentOfferParsed = useMemo(() => parseAcquisitionPriceInput(currentOfferInput), [currentOfferInput]);
  const sellerPosition = sellerPositionParsed.kind === "value" ? sellerPositionParsed.value : null;
  const currentOffer = currentOfferParsed.kind === "value" ? currentOfferParsed.value : null;

  /* INV-70 / B9-07A Phase 2 -- Family 5's approved ruling. The Opportunity-
     owned Current Offer carrier is written on BLUR of the Current Offer
     input, not on every keystroke: this codebase's every other GHL write
     is a deliberate, gated action (never a continuous sync), and a
     per-keystroke PUT would send garbage mid-typed values and risk rate
     limits. This is an explicit implementation-timing decision, not a
     policy this document's ruling itself specified -- flagged here for
     Jess Gate review, same as any other engineering judgment call.

     De-dupe: committing the SAME value twice (e.g. blur without an
     intervening edit) never issues a second PUT -- the save coordinator
     below skips an amount already verified, or already last in line, for
     that deal. Each deal's state is its own, so a genuinely new deal's
     first blur always writes once. */
  /* PR #126 fourth re-review (Bones, 2026-10-05): every Current Offer save --
     blur and Confirm Accept -- goes through ONE per-deal coordinator that
     serializes each write with its readback (lib/current-offer-save-
     coordinator.ts). It owns the de-dupe, the in-flight/queued state, the
     verified amount and the failure for each deal; the page only asks it.
     `offerSaveVersion` re-renders the page when any of that changes. */
  const offerSaves = offerSaveCoordinator();
  const [offerSaveVersion, setOfferSaveVersion] = useState(0);
  useEffect(() => offerSaves.subscribe(() => setOfferSaveVersion((v) => v + 1)), [offerSaves]);

  /* The one already-granted override, if any -- see seller-call-
     negotiation.ts's own header for why this is a DIFFERENT concept from
     `readiness.humanAction`. Never mutated in place: a new grant replaces
     it outright (`attemptOverride` always returns a fresh record), and
     staleness is DETECTED (`isOverrideCurrent`) rather than patched.

     B8-11 / INV-54: this is no longer session-only. `handleOverrideAndContinue`
     below now WRITES a durable `seller-call-negotiation-override-note.ts`
     ledger entry before setting this state (never after -- see that
     handler), and the resume effect further down restores it from that
     same durable record via `resolveResumeHydration`'s `restoreOverride`.
     The state setter, its shape, and every read of it below are otherwise
     UNCHANGED from B8-08 / INV-51. */
  const [negotiationOverride, setNegotiationOverride] = useState<NegotiationOverride | null>(null);
  const [overrideReasonDraft, setOverrideReasonDraft] = useState("");
  const [overrideAcknowledged, setOverrideAcknowledged] = useState(false);
  const [overrideActionError, setOverrideActionError] = useState<string | null>(null);
  /* B8-11 / INV-54 -- the override ledger write in flight, mirroring
     B8-10's `recordingOutcome` busy-state pattern: disables the confirm
     button and prevents a double-submit while `ghl.notes.create` is
     outstanding. Session-only UI state, like `recordingOutcome`. */
  const [overrideWriteBusy, setOverrideWriteBusy] = useState(false);
  /* Collapses the bounded-action prompt to a slim persistent line without
     ever fully hiding that Current Offer is above Max -- "Keep
     Negotiating" sets this; any edit to Current Offer resets it, so a
     NEW above-Max value always re-prompts rather than inheriting a
     dismissal that applied to a different number. */
  const [warningDismissed, setWarningDismissed] = useState(false);

  /* B8-10 / INV-53 — bounded call outcomes (Accept / Follow-Up / Pass).
     `showOutcomeForm` is which action's confirm form is expanded, or
     `null` for none -- only one at a time, never a hard block on
     switching. `recordingOutcome` mirrors B8-08's `saveBusy`-style
     pattern: the one action in flight, disabling the others while a
     write is outstanding. Neither is persisted -- both reset on reload,
     which is correct: they are draft/UI state for an action not yet
     taken, not the outcome itself (the note is). */
  const [showOutcomeForm, setShowOutcomeForm] = useState<CallOutcomeKind | null>(null);
  const [recordingOutcome, setRecordingOutcome] = useState<CallOutcomeKind | null>(null);
  const [outcomeActionError, setOutcomeActionError] = useState<string | null>(null);
  /* INV-98 (Bones REVISE item 2): set only when Confirm Accept recorded the
     acceptance but its final call-timestamp write could not be confirmed. */
  /* B15-27b P3 -- Accept's timestamp recovery belongs to ONE deal (its contact
     and opportunity), kept per deal. The page shows it, and Check & retry can
     act on it, only while THAT deal is shown (`timestampRecovery` below):
     another contact's recovery can never start a reservation or a write here.
     Each handler binds its own setter to the deal it started on. */
  const [recoveryByDeal, setRecoveryByDeal] = useState<Readonly<Record<string, { pendingTimestamp: string }>>>({});
  const recoveryFor = (forContact: string, forOpportunity: string) => (v: { pendingTimestamp: string } | null) => {
    const key = dealKeyOf(forContact, forOpportunity);
    setRecoveryByDeal((m) => { const next = { ...m }; if (v) next[key] = v; else delete next[key]; return next; });
  };
  const [timestampRecoveryBusy, setTimestampRecoveryBusy] = useState(false);
  const [followUpAtInput, setFollowUpAtInput] = useState("");
  const [passReasonInput, setPassReasonInput] = useState("");
  /* B14-12: a callback this page scheduled (Follow-Up) after the contact
     detail was loaded. The Pass warning must name it too. Tagged with the
     contact it was written for: this page survives A -> B navigation, and a
     late save for A must never become B's callback. */
  const [sessionCallback, setSessionCallback] = useState<{ contactId: string; iso: string } | null>(null);
  /* B15-27 / B15-27b P2 -- the outcome form (which form is open, the Pass
     reason, the Follow-Up time) and the readiness decision reason are the
     shown DEAL's drafts (outcomeDraft / readinessDraft, below writeTarget):
     A's typed text is never shown or recorded on B, and comes back on A. */

  /* B8-13 / INV-68 -- the four Offer Readiness determination carriers'
     write-in-flight/error state, one pair per carrier, mirroring
     `overrideWriteBusy`/`overrideActionError`'s established pattern
     exactly: write-then-set (never the reverse), disable the control
     while busy, surface a failure verbatim rather than assuming success.
     None of the four durable values themselves live in useState -- each
     is read fresh from `notes` via useMemo below, the SAME "stateless-
     fresh read of current GHL state" pattern `matchedArvApproval` already
     uses, never a session-only mirror that could drift from what GHL
     actually holds. */
  const [propertyIdentityBusy, setPropertyIdentityBusy] = useState(false);
  const [propertyIdentityError, setPropertyIdentityError] = useState<string | null>(null);
  /* Repairs approval Confirm (Captain GO / Jess D2, 2026-11-20). */
  const [repairsConfirmBusy, setRepairsConfirmBusy] = useState(false);
  const [repairsConfirmError, setRepairsConfirmError] = useState<string | null>(null);
  /* Re-read this contact's records (the same four reads as the first load) -- after a Confirm finds the deal's repair
     total changed, so the rep decides on the CURRENT amount. */
  const [rereadTick, setRereadTick] = useState(0);

  const [transactionStructureInput, setTransactionStructureInput] = useState("");
  const [transactionStructureNone, setTransactionStructureNone] = useState(false);
  const [closingPossessionInput, setClosingPossessionInput] = useState("");
  const [closingPossessionNone, setClosingPossessionNone] = useState(false);
  const [titleComplicationsInput, setTitleComplicationsInput] = useState("");
  const [titleComplicationsNone, setTitleComplicationsNone] = useState(false);

  const [sellerPricePositionInput, setSellerPricePositionInput] = useState("");
  /* Board 14-13 (Bones): a refusal Brad asked to record, kept until it is on record or he types a price, so a failed refusal can be retried. */
  const [sellerPriceRefusalPending, setSellerPriceRefusalPending] = useState(false);

  const [readinessDecisionReasonInput, setReadinessDecisionReasonInput] = useState("");
  const [readinessDecisionBusy, setReadinessDecisionBusy] = useState(false);
  const [readinessDecisionError, setReadinessDecisionError] = useState<string | null>(null);

  /* Jess Gate correction, 2026-09-08 -- Edit/Save/Cancel for the two
     record-once carriers, and Withdraw for property identity. Editing is
     UI-only draft state; Cancel discards it and writes nothing. Save/
     Confirm/Withdraw all still go through the SAME format functions and
     `ghl.notes.create` call as the original write -- a correction is
     simply another append-only entry, per the carriers' own "latest wins"
     reader. */
  const [propertyIdentityWithdrawBusy, setPropertyIdentityWithdrawBusy] = useState(false);
  /* Board 14-13 autosave (Brad, 2026-10-10): Transaction assumptions and
     Seller price position are always-editable fields that save when left
     (or on Enter), so the Edit/Save/Cancel/Record controls above are gone.
     A correction is still simply another append-only entry. */
  const [, setAutosaveTick] = useState(0);
  const autosave = useMemo(() => new AutosaveCoordinator(() => setAutosaveTick((n) => n + 1)), []);
  /* B15-03 / INV-103 slice C -- Save at Summary. `saveEnabled` is the server-projected capability
     (runtime config `sellerConversationSave.enabled`; false in both environments in this slice). While it is
     false the Board 14-13 sections below autosave exactly as before and Save only shows its plan. While it is
     true those sections stop writing on blur/Enter (their changes join the one Save plan), and Save writes. */
  const saveEnabled = useMemo(() => sellerConversationSaveAvailable(getRuntimeConfig()), []);
  const [, setConversationSaveTick] = useState(0);
  /* B15-30 / INV-140 (Bones REVISE): unresolved call-note saves are kept in this browser across leaving and reopening. */
  const conversationSaves = useMemo(() => new SellerConversationSaveCoordinator(() => setConversationSaveTick((n) => n + 1), createLocalUnresolvedStore(CONFIG.locationId)), []);
  const conversationSaveClient = useMemo(() => createSellerConversationSaveClient(), []);
  /** The contact this page is showing now; a confirmed save for another contact never touches this page's notes. */
  const contactIdRef = useRef(contactId);
  contactIdRef.current = contactId;

  /* Contract Ready checklist, B8-10 / INV-53, made durable by the Jess Gate
     correction, 2026-09-08. Address and Agreed Price are not checkboxes
     here: both are already known facts (the Contact's own address; the
     accepted price from the outcome note itself) and are rendered as
     such, never re-asked. The five items below are exactly
     `SELLER_ACQUISITION_WORKFLOW.md`'s own remaining Contract Readiness
     list ("correct legal owners... closing timeline, occupancy and
     possession, known liens and title complications, delivery and
     signing information") -- nothing added, nothing invented.

     NO LONGER SESSION-ONLY. Progress is now read fresh from `notes` via
     `currentContractReadyChecklistForOpportunity` below -- the SAME
     "stateless-fresh read" pattern every other B8-13 carrier already
     uses, never a local mirror. It is SCOPED to the CURRENT agreed price
     and property address (the carrier's own exact-match rule): a
     different Accept (a renegotiated price) or a different address reads
     back as no progress at all, never as a false start carried over from
     a different deal. `contractChecklistBusy` names which item's write is
     in flight, mirroring every other carrier's busy/error pair. */
  const [contractChecklistBusy, setContractChecklistBusy] = useState<ContractReadyItemKey | null>(null);
  const [contractChecklistError, setContractChecklistError] = useState<string | null>(null);
  const CONTRACT_CHECKLIST_ITEMS = [
    { key: "legal_owners", label: "Correct legal owners confirmed" },
    { key: "closing_timeline", label: "Closing timeline set" },
    { key: "occupancy_possession", label: "Occupancy and possession confirmed" },
    { key: "liens_title", label: "Known liens and title complications reviewed" },
    { key: "delivery_signing", label: "Delivery and signing information collected" },
  ] as const;

  /* Board 15 cleanup (Bones, PR #131 P2): once this contact's data has
     loaded, a failed RE-read (the refresh after read sign-in returns, or a
     reload after a write) never replaces the workspace -- that would unmount
     its editors and destroy their drafts and pending writes. It is reported
     on its own line (RefreshReadError); only a first load that fails shows
     the full-page error. */
  const loadedFor = useRef<string | null>(null);
  const [refreshReadError, setRefreshReadError] = useState<string | null>(null);
  const readRecovered = useReadRecovered();
  useEffect(() => {
    if (!contactId) return;
    let cancelled = false;
    setFetchError(null);
    if (loadedFor.current !== contactId) setRefreshReadError(null);
    Promise.all([
      ghl.contacts.getDetail(contactId),
      ghl.opportunities.listPipeline(),
      ghl.underwriting.policy(),
      ghl.notes.list(contactId),
    ])
      .then(([c, pipeline, policy, notesResult]) => {
        if (cancelled) return;
        setContact(c);
        setOpps(opportunitiesForContact(pipeline.opportunities, contactId));
        setPolicyValues(policy.values);
        setNotes(notesResult.notes ?? []);
        setLoadCompleteFor(contactId);
        loadedFor.current = contactId;
        setRefreshReadError(null);
      })
      .catch((e: Error) => {
        if (cancelled) return;
        if (loadedFor.current === contactId) setRefreshReadError(e.message);
        else setFetchError(e.message);
      });
    return () => { cancelled = true; };
    // Board 15 cleanup: re-read (never remount) when read sign-in returns after a lapse.
  }, [contactId, readRecovered, rereadTick]);

  const loading = fetchError === null && (contact === null || opps === null || policyValues === null || notes === null);

  // B14-13 (live test, f32a17e): the sticky deal bar's slot for the compact Call button (SellerCallVoiceControls renders into it).
  const [compactCallSlot, setCompactCallSlot] = useState<HTMLDivElement | null>(null);

  // B15-06: keyboard focus must never land under the stuck deal bar. The bar element (callback ref) gets the
  // accepted PR #147 clearance (scroll padding, clearance rule with the scrolling fallback, keyboard reveal);
  // the side column (Full Script, Notes) is pinned while it is sticky. See lib/rail-clearance.ts.
  const [stickyBarEl, setStickyBarEl] = useState<HTMLDivElement | null>(null);
  useRailClearance(stickyBarEl, ".seller-call-side");

  /* B14-12 (Bones, PR #115): THIS contact's callback status, the one value
     the Pass warning, the Confirm Pass button and handleRecordOutcome all
     read. `contact` is not cleared on navigation, so it can still hold the
     previous contact: only a record whose id is the contact on screen counts,
     and a Follow-Up saved here counts only for the contact it was written
     for. Until then it is "unknown" and a Pass cannot be confirmed, so a late
     read for another contact can never unlock this one. */
  const passCallback = resolveScheduledCallback(
    sessionCallback?.contactId === contactId ? sessionCallback.iso : null,
    contact?.id === contactId ? contact.customFields : null,
    { precise: CONFIG.fields.callbackDatetimePrecise, date: CONFIG.fields.callbackDatetime });
  const passCallbackKnown = passCallback !== "unknown";
  /* B15-30 / INV-140: the contact's scheduled callback instant (string, so memos stay stable). */
  const contactCallbackIso: string | null = passCallback !== "unknown" && passCallback ? passCallback.iso : null;

  const candidates: SelectedOpportunity[] = useMemo(() => opportunityCandidates(opps), [opps]);
  /* B15-30 / INV-140: per-deal latest outcomes for the chooser, from the contact's notes (read-only), and the ONE deal the
     scheduled callback is for (null when none or ambiguous: the rep chooses). Arriving from a callback
     (`?resume=callback`) with exactly one such deal opens it; nothing else is ever chosen for the rep. */
  const chooserOutcomes = useMemo(() => {
    if (!notes || candidates.length < 2) return null;
    return new Map(candidates.map((c) => {
      const o = latestOutcomeNoteForOpportunity(notes, c.id);
      return [c.id, o ? { kind: o.kind, at: o.at, followUpAt: o.followUpAt } : null] as const;
    }));
  }, [notes, candidates]);
  const chooserCallbackDeal = useMemo(() => (chooserOutcomes ? dealForCallback(chooserOutcomes, contactCallbackIso) : null), [chooserOutcomes, contactCallbackIso]);
  const resumeFromCallback = searchParams.get("resume") === "callback";
  useEffect(() => {
    if (resumeFromCallback && chosenId === null && dealParam === null && chooserCallbackDeal) setChosenId(chooserCallbackDeal);
  }, [resumeFromCallback, chosenId, dealParam, chooserCallbackDeal]);
  /* B15-30 R1: a deal named by the link (the guided return from Underwriting) is opened exactly, or the rep is told it
     is unavailable and chooses (lib/requested-deal.ts); nothing named keeps selectOpportunity's single-deal rule.
     "Loaded" means loaded for THIS contact: until then the page may still hold the previous contact's deals. */
  const requestedDeal = useMemo(
    () => resolveRequestedDeal(candidates, chosenId, dealParam, loadCompleteFor === contactId),
    [candidates, chosenId, dealParam, loadCompleteFor, contactId],
  );
  const selected: SelectedOpportunity | null = requestedDeal.selected;
  /* Bones R3 ACCEPT: where the Underwriting approval path is active, this deal's authority -- read through the SAME
     server reader Underwriting shows (repair-approval-status) -- feeds the shared repairs rule, so an unresolved save
     takes precedence and a raw evidence note never approves on its own. One GET per deal shown (and after a Confirm);
     until it answers the deal's repairs state is not known (never approved). Inactive (Production): the rule as before. */
  const authorityActive = repairApprovalAvailable();
  const [repairAuthority, setRepairAuthority] = useState<{ deal: string; verdict: RepairAuthorityVerdict } | null>(null);
  const [repairAuthorityRead, setRepairAuthorityRead] = useState(0);
  useEffect(() => {
    if (!authorityActive || !selected) return;
    let live = true;
    const deal = selected.id;
    void fetchRepairApprovalStatus(deal).then((s) => { if (live) setRepairAuthority({ deal, verdict: repairAuthorityVerdict(s.kind === "unavailable" ? null : s) }); });
    return () => { live = false; };
  }, [authorityActive, selected?.id, repairAuthorityRead]);
  const authorityForSelected: RepairAuthorityVerdict | null = !authorityActive ? { kind: "inactive" }
    : selected && repairAuthority && repairAuthority.deal === selected.id ? repairAuthority.verdict : null;
  /* INV-141: the approval read is still loading, or failed. That is UNKNOWN, never a changed repairs figure: it cancels no
     recorded readiness decision, and no decision counts until it is known. A known conflict ("unverified") or an unresolved
     Underwriting save is not unknown. */
  const repairApprovalUnknown: "loading" | "failed" | null = authorityForSelected === null ? "loading" : authorityForSelected.kind === "unreadable" ? "failed" : null;
  const dealNotice = requestedDealNotice(requestedDeal.requested);

  const pipeline = useMemo(() => {
    if (!contact || !opps || !policyValues || !selected) {
      return { result: null as UnderwritingResult | null, facts: null as DealFacts | null,
               assignment: null as AssignmentResolution | null, inputs: null as UnderwritingInputs | null,
               issues: [] as PolicyParseIssue[], computeError: null as { field: string | null; message: string } | null,
               repairsSourceIsApprovalGated: false, repairApproval: null as RepairApprovalState | null };
    }
    const opp = opps.find((o) => o.id === selected.id);
    if (!opp) {
      return { result: null, facts: null as DealFacts | null,
               assignment: null as AssignmentResolution | null, inputs: null as UnderwritingInputs | null, issues: [],
               computeError: null as { field: string | null; message: string } | null,
               repairsSourceIsApprovalGated: false, repairApproval: null as RepairApprovalState | null };
    }
    try {
      const { policy, issues } = parsePolicy(policyValues, CV_IDS);
      const oppValues = parseOpportunityValues(opp.customFields, OPP_IDS);
      const seeds = parseContactSeeds(contact.customFields, CONTACT_IDS);
      const overrides = parseDealOverrides(opp.customFields);
      const facts = resolveDealFacts(oppValues, seeds);
      const inputs = resolveInputs(facts, overrides, policy);
      /* Repairs approval (Jess ruling + Captain GO, 2026-11-20) -- lib/repair-approval-ledger.ts, the ONE rule shared with
         B15-05's server readiness check. Since INV-70 (07fab6d4) Underwriting's Approve writes the total to the deal's
         Opportunity -- the field a direct GHL edit also changes -- so the amount alone proves nothing: a deal total is
         approved only by the latest approval evidence for THIS deal with THIS amount ($0 included); with no deal total,
         the legacy Contact seed stays approved (no writer since INV-70); blank is unknown (which also ends B15-14 R1,
         approved:true with no amount). The name is kept: the deal bar's use of it is pinned (B15-22 S5).
         SUPERSEDED reasoning, kept for the record: */
      // Jess Gate, 2026-09-05: `facts.repairs` (seed-then-supersede, PB-D55)
      // resolves from the Opportunity side when present, the Contact-side
      // `estimated_repairs` seed otherwise. Only the Contact-side seed is
      // provably operator-approved -- Board 6's `persistGate` is the ONLY
      // writer of `contact.estimated_repairs`, whereas B8-02's own
      // inventory already found `opportunity.repair_estimate` has NO
      // writer anywhere in `ghl.ts`. Checking `oppValues.repairs.kind`
      // (computed above, BEFORE seed-then-supersede) rather than
      // `facts.repairs` itself is what lets this tell the two sources
      // apart: if the Opportunity side is absent, any non-null resolved
      // value necessarily came from the approval-gated Contact seed.
      const repairApproval: RepairApprovalState | null = authorityForSelected === null ? null : repairApprovalState({
        opportunityId: opp.id, contactId: contact.id,
        oppRepairs: oppValues.repairs.kind === "value" ? oppValues.repairs.value : null,
        seedRepairs: seeds.repairs,
        notes: notes ?? [],
        authority: authorityForSelected,
      });
      const repairsSourceIsApprovalGated = repairApproval !== null && repairApproval.kind === "approved";
      // Jess Gate correction, 2026-09-08 -- `inputs` (the resolved
      // UnderwritingInputs, previously local to this closure) is now
      // returned too: `liveReadinessEvidenceSnapshot` below needs the
      // RAW policy assumption inputs, not only board8's computed outputs,
      // to bind an Offer Readiness decision to inputs as well as outputs.
      return { result: computeUnderwriting(inputs), facts, assignment: inputs.assignment, inputs, issues, computeError: null, repairsSourceIsApprovalGated, repairApproval };
    } catch (e: any) {
      return {
        result: null, facts: null as DealFacts | null,
        assignment: null as AssignmentResolution | null, inputs: null as UnderwritingInputs | null, issues: [],
        computeError: { field: null, message: e?.message ?? "A configured value could not be interpreted." },
        repairsSourceIsApprovalGated: false, repairApproval: null as RepairApprovalState | null,
      };
    }
  }, [contact, opps, policyValues, selected, notes, authorityForSelected]);

  /* INV-70 / B9-07A Phase 2 correction round 3 -- the LIVE value of
     opportunity.current_offer for the SELECTED deal, read from the exact
     same raw Opportunity customFields the resolver above already
     receives (no second network call). `null` whenever no opportunity is
     selected yet or the field is empty on this one. THE source resume
     hydration uses for Current Offer -- never Contact, never a legacy
     offer_ field. Deliberately a separate memo from `pipeline` above:
     this is a negotiation fact, not an underwriting one, and must not
     become coupled to that computation's own error/loading branches. */
  const currentOfferFromOpportunity: number | null = useMemo(() => {
    if (!opps || !selected) return null;
    const opp = opps.find((o) => o.id === selected.id);
    if (!opp) return null;
    return readCurrentOfferFromOpportunity(opp.customFields, CONFIG.opportunityFacts.currentOffer);
  }, [opps, selected]);

  const screen: ScreenState = toViewModel({
    loading,
    fetchError,
    computeError: pipeline.computeError,
    candidates,
    selected,
    result: pipeline.result,
    facts: pipeline.facts,
    assignment: pipeline.assignment,
    issues: pipeline.issues,
    approve: { status: "idle" },
  });

  /* B8-03, consumed. `pipeline.result` is the same UnderwritingResult the
     line above feeds into toViewModel -- one computation, two readers,
     so the deal bar and the screen state can never disagree about it. */
  const board8: Board8Economics | null = useMemo(
    () => (pipeline.result ? computeBoard8Economics(pipeline.result) : null),
    [pipeline.result],
  );

  /* B8-08 / INV-51: `referencePrice` is now the REAL operator-entered
     Current Offer -- the exact line the pre-INV-51 comment here predicted
     would change once a carrier (session state, in this case) existed.
     `computeExpectedSpread` itself is untouched, imported, never
     reimplemented; this only supplies its input. */
  const expectedSpread: ExpectedSpread | null = useMemo(
    () => board8 && board8.status === "calculated"
      ? computeExpectedSpread({ endBuyerMaxPrice: board8.endBuyerMaxPrice, referenceKind: "current_offer", referencePrice: currentOffer })
      : null,
    [board8, currentOffer],
  );

  /* B15-26 (INV-134): the Deal Calculator's spread classifier, unchanged, at
     the Current Offer. The active mode's required spread is the engine's own
     resolved figures.assignmentSpread and its mode the resolved assignment --
     read, never recomputed. No repair-completeness flag exists on this page. */
  const spreadStatus: SpreadStatus = useMemo(
    () => buildSpreadStatus(
      board8,
      expectedSpread,
      pipeline.result && pipeline.result.status === "resolved" && pipeline.assignment && pipeline.assignment.kind !== "unresolved"
        ? { mode: pipeline.assignment.kind, requiredSpread: pipeline.result.figures.assignmentSpread }
        : null,
      null,
      null,
      "current_offer",
    ),
    [board8, expectedSpread, pipeline.result, pipeline.assignment],
  );

  /* B8-08 / INV-51. Classifies Current Offer against board8's OWN
     `maxSupportedOffer` -- never a second Max calculation. `null` before
     an opportunity resolves, matching every other board8-derived useMemo
     on this page. */
  const negotiationPosition: NegotiationPosition | null = useMemo(
    () => (board8 ? computeNegotiationPosition({ currentOffer, board8 }) : null),
    [currentOffer, board8],
  );

  const negotiationOverrideIsCurrent = negotiationPosition
    ? isOverrideCurrent(negotiationOverride, negotiationPosition)
    : false;
  const negotiationNeedsDecision = negotiationPosition
    ? requiresOverrideDecision(negotiationPosition, negotiationOverride)
    : false;

  function handleSellerPositionChange(raw: string) {
    setSellerPositionInput(raw);
  }

  /* Every edit resets the override draft AND un-dismisses the warning --
     an acknowledgement or a dismissal made for one Current Offer value
     must never silently carry forward onto a different one typed next. */
  function handleCurrentOfferChange(raw: string) {
    setOfferRecordMsg(null);
    setCurrentOfferInput(raw);
    setOverrideAcknowledged(false);
    setOverrideReasonDraft("");
    setOverrideActionError(null);
    setWarningDismissed(false);
  }

  /* INV-70 / B9-07A Phase 2 -- Family 5's approved ruling. Commits the
     current, already-parsed `currentOffer` to the Opportunity-owned
     Current Offer carrier. Called on the input's `onBlur`, never on
     every keystroke (see the save coordinator's comment above for
     why). `currentOfferWriteGate` (pure, imported) is the ONLY place the
     freeze decision is made -- this function performs no freeze logic of
     its own, it only acts on what the gate already decided, exactly as
     every other write handler on this page defers to its own imported
     pure validator.

     A blocked gate is NOT surfaced as an error when the reason is simply
     "no Current Offer entered" or "already frozen" -- those are normal,
     expected states (nothing typed yet; negotiation already closed), not
     failures. Only an actual write failure is reported, by the save
     coordinator, for the amount it failed to save. */
  async function commitCurrentOffer() {
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    const agreementAlreadyReached = latestOutcome?.kind === "accept";
    const decision = currentOfferWriteGate({ value: currentOffer, agreementAlreadyReached });
    if (decision.kind === "blocked") return;
    /* Part 3, C-D3: the Current Offer save itself requires OFFER READY, decided NOW (readiness as it is at this save).
       Refused: nothing is sent, the typed figure stays, and the reason names what needs attention. */
    if (offerAlreadyRecorded(decision.value)) return;
    const ready = recordCurrentOfferDecision(String(decision.value), newOfferReadiness);
    if (ready.kind === "refused") { setOfferRecordMsg({ deal: screen.opportunity.id, text: ready.message, reason: ready.reason }); return; }
    /* Queued behind any save of this deal still in flight; the coordinator
       de-dupes and decides what is recorded. */
    offerSaves.requestSave(screen.opportunity.id, decision.value);
  }

  /* Part 3 (Captain 2026-11-29): the combined Offer Strategy screen's deliberate "Record as Current Offer". The private
     Considering Offer is decided AT THIS CLICK (C-D3: OFFER READY re-checked now) and, only when allowed, goes through the
     SAME Current Offer path as the negotiation field (write gate, then the save coordinator and its barrier). A refusal
     keeps what was typed and says what needs attention. */
  const [consideringByDeal, setConsideringByDeal] = useState<Record<string, string>>({});
  /* `reason` lets a "not Offer Ready" refusal disappear once the deal IS Offer Ready (it is about readiness, not the figure). */
  const [offerRecordMsg, setOfferRecordMsg] = useState<{ deal: string; text: string; reason: "invalid" | "not_ready" | "blocked" } | null>(null);
  /* The Current Offer last CONFIRMED per deal on this visit (the coordinator's own "recorded"), shown apart from any figure
     still saving, failed or unresolved. */
  const [confirmedOfferByDeal, setConfirmedOfferByDeal] = useState<Record<string, number>>({});
  /* B15-05 / INV-104: a Current Offer save that GHL confirmed for a deal AFTER the deal list on screen was read (`list` is
     that read). It stands in for the list's older value in the agreement check only until the list is read again. */
  const [offerSavedSinceRead, setOfferSavedSinceRead] = useState<Record<string, { amount: number; list: typeof opps }>>({});
  const lastOfferStatus = useRef<{ deal: string | null; status: string | null }>({ deal: null, status: null });
  /* A figure already recorded (or being saved) for this deal is not sent again by a page-level click. */
  function offerAlreadyRecorded(value: number): boolean {
    const st = offerSaves.statusFor(dealBarOppId, value);
    return st === "recorded" || st === "saving";
  }
  function recordConsideringOffer(raw?: string) {
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    const deal = screen.opportunity.id;
    const decided = recordCurrentOfferDecision(raw ?? consideringByDeal[deal] ?? "", newOfferReadiness);
    if (decided.kind === "refused") { setOfferRecordMsg({ deal, text: decided.message, reason: decided.reason }); return; }
    const gate = currentOfferWriteGate({ value: decided.value, agreementAlreadyReached: latestOutcome?.kind === "accept" });
    if (gate.kind === "blocked") { setOfferRecordMsg({ deal, text: "Not recorded: the Current Offer cannot change now (an agreement is already recorded for this deal).", reason: "blocked" }); return; }
    handleCurrentOfferChange(String(gate.value));
    if (offerAlreadyRecorded(gate.value)) return;
    offerSaves.requestSave(deal, gate.value);
  }

  function handleKeepNegotiating() {
    setWarningDismissed(true);
  }

  /* Abandons this above-Max entry outright -- clears Current Offer back
     to not-yet-entered, along with any override and draft state. This
     does not "rewrite" the negotiation position that existed: it is the
     same as the operator never having typed this number, one of the four
     bounded actions INV-51 names, not an edit to a recorded decision. */
  function handleCancelAboveMax() {
    setCurrentOfferInput("");
    setOverrideAcknowledged(false);
    setOverrideReasonDraft("");
    setOverrideActionError(null);
    setWarningDismissed(false);
    setNegotiationOverride(null);
  }

  /* The ONLY path that produces a NegotiationOverride -- `attemptOverride`
     itself enforces above-Max, acknowledgement, and a non-empty reason;
     this only supplies what the operator has entered and surfaces
     `ok: false` honestly rather than assuming success.

     Jess Gate, 2026-09-06: `operator` is `null`, not a hardcoded name.
     This app has no authenticated-operator concept anywhere (confirmed
     absent: no `currentUser`, `useAuth`, or session-actor mechanism of
     any kind) -- inventing one here would fabricate provenance this
     record does not actually have, and building real authentication is
     explicitly out of this issue's scope. `null` is preserved through to
     the rendered acknowledgement banner honestly, rather than papered
     over with a name nobody confirmed.

     B8-11 / INV-54: this is now this page's SECOND write path (the first
     being `handleRecordOutcome`'s call-outcome ledger) -- still exactly
     `ghl.notes.create()`, one of AGENTS.md's three sanctioned writes,
     never a fourth. WRITE-THEN-SET, never the reverse: `attemptOverride`
     validates (unchanged, synchronous, against the CURRENT
     `negotiationPosition` at click time) before anything is written, and
     `setNegotiationOverride` is called ONLY after the durable ledger
     write succeeds -- an override is never shown as granted in the UI
     while GHL holds no record of it. On a write failure, the error is
     surfaced verbatim via `overrideActionError` (the SAME error surface
     the validation-failure path already used) and `negotiationOverride`
     is left exactly as it was (`null`, or whatever the last successful
     grant set) -- the above-Max warning stays up, requiring the operator
     to retry, rather than silently trusting an unconfirmed write.
     `screen.opportunity.id` scopes the note to THIS deal, the same
     PB-D55 rule every other note-ledger write on this page follows. A
     successful write is appended to local `notes` state immediately,
     mirroring `handleRecordOutcome`'s own convention, so
     `latestNegotiationOverrideNote` reflects it without a refetch. */
  async function handleOverrideAndContinue() {
    /* B15-27b P4 -- bound to the contact (notes) and deal (deal state) this started under:
       a result that arrives after the page moved on never reaches the one shown. */
    const forContact = contactId;
    const forDeal = dealBarOppId;
    const contactShown = () => contactIdRef.current === forContact;
    const dealShown = () => contactShown() && dealIdRef.current === forDeal;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const setNegotiationOverride = onlyWhile(dealShown, pageSetters.setNegotiationOverride);
    const setWarningDismissed = onlyWhile(dealShown, pageSetters.setWarningDismissed);
    const setOverrideActionError = onlyWhile(dealShown, pageSetters.setOverrideActionError);
    if (!negotiationPosition) return;
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    const result = attemptOverride({
      position: negotiationPosition,
      acknowledged: overrideAcknowledged,
      reason: overrideReasonDraft,
      operator: null,
      at: new Date().toISOString(),
    });
    if (!result.ok) {
      setOverrideActionError(result.error);
      return;
    }
    setOverrideActionError(null);
    setOverrideWriteBusy(true);
    const note = formatNegotiationOverrideNote({
      opportunityId: screen.opportunity.id,
      at: result.override.at,
      operator: result.override.operator,
      reason: result.override.reason,
      currentOfferAtOverride: result.override.currentOfferAtOverride,
      maxSupportedOfferAtOverride: result.override.maxSupportedOfferAtOverride,
      amountAboveMaxAtOverride: result.override.amountAboveMaxAtOverride,
    });
    try {
      await ghl.notes.create(contactId, note);
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: result.override.at }]);
      setNegotiationOverride(result.override);
      setWarningDismissed(false);
    } catch (e: any) {
      setOverrideActionError(e?.message ?? "Couldn't record this override -- it is not yet in effect. Try again.");
    } finally {
      setOverrideWriteBusy(false);
    }
  }

  /* B8-13 / INV-68 -- Property identity. WRITE-THEN-SET is moot here (there
     is no separate React state to set on success -- `propertyIdentityConfirmation`
     above is read fresh from `notes`), but the append-to-`notes` convention
     is identical to every other write on this page: the write must succeed
     before the UI can show it as confirmed. */
  async function handleConfirmPropertyIdentity() {
    /* B15-27b P4 -- bound to the contact (notes) and deal (deal state) this started under:
       a result that arrives after the page moved on never reaches the one shown. */
    const forContact = contactId;
    const forDeal = dealBarOppId;
    const contactShown = () => contactIdRef.current === forContact;
    const dealShown = () => contactShown() && dealIdRef.current === forDeal;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const setPropertyIdentityError = onlyWhile(dealShown, pageSetters.setPropertyIdentityError);
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    const address = formatAddress(contact);
    if (address === "—") return;
    setPropertyIdentityError(null);
    setPropertyIdentityBusy(true);
    const at = new Date().toISOString();
    const note = formatPropertyIdentityConfirmationNote({
      opportunityId: screen.opportunity.id, at, operator: null, status: "confirmed", address,
    });
    try {
      await ghl.notes.create(contactId, note);
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);
    } catch (e: any) {
      setPropertyIdentityError(e?.message ?? "Couldn't record this confirmation -- it is not yet in effect. Try again.");
    } finally {
      setPropertyIdentityBusy(false);
    }
  }

  /* Repairs approval -- one deliberate click confirms the repair total SHOWN for the selected deal (Jess D2, Captain GO
     2026-11-20). It approves repairs only: no amount is typed, the Opportunity is not written, nothing else in the offer
     changes. A stale deal or amount is refused before anything is written (the deal is read fresh first; the server's
     note guard re-checks the same, D4) and the page re-reads so the rep sees the CURRENT amount. Approval shows only
     after the note is saved: it is derived from the notes, and the note joins them only when the write succeeded. */
  async function handleConfirmRepairsTotal() {
    const forContact = contactId;
    const forDeal = dealBarOppId;
    const contactShown = () => contactIdRef.current === forContact;
    const dealShown = () => contactShown() && dealIdRef.current === forDeal;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const setRepairsConfirmError = onlyWhile(dealShown, pageSetters.setRepairsConfirmError);
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    const shown = pipeline.repairApproval;
    if (!shown || shown.kind !== "unconfirmed" || screen.opportunity.id !== forDeal) return;
    const opportunityId = screen.opportunity.id;
    const amount = shown.amount;
    setRepairsConfirmError(null);
    setRepairsConfirmBusy(true);
    try {
      const fresh = await ghl.opportunities.get(opportunityId);
      const o = fresh?.opportunity ?? fresh;
      if (!o || o.id !== opportunityId || o.contactId !== forContact) {
        setRepairsConfirmError("This deal could not be read back as this seller's deal, so nothing was confirmed. Reload and try again.");
        return;
      }
      const now = readSingularRepairs(o.customFields, CONFIG.opportunityFacts.repairs);
      if (now.kind !== "value" || now.value !== amount) {
        setRepairsConfirmError(now.kind === "value"
          ? `Nothing was confirmed: this deal's repair total is now ${exactMoney(now.value)}, not ${exactMoney(amount)}. Review the current amount below, then confirm it.`
          : `Nothing was confirmed: this deal's repair total ${now.kind === "blank" ? "is now blank" : "could not be read"}. Review it, then decide again.`);
        if (contactShown()) setRereadTick((t) => t + 1);
        return;
      }
      const at = new Date().toISOString();
      const note = formatRepairApprovalNote({ opportunityId, amount, kind: "confirmed_existing", at, operator: null });
      await ghl.notes.create(forContact, note);
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);
    } catch (e: any) {
      setRepairsConfirmError(`Couldn't record this confirmation -- it is not in effect. ${e?.message ?? ""} The current amount is re-read below.`.replace(/\s+/g, " ").trim());
      if (contactShown()) setRereadTick((t) => t + 1);
    } finally {
      setRepairsConfirmBusy(false);
    }
  }

  /* Jess Gate correction, 2026-09-08 -- withdraw an incorrect property
     confirmation WITHOUT requiring the address itself to change. Writes a
     NEW `Status: withdrawn` note for the address currently on file; per
     `currentPropertyIdentityConfirmationForOpportunity`'s "latest wins"
     rule this immediately blocks every older `confirmed` entry (this one
     included) from applying, and stays blocking no matter what a later
     confirmation attempt records, until a FRESH confirmation is made. */
  async function handleWithdrawPropertyIdentity() {
    /* B15-27b P4 -- bound to the contact (notes) and deal (deal state) this started under:
       a result that arrives after the page moved on never reaches the one shown. */
    const forContact = contactId;
    const forDeal = dealBarOppId;
    const contactShown = () => contactIdRef.current === forContact;
    const dealShown = () => contactShown() && dealIdRef.current === forDeal;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const setPropertyIdentityError = onlyWhile(dealShown, pageSetters.setPropertyIdentityError);
    if (!(screen.state === "resolved" || screen.state === "unresolved") || !propertyIdentityConfirmation) return;
    setPropertyIdentityError(null);
    setPropertyIdentityWithdrawBusy(true);
    const at = new Date().toISOString();
    const note = formatPropertyIdentityConfirmationNote({
      opportunityId: screen.opportunity.id, at, operator: null,
      status: "withdrawn", address: propertyIdentityConfirmation.address,
    });
    try {
      await ghl.notes.create(contactId, note);
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);
    } catch (e: any) {
      setPropertyIdentityError(e?.message ?? "Couldn't withdraw this confirmation -- it is still in effect. Try again.");
    } finally {
      setPropertyIdentityWithdrawBusy(false);
    }
  }

  /* Board 14-13 autosave. Every save below binds its contact and
     opportunity when it starts (`writeTarget`), so it can only reach that
     record; `writeTarget` is null while the selected seller's own data is
     not loaded, and nothing is written then. */
  function appendSavedNote(forContact: string, body: string, at: string) {
    if (contactIdRef.current !== forContact) return;
    setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body, dateAdded: at }]);
  }

  /* B8-13 / INV-68 -- Transaction assumptions, v2 (Jess, 2026-10-10). Each
     item is a typed value, explicitly None, or explicitly not yet answered;
     blank is "not yet answered", never None. A partial section saves as it
     stands and stays incomplete for Offer Readiness. */
  type TransactionDraftInputs = { structure: string; structureNone: boolean; closing: string; closingNone: boolean; title: string; titleNone: boolean };
  function transactionDraftInputs(over: Partial<TransactionDraftInputs> = {}): TransactionDraftInputs {
    return {
      structure: transactionStructureInput, structureNone: transactionStructureNone,
      closing: closingPossessionInput, closingNone: closingPossessionNone,
      title: titleComplicationsInput, titleNone: titleComplicationsNone, ...over,
    };
  }
  function transactionFieldFromInput(text: string, markedNone: boolean): TransactionAssumptionDraftField {
    if (markedNone) return { kind: "none" };
    if (text.trim() === "") return { kind: "unanswered" };
    return { kind: "value", value: text.trim() };
  }
  function transactionDraft(over: Partial<TransactionDraftInputs> = {}) {
    const d = transactionDraftInputs(over);
    const fields = {
      transactionStructure: transactionFieldFromInput(d.structure, d.structureNone),
      closingPossession: transactionFieldFromInput(d.closing, d.closingNone),
      titleComplications: transactionFieldFromInput(d.title, d.titleNone),
    };
    const reserved = [fields.transactionStructure, fields.closingPossession, fields.titleComplications]
      .some((f) => f.kind === "value" && isReservedTransactionAssumptionText(f.value));
    return { fields, signature: JSON.stringify(fields), problem: reserved ? "that text is reserved; please reword it." : null };
  }

  function saveTransactionAssumptions(over: Partial<TransactionDraftInputs> = {}) {
    const t = writeTarget;
    if (!t || saveEnabled) return; // slice C: with Save enabled this section joins the Save plan and never writes on its own
    const draft = transactionDraft(over);
    if (draft.problem) return;
    void autosave.request({ ...t, section: "transaction-assumptions" }, draft.signature, async () => {
      const at = new Date().toISOString();
      const note = formatTransactionAssumptionsNoteV2({ opportunityId: t.opportunityId, at, operator: null, ...draft.fields });
      await ghl.notes.create(t.contactId, note);
      appendSavedNote(t.contactId, note, at);
    });
  }

  /* B8-13 / INV-68 -- Seller price position: a price saves when the field is
     left (or on Enter); a documented refusal is still its own one-click
     recording. A blank field writes nothing -- the record stays as it is. */
  function sellerPriceDraft() {
    if (sellerPricePositionInput.trim() === "") {
      // A blank field writes nothing, unless it is blank because Brad recorded a refusal that is not yet on record.
      return { signature: sellerPriceRefusalPending ? "refused" : null as string | null, problem: null as string | null, price: null as number | null };
    }
    const parsed = parseAcquisitionPriceInput(sellerPricePositionInput);
    if (parsed.kind !== "value") return { signature: null, problem: "enter a valid price, or record a documented refusal instead.", price: null };
    return { signature: `price:${parsed.value}`, problem: null, price: parsed.value };
  }

  function saveSellerPricePosition() {
    const t = writeTarget;
    if (!t || saveEnabled) return; // slice C: joins the Save plan
    const draft = sellerPriceDraft();
    if (draft.signature === "refused") { requestSellerPriceRefused(t); return; }
    if (draft.signature === null || draft.price === null) return;
    const price = draft.price;
    void autosave.request({ ...t, section: "seller-price-position" }, draft.signature, async () => {
      const at = new Date().toISOString();
      const note = formatSellerPricePositionNote({ opportunityId: t.opportunityId, at, operator: null, kind: "price", price });
      await ghl.notes.create(t.contactId, note);
      appendSavedNote(t.contactId, note, at);
    });
  }

  function recordSellerPriceRefused() {
    const t = writeTarget;
    if (!t) return;
    setSellerPricePositionInput("");
    setSellerPriceRefusalPending(true);
    requestSellerPriceRefused(t);
  }

  function requestSellerPriceRefused(t: { contactId: string; opportunityId: string }) {
    if (saveEnabled) return; // slice C: the refusal joins the Save plan (the field shows it as pending)
    void autosave.request({ ...t, section: "seller-price-position" }, "refused", async () => {
      const at = new Date().toISOString();
      const note = formatSellerPricePositionNote({ opportunityId: t.opportunityId, at, operator: null, kind: "refused" });
      await ghl.notes.create(t.contactId, note);
      appendSavedNote(t.contactId, note, at);
    });
  }

  /* Seller Position (Brad, 2026-10-10): persists on its own, independent of
     the conversation outcome, in its own note ledger. Clearing the field is
     saved too, so a reload never brings back a removed number. An invalid
     entry is never saved. */
  function sellerPositionSignature(): string | null {
    if (sellerPositionParsed.kind === "value") return String(sellerPositionParsed.value);
    if (sellerPositionParsed.kind === "empty") return "cleared";
    return null;
  }

  function saveSellerPosition() {
    const t = writeTarget;
    if (!t || saveEnabled) return; // slice C: joins the Save plan
    const signature = sellerPositionSignature();
    if (signature === null) return;
    void autosave.request({ ...t, section: "seller-position" }, signature, async () => {
      const at = new Date().toISOString();
      const note = signature === "cleared"
        ? formatSellerPositionNote({ opportunityId: t.opportunityId, at, operator: null, kind: "cleared" })
        : formatSellerPositionNote({ opportunityId: t.opportunityId, at, operator: null, kind: "value", value: Number(signature) });
      await ghl.notes.create(t.contactId, note);
      appendSavedNote(t.contactId, note, at);
    });
  }

  /** Enter in a single-line field saves it; it never submits or clears anything. */
  function saveOnEnter(save: () => void) {
    return (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
      e.preventDefault();
      save();
    };
  }

  /* B8-13 / INV-68 -- Offer Ready's OWN human approval/override, DISTINCT
     from `handleOverrideAndContinue` above (that is negotiation's
     above-Max override; this is an evidence-quality decision -- see
     `offer-readiness.ts`'s header for why the two must never merge).
     APPROVED can only ever be attempted when `readiness.status` is
     already OFFER_READY -- mirrors `HumanAction`'s own rule that it never
     elevates a non-ready status; OVERRIDDEN requires a non-empty reason,
     enforced before any write is attempted. */
  async function handleReadinessDecision(kind: "approved" | "overridden") {
    /* B15-27b P4 -- bound to the contact (notes) and deal (deal state) this started under:
       a result that arrives after the page moved on never reaches the one shown. */
    const forContact = contactId;
    const forDeal = dealBarOppId;
    const contactShown = () => contactIdRef.current === forContact;
    const dealShown = () => contactShown() && dealIdRef.current === forDeal;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const decisionOperator = draftOperator();   // B15-27b r2: the reason is this operator's draft too
    const setReadinessDecisionReasonInput = onlyWhile(() => dealShown() && draftOperator() === decisionOperator, pageSetters.setReadinessDecisionReasonInput);
    const setReadinessDecisionError = onlyWhile(dealShown, pageSetters.setReadinessDecisionError);
    if (!(screen.state === "resolved" || screen.state === "unresolved") || !readiness) return;
    if (kind === "approved" && readiness.status !== "OFFER_READY") return;
    const reason = readinessDecisionReasonInput.trim();
    if (kind === "overridden" && reason === "") {
      setReadinessDecisionError("A reason is required to override.");
      return;
    }
    setReadinessDecisionError(null);
    setReadinessDecisionBusy(true);
    // B15-27b P2: this deal's reason draft, bound to the deal now (removed once recorded, kept if it fails).
    const readinessDraftId = readinessDraft.identityFor({ contactId: forContact, opportunityId: screen.opportunity.id });
    const sentReason = readinessDecisionReasonInput;
    readinessDraft.markSending(readinessDraftId, { reason: sentReason });
    const at = new Date().toISOString();
    // Jess Gate correction, 2026-09-08: every decision binds to
    // `liveReadinessEvidenceSnapshot` -- the SAME raw-facts object
    // `readinessDecisionCurrency` later compares against, taken at the
    // exact moment of this write.
    const note = formatReadinessHumanActionNote(
      kind === "approved"
        ? { opportunityId: screen.opportunity.id, at, operator: null, kind: "approved", reason: reason || null, snapshot: liveReadinessEvidenceSnapshot }
        : { opportunityId: screen.opportunity.id, at, operator: null, kind: "overridden", reason, snapshot: liveReadinessEvidenceSnapshot },
    );
    try {
      await ghl.notes.create(contactId, note);
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);
      readinessDraft.clearSent(readinessDraftId, { reason: sentReason });
      setReadinessDecisionReasonInput("");
    } catch (e: any) {
      setReadinessDecisionError(e?.message ?? "Couldn't record this decision -- it is not yet in effect. Try again.");
      if (!isUncertainFailure(e)) readinessDraft.markFailed(readinessDraftId, e?.message ?? "Couldn't record this decision.");
    } finally {
      setReadinessDecisionBusy(false);
    }
  }

  /* Jess Gate correction, 2026-09-08 -- Contract Ready checklist, made
     durable. Writes the FULL current item set (all five, with the toggled
     one flipped) as one new note on every toggle -- "latest wins" then
     always holds the complete, current state, never a delta someone has
     to replay. Scoped to the CURRENT agreed price and address (read back
     by `contractReadyChecklistRecord` above); this handler does not
     itself decide scope, it only records against whatever is current. */
  async function handleToggleContractReadyItem(key: ContractReadyItemKey, checked: boolean) {
    /* B15-27b P4 -- bound to the contact (notes) and deal (deal state) this started under:
       a result that arrives after the page moved on never reaches the one shown. */
    const forContact = contactId;
    const forDeal = dealBarOppId;
    const contactShown = () => contactIdRef.current === forContact;
    const dealShown = () => contactShown() && dealIdRef.current === forDeal;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const setContractChecklistError = onlyWhile(dealShown, pageSetters.setContractChecklistError);
    if (!(screen.state === "resolved" || screen.state === "unresolved") || latestOutcome?.kind !== "accept") return;
    if (latestOutcome.snapshot.currentOffer === null) return;
    setContractChecklistError(null);
    setContractChecklistBusy(key);
    const at = new Date().toISOString();
    const currentItems: ContractReadyItems = contractReadyChecklistRecord?.items ?? {
      legal_owners: false, closing_timeline: false, occupancy_possession: false, liens_title: false, delivery_signing: false,
    };
    const items: ContractReadyItems = { ...currentItems, [key]: checked };
    // Jess Gate correction, 2026-09-08 -- `agreementAt` is the accepted
    // outcome's OWN durable timestamp (`latestOutcome.at`,
    // `seller-call-outcome.ts`'s existing carrier identity), the primary
    // scope key. Price/address are still recorded too (defense in depth),
    // but a DIFFERENT agreement -- even at the identical price and
    // address -- never reads back this progress, because its `at` differs.
    const note = formatContractReadyChecklistNote({
      opportunityId: screen.opportunity.id, at, operator: null,
      agreementAt: latestOutcome.at,
      agreedPrice: latestOutcome.snapshot.currentOffer, propertyAddress: formatAddress(contact),
      items,
    });
    try {
      await ghl.notes.create(contactId, note);
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);
    } catch (e: any) {
      setContractChecklistError(e?.message ?? "Couldn't save this checklist item -- it is not yet in effect. Try again.");
    } finally {
      setContractChecklistBusy(null);
    }
  }

  /* B8-07 / INV-50, Jess Gate correction 2026-09-05, Jess Re-Gate
     correction 2026-09-05 (2nd round). Reads Board #7's EXISTING
     append-only ARV approval ledger note (arv-persist.ts's
     `formatArvApprovalNote`) back via the strict, fail-closed
     `arv-approval-note.ts` parser -- not a new carrier, a read of an
     already-approved, already-written record through the already-used
     `ghl.notes.list` capability. Scoped to THIS opportunity
     (`screen.opportunity.id`): a contact holding more than one deal's
     history must never have one deal's evidence attributed to another
     (PB-D55). Guarded on `screen.state` being resolved/unresolved so
     `screen.opportunity` exists; `notes` is never null here since
     `loading` already gates rendering on it.

     TWO separate reads, for two separate purposes:
       - `latestArvLedgerEntry`: the latest valid entry regardless of
         amount, used ONLY for truthful UI text (distinguishing "no
         ledger entry" from "an entry exists but doesn't match" below).
       - `matchedArvApproval`: the latest valid entry ONLY when its
         `Approved ARV` matches `screen.known.arv` exactly -- the ONLY
         one Offer Readiness is allowed to treat as usable evidence (Jess
         Re-Gate: a stale entry must never lend evidence to an amount it
         was not actually approved for). */
  const latestArvLedgerEntry = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestArvApprovalForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  const matchedArvApproval = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return matchingArvApprovalForOpportunity(notes, screen.opportunity.id, screen.known.arv);
  }, [notes, screen]);

  /* B8-13 / INV-68 -- the four new Offer Readiness determination carriers.
     Same "stateless-fresh read of current GHL state" pattern as
     `matchedArvApproval` above: read fresh from `notes` on every render,
     never mirrored into useState, so a durable record can never drift
     from what GHL actually holds. `propertyIdentityConfirmation` is
     additionally STALE-CHECKED against the CURRENT displayed address (the
     locked addendum's own rule) -- `formatAddress(contact)` is the exact
     same string the page header already renders, so "current" here means
     literally what the operator sees, not a second address computation. */
  const propertyIdentityConfirmation = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return currentPropertyIdentityConfirmationForOpportunity(notes, screen.opportunity.id, formatAddress(contact));
  }, [notes, screen, contact]);

  /* The latest Transaction assumptions record of either version, complete or
     partial -- what the section shows. Offer Readiness reads only
     `transactionAssumptionsRecord`: that latest record's items when it is
     complete, else null (a newer partial record never falls back to an older
     complete one). */
  const transactionAssumptionsLatest = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestTransactionAssumptionsForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);
  const transactionAssumptionsRecord = useMemo(() => completeTransactionAssumptions(transactionAssumptionsLatest), [transactionAssumptionsLatest]);

  const sellerPricePositionRecord = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestSellerPricePositionForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  const readinessHumanActionRecord = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestReadinessHumanActionForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  /* Jess Gate correction, 2026-09-08 -- the latest note of ANY kind
     (confirmed or withdrawn) for property identity, used ONLY as durable
     invalidation evidence below (`isReadinessDecisionCurrent`). Distinct
     from `propertyIdentityConfirmation` above, which is address-matched
     AND status-filtered for DISPLAY/readiness purposes; this one is
     neither -- its only job is "does a property-identity note exist after
     this decision's timestamp," regardless of what that note says. */
  const newestPropertyIdentityNote = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestPropertyIdentityNoteForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  /* Jess Gate correction, 2026-09-08 -- the raw facts and evidence states
     an Offer Readiness decision is bound to, for ALL SIX categories, built
     ONCE and shared by both the WRITE path (`handleReadinessDecision`
     snapshots exactly this) and the CHECK path (`readinessDecisionCurrency`
     compares the two field-backed categories against exactly this) -- so
     the two can never disagree about what "live" means. Mirrors the
     `known` object `readiness` below already builds, plus the two
     additional carrier reads (`matchedArvApproval`, `transactionAssumptionsRecord`,
     `sellerPricePositionRecord`) already available above. */
  const liveReadinessEvidenceSnapshot: ReadinessEvidenceSnapshot = useMemo(() => {
    const known = screen.state === "resolved" || screen.state === "unresolved" ? screen.known : null;
    return {
      propertyIdentity: {
        confirmed: propertyIdentityConfirmation !== null,
        address: propertyIdentityConfirmation?.address ?? null,
      },
      repairsCondition: {
        amount: known?.repairs ?? null,
        approved: pipeline.repairsSourceIsApprovalGated,
      },
      arv: {
        amount: known?.arv ?? null,
        evidenceState: matchedArvApproval?.evidenceState ?? null,
      },
      dealEconomics: board8 && board8.status === "calculated"
        ? {
            status: "calculated",
            maxSupportedOffer: board8.maxSupportedOffer,
            targetStatus: board8.target.status,
            targetValue: board8.target.status === "calculated" ? board8.target.targetAcquisitionPrice : null,
            inputs: buildDealEconomicsInputsSnapshot(pipeline.inputs),
          }
        : { status: "unavailable", maxSupportedOffer: null, targetStatus: null, targetValue: null, inputs: buildDealEconomicsInputsSnapshot(pipeline.inputs) },
      transactionAssumptions: transactionAssumptionsRecord
        ? {
            structure: transactionAssumptionsRecord.structure,
            closing: transactionAssumptionsRecord.closing,
            title: transactionAssumptionsRecord.title,
          }
        : null,
      sellerPricePosition: sellerPricePositionRecord
        ? (sellerPricePositionRecord.kind === "price"
            ? { kind: "price", price: sellerPricePositionRecord.price }
            : { kind: "refused" })
        : null,
    };
  }, [screen, pipeline.repairsSourceIsApprovalGated, pipeline.inputs, matchedArvApproval, board8, propertyIdentityConfirmation, transactionAssumptionsRecord, sellerPricePositionRecord]);

  /* Jess Gate correction, 2026-09-08 (second round) -- whether the latest
     recorded Offer Readiness decision has EVER been durably invalidated
     (see `formatReadinessDecisionInvalidationNote`'s own header). Checked
     BEFORE any live comparison, and unconditionally: once true, always
     true, regardless of what the live facts say on this particular load. */
  const readinessDecisionInvalidatedDurably = useMemo(() => {
    if (!readinessHumanActionRecord || !notes || !(screen.state === "resolved" || screen.state === "unresolved")) return false;
    return isReadinessDecisionInvalidated(notes, screen.opportunity.id, readinessHumanActionRecord.at);
  }, [readinessHumanActionRecord, notes, screen]);

  /* Jess Gate correction, 2026-09-08 -- whether the latest recorded Offer
     Readiness decision (if any) still applies. `isReadinessDecisionCurrent`
     (imported, never reimplemented) does the actual comparison; this memo
     only assembles the "live" side of it from what this page already
     reads. `null` when there is no decision on record at all (nothing to
     be current or stale). */
  const readinessDecisionCurrency = useMemo(() => {
    if (!readinessHumanActionRecord) return null;
    return isReadinessDecisionCurrent(readinessHumanActionRecord, {
      snapshot: liveReadinessEvidenceSnapshot,
      /* INV-141: while the approval is unknown, only its status is left out of the comparison. The amount, and every other fact, still counts. */
      ...(repairApprovalUnknown ? { snapshot: { ...liveReadinessEvidenceSnapshot,
        repairsCondition: { ...liveReadinessEvidenceSnapshot.repairsCondition, approved: readinessHumanActionRecord.snapshot.repairsCondition.approved } } } : {}),
      newestPropertyIdentityNoteAt: newestPropertyIdentityNote?.at ?? null,
      newestTransactionAssumptionsNoteAt: transactionAssumptionsLatest?.at ?? null,
      newestSellerPricePositionNoteAt: sellerPricePositionRecord?.at ?? null,
      newestArvApprovalNoteAt: latestArvLedgerEntry?.approvedAt ?? null,
      durablyInvalidated: readinessDecisionInvalidatedDurably,
    });
  }, [readinessHumanActionRecord, liveReadinessEvidenceSnapshot, repairApprovalUnknown, newestPropertyIdentityNote, transactionAssumptionsLatest, sellerPricePositionRecord, latestArvLedgerEntry, readinessDecisionInvalidatedDurably]);

  /* Jess Gate correction, 2026-09-08 -- the latest LEGACY v1 decision (no
     evidence snapshot at all), for DISPLAY ONLY. Never feeds
     `readinessHumanAction` below or `buildOfferReadinessInputs` -- see
     `parseLegacyReadinessHumanActionV1Note`'s own header. Shown whenever
     one exists, independent of whether a current v2/v3 decision is also
     present, so a genuine legacy record can never become silently
     invisible. */
  const legacyReadinessDecision = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestLegacyReadinessHumanActionV1ForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  /* `HumanAction.operator` (offer-readiness.ts, unchanged, locked) requires
     a `string` -- unlike this carrier's own honest `string | null` (this
     app has no authenticated-operator concept, per every sibling carrier's
     header). "UNAVAILABLE" is the SAME literal every carrier's own note
     serialization already uses for exactly this meaning (see `ledgerValue`
     in `seller-call-readiness-carriers.ts`) -- a truthful placeholder, not
     a fabricated name, bridging into a type this issue does not change.

     Jess Gate correction, 2026-09-08: a STALE decision (per
     `readinessDecisionCurrency` above) resolves to `{ kind: "none" }` for
     THIS live computation -- it stops elevating readiness -- while the
     record itself (`readinessHumanActionRecord`) remains completely
     unedited and is still rendered, marked stale, in the UI below. A
     fresh decision is the only thing that can produce a new, current one. */
  /* Jess Gate correction, 2026-09-08 (third round) -- SESSION-STICKY memory
     of "this decision has been observed live-stale at least once," keyed by
     the decision's own `at`. Closes a real gap found live in Test: without
     this, if the durable invalidation write below is still in flight or has
     failed at the moment the underlying fact REVERTS, `readinessDecisionCurrency`
     recomputes back to `current: true` on the very next render (nothing
     durable landed yet, and the live snapshot matches the record again) --
     silently un-observing a mismatch this page ITSELF already saw, and
     reactivating a decision the operator watched go stale moments earlier.
     Once set for a given `at`, this flag stays true for the rest of THIS
     session regardless of what the live comparison says afterward -- cleared
     only by an actual reload, which is symmetric with this file's own
     documented "a change-and-revert entirely within one unobserved window"
     limitation: nothing survives a reload unless a durable write actually
     landed. This is a session-only backstop for the WITHIN-SESSION gap; it
     does not (and cannot) promise permanence across a reload when the
     durable write never once succeeded before that reload -- that remains
     the accepted limitation, now stated precisely. */
  const [observedStaleForAt, setObservedStaleForAt] = useState<Record<string, true>>({});
  useEffect(() => {
    if (!readinessHumanActionRecord || !readinessDecisionCurrency) return;
    if (readinessDecisionCurrency.current === false) {
      setObservedStaleForAt((prev) => (prev[readinessHumanActionRecord.at] ? prev : { ...prev, [readinessHumanActionRecord.at]: true }));
    }
  }, [readinessHumanActionRecord, readinessDecisionCurrency]);

  const observedStaleThisSession = readinessHumanActionRecord !== null && !!observedStaleForAt[readinessHumanActionRecord.at];

  /* Pass 1 F33 (Brad, 2026-10-24) -- the decision panel's starting state.
     Decided ONCE per contact and deal, and only when everything the stale
     check reads belongs to the contact on screen: the route's contact is
     displayed, its load completed (`loadCompleteFor`), notes are loaded and
     the deal is resolved. Then: open for a current decision; closed for no
     decision or a stale one. After that only the operator's own toggles
     change it -- a save, a re-read or a decision going stale mid-call never
     does. Presentation only: the staleness rule, gating and writes above are
     untouched. */
  const decisionPanelKey = screen.state === "resolved" || screen.state === "unresolved" ? `${contactId}|${screen.opportunity.id}` : null;
  const decisionInputsReady = decisionPanelKey !== null && loadCompleteFor === contactId && contact?.id === contactId && notes !== null;
  const decisionIsStale = readinessHumanActionRecord !== null && (readinessDecisionCurrency?.current === false || observedStaleThisSession);
  const [, setDecisionPanelTick] = useState(0);
  if (decisionInputsReady && decisionPanelKey !== null && !decisionPanelOpenByDeal.has(decisionPanelKey)) {
    decisionPanelOpenByDeal.set(decisionPanelKey, readinessHumanActionRecord !== null && !decisionIsStale);
  }
  const decisionPanelOpen = decisionInputsReady && decisionPanelKey !== null && decisionPanelOpenByDeal.get(decisionPanelKey) === true;
  const readinessHumanAction: HumanAction = readinessHumanActionRecord === null
    || readinessDecisionCurrency?.current === false
    || observedStaleThisSession
    ? { kind: "none" }
    : readinessHumanActionRecord.kind === "approved"
      ? {
          kind: "approved", at: readinessHumanActionRecord.at,
          operator: readinessHumanActionRecord.operator ?? "UNAVAILABLE",
          reason: readinessHumanActionRecord.reason ?? undefined,
        }
      : {
          kind: "overridden", at: readinessHumanActionRecord.at,
          operator: readinessHumanActionRecord.operator ?? "UNAVAILABLE",
          reason: readinessHumanActionRecord.reason,
        };

  /* Jess Gate correction, 2026-09-08 (second round) -- "When IAOS observes
     a material mismatch, durably invalidate that specific readiness
     decision." A live comparison alone (`readinessDecisionCurrency`
     above) cannot guarantee PERMANENCE -- if the value moves away and
     back with no page load in between, nothing remembers it moved. The
     FIRST time this page observes `current === false` for a decision that
     has not yet been durably invalidated, it writes ONE invalidation note
     naming that decision's own timestamp. Once written, `notes` updates,
     `readinessDecisionInvalidatedDurably` becomes `true` on the next
     render, and this effect's own guard (`if (readinessDecisionInvalidatedDurably) return`)
     stops it from writing again -- self-terminating, no loop.

     GATING NEVER WAITS ON THIS WRITE. `readinessHumanAction` above is
     already `{ kind: "none" }` the instant `readinessDecisionCurrency.
     current` is `false`, regardless of whether this effect's write has
     started, is in flight, or has failed. "If saving invalidation fails,
     do not let the stale decision authorize readiness" is satisfied by
     construction -- the write below only affects PERMANENCE across a
     future reload, never THIS render's gate. A failure is surfaced
     (`invalidationWriteError`), never silently retried in a tight loop:
     the effect re-attempts only on the NEXT genuine change to its
     dependencies (e.g. the operator reloading), not automatically. */
  const [invalidationWriteError, setInvalidationWriteError] = useState<string | null>(null);
  /* Jess Gate correction, 2026-09-08 (third round, fault-injection follow-up)
     -- TWO layered defects found live under controlled fault injection, both
     now fixed:

     (1) The busy guard was originally `useState`, with itself listed as the
     effect's own dependency. Setting it re-rendered, the changed dependency
     made React run this effect's OWN cleanup against the closure that had
     JUST started the write, before that write's promise ever settled. Fixed
     by moving the guard to a ref (`invalidationWriteBusyRef`) -- writing to
     a ref does not re-render and is not a dependency, so setting it can no
     longer retrigger this same effect.

     (2) That alone was NOT sufficient. `readinessDecisionCurrency` (a
     genuine, external dependency -- it recomputes from `notes`, which the
     withdraw/confirm click handlers update independently) can legitimately
     change WHILE a write is still in flight. The effect then correctly
     re-runs and correctly does NOT start a second write (the ref guard
     blocks that) -- but the OLD per-invocation `cancelled` + cleanup
     pattern treated that mere re-run as "supersede the closure that's still
     waiting," setting `cancelled = true` on it before its `ghl.notes.
     create` promise ever resolved. Confirmed live: the write's own
     `.catch()` DID run (proving the fault injection and the fetch's
     rejection both worked correctly) but its `if (cancelled) return;` guard
     skipped `setInvalidationWriteError` every time, so a genuinely failed
     write NEVER surfaced its error banner. `cancelled`-via-cleanup is the
     wrong tool here: the ref already prevents any second write from ever
     starting for the same decision, so there is no "superseding attempt" to
     protect against -- the only real hazard left is calling setState after
     unmount, which a single mount-scoped ref (not a per-invocation
     variable) already covers below. */
  const invalidationWriteBusyRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!readinessHumanActionRecord || !readinessDecisionCurrency) return;
    if (readinessDecisionInvalidatedDurably) return;
    // Jess Gate correction, 2026-09-08 (third round) -- RETRY even after the
    // live facts revert, as long as this decision was observed stale at
    // SOME point this session and durability never landed. Previously this
    // guard was `if (readinessDecisionCurrency.current) return;` alone,
    // which stopped retrying the instant the fact reverted -- if the write
    // had failed while the mismatch was live, it was NEVER retried, and the
    // observation was lost the moment `notes`/`screen` triggered a reload.
    const mustPersistInvalidation = readinessDecisionCurrency.current === false
      || !!observedStaleForAt[readinessHumanActionRecord.at];
    if (!mustPersistInvalidation) return;
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    if (invalidationWriteBusyRef.current === readinessHumanActionRecord.at) return;

    invalidationWriteBusyRef.current = readinessHumanActionRecord.at;
    const at = new Date().toISOString();
    // The live facts may have already reverted by the time this attempt (or
    // a retry of it) runs -- `staleBecause` would then be empty even though
    // a real mismatch WAS observed earlier this session. Fall back to a
    // reason naming that origin rather than writing a note with an empty
    // reasons array (which `parseReadinessDecisionInvalidationNote` itself
    // refuses -- see "invalidation: empty reasons array refused").
    const reasons = readinessDecisionCurrency.current === false
      ? readinessDecisionCurrency.staleBecause
      : ["previously observed as a live mismatch earlier this session; the durable invalidation record for that observation had not yet been saved when the underlying value reverted"];
    const note = formatReadinessDecisionInvalidationNote({
      opportunityId: screen.opportunity.id, at, operator: null,
      decisionAt: readinessHumanActionRecord.at, reasons,
    });
    /* B15-27b P4 -- this page stays mounted across contacts: the retry's result
       is bound to the contact it was written for, not only to the mount. */
    const forContact = contactId;
    const forDeal = screen.opportunity.id;   // B15-27b r2: its error belongs to this deal
    const contactShown = () => contactIdRef.current === forContact;
    const setNotes = onlyWhile(contactShown, pageSetters.setNotes);
    const setInvalidationWriteError = onlyWhile(() => contactShown() && dealIdRef.current === forDeal, pageSetters.setInvalidationWriteError);
    ghl.notes.create(contactId, note)
      .then(() => {
        if (!mountedRef.current) return;
        setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: note, dateAdded: at }]);
        setInvalidationWriteError(null);
      })
      .catch((e: any) => {
        /* INV-141: only a FAILED save releases the guard (so it can retry). After a successful one the saved note takes over;
           releasing it here would allow a second note before that note is on the page. */
        if (invalidationWriteBusyRef.current === readinessHumanActionRecord.at) invalidationWriteBusyRef.current = null;
        if (!mountedRef.current) return;
        setInvalidationWriteError(
          e?.message ?? "Couldn't durably record this staleness. It is still treated as not-authorizing right now, and will keep retrying while this session stays open -- but if you reload before it succeeds, a future load could miss it. Reload to retry immediately.",
        );
      });
  }, [readinessHumanActionRecord, readinessDecisionCurrency, readinessDecisionInvalidatedDurably, observedStaleForAt, screen, contactId]);

  /* B8-04, consumed, via buildOfferReadinessInputs (B8-07 / INV-50,
     extended B8-13 / INV-68) -- that module's own header states exactly
     which categories now reflect real evidence: repairsCondition, gated on
     `repairsSourceIsApprovalGated` proving the value passed IAOS's
     approval gate rather than merely being present; arv, from
     `matchedArvApproval` above -- amount-matched, never a stale entry; and
     now propertyIdentity/transactionAssumptions/sellerPricePosition, each
     from its own durable carrier above. `humanAction` is the durable
     carrier's latest entry, or `{ kind: "none" }` when none is on record. */
  const readiness: ReadinessResult | null = useMemo(() => {
    if (!board8) return null;
    const known = {
      arv: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.arv : null,
      repairs: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.repairs : null,
      askingPrice: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.askingPrice : null,
    };
    return computeOfferReadiness(buildOfferReadinessInputs({
      known,
      dealEconomics: board8,
      repairsApprovalProven: pipeline.repairsSourceIsApprovalGated,
      arvEvidenceState: matchedArvApproval?.evidenceState ?? null,
      propertyIdentityConfirmed: propertyIdentityConfirmation !== null,
      transactionAssumptionsRecorded: transactionAssumptionsRecord !== null,
      sellerPricePositionRecorded: sellerPricePositionRecord !== null,
      humanAction: repairApprovalUnknown ? { kind: "none" } : readinessHumanAction,   // INV-141: unknown repairs never authorize
    }));
  }, [
    board8, screen, pipeline.repairsSourceIsApprovalGated, matchedArvApproval,
    propertyIdentityConfirmation, transactionAssumptionsRecord, sellerPricePositionRecord, readinessHumanAction, repairApprovalUnknown,
  ]);

  /* PR #126: the deal on screen, for the Current Offer label. */
  const dealBarOppId = screen.state === "resolved" || screen.state === "unresolved" ? screen.opportunity.id : null;
  /* INV-131 (Captain GO 2026-12-03): a NEW offer also needs verified saved sales matching this deal's ARV approval. Kept
     apart from `readiness` and its evidence snapshot, so a failed read never invalidates a recorded decision. */
  const offerSales = useOfferSales({ opportunityId: dealBarOppId, notes, approval: matchedArvApproval, tick: rereadTick });
  const newOfferReadiness = useMemo(() => readinessForNewOffer(readiness, offerSales.reason), [readiness, offerSales.reason]);
  /* The guided next step stays the offer review (the reason and recovery are there); it just never says "Offer Ready" meanwhile. */
  const guidedReadiness = useMemo(() => (readiness && offerSales.reason !== null ? { ...readiness, effectiveStatus: "NOT_READY" as const } : readiness), [readiness, offerSales.reason]);
  /* B15-27b -- the deal shown now (late results check it), and the shown
     deal's own timestamp recovery: null for every other deal. */
  const dealIdRef = useRef(dealBarOppId);
  dealIdRef.current = dealBarOppId;
  /* INV-149: the saved comparable sales, open over the call for ONE deal. Another deal on screen closes them. */
  const [salesOpen, setSalesOpen] = useState<{ deal: string; from: HTMLElement } | null>(null);
  useEffect(() => { setSalesOpen(null); }, [dealBarOppId]);
  const seeSales = (testid: string) => (dealBarOppId === null ? null
    : <SeeSalesButton testid={testid} onOpen={(from) => setSalesOpen({ deal: dealBarOppId, from })} />);
  const timestampRecovery = dealBarOppId !== null ? recoveryByDeal[dealKeyOf(contactId, dealBarOppId)] ?? null : null;
  /* B15-27b P4 -- the page's own setters, for the handlers' contact/deal-bound copies. */
  const pageSetters = {
    setNotes, setNegotiationOverride, setWarningDismissed, setOverrideActionError, setPropertyIdentityError,
    setReadinessDecisionReasonInput, setReadinessDecisionError, setContractChecklistError, setInvalidationWriteError,
    setOutcomeActionError, setShowOutcomeForm, setFollowUpAtInput, setPassReasonInput, setRepairsConfirmError,
  };

  /* PR #126 stacked server PR: on every load and deal change, ask the durable
     barrier whether this deal is blocked for every session (another browser,
     an earlier reload). A failed read blocks. Only "Check again" clears. */
  useEffect(() => {
    if (!dealBarOppId) return;
    const opp = dealBarOppId;
    void readReservationStatus(opp).then((v) => { if (v.state !== "clear") offerSaves.markUnresolved(opp, v.message); });
  }, [dealBarOppId, offerSaves]);
  const [checkingOffer, setCheckingOffer] = useState(false);
  async function handleCheckOfferAgain() {
    if (!dealBarOppId) return;
    const opp = dealBarOppId;
    setCheckingOffer(true);
    try {
      const v = await reconcileReservation(opp);
      if (v.state === "clear") {
        offerSaves.clearUnresolved(opp);
      }
      else offerSaves.markUnresolved(opp, v.message);
    } catch (e) {
      offerSaves.markUnresolved(opp, e instanceof AppWriteSignInRequired
        ? "Sign in for application writes, then use Check again. Nothing will be sent until then."
        : "The check could not be completed; nothing was changed. Nothing will be sent until it is checked — use Check again.");
    } finally { setCheckingOffer(false); }
  }

  /* B8-10 / INV-53 — the most recent bounded call outcome for THIS
     opportunity, read back through seller-call-outcome.ts's strict
     parser from the SAME notes already fetched for the ARV ledger above.
     Scoped to `screen.opportunity.id` for the same PB-D55 reason
     `latestArvLedgerEntry` is. */
  const latestOutcome = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestOutcomeNoteForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  /* B15-30 / INV-140 (resume): this deal's latest SAVED conversation note, read back from the SAME notes (the existing
     strict parser; opportunity-scoped, so another deal's call notes never show here). */
  const savedCall = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    /* Captain walkthrough 2026-12-02: ALL of this deal's saved calls, newest non-blank answer per field, so a later call
       never blanks out what an earlier one recorded. */
    return mergeSavedCalls(latestSellerConversationsForOpportunity(notes, screen.opportunity.id).values());
  }, [notes, screen]);

  /* Captain 2026-11-25 -- ONE "Seller price" for the Price question, the deal header and the negotiation view: the
     latest entry across the existing Seller price position notes, Seller Position ledger notes and the latest outcome
     snapshot (lib/seller-price.ts, which records the trace). Offer Readiness still reads only the Seller price position
     note (unchanged). Brad's Current Offer is a separate record. */
  const sellerPriceHist = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return [];
    return sellerPriceHistory(notes, screen.opportunity.id, latestOutcome ? { at: latestOutcome.at, sellerPosition: latestOutcome.snapshot.sellerPosition } : null);
  }, [notes, screen, latestOutcome]);
  const sellerPriceLatest = useMemo(() => latestSellerPriceEntry(sellerPriceHist), [sellerPriceHist]);
  const sellerPriceNow: number | null = useMemo(() => currentSellerPrice(sellerPriceHist), [sellerPriceHist]);

  const dealBarCells = useMemo(
    () => buildDealBarCells({
      arv: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.arv : null,
      repairs: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.repairs : null,
      /* Captain walkthrough 2026-11-30: the header shows the CONFIRMED Seller price (the latest saved entry), never the
         figure typed in a counter box -- a refused or unsaved counter leaves it at the last successful amount. */
      sellerPosition: sellerPriceNow,
      currentOffer,
      /* PR #126 re-review: recorded only when the typed amount IS the
         verified one and nothing for this deal is pending or failed. */
      currentOfferStatus: offerSaves.statusFor(dealBarOppId, currentOffer),
      board8,
      expectedSpread,
      /* B15-22 / INV-131: the approval state this page already holds -- the
         same reads the Repairs and ARV & Comps provenance cards use. */
      arvApproval: matchedArvApproval ? "approved" : latestArvLedgerEntry ? "ledger_mismatch" : "unverified",
      repairsApproval: pipeline.repairsSourceIsApprovalGated ? "approved" : "unverified",
    }),
    [screen, sellerPriceNow, currentOffer, offerSaves, offerSaveVersion, dealBarOppId, board8, expectedSpread, matchedArvApproval, latestArvLedgerEntry, pipeline.repairsSourceIsApprovalGated],
  );

  const hasKnownFacts = (screen.state === "resolved" || screen.state === "unresolved")
    && (screen.known.arv !== null || screen.known.repairs !== null || screen.known.askingPrice !== null);

  /* B8-06, consumed. computeNextBestQuestion reads the SAME readiness
     result rendered above (ReadinessBadge), the SAME board8 object the
     deal bar reads Target/Max from, and the same known facts rendered in
     the Known Facts panel -- one set of computations, shared, so the
     question can never name a category the badge itself calls SUPPORTED,
     ask for a number the Known Facts panel already shows, or diagnose a
     deal-economics cause the deal bar's own figures contradict. `board8`
     is guaranteed non-null here: `readiness` above is only ever set from
     a non-null `board8` (see the readiness useMemo). */
  const nextBestQuestion: NextBestQuestion | null = useMemo(() => {
    if (!newOfferReadiness || !board8) return null;
    const known = {
      arv: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.arv : null,
      repairs: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.repairs : null,
      askingPrice: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.askingPrice : null,
    };
    return computeNextBestQuestion(newOfferReadiness, known, board8);
  }, [newOfferReadiness, board8, screen]);

  /* B8-12 / INV-55 — "Other Useful Questions": everything else still open,
     same priority order, same inputs as nextBestQuestion above (never a
     second readiness/economics read) — just the rest of the same queue. */
  const otherUsefulQuestions = useMemo(() => {
    if (!newOfferReadiness || !board8) return [];
    const known = {
      arv: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.arv : null,
      repairs: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.repairs : null,
      askingPrice: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.askingPrice : null,
    };
    return computeQuestionQueue(newOfferReadiness, known, board8).slice(1);
  }, [newOfferReadiness, board8, screen]);

  /* Board 15 / Pass 1 F34 (INV-103) — ARV and deal-economics items (incl.
     assignment mode) are Brad's underwriting work, not questions for the
     seller. Same engine, same inputs; shown apart from the seller card. */
  const operatorChecklist = useMemo(() => {
    if (!newOfferReadiness || !board8) return [];
    const known = {
      arv: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.arv : null,
      repairs: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.repairs : null,
      askingPrice: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.askingPrice : null,
    };
    return computeOperatorChecklist(newOfferReadiness, known, board8);
  }, [newOfferReadiness, board8, screen]);

  const [fullScriptOpen, setFullScriptOpen] = useState(false);
  // B15-06: the read-only Notes history panel, beside the workspace with the script. Starts closed.
  const [notesOpen, setNotesOpen] = useState(false);
  const notesHistoryFromDrawer = useRef(false);
  /* Captain 2026-11-30: Call Notes beside the work (wide) or a drawer the Notes button opens (narrow), as the conversation reports. */
  const [callNotesBeside, setCallNotesBeside] = useState(true);
  const [callNotesOpen, setCallNotesOpen] = useState(false);
  /* INV-151: while the callback brief is open, its Continue conversation is the one prominent next action. On any resumed
     call the "last discussed" line is inside the brief's Previous conversation, so the opening screen says each fact once. */
  const [briefState, setBriefState] = useState<BriefState>("none");
  /* Where Deal tools sits: the conversation's slot below the work (null until it renders). */
  const [dealToolsSlot, setDealToolsSlot] = useState<HTMLDivElement | null>(null);
  const onNotesLayout = useCallback((beside: boolean) => { setCallNotesBeside(beside); if (beside) setCallNotesOpen(false); }, []);
  /* One click from the sticky header to the EXISTING Deal tools section: opened if collapsed, its top brought to just below
     the sticky bar. Navigation only -- nothing is saved; Previous returns to where the operator was. */
  function goToDealTools() {
    const details = document.querySelector<HTMLDetailsElement>('[data-testid="seller-call-deal-tools"]');
    if (!details) return;
    conversationNav.current?.pushScroll("deal-tools");
    details.open = true;
    requestAnimationFrame(() => {
      details.scrollIntoView({ block: "start" });
      let n: HTMLElement | null = details.parentElement;
      while (n && !((getComputedStyle(n).overflowY === "auto" || getComputedStyle(n).overflowY === "scroll") && n.scrollHeight > n.clientHeight)) n = n.parentElement;
      const scroller = n ?? (document.scrollingElement as HTMLElement | null);
      // Measured, not assumed: bring the section's top to 8 px below the sticky bar's bottom edge.
      const barBottom = stickyBarEl ? stickyBarEl.getBoundingClientRect().bottom : 0;
      if (scroller) scroller.scrollTop += details.getBoundingClientRect().top - barBottom - 8;
      details.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
    });
  }
  const notesToggleRef = useRef<HTMLButtonElement | null>(null);
  function openCallNotes() {
    setCallNotesOpen(true);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="sc-notes-history"]')?.focus());
  }
  function openDrawerHistory() {
    notesHistoryFromDrawer.current = true;
    setCallNotesOpen(false);
    setNotesOpen(true);
  }
  function closeNotesHistory() {
    const fromDrawer = notesHistoryFromDrawer.current;
    notesHistoryFromDrawer.current = false;
    setNotesOpen(false);
    if (fromDrawer) setCallNotesOpen(true);
    requestAnimationFrame(() => {
      const opener = fromDrawer ? document.querySelector<HTMLElement>('[data-testid="sc-notes-history"]') : null;
      (opener ?? notesToggleRef.current)?.focus();
    });
  }
  /* Captain walkthrough 2026-11-30: the ONE place the initial Seller price is entered is the conversation's Price
     expectations question (Call Notes edits the same draft). Other places show the confirmed figure and lead there. */
  function goToPriceQuestion() {
    conversationNav.current?.pushScroll();
    document.querySelector<HTMLElement>('[data-testid="sc-nav-price"]')?.click();
    requestAnimationFrame(() => focusPriceField());
  }
  const notesReady = loadCompleteFor === contactId && contact?.id === contactId && notes !== null;


  /* B15-03 / INV-103 (Rev 6 slices 1-2) -- what the guided conversation shows
     as already on record. READ-ONLY: every value is one this page has already
     read and parsed above (contact detail, the deal's ledgers, the resolved
     known facts); nothing new is fetched and nothing is written. */
  const conversationOnRecord = useMemo(() => {
    if (!contact || contact.id !== contactId || !(screen.state === "resolved" || screen.state === "unresolved")) return {};
    const rawOcc = contact.customFields.find((f) => f.id === OCCUPANCY_STATUS_ID)?.value;
    const occRaw = Array.isArray(rawOcc) ? rawOcc[0] : rawOcc;
    const occupancy: OnRecordInput["occupancy"] = occRaw == null || occRaw === ""
      ? { kind: "empty" }
      : (OCCUPANCY_OPTIONS as readonly string[]).includes(String(occRaw))
        ? { kind: "value", value: String(occRaw) }
        : { kind: "unrecognised", raw: String(occRaw) };
    const address = formatAddress(contact);
    return onRecordFor({
      address: address === "—" ? null : address,
      identityConfirmedAt: propertyIdentityConfirmation?.at ?? null,
      occupancy,
      transaction: transactionAssumptionsLatest,
      sellerPrice: sellerPriceLatest === null || sellerPriceLatest.kind === "cleared" ? null
        : sellerPriceLatest.kind === "price" ? { at: sellerPriceLatest.at, kind: "price", price: sellerPriceLatest.price, source: sellerPriceLatest.source }
        : { at: sellerPriceLatest.at, kind: "refused", source: sellerPriceLatest.source },
      sellerPriceEarlier: earlierSellerPrices(sellerPriceHist),
      askingPrice: screen.known.askingPrice,
      repairs: screen.known.repairs === null ? null : {
        amount: screen.known.repairs,
        provenance: pipeline.repairsSourceIsApprovalGated ? "Approved repairs" : "On file, not verified as operator-approved",
      },
      outcome: latestOutcome ? { kind: latestOutcome.kind, at: latestOutcome.at, followUpAt: latestOutcome.followUpAt } : null,
      savedCall,
    });
  }, [contact, contactId, screen, propertyIdentityConfirmation, transactionAssumptionsLatest, sellerPriceLatest, sellerPriceHist, pipeline.repairsSourceIsApprovalGated, latestOutcome, savedCall]);

  /* Board 14-13 autosave: the record a save may reach right now. Only when the
     page shows THIS route's contact, with its own data loaded, and the
     selected opportunity belongs to it -- never while a newly selected
     seller's data is still loading (the previous seller's data is still on
     screen then). */
  const writeTarget: { contactId: string; opportunityId: string } | null = useMemo(() => {
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return null;
    if (!contact || contact.id !== contactId || loadedFor.current !== contactId) return null;
    const opportunityId = screen.opportunity.id;
    if (!opps || !opps.some((o) => o.id === opportunityId && o.contactId === contactId)) return null;
    return { contactId, opportunityId };
  }, [screen, contact, contactId, opps]);
  const sectionTarget = (section: string): AutosaveTarget | null => (writeTarget ? { ...writeTarget, section } : null);
  /* B15-27b P2 -- per-deal drafts (lib/contact-drafts), kept in this browser
     per deal and operator. They follow `writeTarget`, the deal whose own data
     is loaded (null while it loads), and are loaded before paint: while B
     loads nothing is shown, then B's own drafts. Drafts are never sent: only
     Confirm / Override / Approve send anything, as before. */
  const outcomeDraft = useRecordDraft({
    scope: "outcome", env: CONFIG.locationId, record: writeTarget,
    values: { form: showOutcomeForm ?? "", passReason: passReasonInput, followUpAt: followUpAtInput },
    apply: (v) => {
      const form = v && (v.form === "accept" || v.form === "follow_up" || v.form === "pass") ? v.form : null;
      setShowOutcomeForm(v && (v.passReason !== "" || v.followUpAt !== "") ? form : null);
      setPassReasonInput(v ? v.passReason : "");
      setFollowUpAtInput(v ? v.followUpAt : "");
      setOutcomeActionError(null);
    },
  });
  const readinessDraft = useRecordDraft({
    scope: "readiness", env: CONFIG.locationId, record: writeTarget,
    values: { reason: readinessDecisionReasonInput },
    apply: (v) => setReadinessDecisionReasonInput(v ? v.reason : ""),
  });
  /* Board 14-13: while a newly selected seller (or deal) loads, the previous
     seller's data is still on screen and there is no record an edit could
     safely reach. The autosaved fields and Current Offer are locked then,
     with a notice, so nothing can be typed against the wrong record or lost;
     they unlock as soon as the selected seller's own data is shown. Current
     Offer keeps its own deliberate save (Jess, 2026-10-10). */
  const sellerLoading = (screen.state === "resolved" || screen.state === "unresolved") && writeTarget === null;

  /* B15-30 / INV-140 -- the selected deal's next unfinished step, derived fresh from the records already read (no new
     read, nothing written). The deal's own Opportunity says whether a repair total and an Assignment Mode are recorded
     (the same raw fields the resolver above reads). Until THIS route's deal is loaded (writeTarget) the step is
     "checking"; a failed read is "unreadable" -- never a skipped step. */
  const selectedDealFields = useMemo((): { ok: true; repairs: boolean; assignmentMode: boolean } | { ok: false } | null => {
    if (!opps || !selected) return null;
    const opp = opps.find((o) => o.id === selected.id);
    if (!opp) return null;
    try {
      const v = parseOpportunityValues(opp.customFields, OPP_IDS);
      return { ok: true, repairs: v.repairs.kind === "value", assignmentMode: v.assignmentMode.kind === "value" };
    } catch { return { ok: false }; }
  }, [opps, selected]);
  const stepState: DealStepState = useMemo(() => ({
    records: fetchError !== null || (selectedDealFields !== null && !selectedDealFields.ok) ? "unreadable"
      : writeTarget === null || sellerLoading || selectedDealFields === null ? "loading" : "ready",
    readiness: writeTarget !== null && !sellerLoading ? guidedReadiness : null,
    economics: writeTarget !== null && !sellerLoading ? board8 : null,
    /* Captain D5 (2026-11-20): the repairs step follows the ONE shared repairs approval rule (pipeline.repairApproval):
       blank -> enter repairs; recorded without a matching approval -> confirm the displayed amount; approved -> advance. */
    dealRepairs: writeTarget !== null && !sellerLoading && pipeline.repairApproval ? pipeline.repairApproval.kind : null,
    dealRepairsAmountText: pipeline.repairApproval && pipeline.repairApproval.kind !== "blank" && pipeline.repairApproval.amount !== null ? exactMoney(pipeline.repairApproval.amount) : null,   // the exact amount, as Confirm shows it
    dealAssignmentModeRecorded: selectedDealFields && selectedDealFields.ok ? selectedDealFields.assignmentMode : null,
    /* B15-30 navigation (Captain 2026-11-20, IAOS Test Probe): once THIS deal's latest outcome is an accepted agreement,
       the guided step is the contract work -- the same accepted outcome and the same agreement-scoped checklist the
       Contract Ready banner reads (currentContractReadyChecklistForOpportunity), from the notes already read. */
    agreement: (() => {
      if (!notes || !(screen.state === "resolved" || screen.state === "unresolved") || latestOutcome?.kind !== "accept" || latestOutcome.snapshot.currentOffer === null) return { kind: "none" as const };
      const price = latestOutcome.snapshot.currentOffer;
      const record = currentContractReadyChecklistForOpportunity(notes, screen.opportunity.id, latestOutcome.at, price, formatAddress(contact));
      const checklistDone = record ? CONTRACT_READY_ITEM_KEYS.filter((k) => record.items[k]).length : 0;
      const cents = Math.round(price * 100) % 100 !== 0;
      return { kind: "accepted" as const, checklistDone, checklistTotal: CONTRACT_READY_ITEM_KEYS.length,
        priceText: price.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 }) };
    })(),
  }), [fetchError, selectedDealFields, writeTarget, sellerLoading, guidedReadiness, board8, pipeline.repairApproval, notes, screen, latestOutcome, contact]);
  const nextStep: NextDealStep = useMemo(() => nextDealStep(stepState), [stepState]);

  /* Previous / Next (Captain 2026-11-20, from Brad's Test walkthrough). The review position belongs to ONE deal and is
     honoured only for a guided field step BEFORE the next unfinished one; every step is still derived from the records.
     Moving never writes: it focuses a field in place (page state), or opens the Underwriting deep link with
     `?deal=&focus=&step=` so Underwriting's return link (and a reload of it) resumes the same position. A step already
     done is revisited with review focus (a field, never a button); pressing a guided control never blur-saves a draft
     (lib/lifecycle-blur.ts). */
  const guidedDealId = writeTarget !== null && !sellerLoading && selected && writeTarget.opportunityId === selected.id ? selected.id : null;
  /* In-place moves keep the review position in page state, never the URL: a URL change is a router navigation, which
     the conversation's leave guard would hold behind an "unsaved work" prompt while a draft exists. The URL's
     `?deal=&step=` (from Underwriting's return link, or a reload of it) only seeds it, for that deal. */
  const [reviewPosition, setReviewPosition] = useState<{ deal: string; step: string } | null>(() => {
    const st = searchParams.get("step"); return dealParam && st ? { deal: dealParam, step: st } : null;
  });
  const reviewId = guidedDealId !== null && reviewPosition !== null && reviewPosition.deal === guidedDealId ? reviewCursor(nextStep, reviewPosition.step) : null;
  function goToGuidedStep(id: DealStepId | null) {   // null: the next unfinished (live) step
    if (guidedDealId === null || nextStep.kind !== "step") return;
    const target = id === null ? nextStep.step : dealStepAt(stepState, id);
    if (!target) return;
    const review = id !== null;
    if (target.destination.kind === "underwriting") {
      navigate(`/contacts/${encodeURIComponent(contactId)}/underwriting?deal=${encodeURIComponent(guidedDealId)}&focus=${encodeURIComponent(target.id)}${review ? `&step=${encodeURIComponent(target.id)}` : ""}`);
      return;
    }
    /* Part 4: a contract step opens the Contract Workspace for THIS deal (never a picker). */
    if (target.destination.kind === "contract") { navigate(contractWorkspaceHref(contactId, guidedDealId)); return; }
    setReviewPosition(review ? { deal: guidedDealId, step: target.id } : null);
    if (target.destination.kind === "seller_call") {
      const where = target.destination.target;
      if (target.id === "seller_price") { document.querySelector<HTMLElement>('[data-testid="sc-nav-price"]')?.click(); requestAnimationFrame(() => { focusPriceField(); }); return; }
      requestAnimationFrame(() => { focusTestId(where, undefined, { review }); });
    }
  }
  const navFrom: DealStepId | null = reviewId ?? (nextStep.kind === "step" ? nextStep.step.id : null);
  const navForward: DealStepId | null = reviewId && nextStep.kind === "step" ? nextGuidedStep(reviewId, nextStep.step.id) : null;
  /* Captain 2026-11-25: the header's Previous returns to the screen the operator came from -- the conversation's shared
     back history (the same one the card buttons use) -- not the guided step order. The suggested next action stays. */
  const conversationNav = useRef<ConversationNav | null>(null);
  const [conversationCanBack, setConversationCanBack] = useState(false);
  const onConversationNav = useCallback((n: ConversationNav | null) => { conversationNav.current = n; setConversationCanBack(!!n && n.canBack); }, []);
  const guidedNav: GuidedNav | null = guidedDealId !== null && nextStep.kind === "step" && navFrom !== null ? {
    reviewing: reviewId ? { id: reviewId, title: STEP_TITLE[reviewId] } : null,
    previous: previousGuidedStep(navFrom),
    canPrevious: conversationCanBack,
    onJump: () => { conversationNav.current?.pushScroll("suggested"); },
    onPrevious: () => { conversationNav.current?.back(); },
    forwardLabel: reviewId ? (navForward ? dealStepAt(stepState, navForward)?.label ?? null : nextStep.step.label) : null,
    onForward: () => goToGuidedStep(navForward),
  } : null;

  /* Seller Position's durable value: the newer of its own ledger entry and the
     latest outcome record's snapshot (outcomes recorded before the ledger
     existed). `null` means none, or cleared. */
  const sellerPositionLedger = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestSellerPositionForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);
  /* Captain 2026-11-25: the negotiation view's Seller price is the ONE Seller price above -- the latest entry across
     its own ledger, the outcome snapshot (as before) AND a price confirmed in the conversation. */
  const durableSellerPosition: number | null = sellerPriceNow;
  /* What the resume decision restores the Seller price from: its durable value above. (Current Offer is restored from
     the Opportunity field, never from here.) */
  const resumeSnapshot = useMemo(
    () => (latestOutcome || sellerPositionLedger || sellerPriceLatest
      ? { sellerPosition: durableSellerPosition, currentOffer: latestOutcome ? latestOutcome.snapshot.currentOffer : null }
      : null),
    [latestOutcome, sellerPositionLedger, sellerPriceLatest, durableSellerPosition],
  );

  /* Jess Gate clarification, INV-70 / B9-07A Phase 2 correction round 3
     follow-up. Hydration reads ONLY `opportunity.current_offer`, never
     `latestOutcome` (approved, unchanged by this memo). But an Accept
     outcome existing while that field is empty or disagrees with the
     Note's frozen accepted price is a standing data-integrity problem the
     operator must be told about, not left to infer from an unexplained
     blank -- see `current-offer-carrier.ts`'s `checkCurrentOfferIntegrity`
     header. Recomputed every render `currentOfferFromOpportunity` or
     `latestOutcome` changes, so it stays current for as long as the
     disagreement persists -- not just on the one hydration pass. */
  /* B15-05 / INV-104: the deal list is older than a save confirmed since it was read, so that save's amount is the deal's
     value here. A later read of the list always wins: a genuinely empty or different GHL value is still reported. */
  const savedSinceRead = selected ? offerSavedSinceRead[selected.id] : undefined;
  const currentOfferOnDeal: number | null = savedSinceRead && savedSinceRead.list === opps ? savedSinceRead.amount : currentOfferFromOpportunity;
  const currentOfferIntegrity = useMemo(() => {
    return checkCurrentOfferIntegrity({
      agreementReached: latestOutcome?.kind === "accept",
      acceptedValue: latestOutcome?.kind === "accept" ? latestOutcome.snapshot.currentOffer : null,
      opportunityValue: currentOfferOnDeal,
    });
  }, [latestOutcome, currentOfferOnDeal]);

  /* Jess Gate correction, 2026-09-08 -- Contract Ready checklist progress,
     made durable. Scoped to `latestOutcome.at` -- the accepted outcome's
     OWN durable timestamp, an identity that ALREADY exists
     (`seller-call-outcome.ts`'s carrier), used here as the PRIMARY scope
     key rather than inventing a new one -- plus agreed price and property
     address as defense in depth (`currentContractReadyChecklistForOpportunity`'s
     own rule). A DIFFERENT agreement, even at the identical price and
     address, has a different `at` and never reads back this progress; the
     SAME agreement (same `at`) does, across any number of reloads. `null`
     whenever there is no accepted outcome at all. */
  const contractReadyChecklistRecord = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    if (latestOutcome?.kind !== "accept") return null;
    // An Accept is only ever recorded with a real Current Offer (B8-10's
    // own Accept-button gate); null here would mean a corrupt/foreign
    // record, not a real state to scope a checklist to.
    if (latestOutcome.snapshot.currentOffer === null) return null;
    return currentContractReadyChecklistForOpportunity(
      notes, screen.opportunity.id, latestOutcome.at, latestOutcome.snapshot.currentOffer, formatAddress(contact),
    );
  }, [notes, screen, latestOutcome, contact]);

  /* B8-11 / INV-54 -- the most recent durable above-Max override grant for
     THIS opportunity, read back through seller-call-negotiation-override-
     note.ts's strict parser from the SAME notes already fetched above.
     Scoped to `screen.opportunity.id` for the same PB-D55 reason
     `latestOutcome`/`latestArvLedgerEntry` are. Independent of
     `latestOutcome`: an override can exist with no outcome ever recorded
     (still negotiating) and an outcome can exist with no override ever
     granted (never went above Max) -- neither implies the other. */
  const latestNegotiationOverrideNote = useMemo(() => {
    if (!notes || !(screen.state === "resolved" || screen.state === "unresolved")) return null;
    return latestNegotiationOverrideNoteForOpportunity(notes, screen.opportunity.id);
  }, [notes, screen]);

  /* Jess Re-Gate correction, 2026-09-06 -- RESUME MUST BE SCOPED TO THE
     OPPORTUNITY, NOT THE CONTACT. The prior `contactId`-keyed guard had
     two defects Jess Re-Gate found: (1) it could be marked "done" while
     this contact's `screen.state` was still `awaiting_selection` (no
     opportunity chosen yet on a multi-opportunity contact) -- once
     marked, hydration was PERMANENTLY skipped for whatever opportunity
     the operator picked afterward; (2) it never cleared Seller
     Position/Current Offer on a genuine deal switch, so Deal A's
     negotiation values could remain visible on Deal B. `currentDealId`
     below is `screen.opportunity.id` when resolved, `null` while no
     opportunity is selected yet -- the EXACT SAME identity `latestOutcome`
     itself is already scoped to just above (PB-D55), so "the deal
     showing on screen" and "the deal this hydration restores" can never
     drift apart. `resolveResumeHydration` (imported, never reimplemented
     here) is the ONE place the clear/restore decision is made -- pure,
     independently unit-tested (`seller-call-resume.ts` /
     `test-seller-call-resume.cjs`), because this decision spans multiple
     renders and a source-text check alone cannot prove a multi-render
     state machine behaves correctly. This effect only applies exactly
     what that function's result names, in the order it names: clear,
     then restore. */
  const dealHydrationRef = useRef<DealHydrationRef>({ dealId: null, hydrated: false });
  const currentDealId = (screen.state === "resolved" || screen.state === "unresolved") ? screen.opportunity.id : null;

  useEffect(() => {
    const decision = resolveResumeHydration({
      prevRef: dealHydrationRef.current,
      currentDealId,
      loading,
      latestOutcome: resumeSnapshot,
      latestOverrideNote: latestNegotiationOverrideNote,
      sellerPositionInput,
      currentOfferInput,
      currentOverride: negotiationOverride,
      // INV-70 / B9-07A Phase 2 correction round 3 -- the authoritative
      // source for restoreCurrentOffer, per seller-call-resume.ts's own
      // updated header. Read fresh every render from the currently
      // selected deal's own data, so a deal switch's next render carries
      // the NEW deal's value, never the previous one's.
      currentOfferFromOpportunity,
    });
    dealHydrationRef.current = decision.nextRef;

    /* CLEAR before restoring -- every deal-specific negotiation value
       reset together (the same atomic group `handleCancelAboveMax`
       already clears for the same reason) BEFORE either `restore*`
       field below is applied, so Deal A's Current Offer, Seller
       Position, or above-Max override can never be read while Deal B is
       what's on screen. `decision.clear` is `true` ONLY on the pass the
       selected opportunity identity actually changed -- never on an
       ordinary rerender of the SAME opportunity, so an operator's edit
       to the CURRENT deal is never touched by it. */
    if (decision.clear) {
      setSellerPositionInput("");
      setCurrentOfferInput("");
      setNegotiationOverride(null);
      setOverrideReasonDraft("");
      setOverrideAcknowledged(false);
      setOverrideActionError(null);
      setWarningDismissed(false);
      /* INV-70 / B9-07A Phase 2 -- Deal A's Current Offer saves never
         touch Deal B: the save coordinator keeps each deal's state apart
         (PR #126 fourth re-review), so there is nothing to reset here. */
    }
    const restoreOppId = screen.state === "resolved" || screen.state === "unresolved" ? screen.opportunity.id : null;
    if (decision.restoreSellerPosition !== null) {
      setSellerPositionInput(decision.restoreSellerPosition);
    }
    if (decision.restoreCurrentOffer !== null) {
      setCurrentOfferInput(decision.restoreCurrentOffer);
      /* INV-70 / B9-07A Phase 2 correction round 3 -- the restored value
         IS the Opportunity field's own current content (per seller-call-
         resume.ts), so it is already correctly persisted. Recording it
         as already-written means an operator who blurs without editing
         it issues no redundant PUT. */
      if (restoreOppId !== null) offerSaves.seed(restoreOppId, Number(decision.restoreCurrentOffer));
    }
    /* B8-11 / INV-54 -- restoring the durable override record. Whether it
       still APPLIES to the (also just-restored) Current Offer is
       deliberately not decided here: `isOverrideCurrent` (unchanged,
       B8-08 / INV-51) already compares this record's own
       `currentOfferAtOverride`/`maxSupportedOfferAtOverride` against the
       live `negotiationPosition` on every render, so a restored-but-now-
       stale override simply renders as "not yet acknowledged" for the
       current number -- the existing, already-proven safety net, not new
       code. `acknowledgedAboveMax: true` is added back here because the
       durable record (like the ledger note itself) carries only the
       fields that vary; the literal is `NegotiationOverride`'s own
       constant discriminant, unchanged from what `attemptOverride` always
       produces. */
    if (decision.restoreOverride !== null) {
      setNegotiationOverride({ acknowledgedAboveMax: true, ...decision.restoreOverride });
    }
  }, [loading, currentDealId, resumeSnapshot, latestNegotiationOverrideNote, currentOfferFromOpportunity]);

  /* B15-30 navigation (Bones REVISE on 5ae8883, 2026-11-21): a Current Offer typed and NOT yet saved is a draft of THIS
     deal (lib/contact-drafts, scope "offer": this browser only, keyed by environment, operator, contact and deal; never
     sent). Previous / Next to Underwriting and back remounts this page, and the hydration above clears the field and
     restores the deal's SAVED value -- so the unsaved draft is kept on every change and re-applied once per deal right
     after hydration (this effect is declared after it, so in the same commit it runs after it). It is removed once that
     amount is recorded for the deal, or the field is emptied. Restoring never saves: only Brad's own blur or Enter does,
     exactly as before. Another deal never sees it (its key names the deal). */
  const offerDraftId = useMemo((): ContactDraftIdentity | null => {
    if (!writeTarget) return null;
    try {
      const id: ContactDraftIdentity = { scope: "offer", env: CONFIG.locationId, operator: draftOperator(), contactId: writeTarget.contactId, opportunityId: writeTarget.opportunityId };
      contactDraftKey(id);
      return id;
    } catch { return null; }
  }, [writeTarget]);
  const offerDraftRestoredFor = useRef<string | null>(null);
  const [offerStatusTick, setOfferStatusTick] = useState(0);
  useEffect(() => offerSaves.subscribe(() => setOfferStatusTick((t) => t + 1)), [offerSaves]);
  useEffect(() => {
    if (!offerDraftId || offerDraftId.opportunityId !== currentDealId || loading) return;
    const key = contactDraftKey(offerDraftId);
    if (offerDraftRestoredFor.current === key) return;
    offerDraftRestoredFor.current = key;
    const loaded = contactDraftStore().load(offerDraftId);
    if (loaded.ok && loaded.draft && loaded.draft.values.currentOffer) setCurrentOfferInput(loaded.draft.values.currentOffer);
  }, [offerDraftId, currentDealId, loading]);
  useEffect(() => {
    if (!offerDraftId || offerDraftRestoredFor.current !== contactDraftKey(offerDraftId)) return;   // never before this deal's draft was applied
    const raw = currentOfferInput.trim();
    const store = contactDraftStore();
    if (raw !== "" && offerSaves.statusFor(offerDraftId.opportunityId ?? null, currentOffer) !== "recorded") {
      store.save({ version: CONTACT_DRAFT_VERSION, identity: offerDraftId, savedAt: new Date().toISOString(), values: { currentOffer: currentOfferInput }, notice: null });
    } else {
      const kept = store.load(offerDraftId);   // remove only a draft that exists: no storage churn for empty fields
      if (kept.ok && kept.draft) store.remove(offerDraftId);
    }
  }, [currentOfferInput, currentOffer, offerDraftId, offerStatusTick, offerSaves]);

  /* Board 14-13 autosave: when the page starts showing a deal (first load or
     a seller switch), fill Transaction assumptions and Seller price position
     from that deal's latest record, and tell the coordinator what is already
     on record so leaving an unchanged field writes nothing. Text typed for a
     deal but not saved (for example after a failure) is kept per deal and
     comes back if Brad returns to it. */
  type DealDrafts = { ta: TransactionDraftInputs | null; price: string | null; priceRefused: boolean; sellerPosition: string | null };
  const dealDrafts = useRef(new Map<string, DealDrafts>());
  const shownDeal = useRef<{ key: string; target: { contactId: string; opportunityId: string } } | null>(null);
  /* Bones C3 (2026-11-03): the section inputs as of the LATEST render. A Save confirmation can arrive after the
     operator typed again; it compares these with the inputs its own Save submitted (its render's closure) and
     never replaces anything typed since. */
  const sectionInputsNow = useRef({ ts: "", tsNone: false, cp: "", cpNone: false, tc: "", tcNone: false, price: "", priceRefused: false });
  sectionInputsNow.current = {
    ts: transactionStructureInput, tsNone: transactionStructureNone,
    cp: closingPossessionInput, cpNone: closingPossessionNone,
    tc: titleComplicationsInput, tcNone: titleComplicationsNone,
    price: sellerPricePositionInput, priceRefused: sellerPriceRefusalPending,
  };
  useEffect(() => {
    const dealKey = writeTarget ? JSON.stringify([writeTarget.contactId, writeTarget.opportunityId]) : null;
    if (dealKey === (shownDeal.current?.key ?? null)) return;
    if (shownDeal.current !== null) {
      // Keep only what was not on record for the deal being left (unsaved, or a failed save).
      const prev = shownDeal.current.target;
      const spSig = sellerPositionSignature();
      const priceSig = sellerPriceDraft().signature;
      dealDrafts.current.set(shownDeal.current.key, {
        ta: autosave.isDirty({ ...prev, section: "transaction-assumptions" }, transactionDraft().signature) ? transactionDraftInputs() : null,
        price: priceSig !== null && autosave.isDirty({ ...prev, section: "seller-price-position" }, priceSig) ? sellerPricePositionInput : null,
        priceRefused: priceSig === "refused" && autosave.isDirty({ ...prev, section: "seller-price-position" }, priceSig),
        sellerPosition: spSig !== null && autosave.isDirty({ ...prev, section: "seller-position" }, spSig) ? sellerPositionInput : null,
      });
    }
    shownDeal.current = writeTarget && dealKey !== null ? { key: dealKey, target: writeTarget } : null;
    if (!writeTarget || dealKey === null) return;
    const latestTa = transactionAssumptionsLatest;
    const fromRecord = (f: TransactionAssumptionDraftField | undefined) => ({ text: f && f.kind === "value" ? f.value : "", none: !!f && f.kind === "none" });
    const s0 = fromRecord(latestTa?.transactionStructure), c0 = fromRecord(latestTa?.closingPossession), t0 = fromRecord(latestTa?.titleComplications);
    const recordTa: TransactionDraftInputs = { structure: s0.text, structureNone: s0.none, closing: c0.text, closingNone: c0.none, title: t0.text, titleNone: t0.none };
    const recordPrice = sellerPriceNow !== null ? String(sellerPriceNow) : "";
    const recordTaSignature = JSON.stringify({
      transactionStructure: transactionFieldFromInput(recordTa.structure, recordTa.structureNone),
      closingPossession: transactionFieldFromInput(recordTa.closing, recordTa.closingNone),
      titleComplications: transactionFieldFromInput(recordTa.title, recordTa.titleNone),
    });
    autosave.seed({ ...writeTarget, section: "transaction-assumptions" }, recordTaSignature);
    autosave.seed({ ...writeTarget, section: "seller-price-position" },
      sellerPriceNow !== null ? `price:${sellerPriceNow}` : sellerPricePositionRecord && sellerPricePositionRecord.kind === "refused" ? "refused" : "none");
    autosave.seed({ ...writeTarget, section: "seller-position" }, durableSellerPosition === null ? "cleared" : String(durableSellerPosition));
    const kept = dealDrafts.current.get(dealKey);
    const ta = kept?.ta ?? recordTa;
    setTransactionStructureInput(ta.structure); setTransactionStructureNone(ta.structureNone);
    setClosingPossessionInput(ta.closing); setClosingPossessionNone(ta.closingNone);
    setTitleComplicationsInput(ta.title); setTitleComplicationsNone(ta.titleNone);
    setSellerPricePositionInput(kept?.price ?? recordPrice);
    // An empty string is a kept draft too (a cleared value awaiting retry), so presence is checked explicitly.
    if (kept && kept.sellerPosition !== null) setSellerPositionInput(kept.sellerPosition);
    setSellerPriceRefusalPending(kept ? kept.priceRefused : false);
    dealDrafts.current.delete(dealKey);
  }, [writeTarget, transactionAssumptionsLatest, sellerPricePositionRecord, durableSellerPosition, sellerPriceNow]);

  /* Captain 2026-11-25: when the Seller price on record changes while this deal stays on screen (a price confirmed in
     the conversation, a counter saved in negotiation), every Seller price field the operator has NOT typed in since
     follows it, and its saved baseline moves too -- so nothing shows an older figure and nothing re-sends one. A field
     with unsaved typing keeps the typing. */
  const followedPrice = useRef<{ deal: string | null; value: number | null }>({ deal: null, value: null });
  useEffect(() => {
    const deal = writeTarget ? JSON.stringify([writeTarget.contactId, writeTarget.opportunityId]) : null;
    const prev = followedPrice.current;
    followedPrice.current = { deal, value: sellerPriceNow };
    if (!writeTarget || deal === null || prev.deal !== deal || prev.value === sellerPriceNow || sellerPriceNow === null) return;
    const text = String(sellerPriceNow);
    const sp = { ...writeTarget, section: "seller-position" }, pp = { ...writeTarget, section: "seller-price-position" };
    const spSig = sellerPositionSignature();
    if (spSig === null || !autosave.isDirty(sp, spSig)) { setSellerPositionInput(text); autosave.seed(sp, text); }
    const ppSig = sellerPriceDraft().signature;
    /* While Save at Summary is on, this section is one of the Save plan's own typed inputs: changing it here would make
       the plan read a conflict with what was just saved (save-rendered LEAVE checks). It follows only while it autosaves. */
    if (!saveEnabled && (ppSig === null || !autosave.isDirty(pp, ppSig))) { setSellerPricePositionInput(text); setSellerPriceRefusalPending(false); autosave.seed(pp, `price:${text}`); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writeTarget, sellerPriceNow]);

  /* What each editable section shows now, and the one page-wide fallback. */
  const taTarget = sectionTarget("transaction-assumptions");
  const priceTarget = sectionTarget("seller-price-position");
  const spTarget = sectionTarget("seller-position");
  const taDraftNow = transactionDraft();
  const priceDraftNow = sellerPriceDraft();
  const spSignatureNow = sellerPositionSignature();
  const idleStatus: AutosaveStatus = { kind: "idle" };
  const taStatus = taTarget ? autosave.status(taTarget) : idleStatus;
  const priceStatus = priceTarget ? autosave.status(priceTarget) : idleStatus;
  const spStatus = spTarget ? autosave.status(spTarget) : idleStatus;
  const taDirty = !!taTarget && autosave.isDirty(taTarget, taDraftNow.signature);
  const priceDirty = !!priceTarget && priceDraftNow.signature !== null && autosave.isDirty(priceTarget, priceDraftNow.signature);
  const spDirty = !!spTarget && spSignatureNow !== null && autosave.isDirty(spTarget, spSignatureNow);
  const pageHasUnsaved = taDirty || priceDirty || spDirty;
  const pageSaving = taStatus.kind === "saving" || priceStatus.kind === "saving" || spStatus.kind === "saving";
  function saveAllChanges() {
    if (taDirty) saveTransactionAssumptions();
    if (priceDirty) saveSellerPricePosition();
    if (spDirty) saveSellerPosition();
  }

  /* B15-30 / INV-140 -- finish-and-resume. Research & Callback schedules through the EXISTING Follow-Up outcome
     (handleRecordOutcome, with its reservation, callback, notes and reconcile unchanged), and reports what actually
     happened from this deal's records: done only when this deal's latest outcome is that Follow-Up at that time. */
  const [researchCallback, setResearchCallback] = useState<{ deal: string; iso: string } | null>(null);
  /* B15-30 / INV-140 (Captain build GO 2026-12-02): the ONE callback scheduler (header Set Callback, Research & Callback,
     Dashboard Reschedule via ?schedule=1) and the header Finish Call. */
  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [finishRequest, setFinishRequest] = useState(0);
  const scheduleParamUsed = useRef<string | null>(null);
  useEffect(() => {
    const deal = screen.state === "resolved" || screen.state === "unresolved" ? screen.opportunity.id : null;
    if (searchParams.get("schedule") === "1" && deal && writeTarget && !sellerLoading && scheduleParamUsed.current !== deal) {
      scheduleParamUsed.current = deal;
      setSchedulerOpen(true);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, screen, writeTarget, sellerLoading]);
  const finishResume: FinishResume | null = (screen.state === "resolved" || screen.state === "unresolved") && writeTarget && !sellerLoading ? (() => {
    const deal = screen.opportunity.id;
    const mine = researchCallback && researchCallback.deal === deal ? researchCallback : null;
    const done = mine && latestOutcome && latestOutcome.kind === "follow_up" && latestOutcome.followUpAt !== null && Date.parse(latestOutcome.followUpAt) === Date.parse(mine.iso);
    /* The contact's callback field is known and EMPTY (cleared on the Dashboard): the deal's Follow-Up is not active. */
    const cleared = passCallback === null;
    /* B15-30 / INV-140 (Captain GO 2026-12-02): this property's callback cancelled on its own from the Dashboard. */
    const cancelled = !!(notes && latestOutcome && latestOutcome.kind === "follow_up" && latestOutcome.followUpAt
      && isCallbackCancelled(notes, deal, { at: latestOutcome.at, followUpAt: latestOutcome.followUpAt }));
    const active = latestOutcome && latestOutcome.kind === "follow_up" && latestOutcome.followUpAt && !cleared && !cancelled
      ? { at: latestOutcome.followUpAt, reason: latestOutcome.reason } : null;
    return {
      existing: active,
      contactCallbackCleared: cleared,
      callbackCancelled: cancelled,
      scheduler: { open: schedulerOpen, setOpen: setSchedulerOpen },
      finishRequest,
      who: { seller: contact && contact.id === contactId ? contactName(contact) : "", property: screen.opportunity.name },
      facts: { arvApproved: matchedArvApproval !== null, repairsApproved: pipeline.repairsSourceIsApprovalGated, addressConfirmed: propertyIdentityConfirmation !== null },
      saved: savedCall,
      outcome: latestOutcome ? { kind: latestOutcome.kind, at: latestOutcome.at, followUpAt: latestOutcome.followUpAt, reason: latestOutcome.reason } : null,
      scheduleCallback: async (iso: string, reason?: string) => { setResearchCallback({ deal, iso }); await handleRecordOutcome("follow_up", { followUpAt: iso, reason }); },
      /* Captain 2026-12-02: back to the Dashboard, carrying who, which property and the recorded result (navigation
         state only; nothing is written). */
      onFinished: (result: FinishedCall) => {
        const seller = contact && contact.id === contactId ? contactName(contact) : "";
        navigate("/dashboard", { state: { finishedCall: { seller, property: screen.opportunity.name, result,
          href: `/contacts/${encodeURIComponent(contactId ?? "")}/seller-call?deal=${encodeURIComponent(deal)}` } } });
      },
      callbackStatus: !mine ? null
        : recordingOutcome === "follow_up" ? { kind: "recording" }
        : done ? { kind: "done", text: formatCallbackCT(mine.iso) }
        : outcomeActionError ? { kind: "error", text: outcomeActionError } : null,
    };
  })() : null;

  /* B15-03 / INV-103 slice C -- Save at Summary for the deal on screen. The plan is built from the
     conversation draft plus what this page has already read (the latest Transaction assumptions, Seller price
     position, Seller Position and contact occupancy for THIS deal) and, only while Save is enabled, the three
     sections as typed. Each write it holds is already bound to this deal's opportunity, and the coordinator sends
     to the contact bound here, so a save can only reach the record it was planned for. */
  const recordOccupancy: string | null = useMemo(() => {
    if (!contact || contact.id !== contactId) return null;
    const raw = contact.customFields.find((f) => f.id === OCCUPANCY_STATUS_ID)?.value;
    const v = Array.isArray(raw) ? raw[0] : raw;
    return v === undefined || v === null || v === "" ? null : String(v);
  }, [contact, contactId]);
  const conversationSave: ConversationSave | null = writeTarget && !sellerLoading ? (() => {
    const t = writeTarget;
    const key = `${t.contactId}|${t.opportunityId}`;
    const priceSection = (): "blank" | "invalid" | "price" | "refused" => {
      if (priceDraftNow.signature === "refused") return "refused";
      if (priceDraftNow.problem) return "invalid";
      return priceDraftNow.price === null ? "blank" : "price";
    };
    return {
      enabled: saveEnabled,
      contactId: t.contactId,
      coordinator: conversationSaves,
      client: conversationSaveClient,
      plan: (draft: ConversationDraft, callId: string) => {
        const ps = priceSection();
        return buildSavePlan({
          opportunityId: t.opportunityId, callId, draft, previewAt: new Date().toISOString(),
          record: {
            transaction: transactionAssumptionsLatest ? {
              transactionStructure: transactionAssumptionsLatest.transactionStructure,
              closingPossession: transactionAssumptionsLatest.closingPossession,
              titleComplications: transactionAssumptionsLatest.titleComplications,
            } : null,
            sellerPrice: sellerPricePositionRecord ? (sellerPricePositionRecord.kind === "price" ? { kind: "price", price: sellerPricePositionRecord.price } : { kind: "refused" }) : null,
            sellerPosition: durableSellerPosition,
            occupancy: recordOccupancy,
          },
          sections: saveEnabled ? {
            ta: { fields: taDraftNow.fields, problem: taDraftNow.problem },
            price: ps === "price" ? { kind: "price", price: priceDraftNow.price as number }
              : ps === "invalid" ? { kind: "invalid", reason: priceDraftNow.problem ?? "not a valid price." }
              : ps === "refused" ? { kind: "refused" } : { kind: "blank" },
            sellerPosition: sellerPositionParsed.kind === "value" ? { kind: "value", value: sellerPositionParsed.value }
              : sellerPositionParsed.kind === "invalid" ? { kind: "invalid", reason: sellerPositionParsed.reason } : { kind: "empty" },
          } : null,
          results: conversationSaves.results(key),
        });
      },
      /* Seller Workspace Plan v3 Part 1 (C-D2): the ONE existing save Confirm & Next sends for a question, or null.
         Property verification -> the property identity confirmation the page already records (for the address ON
         the contact, exactly as handleConfirmPropertyIdentity writes it). Price expectations -> this plan's own
         Seller price position item (only when the seller's stated price was typed in the conversation). */
      step: (q: QuestionId, draft: ConversationDraft, callId: string): PlanItem | null => {
        const key = `${t.contactId}|${t.opportunityId}`;
        if (q === "address") {
          const c = contact && contact.id === t.contactId ? contact : null;
          return buildIdentityItem({
            opportunityId: t.opportunityId,
            contactAddress: c ? formatAddress(c) : null,
            contact: { street: c?.address1 ?? "", city: c?.city ?? "", state: c?.state ?? "", zip: c?.postalCode ?? "" },
            confirmed: propertyIdentityConfirmation !== null,
            draft, results: conversationSaves.results(key),
          });
        }
        if (q === "price") {
          const raw = draft.answers.price?.fields.amount ?? "";
          if (raw.trim() === "") return null;
          // While Save at Summary is off, the Seller price position section below autosaves on its own. Two different
          // unsaved entries for the same fact are never resolved silently (the plan's own rule): nothing is sent.
          if (!saveEnabled && priceDirty && priceDraftNow.signature !== null) {
            const parsed = parseAcquisitionPriceInput(raw);
            if (parsed.kind !== "value" || priceDraftNow.signature !== `price:${parsed.value}`) {
              return { id: "price", label: SAVE_ITEM_LABEL.price, action: "not_saved", signature: null, write: null,
                text: "Not saved: the seller's stated price and the unsaved Seller price position entry in Deal tools differ. Make them the same, or clear one. Your answer is kept." };
            }
          }
          return buildSavePlan({
            opportunityId: t.opportunityId, callId, draft, previewAt: new Date().toISOString(),
            record: {
              transaction: null,
              /* Compared with the CURRENT Seller price (after a counter, re-confirming an earlier figure records it again). */
              sellerPrice: sellerPriceLatest && sellerPriceLatest.kind === "price" ? { kind: "price", price: sellerPriceLatest.price }
                : sellerPriceLatest && sellerPriceLatest.kind === "refused" ? { kind: "refused" } : null,
              sellerPosition: durableSellerPosition,
              occupancy: recordOccupancy,
            },
            sections: null,
            results: conversationSaves.results(key),
          }).items.find((i) => i.id === "price") ?? null;
        }
        return null;
      },
      /* The coordinator calls the onConfirmed of the Save that started the operation (also for a later Check again
         or a late answer), so this closure holds the inputs exactly as that Save submitted them. */
      onConfirmed: (dealKey: string, item: { id: SaveItemId; signature: string }, sent: SentRecord) => {
        // Only what was confirmed changes on screen; nothing typed is erased.
        if (sent.kind === "note") appendSavedNote(sent.contactId, sent.body, sent.at);
        else if (contactIdRef.current === sent.contactId) {
          setContact((c) => (c && c.id === sent.contactId
            ? { ...c, customFields: [...c.customFields.filter((f) => f.id !== OCCUPANCY_STATUS_ID), { id: OCCUPANCY_STATUS_ID, value: [sent.value] }] }
            : c));
        }
        // The integrated sections now show the confirmed value as saved, on the same deal only.
        if (!saveEnabled || shownDeal.current?.key !== JSON.stringify(dealKey.split("|"))) return;
        const target = shownDeal.current.target;
        const now = sectionInputsNow.current;
        // The saved baseline always moves to what is confirmed on record (autosave.seed); the inputs show it ONLY
        // where the operator has not typed since this Save was submitted (each item's text + None together), so a
        // newer edit stays exactly as typed and reads as unsaved against the new baseline (Bones C3).
        if (item.id === "timing") {
          const f = JSON.parse(item.signature) as { transactionStructure: TransactionAssumptionDraftField; closingPossession: TransactionAssumptionDraftField; titleComplications: TransactionAssumptionDraftField };
          const text = (x: TransactionAssumptionDraftField) => (x.kind === "value" ? x.value : "");
          if (now.ts === transactionStructureInput && now.tsNone === transactionStructureNone) { setTransactionStructureInput(text(f.transactionStructure)); setTransactionStructureNone(f.transactionStructure.kind === "none"); }
          if (now.cp === closingPossessionInput && now.cpNone === closingPossessionNone) { setClosingPossessionInput(text(f.closingPossession)); setClosingPossessionNone(f.closingPossession.kind === "none"); }
          if (now.tc === titleComplicationsInput && now.tcNone === titleComplicationsNone) { setTitleComplicationsInput(text(f.titleComplications)); setTitleComplicationsNone(f.titleComplications.kind === "none"); }
          autosave.seed({ ...target, section: "transaction-assumptions" }, item.signature);
        } else if (item.id === "price") {
          if (now.price === sellerPricePositionInput && now.priceRefused === sellerPriceRefusalPending) {
            if (item.signature === "refused") { setSellerPricePositionInput(""); setSellerPriceRefusalPending(true); }
            else { setSellerPricePositionInput(item.signature.slice("price:".length)); setSellerPriceRefusalPending(false); }
          }
          autosave.seed({ ...target, section: "seller-price-position" }, item.signature);
        } else if (item.id === "sellerPosition") {
          autosave.seed({ ...target, section: "seller-position" }, item.signature);
        }
      },
    };
  })() : null;

  /* Part 3 (Captain 2026-11-29): Offer Strategy and Negotiation on ONE screen, for the deal on screen. Every figure is the
     existing engines' (Board 8 Target / Max, the ONE Seller price, readiness); the writes are the existing ones (Current
     Offer coordinator, Seller price ledger, above-Max override note); the Considering Offer is page state only. */
  const aboveMaxPending = negotiationPosition && negotiationPosition.status === "above_max"
    ? { amount: negotiationPosition.amountAboveMax, acknowledged: negotiationOverrideIsCurrent } : null;
  const offerStatusNow = dealBarOppId !== null && currentOffer !== null ? offerSaves.statusFor(dealBarOppId, currentOffer) : null;
  useEffect(() => {
    if (dealBarOppId !== null && currentOffer !== null && offerStatusNow === "recorded") setConfirmedOfferByDeal((m) => (m[dealBarOppId] === currentOffer ? m : { ...m, [dealBarOppId]: currentOffer }));
    /* INV-104: only a save seen going from "saving" to "recorded" for this deal counts as newer than the deal list. */
    const before = lastOfferStatus.current;
    lastOfferStatus.current = { deal: dealBarOppId, status: offerStatusNow };
    if (dealBarOppId !== null && currentOffer !== null && offerStatusNow === "recorded" && before.deal === dealBarOppId && before.status === "saving") {
      setOfferSavedSinceRead((m) => ({ ...m, [dealBarOppId]: { amount: currentOffer, list: opps } }));
    }
  }, [dealBarOppId, currentOffer, offerStatusNow]);
  const confirmedOffer: number | null = dealBarOppId !== null && confirmedOfferByDeal[dealBarOppId] !== undefined ? confirmedOfferByDeal[dealBarOppId] : currentOfferFromOpportunity;
  /* Accepting the amount already confirmed on the deal is unchanged; any other amount would be a new offer (Confirm Accept
     saves it first), so it needs the saved sales too. */
  const acceptSalesReason = currentOffer !== null && currentOffer !== confirmedOffer && offerSales.reason ? `${money(currentOffer)} is not recorded on this deal yet. ${offerSales.reason}` : null;
  const acceptBase = acceptAvailability({ currentOffer, readiness, aboveMax: aboveMaxPending });
  const acceptNow = acceptSalesReason ? { available: false, reasons: [...acceptBase.reasons, acceptSalesReason] } : acceptBase;
  /* A figure on screen that is not the confirmed one: its state in words and the ONE next click (never a re-send of an
     unresolved save -- that is Check again, the existing reconciliation). */
  const pendingOffer = currentOffer !== null && offerStatusNow !== null && !(offerStatusNow === "recorded" || currentOffer === confirmedOffer) ? (
    offerStatusNow === "saving" ? { amount: currentOffer, status: "saving now", next: "wait for the save to finish.", action: null }
    : offerStatusNow === "unresolved" || offerStatusNow === "unconfirmed" ? { amount: currentOffer,
        status: offerStatusNow === "unresolved" ? (offerSaves.unresolvedMessage(dealBarOppId) ?? "an earlier save may still reach the deal") : "sent, but the deal did not read it back",
        next: "Check again. It reads the deal's reservation and never re-sends. If it stays blocked, nothing more can be saved for this deal's offer until the recovery procedure it names is done: check the deal in GHL first.",
        action: { label: "Check again", busy: checkingOffer, onClick: () => { void handleCheckOfferAgain(); } } }
    : offerStatusNow === "failed" ? { amount: currentOffer, status: `the save failed${offerSaves.failureFor(dealBarOppId, currentOffer) ? ` (${offerSaves.failureFor(dealBarOppId, currentOffer)})` : ""}`, next: `record it again${readinessGate(newOfferReadiness).ready ? "" : " once the deal is OFFER READY"}.`, action: { label: `Record ${money(currentOffer)} again`, busy: false, onClick: () => recordConsideringOffer(String(currentOffer)) } }
    : { amount: currentOffer, status: "typed, not recorded", next: `press Record to make it the Current Offer${readinessGate(newOfferReadiness).ready ? "" : " (the deal must be OFFER READY)"}.`, action: { label: `Record ${money(currentOffer)} as Current Offer`, busy: false, onClick: () => recordConsideringOffer(String(currentOffer)) } }
  ) : null;
  const shownOfferMsg = offerRecordMsg && offerRecordMsg.deal === dealBarOppId && !(offerRecordMsg.reason === "not_ready" && readinessGate(newOfferReadiness).ready) ? offerRecordMsg.text : null;
  /* Seller Workspace Part 4 (Captain GO 2026-11-30; plan v4 Part 4): the Contract tab, for the deal on screen. Before
     agreement it names exactly what is missing (lib/contract-tab.ts, from the same checks that gate Confirm Accept, the
     Current Offer save state and the recorded outcome) and one click opens Offer Strategy on the control that resolves
     it. After agreement it opens the Contract Workspace for THIS deal. Display and navigation only: nothing is written. */
  const contractTabNow = dealBarOppId !== null ? contractTab({
    contactId, dealId: dealBarOppId,
    agreement: stepState.agreement ?? { kind: "none" },
    confirmedOffer,
    pendingOffer: pendingOffer && offerStatusNow !== null && offerStatusNow !== "recorded" ? { amount: pendingOffer.amount, state: offerStatusNow } : null,
    gate: readinessGate(readiness),
    aboveMax: aboveMaxPending,
    latestOutcome: latestOutcome?.kind ?? null,
  }) : null;
  /** Opens Offer Strategy (as its tab does) and focuses the control that resolves `item`, once it is on screen. */
  function goToOfferStrategy(item: ContractMissing) {
    conversationNav.current?.openActivity("offer");
    let tries = 0;
    const tick = () => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${item.target}"]`);
      if (el && el.offsetParent !== null) { focusTestId(item.target); return; }
      if (++tries < 60) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  const offerStrategyPanel = dealBarOppId !== null && (screen.state === "resolved" || screen.state === "unresolved") ? (
    <OfferStrategyPanel
      sales={seeSales("offer-see-sales")}
      target={board8 && board8.status === "calculated" && board8.target.status === "calculated" ? board8.target.targetAcquisitionPrice : null}
      max={board8 && board8.status === "calculated" ? board8.maxSupportedOffer : null}
      sellerPrice={sellerPriceNow}
      sellerPriceEarlier={earlierSellerPrices(sellerPriceHist)}
      counter={sellerPositionInput}
      counterBlocked={sellerPriceNow === null ? "Enter the seller's price at Price expectations first." : null}
      onCounter={handleSellerPositionChange}
      onCounterBlur={(e) => { if (isLifecycleBlur(e.currentTarget)) return; saveSellerPosition(); }}
      onCounterKeyDown={saveOnEnter(saveSellerPosition)}
      counterStatus={spStatus.kind === "saving" ? "Saving…" : spStatus.kind === "error" ? `Not saved: ${spStatus.message}` : spDirty ? "Not saved yet" : null}
      gate={readinessGate(newOfferReadiness)}
      salesReason={offerSales.reason}
      onReadSales={offerSales.state === "unavailable" ? offerSales.reload : null}
      considering={consideringByDeal[dealBarOppId] ?? ""}
      onConsidering={(v) => { const deal = dealBarOppId; setOfferRecordMsg(null); setConsideringByDeal((m) => ({ ...m, [deal]: v })); }}
      confirmedOffer={confirmedOffer}
      pendingOffer={pendingOffer}
      onRecord={() => recordConsideringOffer()}
      recordMessage={shownOfferMsg}
      aboveMax={aboveMaxPending && currentOffer !== null ? {
        offer: currentOffer, amount: aboveMaxPending.amount, acknowledged: aboveMaxPending.acknowledged, overrideReason: negotiationOverride?.reason ?? null,
        checked: overrideAcknowledged, reason: overrideReasonDraft, error: overrideActionError, busy: overrideWriteBusy,
        onChecked: setOverrideAcknowledged, onReason: setOverrideReasonDraft, onAcknowledge: () => { void handleOverrideAndContinue(); },
      } : null}
      accept={acceptNow}
      onOpenOutcome={() => { conversationNav.current?.pushScroll(); if (!focusTestId("call-outcome-panel")) focusTestId("negotiation-panel"); }}
    />
  ) : null;
  const contractTabPanel = contractTabNow && offerStrategyPanel ? <ContractTabPanel tab={contractTabNow} onGo={goToOfferStrategy} /> : null;

  /* Captain 2026-11-25: what the conversation shows in fields the operator has not typed in -- the contact's address
     (an unknown unit stays blank) and the current Seller price. */
  const conversationKnown = useMemo(() => {
    const k: Record<string, string> = {};
    if (contact && contact.id === contactId) {
      k["address.street"] = contact.address1 ?? ""; k["address.city"] = contact.city ?? "";
      k["address.state"] = contact.state ?? ""; k["address.zip"] = contact.postalCode ?? "";
    }
    if (sellerPriceNow !== null) k["price.amount"] = String(sellerPriceNow);
    return k;
  }, [contact, contactId, sellerPriceNow]);

  /* Seller Workspace Plan v3 Part 1 -- the activity bar (layout only). The current activity is the existing next-step
     model's; each section opens its EXISTING tool: Underwriting in a new tab (so this page and its drafts stay), or a
     focus on the panel already on this page. Nothing is written. */
  const workspaceActivity: WorkspaceActivity | null = guidedDealId !== null ? {
    current: currentActivity(nextStep),
    nextText: nextStep.kind === "step" ? `${nextStep.step.label}. ${nextStep.step.reason}` : null,
    open: (id: ActivityId) => {
      const uw = (focus: string) => window.open(`/contacts/${encodeURIComponent(contactId)}/underwriting?deal=${encodeURIComponent(guidedDealId)}&focus=${encodeURIComponent(focus)}`, "_blank", "noopener");
      if (id === "condition") { if (!focusTestId("repairs-approval-panel")) uw("repairs"); return; }
      if (id === "comps") { uw("arv"); return; }
      if (id === "offer") { focusTestId("negotiation-panel"); return; }
      if (id === "contract") {
        /* Part 4: after agreement, the Contract Workspace for THIS deal; before it, the existing outcome panel. */
        if (stepState.agreement?.kind === "accepted") { navigate(contractWorkspaceHref(contactId, guidedDealId)); return; }
        focusTestId("call-outcome-panel");
      }
    },
  } : null;


  /* The facts a recorded outcome captures, taken verbatim from what this
     page has already computed -- no recomputation, no second source. */
  function buildOutcomeSnapshot(): OutcomeSnapshot {
    return {
      /* Captain walkthrough 2026-11-30: the outcome records the last CONFIRMED Seller price, never a typed, unsaved or
         refused counter. */
      sellerPosition: sellerPriceNow,
      currentOffer,
      targetAcquisitionPrice: board8 && board8.status === "calculated" && board8.target.status === "calculated" ? board8.target.targetAcquisitionPrice : null,
      maxSupportedOffer: board8 && board8.status === "calculated" ? board8.maxSupportedOffer : null,
      expectedSpread: expectedSpread && expectedSpread.status === "calculated" ? expectedSpread.expectedSpread : null,
      arv: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.arv : null,
      repairs: screen.state === "resolved" || screen.state === "unresolved" ? screen.known.repairs : null,
      readinessStatus: readiness ? readiness.effectiveStatus : "NOT_READY",
    };
  }

  /* The ONLY write path on this page. `attemptRecordOutcome` (imported,
     never reimplemented) validates and formats; this function performs
     the write(s) -- `scheduleCallbackGated` (imported, unmodified) for
     Follow-Up's callback+generic-note+attempt trio, plus this page's own
     structured outcome note in every case, then `setLastCallAttempt`
     directly for Accept/Pass (no callback to schedule). A successful
     write is appended to local `notes` state immediately so
     `latestOutcome` reflects it without a refetch -- safe because
     `latestOutcomeNoteForOpportunity` sorts by the note's OWN embedded
     timestamp, never by list position or `dateAdded`.

     INV-70 / B9-07A Phase 2 correction round 3 -- ACCEPT FAILS CLOSED
     ACROSS BOTH REQUIRED RECORDS, IN A FIXED ORDER. Family 5's approved
     ruling requires the accepted-price Current Offer write/readback to
     SUCCEED before the acceptance outcome Note is ever attempted --
     reversed from this function's prior behavior, which wrote the Note
     first and treated the Current Offer freeze as a non-blocking
     afterthought. That afterthought is REMOVED, not merely reordered:
     there is no longer any path that records an accepted Note while the
     authoritative field is unconfirmed.

     THE THREE-STATE OUTCOME THIS ORDERING PRODUCES, STATED EXPLICITLY
     because it is the whole point of the correction:
       1. Current Offer write/readback FAILS (thrown error OR
          `result.ok === false`, checked identically) -- the Note is
          NEVER attempted. Nothing is recorded. The value remains an
          ordinary, unfrozen negotiation figure (no accept outcome
          exists), and the operator may retry.
       2. Current Offer write/readback SUCCEEDS, then the Note write
          FAILS -- the accepted price is durably saved to the
          Opportunity, but because NO accept outcome note exists yet,
          `currentOfferWriteGate`'s freeze check
          (`agreementAlreadyReached`) still reads `false`: the value
          remains an ordinary current negotiation value, editable, not
          yet the accepted price Board #9 will consume. The failure is
          surfaced via the SAME `outcomeActionError` path Follow-Up/Pass
          failures already use, and the operator may retry (retrying
          re-sends the same, already-confirmed Current Offer value --
          harmless, since `setCurrentOffer` is a plain idempotent PUT --
          then reattempts the Note).
       3. Both succeed -- the Note now exists, so the VERY NEXT render's
          `latestOutcome.kind === "accept"` freezes the field, exactly as
          `currentOfferWriteGate`'s existing rule already specifies. No
          separate "freeze" step is needed here beyond the write itself:
          freezing is a property of a later render observing the Note,
          not an action this function performs. */
  async function handleRecordOutcome(kind: CallOutcomeKind, opts: { followUpAt?: string; reason?: string } = {}) {
    if (!(screen.state === "resolved" || screen.state === "unresolved")) return;
    /* B15-30 / INV-140: Research & Callback passes the agreed time; the Follow-Up form passes nothing (its input). */
    const followUpAtValue = opts.followUpAt ?? followUpAtInput;
    /* B15-27b r2 (Bones finding 3) -- the outcome form, its inputs and its error
       belong to the exact DEAL this outcome started on (contact + opportunity).
       A late result never clears or reports on another deal, even of the same
       contact; the local note append stays contact-scoped (`shown` below), and
       the deal's own bookkeeping always completes. */
    const outcomeContact = contactId;
    const outcomeDeal = screen.opportunity.id;
    const outcomeOperator = draftOperator();   // the form is this operator's draft too
    const outcomeDealShown = () => contactIdRef.current === outcomeContact && dealIdRef.current === outcomeDeal && draftOperator() === outcomeOperator;
    const setShowOutcomeForm = onlyWhile(outcomeDealShown, pageSetters.setShowOutcomeForm);
    const setFollowUpAtInput = onlyWhile(outcomeDealShown, pageSetters.setFollowUpAtInput);
    const setPassReasonInput = onlyWhile(outcomeDealShown, pageSetters.setPassReasonInput);
    const setOutcomeActionError = onlyWhile(outcomeDealShown, pageSetters.setOutcomeActionError);
    /* B14-12 (Bones): the backstop behind the disabled button. No Pass is
       recorded, and nothing is written, before this contact's callback
       status is known. */
    if (kind === "pass" && !passCallbackKnown) {
      setOutcomeActionError("Still checking this contact for a scheduled callback. Confirm Pass once it has loaded.");
      return;
    }
    /* INV-131: the backstop behind the disabled button -- an amount not yet on the deal is a new offer. Nothing is written. */
    if (kind === "accept" && acceptSalesReason) {
      setOutcomeActionError(`Cannot record acceptance -- ${acceptSalesReason}`);
      return;
    }
    const nowIso = new Date().toISOString();
    const snapshot = buildOutcomeSnapshot();
    const attempt = attemptRecordOutcome({
      kind,
      opportunityId: screen.opportunity.id,
      operator: null,
      at: nowIso,
      snapshot,
      /* B15-30 / INV-140: a Follow-Up carries ITS callback reason (the shared scheduler's one line), never a Pass draft. */
      reason: kind === "follow_up" ? (opts.reason ?? "") : passReasonInput,
      followUpAt: followUpAtValue,
    });
    if (!attempt.ok) {
      setOutcomeActionError(attempt.error);
      return;
    }
    setOutcomeActionError(null);
    setRecordingOutcome(kind);
    /* B15-27 -- this page is reused across contacts. Results below (the local
       outcome note, form state, timestamp recovery, errors) belong to the
       contact this outcome started under; once another contact is shown they
       are dropped. Each guard sits AFTER the deal's own bookkeeping (endAccept,
       reconcile), so reservations, writes, their order and targets are
       unchanged. setSessionCallback is already keyed by contact. */
    const forContact = contactId;
    const shown = () => contactIdRef.current === forContact;
    /* B15-27b P3 -- an Accept's timestamp recovery is kept for the deal it was recorded on. */
    const setTimestampRecovery = recoveryFor(forContact, screen.opportunity.id);
    /* B15-27b P2 -- this deal's outcome draft: marked once the first write is
       about to be sent, removed when the outcome is recorded, kept with the
       message when it fails (wherever the page is by then). */
    const outcomeDraftId = outcomeDraft.identityFor({ contactId: forContact, opportunityId: screen.opportunity.id });
    const outcomeDraftValues = { form: kind, passReason: passReasonInput, followUpAt: followUpAtValue };
    try {
      if (kind === "accept") {
        /* attemptRecordOutcome already required snapshot.currentOffer
           non-null and readiness OFFER_READY to reach here;
           acceptedPriceFreezeValue is an independent, second gate on the
           number itself (positive, finite) -- never skipped merely
           because the first gate already passed. */
        const freeze = acceptedPriceFreezeValue(snapshot.currentOffer);
        if (freeze.kind === "blocked") {
          setOutcomeActionError(`Cannot record acceptance -- ${freeze.reason}.`);
          return;
        }
        /* INV-98 (Bones REVISE item 2): the three writes -- Current Offer,
           accept note, call timestamp, in that order -- and every failure
           message live in lib/seller-call-accept-writes.ts, where they are
           tested directly. */
        /* PR #126 (Jess, 2026-10-05): the frozen accepted price is protected
           for the WHOLE sequence -- offer write + readback, acceptance note,
           last-touch. beginAccept drops queued (never-sent) blur saves and
           ignores new ones until endAccept; they are never replayed after.
           The offer write goes through the same per-deal queue, behind any
           save already in flight. A step the server cannot prove leaves the
           deal unresolved. Not atomic: partial failures are reported by the
           accept module exactly as before. */
        const acceptOppId = screen.opportunity.id;
        if (!offerSaves.beginAccept(acceptOppId)) {
          setOutcomeActionError(offerSaves.unresolvedMessage(acceptOppId) ?? "Cannot record acceptance -- an acceptance for this deal is already in progress.");
          return;
        }
        /* PR #126 stacked server PR: the durable barrier owns all three steps
           (offer, acceptance note, last-touch) for every session. Each write
           carries its reserved request id; when the sequence ends the server
           reconciles and the deal is cleared only with evidence for every step. */
        /* Wait for a blur save of this deal already in flight (beginAccept dropped
           the queued ones): its own barrier must settle first. If it ended
           unresolved, nothing is reserved or sent. */
        await offerSaves.whenIdle(acceptOppId);
        if (offerSaves.unresolvedMessage(acceptOppId) !== null) {
          const message = offerSaves.unresolvedMessage(acceptOppId)!;
          offerSaves.endAccept(acceptOppId, message);
          if (!shown()) return;   // B15-27: a result for a contact no longer shown
          setOutcomeActionError(`Cannot record acceptance -- ${message}`);
          return;
        }
        const acceptIds = newRequestIds(["offer", "note", "touch"] as const);
        let reserved: Awaited<ReturnType<typeof beginReservation>>;
        try {
          reserved = await beginReservation(acceptOppId, "accept", [
            { step: "offer", requestId: acceptIds.offer },
            { step: "note", requestId: acceptIds.note },
            { step: "touch", requestId: acceptIds.touch },
          ]);
        } catch (e) {
          const signIn = e instanceof AppWriteSignInRequired;
          offerSaves.endAccept(acceptOppId, signIn ? null : RESERVATION_FAILED_MESSAGE);
          if (!shown()) return;   // B15-27: a result for a contact no longer shown
          setOutcomeActionError(signIn ? (e as Error).message : `Cannot record acceptance -- ${RESERVATION_FAILED_MESSAGE}`);
          return;
        }
        if (reserved.state !== "reserved") {
          offerSaves.endAccept(acceptOppId, reserved.message);
          if (!shown()) return;   // B15-27: a result for a contact no longer shown
          setOutcomeActionError(`Cannot record acceptance -- ${reserved.message}`);
          return;
        }
        outcomeDraft.markSending(outcomeDraftId, outcomeDraftValues);   // B15-27b P2
        let result: Awaited<ReturnType<typeof runConfirmAcceptWrites>>;
        try {
          result = await runConfirmAcceptWrites(
            {
              setCurrentOffer: (opportunityId, value) => offerSaves.saveForAccept(opportunityId, value, acceptIds.offer),
              createNote: (id, body) => ghl.notes.create(id, body, { requestId: acceptIds.note }),
              setLastCallAttempt: (id, iso) => ghl.contacts.setLastCallAttempt(id, iso, { requestId: acceptIds.touch }),
            },
            { contactId, opportunityId: acceptOppId, offerValue: freeze.value, note: attempt.note, at: nowIso },
          );
        } finally {
          let unresolved: string | null = UNRESOLVED_ACCEPT_MESSAGE;
          try {
            const settled = await reconcileReservation(acceptOppId);
            unresolved = settled.state === "clear" ? null : settled.message;
          } catch { /* not proven: the deal stays unresolved */ }
          offerSaves.endAccept(acceptOppId, unresolved);
          // The server proved every step (sent and confirmed, or never sent):
          // a block left by an uncertain step in this tab is lifted too.
          if (unresolved === null) offerSaves.clearUnresolved(acceptOppId);
        }
        // B15-27b P2: a recorded agreement clears this deal's outcome draft. B15-27b r2 (Bones finding 2): a
        // failure leaves it "sending" -- these stages do not prove nothing was sent.
        if (!(result.stage === "offer_failed" || result.stage === "offer_unconfirmed" || result.stage === "note_failed" || result.stage === "acceptance_refused")) outcomeDraft.remove(outcomeDraftId);
        // INV-104: the server proved the agreement note was never sent: the draft is kept as failed, with the reason.
        if (result.stage === "acceptance_refused") outcomeDraft.markFailed(outcomeDraftId, result.message);
        // B15-27b r2 (Bones finding 4): the originating deal's timestamp recovery is recorded (or cleared) for
        // that deal BEFORE the visibility return, so an Accept that finishes while its contact is hidden keeps it.
        if (result.stage === "timestamp_failed") setTimestampRecovery({ pendingTimestamp: result.pendingTimestamp });
        else if (result.stage === "complete") setTimestampRecovery(null);
        if (!shown()) return;   // B15-27: a result for a contact no longer shown
        if (result.stage === "offer_failed" || result.stage === "offer_unconfirmed") {
          setOutcomeActionError(offerSaves.unresolvedMessage(acceptOppId) ?? result.message);
          return;
        }
        if (result.stage === "note_failed" || result.stage === "acceptance_refused") {
          setOutcomeActionError(result.message);
          return;
        }
        // The acceptance IS recorded (complete or timestamp_failed): show
        // Agreement Reached now, so Confirm Accept is not offered again.
        setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: result.note, dateAdded: nowIso }]);
        setShowOutcomeForm(null);
        if (result.stage === "timestamp_failed") {
          setTimestampRecovery({ pendingTimestamp: result.pendingTimestamp });
          setOutcomeActionError(result.message);
        } else {
          setTimestampRecovery(null);
        }
        return;
      }

      /* PR #126 stacked server PR (Bones, 2026-10-05): Follow-Up and Pass are
         negotiation outcomes too. They take the deal's ONE durable reservation,
         so neither can be submitted while an Accept is pending or unresolved
         -- in this tab, another browser or after a reload -- and an Accept
         cannot start while one of them is. Every write carries its reserved
         id (the server refuses an outcome note or a Follow-Up callback
         without one); the server's reconcile decides the end state. */
      const outcomeOppId = screen.opportunity.id;
      const outcomeLabel = kind === "pass" ? "Pass" : "Follow-Up";
      if (!offerSaves.beginAccept(outcomeOppId)) {
        setOutcomeActionError(`Cannot record ${outcomeLabel} -- ${offerSaves.unresolvedMessage(outcomeOppId) ?? "another outcome for this deal is in progress."}`);
        return;
      }
      await offerSaves.whenIdle(outcomeOppId);
      const blockedBefore = offerSaves.unresolvedMessage(outcomeOppId);
      if (blockedBefore !== null) {
        offerSaves.endAccept(outcomeOppId, blockedBefore);
        if (!shown()) return;   // B15-27: a result for a contact no longer shown
        setOutcomeActionError(`Cannot record ${outcomeLabel} -- ${blockedBefore}`);
        return;
      }
      const passIds = newRequestIds(["note", "touch"] as const);
      const followIds = newRequestIds(["callback", "callback_note", "touch", "note"] as const);
      let outcomeReserved: Awaited<ReturnType<typeof beginReservation>>;
      try {
        outcomeReserved = kind === "pass"
          ? await beginReservation(outcomeOppId, "pass", [{ step: "note", requestId: passIds.note }, { step: "touch", requestId: passIds.touch }])
          : await beginReservation(outcomeOppId, "follow_up", [
              { step: "callback", requestId: followIds.callback }, { step: "callback_note", requestId: followIds.callback_note },
              { step: "touch", requestId: followIds.touch }, { step: "note", requestId: followIds.note },
            ]);
      } catch (e) {
        const signIn = e instanceof AppWriteSignInRequired;
        offerSaves.endAccept(outcomeOppId, signIn ? null : RESERVATION_FAILED_MESSAGE);
        if (!shown()) return;   // B15-27: a result for a contact no longer shown
        setOutcomeActionError(`Cannot record ${outcomeLabel} -- ${signIn ? (e as Error).message : RESERVATION_FAILED_MESSAGE}`);
        return;
      }
      if (outcomeReserved.state !== "reserved") {
        offerSaves.endAccept(outcomeOppId, outcomeReserved.message);
        if (!shown()) return;   // B15-27: a result for a contact no longer shown
        setOutcomeActionError(`Cannot record ${outcomeLabel} -- ${outcomeReserved.message}`);
        return;
      }
      outcomeDraft.markSending(outcomeDraftId, outcomeDraftValues);   // B15-27b P2
      try {
        if (kind === "follow_up") {
          const followUpIso = new Date(followUpAtValue).toISOString();
          const cb = await scheduleCallbackGated({
            contacts: {
              setCallbackDatetime: (id: string, iso: string | null) => ghl.contacts.setCallbackDatetime(id, iso, { requestId: followIds.callback }),
              setLastCallAttempt: (id: string, iso: string) => ghl.contacts.setLastCallAttempt(id, iso, { requestId: followIds.touch }),
            },
            notes: { create: (id: string, body: string) => ghl.notes.create(id, body, { requestId: followIds.callback_note }) },
          }, contactId, followUpIso);
          if (cb.ok || cb.callbackPersisted) setSessionCallback({ contactId, iso: followUpIso });
          if (!cb.ok && !shown()) return;   // B15-27
          if (!cb.ok) {
            setOutcomeActionError(cb.error);
            return;
          }
          await ghl.notes.create(contactId, attempt.note, { requestId: followIds.note });
        } else {
          await ghl.notes.create(contactId, attempt.note, { requestId: passIds.note });
          await ghl.contacts.setLastCallAttempt(contactId, nowIso, { requestId: passIds.touch });
        }
      } finally {
        let outcomeUnresolved: string | null = UNRESOLVED_ACCEPT_MESSAGE;
        try {
          const settledOutcome = await reconcileReservation(outcomeOppId);
          outcomeUnresolved = settledOutcome.state === "clear" ? null : settledOutcome.message;
        } catch { /* not proven: the deal stays unresolved */ }
        offerSaves.endAccept(outcomeOppId, outcomeUnresolved);
        if (outcomeUnresolved === null) offerSaves.clearUnresolved(outcomeOppId);
      }
      outcomeDraft.remove(outcomeDraftId);   // B15-27b P2: the outcome is recorded
      if (!shown()) return;   // B15-27: a result for a contact no longer shown
      setNotes((prev) => [...(prev ?? []), { id: `local-${Date.now()}`, body: attempt.note, dateAdded: nowIso }]);
      setShowOutcomeForm(null);
      setFollowUpAtInput("");
      setPassReasonInput("");
    } catch (e: any) {
      if (!isUncertainFailure(e)) outcomeDraft.markFailed(outcomeDraftId, e?.message ?? "Couldn't record this outcome.");   // B15-27b P2
      if (!shown()) return;   // B15-27: a result for a contact no longer shown
      setOutcomeActionError(e?.message ?? "Couldn't record this outcome.");
    } finally {
      setRecordingOutcome(null);
    }
  }

  /* INV-98 (Bones REVISE item 2): recover ONLY the call timestamp after an
     acceptance was recorded. Reads BOTH saved last-call fields first
     (lib/seller-call-accept-writes.ts decides); never touches the
     acceptance. */
  /* PR #126 stacked server PR (Bones / Jess, 2026-10-05): the recovery is a
     Confirm Accept step, so it obeys the same durable reservation rules.
     1. The server reconciles first: while the ORIGINAL last-touch request (or
        any step of the deal's barrier) is unresolved, nothing new is sent --
        not even an unreserved timestamp write.
     2. Only then a last-touch-only reservation; its write carries that id.
     3. The server reconciles again; an unproven step leaves the deal blocked. */
  async function handleRecoverCallTimestamp() {
    if (!timestampRecovery || timestampRecoveryBusy || !dealBarOppId) return;
    const opp = dealBarOppId;
    /* B15-27b P3 -- `timestampRecovery` is the SHOWN deal's own (null for any
       other deal), so this can only retry the deal it was recorded on. Its
       results stay with that deal; its message shows only while it is shown. */
    const forContact = contactId;
    const setTimestampRecovery = recoveryFor(forContact, opp);
    const setOutcomeActionError = onlyWhile(() => contactIdRef.current === forContact && dealIdRef.current === opp, pageSetters.setOutcomeActionError);
    setTimestampRecoveryBusy(true);
    try {
      let first: Awaited<ReturnType<typeof reconcileReservation>>;
      try { first = await reconcileReservation(opp); }
      catch {
        setOutcomeActionError("Call timestamp not retried -- the check could not be completed. Nothing was sent.");
        return;
      }
      if (first.state !== "clear") {
        offerSaves.markUnresolved(opp, first.message);
        setOutcomeActionError(`Call timestamp not retried -- ${first.message}`);
        return;
      }
      offerSaves.clearUnresolved(opp);
      const touchIds = newRequestIds(["touch"] as const);
      let reserved: Awaited<ReturnType<typeof beginReservation>>;
      try { reserved = await beginReservation(opp, "touch", [{ step: "touch", requestId: touchIds.touch }]); }
      catch (e) {
        if (!(e instanceof AppWriteSignInRequired)) offerSaves.markUnresolved(opp, RESERVATION_FAILED_MESSAGE);
        setOutcomeActionError(`Call timestamp not retried -- ${e instanceof AppWriteSignInRequired ? (e as Error).message : RESERVATION_FAILED_MESSAGE}`);
        return;
      }
      if (reserved.state !== "reserved") {
        offerSaves.markUnresolved(opp, reserved.message);
        setOutcomeActionError(`Call timestamp not retried -- ${reserved.message}`);
        return;
      }
      let recovered: Awaited<ReturnType<typeof recoverLastCallAttempt>>;
      try {
        recovered = await recoverLastCallAttempt(
          {
            readLastCallFields: async (id) => (await ghl.contacts.getDetail(id)).customFields,
            setLastCallAttempt: (id, iso) => ghl.contacts.setLastCallAttempt(id, iso, { requestId: touchIds.touch }),
          },
          {
            contactId, pendingTimestamp: timestampRecovery.pendingTimestamp, now: new Date().toISOString(),
            fieldIds: { date: CONFIG.fields.lastCallAttempt, precise: CONFIG.fields.lastCallAttemptPrecise },
          },
        );
      } finally {
        // The server decides: a never-sent reservation is withdrawn; an
        // unproven write keeps the deal blocked.
        try {
          const after = await reconcileReservation(opp);
          if (after.state !== "clear") offerSaves.markUnresolved(opp, after.message);
        } catch { offerSaves.markUnresolved(opp, "The check could not be completed; nothing more will be sent until it is checked — use Check again."); }
      }
      if (recovered.kind === "confirmed" || recovered.kind === "written") {
        setTimestampRecovery(null);
        setOutcomeActionError(null);
      } else {
        // Keep the warning, and keep as pending exactly the timestamp the
        // module says is unconfirmed (the attempted one after a failed write).
        setTimestampRecovery({ pendingTimestamp: recovered.pendingTimestamp });
        setOutcomeActionError(recovered.message);
      }
    } finally {
      setTimestampRecoveryBusy(false);
    }
  }

  /* B7-02 — the subject address, from the SAME four native fields the
     identity header above already renders through formatAddress. null
     when incomplete, which disables Get Comps rather than handing
     PropStream a street line that resolves to the wrong county. Verbatim
     copy of ContactWorkspace.tsx's own derivation -- same fields, same
     function, same rule. */
  const compsAddress = contact ? subjectAddress(contact) : null;

  async function handleGetComps() {
    if (!compsAddress) return;
    setCompsBusy(true);
    try {
      setComps(await handoffToPropStream(compsAddress, browserHandoffEnvironment()));
    } finally {
      setCompsBusy(false);
    }
  }

  async function handleCopyAgain() {
    if (!comps) return;
    setCompsBusy(true);
    try {
      const clipboard = await copyAddressAgain(comps.address, browserHandoffEnvironment().clipboard);
      setComps({ ...comps, clipboard });
    } finally {
      setCompsBusy(false);
    }
  }

  /* B8-10 / INV-53: what was last discussed, from the recorded outcome (never recomputed). */
  const resumeContext: string = latestOutcome
    ? `Resuming — last discussed: ${OUTCOME_LABEL[latestOutcome.kind]} on ${new Date(latestOutcome.at).toLocaleString()}. `
      + `At that time — Seller Position: ${moneyOrUnknown(latestOutcome.snapshot.sellerPosition)}, `
      + `Current Offer: ${moneyOrUnknown(latestOutcome.snapshot.currentOffer)}, `
      + `Target: ${moneyOrUnknown(latestOutcome.snapshot.targetAcquisitionPrice)}, `
      + `Max: ${moneyOrUnknown(latestOutcome.snapshot.maxSupportedOffer)}, `
      + `Spread: ${moneyOrUnknown(latestOutcome.snapshot.expectedSpread)}, `
      + `Offer Readiness: ${latestOutcome.snapshot.readinessStatus.replace("_", " ")}.`
      + (latestOutcome.kind === "follow_up" && latestOutcome.followUpAt ? ` Follow-up set for ${new Date(latestOutcome.followUpAt).toLocaleString()}.` : "")
      + (latestOutcome.kind === "pass" && latestOutcome.reason ? ` Reason: ${latestOutcome.reason}` : "")
    : hasKnownFacts
      ? "Resuming — deal facts already on file for this contact."
      : "Starting fresh — no deal facts on file for this contact yet.";

  return (
    <Shell
      contactId={contactId}
      side={fullScriptOpen || notesOpen ? (
        // B15-06: one side column for the script and the Notes history, so both can be open and neither covers
        // the other or the workspace. Its layout is in FullScriptDrawer.css.
        <div className="seller-call-side" data-testid="seller-call-side">
          {fullScriptOpen ? <FullScriptDrawer open={fullScriptOpen} onClose={() => setFullScriptOpen(false)} /> : null}
          {notesOpen ? (
            <SellerCallNotesPanel
              notes={notesReady ? notes : null}
              onClose={closeNotesHistory}
            />
          ) : null}
        </div>
      ) : null}
    >
      <RefreshReadError message={refreshReadError} />
      {/* B15-03 slice A (Captain 2026-11-03): the title block and the calling controls share one row; the
          controls are compact boxes at the top right (SellerCallVoiceControls, unchanged logic and gates). */}
      <div className="seller-call-header-row" data-testid="seller-call-header-row">
      <div style={{ marginBottom: "6px", flex: "1 1 auto", minWidth: 0 }}>
        <h1 style={{ fontSize: "20px", fontWeight: 700, color: "#E2E8F0", margin: 0 }}>
          Seller Call
        </h1>
        <div style={{ fontSize: "13px", color: "#64748B", marginTop: "4px" }}>
          {contactName(contact)}
          {(screen.state === "resolved" || screen.state === "unresolved") && screen.opportunity.name !== contactName(contact)
            ? <> · <span style={{ color: "#94A3B8" }}>{screen.opportunity.name}</span></>
            : null}
        </div>
        <div style={{ fontSize: "12px", color: "#475569", marginTop: "2px" }}>
          <span data-testid="seller-call-address-on-record">
            {fetchError === null && contact?.id === contactId && formatAddress(contact) !== "—"
              ? `Address on record: ${formatAddress(contact)}`
              : "Address on record unavailable"}
          </span>{contact?.phone ? ` · ${formatPhone(contact.phone)}` : ""}
        </div>
      </div>

      {!loading && fetchError === null && contact ? (
        <div className="seller-call-calltop" data-testid="seller-call-calltop">
          <SellerCallVoiceControls
            contactId={contactId}
            sellerName={contactName(contact)}
            sellerPhone={contact.phone}
            compactCallSlot={compactCallSlot}
          />
        </div>
      ) : null}
      </div>

      {/* Call context. No call-session carrier exists (see module header):
          this is a one-line framing derived from what is already known,
          not a persisted "call state." B8-10 / INV-53: when a prior
          bounded outcome exists, "what was last discussed" resumes from
          it directly -- the note's own recorded snapshot, never
          recomputed. */}
      {!loading && fetchError === null && briefState === "none" ? (
        <div style={{ fontSize: "12px", color: "#64748B", margin: "10px 0 4px" }} data-testid="seller-call-resume-context">
          {resumeContext}
        </div>
      ) : null}

      {/* B15-03 slice A (Captain 2026-11-03): the separate "Next objective" line is removed as redundant --
          the conversation's starred question and readiness row carry the same guidance. */}

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#64748B", fontSize: "13px" }}>
          <Loader2 size={14} className="animate-spin" /> Loading seller call context…
        </div>
      ) : null}

      {screen.state === "fetch_error" ? (
        <Notice tone="error" title="Could not load this deal" body={screen.message} />
      ) : null}

      {screen.state === "orchestration_error" ? (
        <Notice tone="error" title="Deal context could not be assembled" body={screen.detail} />
      ) : null}

      {screen.state === "no_opportunity" ? (
        /* Pass 1 F19: the same explanation, plus the way to act on it. */
        <NoDealYet
          contactId={id ?? ""}
          reason="A seller call needs a deal to attach to."
        />
      ) : null}

      {screen.state === "awaiting_selection" ? (
        <div>
          <Notice
            tone={dealNotice && requestedDeal.requested === "unavailable" ? "warn" : "info"}
            title={dealNotice ? dealNotice.title : "Select the deal for this call"}
            body={dealNotice ? dealNotice.body : "This contact holds more than one opportunity. IAOS does not assume the first one is the deal."}
          />
          <div data-testid="deal-chooser" data-requested={requestedDeal.requested} style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "14px" }}>
            {requestedDeal.requested === "pending" ? null : screen.candidates.map((c) => {
              /* B15-30 / INV-140: each deal's own latest Follow-Up, and which one the contact's scheduled callback is for. */
              const o = chooserOutcomes?.get(c.id) ?? null;
              const isCallbackDeal = chooserCallbackDeal === c.id;
              return (
              <button
                key={c.id}
                data-testid={`deal-choice-${c.id}`}
                data-callback={isCallbackDeal ? "true" : "false"}
                onClick={() => setChosenId(c.id)}
                style={{
                  textAlign: "left", padding: "12px 16px", background: "#0F172A",
                  border: isCallbackDeal ? "1px solid #1EC8FF" : "1px solid #1E293B", borderRadius: "8px", color: "#E2E8F0",
                  fontSize: "13px", cursor: "pointer",
                }}
              >
                {c.name}
                {o && o.kind === "follow_up" && o.followUpAt ? (
                  <span data-testid={`deal-choice-callback-${c.id}`} style={{ display: "block", fontSize: "11px", color: isCallbackDeal ? "#1EC8FF" : "#94A3B8", marginTop: "2px" }}>
                    {isCallbackDeal ? "Scheduled callback: " : "Follow-Up recorded for "}{formatCallbackCT(o.followUpAt)}
                  </span>
                ) : null}
              </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {screen.state === "configuration_error" ? (
        <Notice
          tone="error"
          title="Deal configuration error"
          body={`A configured value could not be interpreted safely${screen.field ? ` (${screen.field})` : ""}. ${screen.message}`}
        />
      ) : null}

      {(screen.state === "resolved" || screen.state === "unresolved") ? (
        <>
          {/* Jess Gate, 2026-09-05: the deal bar and its adjacent Offer Ready
              guardrail must stay visible while the workspace scrolls -- the
              page's own header comment already calls this a guardrail, and
              a guardrail that scrolls away is not one (the same argument
              UNDERWRITING_WORKSPACE_SPEC.md makes for the call rail).
              `position: sticky` against `<main>` (Layout.tsx), the nearest
              scrolling ancestor, with an opaque background matching
              `<main>`'s own (#0A0E1A) so scrolled content never shows
              through, and a border to separate it from what scrolls
              beneath. DealBar's cell order/labels and ReadinessBadge's
              "adjacent, not an eighth tile" placement are UNCHANGED --
              this wraps them, it does not alter what either renders. */}
          <div
            data-testid="seller-call-sticky-bar"
            className="seller-call-sticky-bar"
            ref={setStickyBarEl}
            style={{
              position: "sticky", top: 0, zIndex: 10,
              background: "#0A0E1A", paddingTop: "6px", paddingBottom: "2px",
              borderBottom: "1px solid rgba(255,255,255,0.06)",
            }}
          >
            {/* B14-13: the compact Call button sits at the bar's right edge, so it stays reachable while Brad scrolls
                without covering anything the bar does not already cover. */}
            <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
              <div style={{ flex: "1 1 auto", minWidth: 0 }}>
                <DealBar cells={dealBarCells} compact spreadStatus={spreadStatus} />
                {/* B15-26 (INV-134): the spread warning at the Current Offer, as text. Only once a spread exists;
                    before that the Spread cell already names what is missing. */}
                {spreadStatus.kind !== "neutral" ? (
                  <div data-testid="seller-call-spread-status" data-spread-status={spreadStatus.kind} role="status"
                    style={{ fontSize: "11px", fontWeight: 600, lineHeight: 1.4, color: SPREAD_STATUS_COLOR[spreadStatus.kind], margin: "-2px 0 4px" }}>
                    {spreadStatus.text}
                  </div>
                ) : null}
                {sellerLoading ? (
                  <div role="status" data-testid="seller-call-loading-seller"
                    style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#F59E0B", margin: "-8px 0 10px" }}>
                    <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    Loading the selected seller. Answers are locked until their details arrive.
                  </div>
                ) : null}
                {newOfferReadiness ? <ReadinessBadge readiness={latestOutcome?.kind === "accept" ? readiness! : newOfferReadiness} compact /> : null}
                {/* B15-30 / INV-140 (Captain REVISE 2026-11-19) -- the ONE Next action for the selected deal, in the
                    sticky bar so it is visible without scrolling; ReadinessBadge above is unchanged. While another
                    seller's deal is still the "selected" one (this route's seller still loading), it names no deal:
                    the step is "checking" and it must not point at the previous seller's deal. */}
                {selected ? (
                  <DealNextStepPanel next={nextStep} contactId={contactId}
                    dealId={writeTarget !== null && !sellerLoading && writeTarget.opportunityId === selected.id ? selected.id : null} nav={guidedNav} quiet={briefState === "open"} />
                ) : null}
              </div>
              <div style={{ flex: "0 0 auto", paddingTop: "10px", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px" }}>
                <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                  {/* B15-30 / INV-140 (Captain build GO 2026-12-02): beside Call, from any question. Placed to its LEFT so the
                      compact Call keeps its own place at the right edge (it must never land on a field: AirDroid suite). */}
                  <button type="button" data-testid="seller-call-set-callback" disabled={!writeTarget || sellerLoading}
                    onClick={() => setSchedulerOpen(true)} style={COMPACT_BUTTON_STYLE}>Set Callback</button>
                  <button type="button" data-testid="seller-call-finish-call" disabled={!writeTarget || sellerLoading}
                    onClick={() => setFinishRequest((n) => n + 1)} style={COMPACT_BUTTON_STYLE}>Finish Call</button>
                  <div ref={setCompactCallSlot} data-testid="seller-call-compact-call-slot" />
                </div>
                {/* B15-06: Notes history (read-only), reachable from the bar while talking. */}
                {/* Captain 2026-11-30: when Call Notes has no room beside the work, the existing Notes button opens it. */}
                {/* While a notes panel is open the button closes it (opening the history narrows the page, which must not
                    change what the button does); otherwise it opens the history, or Call Notes where it has no room beside. */}
                <button type="button" ref={notesToggleRef} data-testid="seller-call-notes-toggle"
                  data-opens={notesOpen || callNotesBeside ? "history" : "call-notes"}
                  aria-expanded={notesOpen || callNotesOpen} aria-controls={notesOpen ? "seller-call-notes-panel" : callNotesOpen ? "seller-call-draft-notes" : undefined}
                  onClick={() => {
                    if (notesOpen) closeNotesHistory();
                    else if (callNotesOpen) setCallNotesOpen(false);
                    else if (callNotesBeside) setNotesOpen(true);
                    else openCallNotes();
                  }} style={COMPACT_BUTTON_STYLE}>
                  {notesOpen ? "Hide notes history" : callNotesOpen ? "Hide call notes" : callNotesBeside ? "Notes history" : "Call notes"}
                </button>
                <button type="button" data-testid="seller-call-deal-tools-jump" onClick={goToDealTools} style={COMPACT_BUTTON_STYLE}>Deal tools</button>
                {/* Board 14-13 autosave: the one manual fallback for the whole page. Shown only while something is unsaved
                    or a save failed; it saves (or retries) every such section of the deal on screen. */}
                {!saveEnabled && (pageHasUnsaved || pageSaving) ? (
                  <button type="button" data-testid="seller-call-save-changes" onClick={saveAllChanges} disabled={pageSaving}
                    style={{ ...COMPACT_BUTTON_STYLE, opacity: pageSaving ? 0.6 : 1, cursor: pageSaving ? "not-allowed" : "pointer" }}>
                    {pageSaving ? "Saving…" : "Save changes"}
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* B15-03 / INV-103 (Rev 6 slices 1-2) -- the guided seller conversation.
              Its controls never write; the one write path is Save at Summary
              (slice C, `conversationSave` above), disabled in this slice. Keyed
              to the loaded deal (writeTarget is null while a seller is loading,
              and then no control shows and nothing can be saved). */}
          <SellerConversation
            finish={finishResume}
            dealKey={writeTarget && !sellerLoading ? `${writeTarget.contactId}|${writeTarget.opportunityId}` : null}
            env={CONFIG.locationId}
            record={writeTarget && !sellerLoading ? writeTarget : null}
            firstName={contact?.id === contactId ? contact.firstName : null}
            street={contact?.id === contactId ? contact.address1 : null}
            onRecord={conversationOnRecord}
            readiness={readiness}
            recommended={recommendedQuestion(nextBestQuestion)}
            staleRead={refreshReadError !== null}
            repairsHref={`/contacts/${contactId}/underwriting`}
            save={conversationSave}
            activity={workspaceActivity}
            known={conversationKnown}
            onNav={onConversationNav}
            callNotesOpen={callNotesOpen}
            onCloseCallNotes={() => { setCallNotesOpen(false); notesToggleRef.current?.focus(); }}
            onShowNotesHistory={openDrawerHistory}
            onNotesLayout={onNotesLayout}
            belowSlotRef={setDealToolsSlot}
            onBrief={setBriefState}
            lastDiscussed={resumeContext}
            priceSales={seeSales("price-see-sales")}
            panels={writeTarget && !sellerLoading && contact && contact.id === contactId && (screen.state === "resolved" || screen.state === "unresolved") ? {
              /* Seller Workspace Part 2: the SAME tools Underwriting shows, for THIS deal, inline (keyed by the deal, so
                 another deal always starts fresh -- as on Underwriting). Repair approval re-reads this page. */
              condition: <PropertyConditionPanel key={writeTarget.opportunityId} opportunityId={writeTarget.opportunityId} onPersisted={() => setRereadTick((t) => t + 1)} />,
              /* Captain 2026-11-29: a confirmed ARV approval re-reads this deal, so the header's ARV, Target and Max update at once. */
              offer: offerStrategyPanel,
              contract: contractTabPanel,
              comps: <ArvCompsWorkspace key={writeTarget.opportunityId} contact={contact} opportunityId={writeTarget.opportunityId} currentArv={screen.known.arv}
                onApproved={() => setRereadTick((t) => t + 1)} />,
            } : undefined}
          />

          {/* B15-03 slice A (Captain 2026-11-03): every existing Seller Call tool, unchanged, in one collapsible
              section below the conversation. Open by default so no control or gate is hidden; collapse it to
              keep the conversation alone on screen. */}
          {/* Captain 2026-11-30 (second layout pass): the SAME Deal tools section, placed in the conversation's grid directly below
              the work (spanning the list and the work, with Call Notes running down the right column beside it). Rendered
              in place until the conversation provides its slot. */}
          {(() => { const dealToolsEl = (
          <details open className="seller-call-deal-tools" data-testid="seller-call-deal-tools">
            <summary data-testid="seller-call-deal-tools-summary">Deal tools</summary>

          {/* B8-13 / INV-68 — Offer Ready's OWN human approval/override,
              distinct from the negotiation above-Max override further
              below. Durable via `formatReadinessHumanActionNote`
              (`handleReadinessDecision`); the addendum's own rule: APPROVED
              only ever attempted when evidence is already OFFER_READY,
              OVERRIDDEN requires a non-empty reason and may elevate a
              non-ready status (visible in ReadinessBadge above as "raw
              evidence: ... -- overridden"). */}
          {/* Pass 1 F33: "Override anyway" sat open near the top, before any
              question was asked. The decision panel is now collapsed until
              opened, so the call starts with the conversation. It starts open
              only for a CURRENT decision (Brad, 2026-10-24); a stale one starts
              closed and says so in its summary. The starting state and the
              operator's toggles are kept per contact and deal
              (`decisionPanelOpen` above). Same controls, same gates; layout
              only. */}
          {readiness && !decisionInputsReady ? (
            /* Pass 1 F33 follow-up (Jess, 2026-10-24): until this contact's and
               deal's inputs are ready, the panel is a plain line, not a
               control -- there is nothing to click or key whose choice would
               then be discarded. The panel itself appears once they are. */
            <div
              data-testid="readiness-human-action-panel-loading"
              aria-busy="true"
              style={{
                marginBottom: "16px", padding: "14px 16px", borderRadius: "10px",
                background: "#0F172A", border: "1px solid #1E293B",
                fontSize: "12px", fontWeight: 700, color: "#64748B",
              }}
            >
              Offer Readiness decision — loading this deal…
            </div>
          ) : readiness ? (
            <details
              data-testid="readiness-human-action-panel"
              open={decisionPanelOpen}
              onToggle={(e) => {
                if (!decisionInputsReady || decisionPanelKey === null) return;
                const open = e.currentTarget.open;
                if (decisionPanelOpenByDeal.get(decisionPanelKey) === open) return;
                decisionPanelOpenByDeal.set(decisionPanelKey, open);
                setDecisionPanelTick((n) => n + 1);
              }}
              style={{
                marginBottom: "16px", padding: "14px 16px", borderRadius: "10px",
                background: "#0F172A", border: "1px solid #1E293B",
              }}
            >
              <summary style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "8px", cursor: "pointer" }}>
                {decisionIsStale
                  ? "Offer Readiness decision — last decision is stale; a fresh one is needed to authorize (optional)"
                  : "Offer Readiness decision — approve or override (optional)"}
              </summary>
              {readinessHumanActionRecord ? (
                <div data-testid="readiness-human-action-current" style={{ fontSize: "12px", color: "#94A3B8", marginBottom: "10px" }}>
                  Last recorded: <strong style={{ color: (readinessDecisionCurrency?.current === false || observedStaleThisSession) ? "#64748B" : readinessHumanActionRecord.kind === "overridden" ? "#F59E0B" : "#22C55E" }}>
                    {readinessHumanActionRecord.kind.toUpperCase()}
                  </strong> at {new Date(readinessHumanActionRecord.at).toLocaleString()}
                  {readinessHumanActionRecord.reason ? ` — "${readinessHumanActionRecord.reason}"` : ""}
                  {/* Jess Gate correction, 2026-09-08 (third round): the
                      DISPLAY must track the same two sources as the live
                      GATE above (`readinessDecisionCurrency.current === false`
                      OR `observedStaleThisSession`) -- not the live
                      comparison alone. Without this, once a reverted value
                      makes the live comparison match again, this banner
                      would silently stop reading "STALE" even though gating
                      correctly still refuses to authorize -- a misleading
                      display of an otherwise-correct decision. When the
                      live facts currently match but the sticky flag is
                      still what is holding this stale, that is said
                      explicitly rather than reusing `staleBecause` (which
                      would be empty in that case). */}
                  {repairApprovalUnknown && readinessDecisionCurrency?.current !== false && !observedStaleThisSession ? (
                    <div data-testid="readiness-human-action-repairs-unknown" style={{ color: "#FCD34D", marginTop: "4px" }}>
                      {repairApprovalUnknown === "loading" ? "Checking the repair approval. This decision counts once it is confirmed."
                        : "The repair approval could not be read, so this decision does not count yet. Reload to try again."}
                    </div>
                  ) : null}
                  {(readinessDecisionCurrency?.current === false || observedStaleThisSession) ? (
                    <div data-testid="readiness-human-action-stale" style={{ color: "#64748B", fontStyle: "italic", marginTop: "4px" }}>
                      STALE — no longer authorizes readiness ({readinessDecisionCurrency?.current === false
                        ? readinessDecisionCurrency.staleBecause.join("; ")
                        : "observed as a live mismatch earlier this session; the underlying value matches again, but the durable invalidation record for that observation has not yet been saved"}). A fresh decision is required.
                    </div>
                  ) : null}
                </div>
              ) : null}
              {/* Jess Gate correction, 2026-09-08: surfaces a failed
                  durable-invalidation write. The live gate above is
                  already correctly non-authorizing regardless -- this is
                  purely an honesty signal that PERMANENCE across a future
                  reload is not yet guaranteed for this specific staleness. */}
              {invalidationWriteError ? (
                <div data-testid="readiness-invalidation-write-error" style={{ fontSize: "11px", color: "#EF4444", marginBottom: "10px" }}>
                  {invalidationWriteError}
                </div>
              ) : null}
              {/* Jess Gate correction, 2026-09-08: a genuine v1 legacy
                  decision (no evidence snapshot at all) stays visible as
                  history, explicitly labeled, and NEVER authorizes
                  readiness -- it is not read into `readinessHumanAction`
                  anywhere in this file. */}
              {legacyReadinessDecision ? (
                <div data-testid="readiness-human-action-legacy" style={{ fontSize: "12px", color: "#475569", fontStyle: "italic", marginBottom: "10px", paddingTop: "8px", borderTop: "1px solid rgba(148,163,184,0.1)" }}>
                  Legacy decision on record: {legacyReadinessDecision.kind.toUpperCase()} at {new Date(legacyReadinessDecision.at).toLocaleString()}
                  {legacyReadinessDecision.reason ? ` — "${legacyReadinessDecision.reason}"` : ""}. This predates the current evidence-snapshot system and cannot authorize readiness; a fresh decision is required.
                </div>
              ) : null}
              {readiness.status === "OFFER_READY" ? (
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    value={readinessDecisionReasonInput}
                    onChange={(e) => setReadinessDecisionReasonInput(e.target.value)}
                    placeholder="Optional note"
                    disabled={readinessDecisionBusy}
                    style={{ ...COMPACT_LINK_STYLE, background: "rgba(255,255,255,0.04)", flex: 1, cursor: "text" }}
                  />
                  <button
                    onClick={() => handleReadinessDecision("approved")}
                    disabled={readinessDecisionBusy}
                    data-testid="readiness-approve-button"
                    style={{ ...COMPACT_BUTTON_STYLE, opacity: readinessDecisionBusy ? 0.6 : 1, cursor: readinessDecisionBusy ? "not-allowed" : "pointer" }}
                  >
                    {readinessDecisionBusy ? <Loader2 size={12} className="animate-spin" /> : null} Approve
                  </button>
                </div>
              ) : (
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    value={readinessDecisionReasonInput}
                    onChange={(e) => setReadinessDecisionReasonInput(e.target.value)}
                    placeholder="Reason for overriding (required)"
                    disabled={readinessDecisionBusy}
                    style={{ ...COMPACT_LINK_STYLE, background: "rgba(255,255,255,0.04)", flex: 1, cursor: "text" }}
                  />
                  <button
                    onClick={() => handleReadinessDecision("overridden")}
                    disabled={readinessDecisionBusy || readinessDecisionReasonInput.trim() === ""}
                    data-testid="readiness-override-button"
                    style={{
                      ...COMPACT_BUTTON_STYLE,
                      opacity: readinessDecisionBusy || readinessDecisionReasonInput.trim() === "" ? 0.45 : 1,
                      cursor: readinessDecisionBusy || readinessDecisionReasonInput.trim() === "" ? "not-allowed" : "pointer",
                    }}
                  >
                    {readinessDecisionBusy ? <Loader2 size={12} className="animate-spin" /> : null} Override anyway
                  </button>
                </div>
              )}
              {readinessDecisionError ? (
                <div data-testid="readiness-decision-error" style={{ marginTop: "8px", fontSize: "11px", color: "#EF4444" }}>{readinessDecisionError}</div>
              ) : null}
              <DraftNotice testid="readiness-reason-draft" kept={readinessDraft.kept && !readinessDecisionBusy}
                notice={readinessDecisionError || readinessDecisionBusy ? null : readinessDraft.notice} what="reason" owner="deal" />
            </details>
          ) : null}

          {/* B8-10 / INV-53 — Agreement Reached + Contract Ready handoff.
              A SEPARATE surface from ReadinessBadge above, never replacing
              it -- Offer Ready and Contract Ready are two different
              gates, and Agreement Reached is not Under Contract (that
              verification belongs to Board #9). Shown only when the
              latest recorded outcome is `accept`.

              Jess Gate correction, 2026-09-08: checklist progress is now
              DURABLE, via `contractReadyChecklistRecord` (read above,
              scoped to this exact agreed price + address) -- the
              `checked`/`onChange` below read/write that record instead of
              local state; nothing else in this banner changes. */}
          {latestOutcome?.kind === "accept" ? (
            <div
              data-testid="agreement-reached-banner"
              style={{
                marginBottom: "16px", padding: "16px 18px", borderRadius: "10px",
                background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.35)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
                <ShieldCheck size={16} style={{ color: "#22C55E" }} />
                <span style={{ fontSize: "13px", fontWeight: 700, color: "#22C55E", letterSpacing: "0.02em" }}>
                  AGREEMENT REACHED
                </span>
                <span style={{ fontSize: "11px", color: "#94A3B8" }}>
                  at {moneyOrUnknown(latestOutcome.snapshot.currentOffer)}, {new Date(latestOutcome.at).toLocaleString()} — not yet Under Contract
                </span>
              </div>

              {!currentOfferIntegrity.ok ? (
                <div
                  data-testid="current-offer-integrity-warning"
                  style={{
                    marginBottom: "10px", padding: "8px 10px", borderRadius: "6px",
                    background: "rgba(239,68,68,0.10)", border: "1px solid rgba(239,68,68,0.4)",
                    fontSize: "11px", color: "#FCA5A5",
                  }}
                >
                  {/* B15-17 (INV-126): operator wording; the integrity check and its two cases are unchanged. */}
                  ⚠ Current Offer doesn't match the agreed price —{" "}
                  {currentOfferIntegrity.reason === "opportunity_field_empty"
                    ? `the deal's Current Offer field in GHL is empty, but the agreed price on record is ${moneyOrUnknown(currentOfferIntegrity.acceptedValue)}.`
                    : `the deal's Current Offer field in GHL shows ${moneyOrUnknown(currentOfferIntegrity.opportunityValue)}, but the agreed price on record is ${moneyOrUnknown(currentOfferIntegrity.acceptedValue)}.`}
                  {" "}The agreed price above comes from the Agreement Reached record and is the one that counts. This only flags that the GHL field is out of date; you don't need to re-confirm the agreement.
                </div>
              ) : null}

              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "8px" }}>
                Contract Ready checklist (the Contract workspace completes the transaction; this is a handoff, not contract software)
              </div>
              <div style={{ fontSize: "12px", color: "#E2E8F0", lineHeight: 1.9 }} data-testid="contract-ready-checklist">
                <div>✓ Agreed price: {moneyOrUnknown(latestOutcome.snapshot.currentOffer)} (from the Agreement Reached record)</div>
                <div>✓ Property address: {formatAddress(contact)}</div>
                {CONTRACT_CHECKLIST_ITEMS.map((item) => (
                  <label key={item.key} style={{ display: "flex", alignItems: "center", gap: "8px", cursor: contractChecklistBusy ? "not-allowed" : "pointer" }}>
                    <input
                      type="checkbox"
                      data-testid={`contract-ready-item-${item.key}`}
                      checked={contractReadyChecklistRecord?.items[item.key] ?? false}
                      disabled={contractChecklistBusy !== null}
                      onChange={(e) => handleToggleContractReadyItem(item.key, e.target.checked)}
                    />
                    {item.label}
                    {contractChecklistBusy === item.key ? <Loader2 size={11} className="animate-spin" /> : null}
                  </label>
                ))}
              </div>
              {contractChecklistError ? (
                <div data-testid="contract-ready-checklist-error" style={{ fontSize: "11px", color: "#EF4444", marginTop: "8px" }}>{contractChecklistError}</div>
              ) : null}
              <div style={{ fontSize: "10px", color: "#475569", marginTop: "8px" }}>
                Checklist progress is durable and scoped to this agreed price and property address — it does not carry over to a different agreement or property. The Contract workspace completes the actual transaction; this checklist is a handoff aid only.
              </div>
              {/* B9-04 / INV-59 -- ADDITIVE ONLY. A single link to the new,
                  dedicated Contract Workspace; nothing above this line in
                  the existing banner is changed, removed, or recomputed. */}
              <div style={{ marginTop: "10px" }}>
                {/* Part 4 (plan v3 G9, SellerCallWorkspace checklist link): carries `?deal=`, so the Contract Workspace opens
                    THIS deal, also when the seller has two deals. */}
                <Link
                  to={dealBarOppId !== null ? contractWorkspaceHref(contactId, dealBarOppId) : `/contacts/${contactId}/contract`}
                  data-testid="open-contract-workspace-link"
                  style={{ fontSize: "11px", color: "#22C55E", textDecoration: "none", fontWeight: 600 }}
                >
                  Open Contract Ready workspace →
                </Link>
              </div>
            </div>
          ) : null}

          {screen.state === "unresolved" ? (
            <Notice
              tone="warn"
              title="Underwriting has not resolved"
              body={"Waiting for " + screen.missingLabels.join(", ") + ". Known facts above are shown regardless."}
            />
          ) : null}

          {/* B8-08 / INV-51 — live negotiation. Two operator inputs
              (Seller Position, Current Offer); Target/Max/Spread are
              rendered above in the sticky DealBar from the SAME board8/
              expectedSpread objects computed once for this page -- no
              second display of the same figures, no recomputation of any
              of them here. This panel's only job is the inputs and the
              above-Max warning/bounded-action flow. */}
          <div
            data-testid="negotiation-panel"
            style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px", marginTop: "8px" }}
          >
            <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Negotiation</div>
            <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", marginBottom: negotiationPosition ? "14px" : 0 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "11px", color: "#64748B" }}>
                Seller price
                {/* Captain walkthrough 2026-11-30: one figure everywhere -- the CONFIRMED Seller price. A seller counter is
                    entered once, on Offer Strategy (the same draft and save as before); the initial price at Price
                    expectations. */}
                <span data-testid="negotiation-seller-price" style={{ fontSize: "15px", fontWeight: 700, color: "#E2E8F0" }}>{sellerPriceNow !== null ? money(sellerPriceNow) : "Not recorded yet"}</span>
                {/* Kept as narrow as the box it replaces (150 px), so Current Offer and the fields below keep their places. */}
                <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "4px", width: "150px" }}>
                  <button type="button" data-testid="negotiation-go-counter" onClick={() => { conversationNav.current?.pushScroll(); document.querySelector<HTMLElement>('[data-testid="sc-activity-offer"]')?.click(); requestAnimationFrame(() => focusTestId("os-counter")); }} style={{ ...COMPACT_LINK_STYLE, whiteSpace: "normal", textAlign: "left" }}>Enter a counter (Offer Strategy)</button>
                  {sellerPriceNow === null ? <button type="button" data-testid="negotiation-go-price" onClick={goToPriceQuestion} style={{ ...COMPACT_LINK_STYLE, whiteSpace: "normal", textAlign: "left" }}>Enter the price (Price expectations)</button> : null}
                </span>
                {/* Jess Gate, 2026-09-06: truthful feedback for an INVALID
                    entry, distinct from an EMPTY one -- empty renders no
                    message at all (the placeholder already says "Not yet
                    entered"); only a typed-but-unusable value gets this
                    line, and the value withheld from every downstream
                    calculation is proven by `sellerPosition` above being
                    `null` for both cases. */}
                {sellerPositionParsed.kind === "invalid" ? (
                  <span data-testid="negotiation-seller-position-error" style={{ color: "#EF4444", fontSize: "10px" }}>
                    {sellerPositionParsed.reason}
                  </span>
                ) : null}
                {/* Captain 2026-11-25: earlier Seller price figures stay visible as history. */}
                {earlierSellerPrices(sellerPriceHist).length > 0 ? (
                  <span data-testid="negotiation-seller-price-history" style={{ color: "#94A3B8", fontSize: "10px" }}>
                    Earlier: {earlierSellerPrices(sellerPriceHist).map((e) => `${money(e.price)} (${new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })})`).join(", ")}
                  </span>
                ) : null}
                {/* Board 14-13 autosave: Seller Position saves on its own when the field is left or on Enter. */}
                <SaveStatusLine testid="negotiation-seller-position-save-status" unsaved={saveEnabled ? SAVED_AT_SUMMARY : undefined} status={spStatus} dirty={spDirty} problem={null} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "11px", color: "#64748B" }}>
                Current Offer
                <input
                  data-testid="negotiation-current-offer-input"
                  value={currentOfferInput}
                  onChange={(e) => handleCurrentOfferChange(e.target.value)}
                  onBlur={(e) => { if (isLifecycleBlur(e.currentTarget)) return; void commitCurrentOffer(); }}
                  readOnly={offerSaves.isLocked(dealBarOppId)}
                  disabled={sellerLoading}
                  placeholder="Not yet entered — IAOS never sets this"
                  style={{
                    background: "#0D1B3E", border: "1px solid #1E293B", borderRadius: "6px",
                    padding: "8px 10px", color: "#E2E8F0", fontSize: "13px", width: "220px",
                  }}
                />
                {currentOfferParsed.kind === "invalid" ? (
                  <span data-testid="negotiation-current-offer-error" style={{ color: "#EF4444", fontSize: "10px" }}>
                    {currentOfferParsed.reason}
                  </span>
                ) : null}
                {/* INV-70 / B9-07A Phase 2 -- truthful, minimal status for the
                    background Opportunity write. Silent when idle: a
                    successful sync is not something the operator needs to
                    be told about on every blur, matching this page's
                    existing philosophy that GHL is the sole system of
                    record and the screen states only what differs from
                    "working as expected." */}
                {offerSaves.statusFor(dealBarOppId, currentOffer) === "saving" ? (
                  <span data-testid="current-offer-write-saving" style={{ color: "#64748B", fontSize: "10px" }}>
                    Saving Current Offer…
                  </span>
                ) : null}
                {offerSaves.unresolvedMessage(dealBarOppId) !== null ? (
                  <span data-testid="current-offer-unresolved" style={{ color: "#F59E0B", fontSize: "10px", maxWidth: "220px" }}>
                    {offerSaves.unresolvedMessage(dealBarOppId)}{" "}
                    <button
                      type="button"
                      data-testid="current-offer-check-again"
                      onClick={() => { void handleCheckOfferAgain(); }}
                      disabled={checkingOffer}
                      style={{ background: "none", border: "1px solid #F59E0B", borderRadius: "4px", color: "#F59E0B", fontSize: "10px", padding: "1px 6px", cursor: checkingOffer ? "wait" : "pointer" }}
                    >
                      {checkingOffer ? "Checking…" : "Check again"}
                    </button>
                  </span>
                ) : null}
                {shownOfferMsg ? (
                  <span data-testid="negotiation-current-offer-not-ready" role="alert" style={{ color: "#F59E0B", fontSize: "10px", maxWidth: "260px" }}>{shownOfferMsg}</span>
                ) : null}
                {offerSaves.failureFor(dealBarOppId, currentOffer) !== null ? (
                  <span data-testid="current-offer-write-error" style={{ color: "#EF4444", fontSize: "10px" }}>
                    {offerSaves.failureFor(dealBarOppId, currentOffer)}
                  </span>
                ) : null}
              </label>
            </div>

            {/* Ordinary within-Max negotiation renders NOTHING further here
                -- no warning, no bounded actions, no override control. */}
            {negotiationPosition && negotiationPosition.status === "above_max" ? (
              negotiationOverrideIsCurrent ? (
                <div
                  data-testid="negotiation-override-acknowledged"
                  style={{
                    display: "flex", gap: "10px", alignItems: "flex-start", padding: "12px 14px",
                    background: "#F59E0B0F", border: "1px solid #F59E0B33", borderRadius: "8px",
                  }}
                >
                  <AlertTriangle size={16} style={{ color: "#F59E0B", flexShrink: 0, marginTop: "1px" }} />
                  <div style={{ fontSize: "12px", color: "#E2E8F0", lineHeight: 1.6 }}>
                    <strong style={{ color: "#F59E0B" }}>Overridden — proceeding {money(negotiationOverride!.amountAboveMaxAtOverride)} above Max.</strong>
                    <div style={{ color: "#94A3B8", marginTop: "3px" }}>Reason: {negotiationOverride!.reason}</div>
                    <div style={{ color: "#64748B", marginTop: "2px", fontSize: "11px" }}>
                      Acknowledged by {negotiationOverride!.operator ?? "an unidentified session actor (no authenticated operator identity in this build)"} at {negotiationOverride!.at}.
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  data-testid="negotiation-above-max-warning"
                  style={{
                    display: "flex", flexDirection: "column", gap: "10px", padding: "12px 14px",
                    background: "#EF44440F", border: "1px solid #EF444444", borderRadius: "8px",
                  }}
                >
                  <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
                    <AlertTriangle size={16} style={{ color: "#EF4444", flexShrink: 0, marginTop: "1px" }} />
                    <div style={{ fontSize: "13px", color: "#E2E8F0", lineHeight: 1.6 }}>
                      <strong style={{ color: "#EF4444" }}>
                        Current Offer is {money(negotiationPosition.amountAboveMax)} above Max Supported Offer.
                      </strong>
                      <div style={{ color: "#94A3B8", marginTop: "3px", fontSize: "12px" }}>
                        Proceeding at this price gives up {money(negotiationPosition.amountAboveMax)} of the
                        wholesaler's minimum acceptable economics under current assumptions.
                      </div>
                    </div>
                  </div>

                  {!warningDismissed ? (
                    <>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button
                          data-testid="negotiation-action-keep-negotiating"
                          onClick={handleKeepNegotiating}
                          style={{ ...COMPACT_BUTTON_STYLE, cursor: "pointer" }}
                        >
                          Keep Negotiating
                        </button>
                        <Link
                          to={`/contacts/${contactId}/underwriting`}
                          data-testid="negotiation-action-review-assumptions"
                          style={COMPACT_LINK_STYLE}
                        >
                          Review Assumptions
                        </Link>
                        <button
                          data-testid="negotiation-action-cancel"
                          onClick={handleCancelAboveMax}
                          style={{ ...COMPACT_BUTTON_STYLE, cursor: "pointer", borderColor: "rgba(239,68,68,0.35)", color: "#EF4444", background: "rgba(239,68,68,0.08)" }}
                        >
                          Cancel
                        </button>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "6px", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                        <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", color: "#94A3B8" }}>
                          <input
                            type="checkbox"
                            data-testid="negotiation-override-acknowledge-checkbox"
                            checked={overrideAcknowledged}
                            onChange={(e) => setOverrideAcknowledged(e.target.checked)}
                          />
                          I acknowledge this offer exceeds Max Supported Offer and intend to proceed anyway.
                        </label>
                        <textarea
                          data-testid="negotiation-override-reason-input"
                          value={overrideReasonDraft}
                          onChange={(e) => setOverrideReasonDraft(e.target.value)}
                          placeholder="Reason for proceeding above Max (required)"
                          rows={2}
                          style={{
                            background: "#0D1B3E", border: "1px solid #1E293B", borderRadius: "6px",
                            padding: "8px 10px", color: "#E2E8F0", fontSize: "12px", resize: "vertical",
                          }}
                        />
                        {overrideActionError ? (
                          <div style={{ fontSize: "11px", color: "#EF4444" }}>{overrideActionError}</div>
                        ) : null}
                        <button
                          data-testid="negotiation-action-override-continue"
                          onClick={() => void handleOverrideAndContinue()}
                          disabled={!overrideAcknowledged || overrideReasonDraft.trim() === "" || overrideWriteBusy}
                          style={{
                            ...COMPACT_BUTTON_STYLE, alignSelf: "flex-start",
                            cursor: !overrideAcknowledged || overrideReasonDraft.trim() === "" || overrideWriteBusy ? "not-allowed" : "pointer",
                            opacity: !overrideAcknowledged || overrideReasonDraft.trim() === "" || overrideWriteBusy ? 0.45 : 1,
                            borderColor: "rgba(239,68,68,0.45)", color: "#EF4444", background: "rgba(239,68,68,0.1)",
                          }}
                        >
                          {overrideWriteBusy ? <Loader2 size={12} className="animate-spin" /> : null} Override &amp; Continue
                        </button>
                      </div>
                    </>
                  ) : (
                    <div data-testid="negotiation-warning-dismissed" style={{ fontSize: "11px", color: "#F59E0B" }}>
                      Still {money(negotiationPosition.amountAboveMax)} above Max — not yet acknowledged.{" "}
                      <button
                        data-testid="negotiation-action-reopen"
                        onClick={() => setWarningDismissed(false)}
                        style={{ background: "none", border: "none", color: "#1EC8FF", cursor: "pointer", fontSize: "11px", padding: 0, textDecoration: "underline" }}
                      >
                        Decide now
                      </button>
                    </div>
                  )}
                </div>
              )
            ) : null}
          </div>

          {/* Seller Workspace Part 4 (plan v3 Finish Call): the EXISTING contact call log (CallLogControl, its own durable
              call-log writer) and the EXISTING conversation outcome panel, together on Seller Call. Logging a call
              (No Answer, Voicemail, ...) records the call only -- never a seller response, an outcome or an agreement;
              Accept / Follow-Up / Pass stay in the outcome panel below. Set Callback stays on the contact page. */}
          <section data-testid="finish-call" aria-label={FINISH_CALL_HEADING} style={{ marginTop: "8px" }}>
          <div data-testid="finish-call-heading" style={{ fontSize: "13px", fontWeight: 700, color: "#E2E8F0" }}>{FINISH_CALL_HEADING}</div>
          <div data-testid="finish-call-purpose" style={{ fontSize: "11px", color: "#94A3B8", marginTop: "2px" }}>{FINISH_CALL_PURPOSE}</div>
          <CallLogControl
            contactId={contactId}
            notes={notes}
            onAttempt={() => {}}
            onNoteWritten={() => setRereadTick((t) => t + 1)}
            onOpenCallback={() => { window.open(`/contacts/${encodeURIComponent(contactId)}`, "_blank", "noopener"); }}
          />
          {/* B8-10 / INV-53 — bounded call outcomes. Accept, Follow-Up,
              and Pass are docs/SELLER_ACQUISITION_WORKFLOW.md's own three
              words, never a new call-status universe -- see the module
              header for the exact write boundary (notes.create,
              scheduleCallbackGated, setLastCallAttempt only; never a
              Board 4 disposition field). */}
          <div
            data-testid="call-outcome-panel"
            style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px", marginTop: "8px" }}
          >
            <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "4px" }}>{CONVERSATION_OUTCOME_HEADING}</div>
            <div data-testid="conversation-outcome-purpose" style={{ fontSize: "11px", color: "#94A3B8", marginBottom: "4px" }}>{CONVERSATION_OUTCOME_PURPOSE}</div>
            {/* B14-12 — what this panel records, and where a dial result
                (no conversation) goes instead. Copy: call-outcome-copy.ts. */}
            <div data-testid="call-outcome-subheading" style={{ fontSize: "11px", color: "#64748B", marginBottom: "4px", lineHeight: 1.5 }}>
              {CONVERSATION_OUTCOME_SUBHEADING} {GHL_CALL_LOGGING_LINE}
            </div>
            <div style={{ fontSize: "11px", marginBottom: "10px" }}>
              {/* Part 4: the call log is now on this page (Finish Call, above). */}
              <button type="button" data-testid="call-outcome-dial-result-pointer" onClick={() => { focusTestId("call-log"); }}
                style={{ background: "none", border: "none", padding: 0, color: "#1EC8FF", fontSize: "11px", cursor: "pointer", textAlign: "left" }}>
                {FINISH_CALL_LOG_POINTER}
              </button>
            </div>
            {/* PR #126 stacked server PR: while this deal's offer or outcome is
                pending or unresolved, say why here -- the server refuses any
                conflicting outcome regardless of these buttons. */}
            {offerSaves.unresolvedMessage(dealBarOppId) !== null ? (
              <div data-testid="outcome-blocked-reason" style={{ fontSize: "11px", color: "#F59E0B", marginBottom: "8px" }}>
                No outcome can be recorded for this deal right now: {offerSaves.unresolvedMessage(dealBarOppId)}
              </div>
            ) : null}
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {!confirmAcceptOffered(latestOutcome?.kind) ? (
                <span data-testid="call-outcome-accept-recorded" style={{ fontSize: "12px", color: "#22C55E", alignSelf: "center" }}>
                  Agreement Reached is recorded -- Confirm Accept is not offered again.
                </span>
              ) : (
              <button
                data-testid="call-outcome-accept-toggle"
                onClick={() => setShowOutcomeForm(showOutcomeForm === "accept" ? null : "accept")}
                disabled={recordingOutcome !== null}
                title={
                  currentOffer === null
                    ? "Enter a Current Offer above before recording acceptance"
                    : readiness?.effectiveStatus !== "OFFER_READY"
                      ? "This deal is not yet Offer Ready"
                      : undefined
                }
                style={{ ...COMPACT_BUTTON_STYLE, borderColor: "rgba(34,197,94,0.4)", color: "#22C55E", background: "rgba(34,197,94,0.08)" }}
              >
                Accept
              </button>
              )}
              <button
                data-testid="call-outcome-follow-up-toggle"
                onClick={() => setShowOutcomeForm(showOutcomeForm === "follow_up" ? null : "follow_up")}
                disabled={recordingOutcome !== null}
                style={COMPACT_BUTTON_STYLE}
              >
                Follow-Up
              </button>
              <button
                data-testid="call-outcome-pass-toggle"
                onClick={() => setShowOutcomeForm(showOutcomeForm === "pass" ? null : "pass")}
                disabled={recordingOutcome !== null}
                style={{ ...COMPACT_BUTTON_STYLE, borderColor: "rgba(239,68,68,0.35)", color: "#EF4444", background: "rgba(239,68,68,0.08)" }}
              >
                Pass
              </button>
            </div>

            {showOutcomeForm === "accept" && confirmAcceptOffered(latestOutcome?.kind) ? (
              <div style={{ marginTop: "10px", paddingTop: "10px", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                {currentOffer === null ? (
                  <div style={{ fontSize: "12px", color: "#F59E0B" }}>
                    Enter a Current Offer in the Negotiation panel above before recording acceptance.
                  </div>
                ) : readiness?.effectiveStatus !== "OFFER_READY" ? (
                  /* Jess Gate correction, 2026-09-06 -- ACCEPT MUST NOT BYPASS
                     OFFER READINESS. A Current Offer alone used to be
                     sufficient here, which let NOT_READY/REVIEW_NEEDED
                     economics become "Agreement Reached" and expose
                     Contract Ready. `readiness.effectiveStatus` (never the
                     raw `readiness.status`) is the one gate: it stays
                     exactly `status` unless a legitimate human OVERRIDDEN
                     action elevated it (offer-readiness.ts's own rule),
                     so a real override still unlocks Accept -- this only
                     blocks NOT_READY/REVIEW_NEEDED that were never
                     overridden. Follow-Up and Pass are UNCHANGED by this
                     gate -- neither reads `readiness` at all. */
                  <div data-testid="call-outcome-accept-not-ready" style={{ fontSize: "12px", color: "#F59E0B" }}>
                    This deal is not yet Offer Ready -- acceptance is unavailable until Offer Readiness reaches OFFER_READY.
                    {aboveMaxPending && !aboveMaxPending.acknowledged ? <div data-testid="call-outcome-accept-above-max" style={{ marginTop: "4px" }}>The Current Offer is also {money(aboveMaxPending.amount)} above Max: acknowledging that does not make the deal Offer Ready.</div> : null}
                  </div>
                ) : aboveMaxPending && !aboveMaxPending.acknowledged ? (
                  /* Part 3 (plan G7): an above-Max Current Offer awaiting its acknowledgement blocks Accept, and says so. */
                  <div data-testid="call-outcome-accept-above-max" style={{ fontSize: "12px", color: "#F59E0B" }}>
                    The Current Offer ({money(currentOffer)}) is {money(aboveMaxPending.amount)} above Max. Acknowledge the above-Max offer with a reason (Offer Strategy or the Negotiation panel) before recording acceptance.
                  </div>
                ) : acceptSalesReason ? (
                  <div data-testid="call-outcome-accept-sales" style={{ fontSize: "12px", color: "#F59E0B" }}>
                    {acceptSalesReason}
                  </div>
                ) : (
                  <div style={{ fontSize: "12px", color: "#94A3B8", marginBottom: "8px" }}>
                    Records the seller's acceptance of the current Current Offer ({money(currentOffer)}).
                  </div>
                )}
                <button
                  data-testid="call-outcome-accept-confirm"
                  onClick={() => void handleRecordOutcome("accept")}
                  disabled={recordingOutcome !== null || !acceptNow.available}
                  style={{
                    ...COMPACT_BUTTON_STYLE, borderColor: "rgba(34,197,94,0.4)", color: "#22C55E", background: "rgba(34,197,94,0.08)",
                    opacity: !acceptNow.available ? 0.45 : 1,
                    cursor: recordingOutcome !== null || !acceptNow.available ? "not-allowed" : "pointer",
                  }}
                >
                  {recordingOutcome === "accept" ? <Loader2 size={12} className="animate-spin" /> : null} Confirm Accept
                </button>
              </div>
            ) : null}

            {showOutcomeForm === "follow_up" ? (
              <div style={{ marginTop: "10px", paddingTop: "10px", borderTop: "1px solid rgba(255,255,255,0.06)", display: "flex", flexDirection: "column", gap: "8px", maxWidth: "320px" }}>
                <label style={{ fontSize: "12px", color: "#94A3B8" }}>
                  Follow-up date/time
                  <input
                    type="datetime-local"
                    data-testid="call-outcome-follow-up-at"
                    value={followUpAtInput}
                    onChange={(e) => setFollowUpAtInput(e.target.value)}
                    style={{ display: "block", marginTop: "4px", background: "#0D1B3E", border: "1px solid #1E293B", borderRadius: "6px", padding: "8px 10px", color: "#E2E8F0", fontSize: "13px" }}
                  />
                </label>
                <div data-testid="call-outcome-follow-up-consequence" style={{ fontSize: "11px", color: "#94A3B8", lineHeight: 1.5 }}>
                  {SELLER_CALL_FOLLOW_UP_CONSEQUENCE}
                </div>
                <button
                  data-testid="call-outcome-follow-up-confirm"
                  onClick={() => void handleRecordOutcome("follow_up")}
                  disabled={recordingOutcome !== null || followUpAtInput.trim() === ""}
                  style={{
                    ...COMPACT_BUTTON_STYLE, alignSelf: "flex-start",
                    opacity: followUpAtInput.trim() === "" ? 0.45 : 1, cursor: recordingOutcome !== null || followUpAtInput.trim() === "" ? "not-allowed" : "pointer",
                  }}
                >
                  {recordingOutcome === "follow_up" ? <Loader2 size={12} className="animate-spin" /> : null} Confirm Follow-Up
                </button>
              </div>
            ) : null}

            {showOutcomeForm === "pass" ? (
              <div style={{ marginTop: "10px", paddingTop: "10px", borderTop: "1px solid rgba(255,255,255,0.06)", display: "flex", flexDirection: "column", gap: "8px" }}>
                <textarea
                  data-testid="call-outcome-pass-reason"
                  value={passReasonInput}
                  onChange={(e) => setPassReasonInput(e.target.value)}
                  placeholder="Reason for passing (required)"
                  rows={2}
                  style={{ background: "#0D1B3E", border: "1px solid #1E293B", borderRadius: "6px", padding: "8px 10px", color: "#E2E8F0", fontSize: "12px", resize: "vertical" }}
                />
                <div data-testid="call-outcome-pass-consequence" style={{ fontSize: "11px", color: "#94A3B8", lineHeight: 1.5 }}>
                  {sellerCallPassConsequence(passCallback === "unknown" ? "unknown"
                    : passCallback ? { text: passCallback.iso ? formatCallbackTime(passCallback.iso) : null } : null)}
                </div>
                <button
                  data-testid="call-outcome-pass-confirm"
                  onClick={() => void handleRecordOutcome("pass")}
                  disabled={recordingOutcome !== null || passReasonInput.trim() === "" || !passCallbackKnown}
                  style={{
                    ...COMPACT_BUTTON_STYLE, alignSelf: "flex-start", borderColor: "rgba(239,68,68,0.45)", color: "#EF4444", background: "rgba(239,68,68,0.1)",
                    opacity: passReasonInput.trim() === "" || !passCallbackKnown ? 0.45 : 1,
                    cursor: recordingOutcome !== null || passReasonInput.trim() === "" || !passCallbackKnown ? "not-allowed" : "pointer",
                  }}
                >
                  {recordingOutcome === "pass" ? <Loader2 size={12} className="animate-spin" /> : null} Confirm Pass
                </button>
              </div>
            ) : null}

            <DraftNotice testid="call-outcome-draft" kept={outcomeDraft.kept && recordingOutcome === null}
              notice={outcomeActionError || recordingOutcome !== null ? null : outcomeDraft.notice} what="outcome" owner="deal" />
            {outcomeActionError ? (
              <div data-testid="call-outcome-error" style={{ marginTop: "8px", fontSize: "11px", color: "#EF4444" }}>{outcomeActionError}</div>
            ) : null}
            {timestampRecovery ? (
              <button
                data-testid="call-timestamp-recover"
                onClick={() => { void handleRecoverCallTimestamp(); }}
                disabled={timestampRecoveryBusy}
                style={{ ...COMPACT_BUTTON_STYLE, marginTop: "8px" }}
              >
                {timestampRecoveryBusy ? <Loader2 size={12} className="animate-spin" /> : null} Check &amp; retry call timestamp
              </button>
            ) : null}
          </div>
          </section>

          {/* Conversation-first hierarchy -- B8-12 / INV-55, Brad-approved
              usability correction (locked 2026-09-07). "The script guides
              the conversation. MSK governs readiness." Suggested Next
              Question is the ONE visually primary element on this route;
              everything else here (Other Useful Questions, the Offer
              Readiness checklist, Known Facts) is deliberately smaller and
              quieter so the two never compete for attention during a live
              call. computeNextBestQuestion / computeQuestionQueue
              (imported, never reimplemented) are the SAME B8-06 engine as
              before -- this section changes presentation, not what
              question gets picked or why.

              Jess Gate correction, INV-69 (2026-09-08): the operator-
              visible label changes from "Next Best Question" to
              "Suggested Next Question", per INV-69's locked content
              framework -- "Use 'Suggested Next Question' for the future
              mapping; do not imply live-conversation AI analysis." This
              is a label-only change: the data-testid, the underlying
              engine (computeNextBestQuestion/computeQuestionQueue), the
              selection logic, and every internal symbol name are
              unchanged. */}
          <div
            data-testid="next-best-question-panel"
            style={{
              marginTop: "8px", padding: "20px 22px", borderRadius: "12px",
              background: "linear-gradient(180deg, rgba(30,200,255,0.10), rgba(15,23,42,1))",
              border: "1px solid rgba(30,200,255,0.35)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#1EC8FF", letterSpacing: "0.04em", textTransform: "uppercase" }}>
                Suggested Next Question
              </div>
              <button
                onClick={() => setFullScriptOpen(true)}
                data-testid="view-full-script"
                style={{
                  fontSize: "11px", fontWeight: 600, color: "#94A3B8", background: "transparent",
                  border: "1px solid #334155", borderRadius: "6px", padding: "5px 10px", cursor: "pointer",
                }}
              >
                View Full Script
              </button>
            </div>

            {nextBestQuestion === null ? (
              <div style={{ fontSize: "14px", color: "#64748B", lineHeight: 1.6 }}>
                Underwriting must resolve before a question can be set.
              </div>
            ) : nextBestQuestion.kind === "offer_ready" && openStepInstruction(nextStep) !== null ? (
              /* B15-30 (Captain REVISE 2026-11-19): one consistent instruction. Effective Offer Ready here can come
                 from an override while an input is still missing; the Next action's own step is shown instead of
                 "move to presenting the offer". Readiness and the offer approval rules are unchanged. */
              <div data-testid="next-best-question-open-step" style={{ fontSize: "15px", color: "#F59E0B", fontWeight: 600, lineHeight: 1.6 }}>
                {openStepInstruction(nextStep)}
              </div>
            ) : nextBestQuestion.kind === "offer_ready" ? (
              <div style={{ fontSize: "16px", color: "#22C55E", fontWeight: 700, lineHeight: 1.6 }}>
                {nextBestQuestion.message}
              </div>
            ) : nextBestQuestion.kind === "operator_only" ? (
              <div data-testid="next-best-question-operator-only" style={{ fontSize: "15px", color: "#94A3B8", fontWeight: 600, lineHeight: 1.6 }}>
                {nextBestQuestion.message}
              </div>
            ) : (
              <div>
                <div style={{ fontSize: "19px", color: "#F8FAFC", fontWeight: 700, lineHeight: 1.4 }}>
                  {nextBestQuestion.question}
                </div>
                <div style={{ fontSize: "12px", color: "#94A3B8", lineHeight: 1.5, marginTop: "8px" }}>
                  Why it matters: {nextBestQuestion.whyItMatters}
                </div>
                <div style={{ fontSize: "11px", color: "#64748B", fontStyle: "italic", marginTop: "10px" }}>
                  Suggested — say it your way.
                </div>
              </div>
            )}

            {/* Other Useful Questions -- item 2 of the required hierarchy.
                Deliberately smaller and lower-contrast than the question
                above: relevant alternatives and follow-ups, never
                competing for primary attention. Same queue, everything
                after index 0. */}
            {otherUsefulQuestions.length > 0 ? (
              <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid rgba(148,163,184,0.15)" }}>
                <div style={{ fontSize: "11px", fontWeight: 700, color: "#64748B", marginBottom: "8px" }}>
                  Other Useful Questions
                </div>
                <ul data-testid="other-useful-questions" style={{ margin: 0, padding: 0, listStyle: "none" }}>
                  {otherUsefulQuestions.map((q, i) => (
                    <li key={i} style={{ fontSize: "12px", color: "#94A3B8", lineHeight: 1.5, padding: "4px 0" }}>
                      • {q.question}
                    </li>
                  ))}
                </ul>
                <div style={{ fontSize: "11px", color: "#475569", fontStyle: "italic", marginTop: "6px" }}>
                  Suggested — say it your way.
                </div>
              </div>
            ) : null}
          </div>

          {/* Board 15 / Pass 1 F34 (INV-103) — the operator's underwriting
              checklist. Deliberately OUTSIDE the Suggested Next Question card
              and styled as a to-do, not a question to read aloud. */}
          {operatorChecklist.length > 0 ? (
            <div data-testid="operator-underwriting-checklist" style={{
              marginTop: "12px", padding: "14px 18px", borderRadius: "10px",
              background: "#0F172A", border: "1px dashed #334155",
            }}>
              <div style={{ fontSize: "11px", fontWeight: 700, color: "#94A3B8", marginBottom: "6px" }}>
                Your underwriting checklist — not for the seller
              </div>
              <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
                {operatorChecklist.map((q, i) => (
                  <li key={i} style={{ fontSize: "12px", color: "#94A3B8", lineHeight: 1.5, padding: "3px 0" }}>
                    ☐ {q.question}
                  </li>
                ))}
              </ul>
              <div style={{ fontSize: "11px", color: "#475569", marginTop: "6px" }}>
                Handle these in Underwriting (ARV, repairs, deal assumptions). Don't ask the seller.
              </div>
            </div>
          ) : null}

          {/* Repairs approval (Jess ruling + Captain GO, 2026-11-20) -- a full-width block BEFORE the two-column grid, never a
              grid item (inserting one shifted the grid's pairing and overflowed at 480-640px; B15-44): the deal's repair total, whether it is approved for
              THIS deal and amount, and -- for a recorded total with no matching approval (a direct GHL entry, an older
              save, an edited amount) -- ONE deliberate Confirm of the amount shown. */}
          {pipeline.repairApproval ? (
            <div data-testid="repairs-approval-panel" data-state={pipeline.repairApproval.kind}
              style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px", marginTop: "16px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Repairs</div>
              <div data-testid="repairs-approval-status" style={{ fontSize: "13px", color: "#E2E8F0", marginBottom: pipeline.repairApproval.kind === "unconfirmed" ? "12px" : 0 }}>
                {pipeline.repairApproval.kind === "approved" ? (
                  <>{exactMoney(pipeline.repairApproval.amount)} <span style={{ color: "#22C55E", marginLeft: "8px" }}>✓ Approved for this deal{pipeline.repairApproval.source === "legacy_contact" ? " (contact record)" : pipeline.repairApproval.evidence?.kind === "confirmed_existing" ? " (confirmed here)" : " (Underwriting approval)"}</span></>
                ) : pipeline.repairApproval.kind === "unconfirmed" ? (
                  <>{exactMoney(pipeline.repairApproval.amount)} <span style={{ color: "#F59E0B", marginLeft: "8px" }}>is on this deal, not yet confirmed as approved</span></>
                ) : pipeline.repairApproval.kind === "pending" ? (
                  /* Bones R3 ACCEPT wording; Check again is on Underwriting only. No Confirm is offered here. */
                  <>{pipeline.repairApproval.amount !== null ? <>{exactMoney(pipeline.repairApproval.amount)} </> : null}<span data-testid="repairs-approval-pending" data-stage={pipeline.repairApproval.stage} style={{ color: "#F59E0B", marginLeft: pipeline.repairApproval.amount !== null ? "8px" : 0 }}>{
                    pipeline.repairApproval.stage === "saving" ? "Saving repair estimate…"
                      : pipeline.repairApproval.stage === "verification" ? "Verification pending"
                        : pipeline.repairApproval.stage === "review" ? "Repair save needs review. Do not retry this approval."
                          : "Repair approval could not be verified"}</span></>
                ) : (
                  <span style={{ color: "#94A3B8" }}>No repair total on this deal yet -- enter Estimated Repairs in Underwriting.</span>
                )}
              </div>
              {pipeline.repairApproval.kind === "unconfirmed" ? (
                <button onClick={handleConfirmRepairsTotal} disabled={repairsConfirmBusy} data-testid="confirm-repairs-total"
                  style={{ ...COMPACT_BUTTON_STYLE, opacity: repairsConfirmBusy ? 0.45 : 1, cursor: repairsConfirmBusy ? "not-allowed" : "pointer" }}>
                  {repairsConfirmBusy ? <Loader2 size={12} className="animate-spin" /> : null} Confirm {exactMoney(pipeline.repairApproval.amount)} as this deal's repair total
                </button>
              ) : null}
              {repairsConfirmError ? (
                <div data-testid="repairs-confirm-error" role="alert" style={{ marginTop: "8px", fontSize: "11px", color: "#EF4444" }}>{repairsConfirmError}</div>
              ) : null}
            </div>
          ) : null}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px", marginTop: "16px" }}>
            <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Known facts</div>
              {/* Pass 1 F32 (Jess, 2026-10-23): ARV and Repairs are stated once,
                  in the sticky deal bar above (same values); this card keeps
                  Seller Ask, which the bar does not show. */}
              <div style={{ fontSize: "13px", color: "#E2E8F0", lineHeight: 1.8 }}>
                <div>Seller Ask: {screen.known.askingPrice !== null ? screen.known.askingPrice.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) : "Not yet established"}</div>
              </div>
            </div>

            {/* What We Still Need / Offer Readiness -- item 3 of the
                required hierarchy. Compact list, not paragraph text; all
                six categories shown, satisfied ones checkmarked rather
                than disappearing. Reads the SAME `readiness` ReadinessBadge
                above renders -- no second computation. */}
            {readiness ? (
              <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }}>
                <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>
                  What We Still Need / Offer Readiness
                </div>
                <OfferReadinessChecklist readiness={latestOutcome?.kind === "accept" ? readiness : newOfferReadiness ?? readiness} />
              </div>
            ) : null}

            {/* B8-13 / INV-68 — Property identity. Determination mechanism
                per the locked addendum: explicit operator confirmation,
                tied to the address on file at confirmation time. Reads
                `propertyIdentityConfirmation` (stale-checked against the
                CURRENT `formatAddress(contact)`, above) -- never a second
                confirmation state. */}
            <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }} data-testid="property-identity-panel">
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Property identity</div>
              <div style={{ fontSize: "13px", color: "#E2E8F0", marginBottom: "12px" }} data-testid="property-identity-status">
                {formatAddress(contact)}
                {propertyIdentityConfirmation ? (
                  <span style={{ color: "#22C55E", marginLeft: "8px" }}>✓ Confirmed {new Date(propertyIdentityConfirmation.at).toLocaleDateString()}</span>
                ) : (
                  <span style={{ color: "#94A3B8", marginLeft: "8px" }}>— not yet confirmed</span>
                )}
              </div>
              {!propertyIdentityConfirmation ? (
                <button
                  onClick={handleConfirmPropertyIdentity}
                  disabled={propertyIdentityBusy || formatAddress(contact) === "—"}
                  data-testid="confirm-property-identity"
                  style={{ ...COMPACT_BUTTON_STYLE, opacity: propertyIdentityBusy || formatAddress(contact) === "—" ? 0.45 : 1, cursor: propertyIdentityBusy ? "not-allowed" : "pointer" }}
                >
                  {propertyIdentityBusy ? <Loader2 size={12} className="animate-spin" /> : null} Confirm this is the right property
                </button>
              ) : (
                // Jess Gate correction, 2026-09-08: withdraw an incorrect
                // confirmation without needing the address to change.
                <button
                  onClick={handleWithdrawPropertyIdentity}
                  disabled={propertyIdentityWithdrawBusy}
                  data-testid="withdraw-property-identity"
                  style={{ ...COMPACT_LINK_STYLE, opacity: propertyIdentityWithdrawBusy ? 0.6 : 1, cursor: propertyIdentityWithdrawBusy ? "not-allowed" : "pointer" }}
                >
                  {propertyIdentityWithdrawBusy ? <Loader2 size={12} className="animate-spin" /> : null} Withdraw confirmation
                </button>
              )}
              {propertyIdentityError ? (
                <div data-testid="property-identity-error" style={{ marginTop: "8px", fontSize: "11px", color: "#EF4444" }}>{propertyIdentityError}</div>
              ) : null}
            </div>

            {/* B8-13 / INV-68 — Transaction assumptions. Determination
                mechanism per the locked addendum: three named sub-facts,
                each recorded or explicitly marked None -- never left
                blank. */}
            <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }} data-testid="transaction-assumptions-panel">
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Transaction assumptions</div>
              {/* Board 14-13 autosave + v2 (Jess, 2026-10-10): always editable, saved when a field is left, on Enter, or
                  when None known is ticked. A partly answered section is saved as it stands and stays incomplete. */}
              <div style={{ fontSize: "12px", marginBottom: "8px" }} data-testid="transaction-assumptions-status">
                {transactionAssumptionsLatest === null ? (
                  <span style={{ color: "#64748B" }}>Not yet recorded.</span>
                ) : transactionAssumptionsLatest.complete ? (
                  <span style={{ color: "#22C55E" }}>✓ Complete. Recorded {new Date(transactionAssumptionsLatest.at).toLocaleDateString()}.</span>
                ) : (
                  <span style={{ color: "#F59E0B" }}>
                    Partly answered (saved {new Date(transactionAssumptionsLatest.at).toLocaleDateString()}). Not complete for Offer Readiness until each item
                    has an answer or None known. Still needed: {[
                      transactionAssumptionsLatest.transactionStructure.kind === "unanswered" ? "structure" : null,
                      transactionAssumptionsLatest.closingPossession.kind === "unanswered" ? "closing/possession" : null,
                      transactionAssumptionsLatest.titleComplications.kind === "unanswered" ? "title" : null,
                    ].filter(Boolean).join(", ")}.
                  </span>
                )}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ fontSize: "11px", color: "#94A3B8", marginBottom: "-4px" }}>How the deal is structured (e.g. standard assignment)</div>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    <input
                      data-testid="transaction-structure-input"
                      value={transactionStructureInput}
                      onChange={(e) => setTransactionStructureInput(e.target.value)}
                      onBlur={(e) => { if (isLifecycleBlur(e.currentTarget)) return; saveTransactionAssumptions(); }}
                      onKeyDown={saveOnEnter(() => saveTransactionAssumptions())}
                      disabled={sellerLoading || transactionStructureNone}
                      placeholder="Transaction structure"
                      style={{ ...COMPACT_LINK_STYLE, background: "rgba(255,255,255,0.04)", flex: 1, cursor: "text" }}
                    />
                    <label style={{ fontSize: "11px", color: "#94A3B8", display: "flex", alignItems: "center", gap: "4px" }}>
                      <input type="checkbox" data-testid="transaction-structure-none" checked={transactionStructureNone} disabled={sellerLoading}
                        onChange={(e) => { setTransactionStructureNone(e.target.checked); saveTransactionAssumptions({ structureNone: e.target.checked }); }} /> None known
                    </label>
                  </div>
                  <div style={{ fontSize: "11px", color: "#94A3B8", marginBottom: "-4px" }}>Closing and move-out (possession) expectations</div>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    <input
                      data-testid="transaction-closing-input"
                      value={closingPossessionInput}
                      onChange={(e) => setClosingPossessionInput(e.target.value)}
                      onBlur={(e) => { if (isLifecycleBlur(e.currentTarget)) return; saveTransactionAssumptions(); }}
                      onKeyDown={saveOnEnter(() => saveTransactionAssumptions())}
                      disabled={sellerLoading || closingPossessionNone}
                      placeholder="Closing/possession expectations"
                      style={{ ...COMPACT_LINK_STYLE, background: "rgba(255,255,255,0.04)", flex: 1, cursor: "text" }}
                    />
                    <label style={{ fontSize: "11px", color: "#94A3B8", display: "flex", alignItems: "center", gap: "4px" }}>
                      <input type="checkbox" data-testid="transaction-closing-none" checked={closingPossessionNone} disabled={sellerLoading}
                        onChange={(e) => { setClosingPossessionNone(e.target.checked); saveTransactionAssumptions({ closingNone: e.target.checked }); }} /> None known
                    </label>
                  </div>
                  <div style={{ fontSize: "11px", color: "#94A3B8", marginBottom: "-4px" }}>Known title problems (liens, heirs, probate)</div>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    <input
                      data-testid="transaction-title-input"
                      value={titleComplicationsInput}
                      onChange={(e) => setTitleComplicationsInput(e.target.value)}
                      onBlur={(e) => { if (isLifecycleBlur(e.currentTarget)) return; saveTransactionAssumptions(); }}
                      onKeyDown={saveOnEnter(() => saveTransactionAssumptions())}
                      disabled={sellerLoading || titleComplicationsNone}
                      placeholder="Known title complications"
                      style={{ ...COMPACT_LINK_STYLE, background: "rgba(255,255,255,0.04)", flex: 1, cursor: "text" }}
                    />
                    <label style={{ fontSize: "11px", color: "#94A3B8", display: "flex", alignItems: "center", gap: "4px" }}>
                      <input type="checkbox" data-testid="transaction-title-none" checked={titleComplicationsNone} disabled={sellerLoading}
                        onChange={(e) => { setTitleComplicationsNone(e.target.checked); saveTransactionAssumptions({ titleNone: e.target.checked }); }} /> None known
                    </label>
                  </div>
                <SaveStatusLine testid="transaction-assumptions-save-status" unsaved={saveEnabled ? SAVED_AT_SUMMARY : undefined} status={taStatus} dirty={taDirty} problem={taDraftNow.problem} />
              </div>
            </div>

            {/* B8-13 / INV-68 — Seller price position. Determination
                mechanism per the locked addendum: a price, a
                counterposition, or an explicit documented refusal -- a
                refusal is valid evidence and must not remain UNKNOWN. */}
            <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }} data-testid="seller-price-position-panel">
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Seller price</div>
              {/* Board 14-13 autosave: the price saves when the field is left or on Enter; a refusal is its own one click.
                  A blank field writes nothing. */}
              <div style={{ fontSize: "12px", marginBottom: "8px" }} data-testid="seller-price-position-status">
                {/* Captain walkthrough 2026-11-30: the SAME confirmed Seller price as every other display -- the latest saved
                    entry from any source (a counter included), not only the conversation's own record. */}
                {sellerPriceLatest === null || sellerPriceLatest.kind === "cleared" ? (
                  <span style={{ color: "#64748B" }}>Not yet recorded.</span>
                ) : (
                  <span style={{ color: "#22C55E" }}>
                    ✓ {sellerPriceLatest.kind === "price"
                      ? `${money(sellerPriceLatest.price)} saved ${new Date(sellerPriceLatest.at).toLocaleDateString()}`
                      : `Documented refusal recorded ${new Date(sellerPriceLatest.at).toLocaleDateString()}`}
                  </span>
                )}
                {earlierSellerPrices(sellerPriceHist).length > 0 ? (
                  <div data-testid="seller-price-position-history" style={{ color: "#94A3B8", fontSize: "11px", marginTop: "4px" }}>
                    Earlier: {earlierSellerPrices(sellerPriceHist).map((e) => `${money(e.price)} (${new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })})`).join(", ")}
                  </div>
                ) : null}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {/* One line, no taller than the box it replaces, so the cards beside and below keep their places. */}
                <button type="button" data-testid="seller-price-go-price" onClick={goToPriceQuestion} title="The seller's price is entered once, at Price expectations; a later counter on Offer Strategy." style={{ ...COMPACT_LINK_STYLE, alignSelf: "flex-start" }}>Enter at Price expectations</button>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <button
                    onClick={recordSellerPriceRefused}
                    disabled={sellerLoading || priceStatus.kind === "saving"}
                    data-testid="record-seller-price-refused"
                    style={{ ...COMPACT_LINK_STYLE, opacity: sellerLoading || priceStatus.kind === "saving" ? 0.6 : 1, cursor: sellerLoading || priceStatus.kind === "saving" ? "not-allowed" : "pointer" }}
                  >
                    Seller declined to give a price
                  </button>
                </div>
                <SaveStatusLine testid="seller-price-position-save-status" unsaved={saveEnabled ? SAVED_AT_SUMMARY : undefined} status={priceStatus} dirty={priceDirty} problem={priceDraftNow.problem}
                  kept={priceDraftNow.signature === "refused" ? "The refusal is kept." : undefined} />
              </div>
            </div>

            {/* B8-07 / INV-50 — compact Estimate Repairs entry/resume.
                REUSES Board #6's approved-total carrier and estimator:
                this card shows the SAME `screen.known.repairs` value
                already read above (no second read, no recomputation) and
                links to /contacts/:id/underwriting, the existing
                dedicated surface where the full repair estimator (Not
                Asked/Good/Repair/Replace, category Major/Material,
                session-only row amounts, approved-total persistence)
                already lives. No repair calculation of any kind happens
                on this page. */}
            <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }} data-testid="repairs-entry-panel">
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>Repairs</div>
              <div style={{ fontSize: "13px", color: "#E2E8F0", marginBottom: "12px" }} data-testid="repairs-provenance">
                {screen.known.repairs === null
                  ? "Not yet estimated."
                  : pipeline.repairsSourceIsApprovalGated
                  ? `Approved: ${money(screen.known.repairs)}`
                  : `${money(screen.known.repairs)} on file, not verified as operator-approved.`}
              </div>
              <Link
                to={`/contacts/${contactId}/underwriting`}
                data-testid="seller-call-estimate-repairs-link"
                style={COMPACT_LINK_STYLE}
              >
                <Home size={12} /> {screen.known.repairs !== null ? "Re-estimate repairs in Underwriting" : "Estimate repairs in Underwriting"}
              </Link>
            </div>

            {/* B8-07 / INV-50 — compact Get/View/Import Comps entry
                points. REUSES B7-02's browser-based PropStream handoff
                verbatim (same module, same functions, same session-only
                helper pattern as ContactWorkspace.tsx's own Get Comps) and
                links to /contacts/:id/underwriting for the full ARV comps
                workspace (CSV import, classification, reconciliation,
                Approve/Override) -- no comp engine or appraisal logic of
                any kind exists on this page. */}
            <div style={{ padding: "16px 18px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" }} data-testid="arv-comps-entry-panel">
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#94A3B8", marginBottom: "10px" }}>ARV &amp; Comps</div>
              <div style={{ fontSize: "13px", color: "#E2E8F0", marginBottom: "12px" }} data-testid="arv-provenance">
                {screen.known.arv === null
                  ? "No ARV yet — start with Get Comps."
                  : matchedArvApproval
                  ? `Approved: ${money(screen.known.arv)} (evidence: ${matchedArvApproval.evidenceState})`
                  : latestArvLedgerEntry
                  ? `${money(screen.known.arv)} on file — ledger entry found but does not match this amount; evidence withheld.`
                  : `${money(screen.known.arv)} on file, no approval ledger entry found.`}
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  onClick={handleGetComps}
                  disabled={compsBusy || !compsAddress}
                  data-testid="seller-call-get-comps"
                  title={compsAddress
                    ? `Copies ${compsAddress} and opens PropStream, where you paste it into the property search`
                    : NO_SUBJECT_ADDRESS_REASON}
                  aria-describedby={contact && !compsAddress ? "seller-call-get-comps-reason" : undefined}
                  style={{ ...COMPACT_BUTTON_STYLE, opacity: compsAddress ? 1 : 0.45, cursor: compsBusy || !compsAddress ? "not-allowed" : "pointer", whiteSpace: "nowrap", flexShrink: 0 }}
                >
                  <Copy size={12} /> Get Comps
                </button>
                {/* Pass 1 F44 (Jess, 2026-10-23): the disabled reason is also
                    visible text beside the button once the contact has
                    loaded; the tooltip and the disabled rule are unchanged. */}
                {contact && !compsAddress ? (
                  <span id="seller-call-get-comps-reason" data-testid="seller-call-get-comps-reason"
                    style={{ flex: "1 1 220px", fontSize: "11px", color: "#94A3B8", lineHeight: 1.4, alignSelf: "center" }}>
                    {NO_SUBJECT_ADDRESS_REASON}
                  </span>
                ) : null}
                <Link to={`/contacts/${contactId}/underwriting`} data-testid="seller-call-view-import-comps" style={COMPACT_LINK_STYLE}>
                  <ExternalLink size={12} /> View / Import Comps
                </Link>
              </div>
              {comps && (
                <div
                  data-testid="seller-call-comps-helper"
                  data-comps-clipboard={comps.clipboard}
                  style={{
                    display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap",
                    background: "#0D1B3E", border: "1px solid rgba(30,200,255,0.25)",
                    borderRadius: "8px", padding: "8px 12px", marginTop: "10px", fontSize: "11px", color: "#94A3B8",
                  }}
                >
                  <span style={{ color: comps.clipboard === "copied" ? "#1EC8FF" : "#F59E0B", fontWeight: 600 }}>
                    {comps.clipboard === "copied" ? "Address copied" : "Couldn't copy — copy it here"}
                  </span>
                  <span style={{ color: "#F1F5F9", userSelect: "all" }}>{comps.address}</span>
                  <button onClick={handleCopyAgain} disabled={compsBusy} style={{ ...COMPACT_LINK_STYLE, cursor: compsBusy ? "not-allowed" : "pointer", border: "1px solid rgba(30,200,255,0.35)" }}>
                    <Copy size={11} /> Copy Again
                  </button>
                  <a href={PROPSTREAM_LOGIN_URL} target="_blank" rel="noopener noreferrer" style={COMPACT_LINK_STYLE}>
                    <ExternalLink size={11} /> Open PropStream
                  </a>
                </div>
              )}
            </div>
          </div>
          </details>
          ); return dealToolsSlot ? createPortal(dealToolsEl, dealToolsSlot) : dealToolsEl; })()}
        </>
      ) : null}
      {salesOpen && salesOpen.deal === dealBarOppId && contactId && (screen.state === "resolved" || screen.state === "unresolved") ? (
        <SavedSalesDialog key={salesOpen.deal} contactId={contactId} opportunityId={salesOpen.deal} title={screen.opportunity.name}
          returnTo={salesOpen.from} onClose={() => setSalesOpen(null)} />
      ) : null}
    </Shell>
  );
}
