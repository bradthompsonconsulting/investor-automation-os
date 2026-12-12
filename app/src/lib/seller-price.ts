/**
 * Seller Workspace Part 1 correction (Captain 2026-11-25): ONE operator label, "Seller price", read the same way by the
 * conversation's Price question, the deal header and the negotiation view.
 *
 * TRACE OF THE EXISTING RECORDS (nothing new is written; no new carrier):
 *   1. Seller price position note (seller-call-readiness-carriers.ts, iaos-seller-price-position-v1) -- written by the
 *      conversation's Price Confirm & Next and the Deal tools section; Offer Readiness reads ONLY this (unchanged).
 *   2. Seller Position ledger note (seller-call-seller-position-note.ts, iaos-seller-position-v1) -- written by the
 *      negotiation view when the seller states or counters a figure; "cleared" when the operator empties it.
 *   3. The latest call outcome's snapshot `sellerPosition` -- outcomes recorded before the ledger existed.
 * Before this correction the header and negotiation view read only 2 and 3, and the Price question only 1, so a
 * price confirmed in the conversation ($150,000) never reached the header or negotiation view.
 *
 * Now: the Seller price is the LATEST entry across 1-3 by its own recorded time. A later counter (2) becomes the
 * Seller price and every earlier figure stays in the history. A refusal or a cleared entry, when latest, means there
 * is no current figure. Brad's Current Offer is a different record and is never read here.
 */
import { parseSellerPricePositionNote } from "./seller-call-readiness-carriers";
import { parseSellerPositionNote } from "./seller-call-seller-position-note";

export type SellerPriceSource = "Seller price (conversation)" | "Seller price (negotiation)" | "Call outcome";
export type SellerPriceEntry =
  | { at: string; source: SellerPriceSource; kind: "price"; price: number }
  | { at: string; source: SellerPriceSource; kind: "refused" }
  | { at: string; source: SellerPriceSource; kind: "cleared" };

const ms = (at: string) => new Date(at).getTime();

/** Every Seller price entry for one deal, oldest first. */
export function sellerPriceHistory(
  notes: readonly { body: string }[],
  opportunityId: string,
  outcome: { at: string; sellerPosition: number | null } | null,
): SellerPriceEntry[] {
  const out: SellerPriceEntry[] = [];
  for (const n of notes) {
    const a = parseSellerPricePositionNote(n.body);
    if (a && a.opportunityId === opportunityId) {
      out.push(a.kind === "price" ? { at: a.at, source: "Seller price (conversation)", kind: "price", price: a.price } : { at: a.at, source: "Seller price (conversation)", kind: "refused" });
      continue;
    }
    const b = parseSellerPositionNote(n.body);
    if (b && b.opportunityId === opportunityId) {
      out.push(b.kind === "value" ? { at: b.at, source: "Seller price (negotiation)", kind: "price", price: b.value } : { at: b.at, source: "Seller price (negotiation)", kind: "cleared" });
    }
  }
  if (outcome && outcome.sellerPosition !== null) out.push({ at: outcome.at, source: "Call outcome", kind: "price", price: outcome.sellerPosition });
  return out.filter((e) => Number.isFinite(ms(e.at))).sort((x, y) => ms(x.at) - ms(y.at));
}

/** The latest entry, or null when there is none. */
export function latestSellerPriceEntry(history: readonly SellerPriceEntry[]): SellerPriceEntry | null {
  return history.length > 0 ? history[history.length - 1] : null;
}

/** The current Seller price figure: the latest entry's price, or null when the latest is a refusal / cleared / none. */
export function currentSellerPrice(history: readonly SellerPriceEntry[]): number | null {
  const l = latestSellerPriceEntry(history);
  return l && l.kind === "price" ? l.price : null;
}

/** Earlier figures (every priced entry before the latest), newest first, with consecutive repeats of the current figure dropped. */
export function earlierSellerPrices(history: readonly SellerPriceEntry[]): { at: string; price: number; source: SellerPriceSource }[] {
  const priced = history.slice(0, -1).filter((e): e is Extract<SellerPriceEntry, { kind: "price" }> => e.kind === "price");
  const current = currentSellerPrice(history);
  const out: { at: string; price: number; source: SellerPriceSource }[] = [];
  for (let i = priced.length - 1; i >= 0; i--) {
    const e = priced[i];
    if (out.length === 0 && e.price === current) continue;   // the same figure recorded again is not a different earlier price
    out.push({ at: e.at, price: e.price, source: e.source });
  }
  return out;
}
