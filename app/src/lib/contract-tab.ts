/**
 * Seller Workspace Part 4 (Captain GO 2026-11-30; plan v4 Part 4, G8/G9) -- what the Contract tab says.
 *
 * Pure: no I/O, no React, nothing written, no new readiness model or state. It reads ONLY what the Seller Call page
 * already computed from the records it already loads:
 *   - the deal's recorded agreement (the accepted outcome + its agreement-scoped Contract Ready checklist, as the guided
 *     next-step model reads it);
 *   - the Current Offer as the existing save coordinator reports it (confirmed, typed-not-recorded, saving, unresolved,
 *     not confirmed, failed);
 *   - the existing Offer Readiness gate (readinessGate) and the existing above-Max acknowledgement;
 *   - the latest recorded outcome kind.
 *
 * Before agreement it names EXACTLY what is missing, in the order it must be resolved, each with the ONE control on the
 * combined Offer Strategy screen that resolves it. These are the same three conditions that gate Confirm Accept
 * (acceptAvailability), the Current Offer save state, and finally the seller's acceptance itself. After agreement it
 * names the deal's Contract Workspace (`/contacts/:id/contract?deal=<deal>`), never a picker.
 *
 * No loop: every before-agreement action lands on Offer Strategy (never back on Contract), and the after-agreement
 * action leaves Seller Call for the Contract Workspace.
 */
import type { ReadinessGate } from "./offer-strategy";

/** The Current Offer save state for the deal, as `offerSaves.statusFor` reports it; null when no figure is on screen. */
export type OfferSaveState = "recorded" | "draft" | "saving" | "unresolved" | "unconfirmed" | "failed" | null;

export type ContractTabInput = {
  contactId: string;
  dealId: string;
  /** The deal's recorded agreement (latest outcome = accept, with its checklist progress), or none. */
  agreement: { kind: "none" } | { kind: "accepted"; priceText: string; checklistDone: number; checklistTotal: number };
  /** The Current Offer confirmed on this deal (recorded in GHL), or null. */
  confirmedOffer: number | null;
  /** A figure on screen that is not the confirmed one: its save state and amount. Null when the screen shows the confirmed one. */
  pendingOffer: { amount: number; state: Exclude<OfferSaveState, "recorded" | null> } | null;
  gate: ReadinessGate;
  aboveMax: { amount: number; acknowledged: boolean } | null;
  /** The deal's latest recorded outcome kind (accept / follow_up / pass), or null. */
  latestOutcome: string | null;
};

export type ContractMissingId = "offer_save" | "current_offer" | "readiness" | "above_max" | "acceptance";

/** One missing item: what it is, and the Offer Strategy control (data-testid) its one click lands on. */
export type ContractMissing = { id: ContractMissingId; text: string; action: string; target: string };

export type ContractTab =
  | { kind: "missing"; items: readonly ContractMissing[] }
  | { kind: "agreed"; priceText: string; checklistDone: number; checklistTotal: number; href: string };

/** Offer Strategy controls each missing item lands on (all on the combined Offer Strategy screen). */
export const CONTRACT_MISSING_TARGET: Readonly<Record<ContractMissingId, string>> = {
  offer_save: "os-pending-offer",
  current_offer: "os-considering",
  readiness: "os-readiness",
  above_max: "os-above-max",
  acceptance: "os-open-outcome",
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const SAVE_STATE_TEXT: Record<Exclude<OfferSaveState, "recorded" | null>, string> = {
  draft: "typed but not recorded",
  saving: "still saving",
  unresolved: "an earlier save may still reach the deal (unresolved)",
  unconfirmed: "sent, but the deal did not read it back",
  failed: "the save failed",
};

/** The deal's Contract Workspace: this exact deal, so the workspace never asks which deal. */
export function contractWorkspaceHref(contactId: string, dealId: string): string {
  return `/contacts/${encodeURIComponent(contactId)}/contract?deal=${encodeURIComponent(dealId)}`;
}

export function contractTab(i: ContractTabInput): ContractTab {
  if (i.agreement.kind === "accepted") {
    const a = i.agreement;
    return { kind: "agreed", priceText: a.priceText, checklistDone: a.checklistDone, checklistTotal: a.checklistTotal, href: contractWorkspaceHref(i.contactId, i.dealId) };
  }
  const items: ContractMissing[] = [];
  const add = (id: ContractMissingId, text: string, action: string) => items.push({ id, text, action, target: CONTRACT_MISSING_TARGET[id] });

  if (i.pendingOffer) {
    add("offer_save", `The Current Offer on screen (${money(i.pendingOffer.amount)}) is ${SAVE_STATE_TEXT[i.pendingOffer.state]}.`,
      i.pendingOffer.state === "draft" ? "Record it as the Current Offer" : "Go to the Current Offer save");
  } else if (i.confirmedOffer === null) {
    add("current_offer", "No Current Offer is recorded for this deal.", "Record a Current Offer");
  }
  if (!i.gate.ready) {
    add("readiness", `Offer readiness is ${i.gate.status}, not OFFER READY. Needs attention: ${i.gate.needs.join("; ")}.`, "Review offer readiness");
  }
  if (i.aboveMax && !i.aboveMax.acknowledged) {
    add("above_max", `The Current Offer is ${money(i.aboveMax.amount)} above Max and the above-Max offer is not acknowledged.`, "Acknowledge the above-Max offer");
  }
  const latest = i.latestOutcome === "follow_up" ? " The latest recorded response is Follow-Up." : i.latestOutcome === "pass" ? " The latest recorded response is Pass." : "";
  add("acceptance", `No agreement is recorded: the seller's acceptance has not been recorded for this deal.${latest}`, "Record the seller's response");
  return { kind: "missing", items };
}
