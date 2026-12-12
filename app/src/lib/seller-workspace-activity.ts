/**
 * Seller Workspace Plan v3, Part 1 (Captain GO 2026-11-24) -- the activity bar: the existing Seller Call sections,
 * named as the approved Version 3 design names them, with the CURRENT activity taken from the existing next-step model
 * (lib/deal-next-step.ts). Layout only: pure, no I/O, no React, nothing written, no new state.
 */
import type { DealStepId, NextDealStep } from "./deal-next-step";

/* Part 3 (Captain 2026-11-29): Negotiation is part of the ONE Offer Strategy screen; it is no longer its own section. */
export type ActivityId = "talk" | "price" | "condition" | "comps" | "offer" | "contract";

export const ACTIVITIES: readonly { id: ActivityId; label: string }[] = [
  { id: "talk", label: "Talk to Seller" },
  { id: "price", label: "Price Expectations" },
  { id: "condition", label: "Property Condition" },
  { id: "comps", label: "Comparable Sales" },
  { id: "offer", label: "Offer Strategy" },
  { id: "contract", label: "Contract" },
];

/** Each existing next step, by the section it is done in. (The Investor Policy step is set in GHL; it is part of the offer's economics.) */
export const ACTIVITY_FOR_STEP: Readonly<Record<DealStepId, ActivityId>> = {
  property: "talk",
  transaction: "talk",
  seller_price: "price",
  repairs: "condition",
  confirm_repairs: "condition",
  arv: "comps",
  assignment_mode: "offer",
  policy: "offer",
  offer_review: "offer",
  contract_checklist: "contract",
  contract_ready: "contract",
};

/** The current activity for the deal, or null while its records load or cannot be read (nothing is guessed). */
export function currentActivity(next: NextDealStep): ActivityId | null {
  return next.kind === "step" ? ACTIVITY_FOR_STEP[next.step.id] : null;
}
