/**
 * Seller Workspace Part 3 (Captain GO 2026-11-29; plan v3/v4 Part 3, binding C-D3) -- the rules behind the combined
 * Offer Strategy screen. Pure: no I/O, no React, no writes, no new readiness model. It reads ONLY the existing readiness
 * result (effectiveStatus + category levels), the existing Board 8 Target / Max, and the existing above-Max override.
 *
 * C-D3:
 *  1. OFFER READY is required at BOTH the presentation prompt and the actual Current Offer save.
 *  2. It is re-evaluated AT SAVE TIME: if readiness changed, the save is refused with the reason and the typed offer
 *     stays as a draft.
 *  3. Considering Offer is unrestricted and private: never gated, never saved, never in history.
 *  4. The above-Max acknowledgement clears ONLY the above-Max blocker; it never satisfies OFFER READY, and OFFER READY
 *     never satisfies it.
 */
import { CATEGORY_LABEL, type ReadinessResult } from "./underwriting/offer-readiness";
import { CATEGORY_PRIORITY } from "./underwriting/next-best-question";
import { parseAcquisitionPriceInput } from "./seller-call-negotiation";

export type ReadinessGate = { ready: boolean; status: string; needs: readonly string[] };

/** OFFER READY (the existing effectiveStatus, which a recorded human override may elevate), and what still needs attention. */
export function readinessGate(r: ReadinessResult | null): ReadinessGate {
  if (!r) return { ready: false, status: "not available", needs: ["This deal's figures have not loaded yet"] };
  const ready = r.effectiveStatus === "OFFER_READY";
  const needs = ready ? [] : CATEGORY_PRIORITY.filter((c) => r.categories[c] !== "SUPPORTED").map((c) => `${CATEGORY_LABEL[c]} (${r.categories[c].toLowerCase()})`);
  return { ready, status: r.effectiveStatus.replace(/_/g, " "), needs: !ready && needs.length === 0 ? ["Offer readiness review"] : needs };
}

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export type RecordDecision =
  | { kind: "record"; value: number }
  | { kind: "refused"; reason: "invalid" | "not_ready"; message: string };

/**
 * The deliberate "Record as Current Offer" -- decided at the moment of the click, from the readiness as it is THEN.
 * A refusal never touches the typed figure (the caller keeps it).
 */
export function recordCurrentOfferDecision(raw: string, readiness: ReadinessResult | null): RecordDecision {
  const parsed = parseAcquisitionPriceInput(raw);
  if (parsed.kind !== "value") return { kind: "refused", reason: "invalid", message: "Enter a dollar amount to record as the Current Offer." };
  const gate = readinessGate(readiness);
  if (!gate.ready) {
    return { kind: "refused", reason: "not_ready", message: `Not recorded: presenting an offer needs OFFER READY, and this deal is ${gate.status}. Needs attention: ${gate.needs.join("; ")}. Your ${money(parsed.value)} is kept.` };
  }
  return { kind: "record", value: parsed.value };
}

/** Where a figure sits against the existing Target and Max (private analysis; nothing is saved). */
export function priceAgainstBoundaries(value: number | null, target: number | null, max: number | null): string | null {
  if (value === null) return null;
  const parts: string[] = [];
  if (max !== null) parts.push(value > max ? `${money(value - max)} above Max` : value === max ? "at Max" : `${money(max - value)} below Max`);
  if (target !== null) parts.push(value > target ? `${money(value - target)} above Target` : value === target ? "at Target" : `${money(target - value)} below Target`);
  return parts.length ? parts.join(" · ") : null;
}

export type AcceptAvailability = { available: boolean; reasons: readonly string[] };

/**
 * Confirm Accept (plan G7): unavailable, with every reason that applies, while there is no Current Offer, the deal is
 * not OFFER READY, or an above-Max Current Offer awaits its acknowledgement. Each blocker is cleared only by its own fix.
 */
export function acceptAvailability(input: { currentOffer: number | null; readiness: ReadinessResult | null; aboveMax: { amount: number; acknowledged: boolean } | null }): AcceptAvailability {
  const reasons: string[] = [];
  if (input.currentOffer === null) reasons.push("Record a Current Offer first.");
  const gate = readinessGate(input.readiness);
  if (!gate.ready) reasons.push(`The deal is ${gate.status}, not OFFER READY. Needs attention: ${gate.needs.join("; ")}.`);
  if (input.aboveMax && !input.aboveMax.acknowledged) reasons.push(`The Current Offer is ${money(input.aboveMax.amount)} above Max: acknowledge it with a reason first.`);
  return { available: reasons.length === 0, reasons };
}
