import type { FocusEvent, KeyboardEvent, ReactNode } from "react";
import { priceAgainstBoundaries, type AcceptAvailability, type ReadinessGate } from "../lib/offer-strategy";

const money = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }));
const box: React.CSSProperties = { background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px", padding: "12px 14px" };
const label: React.CSSProperties = { fontSize: "10px", fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.05em" };
const input: React.CSSProperties = { background: "#0A1530", color: "#E2E8F0", border: "1px solid rgba(148,163,184,0.35)", borderRadius: "6px", padding: "7px 9px", fontSize: "14px", width: "160px" };
const btn: React.CSSProperties = { background: "#7DE2EF", color: "#092536", border: "none", borderRadius: "8px", padding: "8px 14px", fontSize: "13px", fontWeight: 700, cursor: "pointer" };
const btn2: React.CSSProperties = { background: "#172B40", color: "#EEF5FB", border: "1px solid #52677B", borderRadius: "8px", padding: "7px 12px", fontSize: "12px", cursor: "pointer" };

export type OfferStrategyProps = {
  /** The existing Board 8 figures for this deal (null while not calculable). */
  target: number | null;
  max: number | null;
  /** The ONE Seller price (lib/seller-price.ts) and its earlier figures. */
  sellerPrice: number | null;
  sellerPriceEarlier: readonly { at: string; price: number }[];
  /** The seller's counter -- the SAME Seller price field as the negotiation view (saved by its existing path). */
  counter: string;
  onCounter: (v: string) => void;
  /** The page's OWN guarded handlers for the Seller Position autosave (Captain 2026-11-30: the counter is its one entry):
   *  leaving saves unless the blur is a window/lifecycle change; Enter saves unless composing -- exactly as the Negotiation
   *  box they replace. */
  onCounterBlur: (e: FocusEvent<HTMLInputElement>) => void;
  onCounterKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  counterStatus: string | null;
  /** Captain walkthrough 2026-11-30: the initial Seller price is entered at Price expectations; until one is confirmed the counter waits. */
  counterBlocked?: string | null;
  gate: ReadinessGate;
  /** INV-131: why the saved sales behind the ARV withhold a new offer (null = they do not), and the read-only retry. */
  salesReason: string | null;
  onReadSales: (() => void) | null;
  /** Private Considering Offer (page state only; never saved). */
  considering: string;
  onConsidering: (v: string) => void;
  /** The Current Offer CONFIRMED on this deal (the existing coordinator's "recorded", or the deal's stored value). */
  confirmedOffer: number | null;
  /** A different figure not (yet) confirmed: its state and the ONE next click. */
  pendingOffer: null | { amount: number; status: string; next: string; action: null | { label: string; busy: boolean; onClick: () => void } };
  onRecord: () => void;
  recordMessage: string | null;
  /** Above Max: the existing acknowledgement state and handler (it clears only the above-Max blocker). */
  aboveMax: null | { offer: number; amount: number; acknowledged: boolean; overrideReason: string | null; checked: boolean; reason: string; error: string | null; busy: boolean;
    onChecked: (v: boolean) => void; onReason: (v: string) => void; onAcknowledge: () => void };
  accept: AcceptAvailability;
  onOpenOutcome: () => void;
  /** INV-149: opens this deal's saved comparable sales over this screen. */
  sales?: ReactNode;
};

/**
 * Seller Workspace Part 3 (Captain GO 2026-11-29) -- Offer Strategy and Negotiation on ONE screen: the seller's latest
 * price (with history), Target and Max, a private Considering Offer, a deliberate "Record as Current Offer", the
 * above-Max acknowledgement, and whether the seller's acceptance can be recorded (and why not). Presentational only:
 * every figure and rule comes from the page (existing engines) and lib/offer-strategy.ts.
 */
export function OfferStrategyPanel(p: OfferStrategyProps) {
  const consideringValue = (() => { const n = Number(p.considering.replace(/[$,\s]/g, "")); return p.considering.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null; })();
  return (
    <div data-testid="offer-strategy-panel" style={{ display: "grid", gap: "10px" }}>
      {/* 1. The numbers and the seller's latest price */}
      <div style={{ ...box, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }} data-testid="os-numbers">
        <div><div style={label}>Seller price</div><div data-testid="os-seller-price" style={{ fontSize: "18px", fontWeight: 700, color: "#F5F7FA" }}>{money(p.sellerPrice)}</div>
          {p.sellerPriceEarlier.length ? <div data-testid="os-seller-price-history" style={{ fontSize: "11px", color: "#94A3B8" }}>Earlier: {p.sellerPriceEarlier.map((e) => `${money(e.price)} (${new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })})`).join(", ")}</div> : null}</div>
        <div><div style={label}>Target</div><div data-testid="os-target" style={{ fontSize: "18px", fontWeight: 700, color: "#F5F7FA" }}>{money(p.target)}</div></div>
        <div><div style={label}>Max</div><div data-testid="os-max" style={{ fontSize: "18px", fontWeight: 700, color: "#F5F7FA" }}>{money(p.max)}</div></div>
        <div><div style={label}>Current Offer (confirmed)</div><div data-testid="os-current-offer" style={{ fontSize: "18px", fontWeight: 700, color: "#F5F7FA" }}>{money(p.confirmedOffer)}</div>
          <div data-testid="os-current-offer-status" style={{ fontSize: "11px", color: "#94A3B8" }}>{p.confirmedOffer === null ? "None confirmed on this deal yet" : "Confirmed on this deal"}</div></div>
      </div>
      {p.sales ? <div>{p.sales}</div> : null}
      <div data-testid="os-readiness" data-ready={p.gate.ready ? "true" : "false"} style={{ ...box, fontSize: "12px", color: p.gate.ready ? "#6EE7B7" : "#FCD34D" }}>
        {p.gate.ready ? "OFFER READY: you can present and record an offer." : `Presenting an offer needs OFFER READY. This deal is ${p.gate.status}. Needs attention: ${p.gate.needs.join("; ")}.`}
        {p.salesReason ? (
          <div data-testid="os-sales-reason" role="status" style={{ marginTop: "6px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
            <span>{p.salesReason}</span>
            {p.onReadSales ? <button type="button" data-testid="os-sales-retry" onClick={p.onReadSales} style={btn2}>Read again</button> : null}
          </div>
        ) : null}
      </div>

      {/* 2. Private Considering Offer -> deliberate Current Offer */}
      <div style={box}>
        <label htmlFor="os-considering" style={label}>Considering Offer (private, never saved)</label>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginTop: "6px" }}>
          <input id="os-considering" data-testid="os-considering" inputMode="decimal" placeholder="$0" value={p.considering} onChange={(e) => p.onConsidering(e.target.value)} style={input} />
          <span data-testid="os-considering-position" style={{ fontSize: "12px", color: "#CBD5E1" }}>{priceAgainstBoundaries(consideringValue, p.target, p.max) ?? "Try a figure: it is compared with Target and Max here only."}</span>
        </div>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginTop: "10px" }}>
          <button type="button" data-testid="os-record" style={{ ...btn, opacity: consideringValue === null ? 0.5 : 1 }} disabled={consideringValue === null} onClick={p.onRecord}>
            {consideringValue === null ? "Record as Current Offer" : `Record ${money(consideringValue)} as Current Offer`}
          </button>
          <span style={{ fontSize: "11px", color: "#94A3B8" }}>Records it through the existing Current Offer save, only while the deal is OFFER READY.</span>
        </div>
        {p.recordMessage ? <div data-testid="os-record-message" role="alert" style={{ marginTop: "8px", fontSize: "12px", color: "#FCA5A5" }}>{p.recordMessage}</div> : null}
        {p.pendingOffer ? (
          /* Which offer is confirmed, and what to click next, for a figure that is not confirmed. */
          <div data-testid="os-pending-offer" style={{ marginTop: "10px", padding: "8px 10px", borderRadius: "8px", background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.35)", fontSize: "12px", color: "#FCD34D" }}>
            <div><strong>{money(p.pendingOffer.amount)} is not confirmed</strong>: {p.pendingOffer.status}. The confirmed Current Offer is {p.confirmedOffer === null ? "none yet" : money(p.confirmedOffer)}.</div>
            <div data-testid="os-pending-next" style={{ marginTop: "4px", color: "#E2E8F0" }}>Next: {p.pendingOffer.next}</div>
            {p.pendingOffer.action ? (
              <button type="button" data-testid="os-pending-action" style={{ ...btn2, marginTop: "6px" }} disabled={p.pendingOffer.action.busy} onClick={p.pendingOffer.action.onClick}>{p.pendingOffer.action.busy ? "Working…" : p.pendingOffer.action.label}</button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 3. Above Max: its own acknowledgement (clears only the above-Max blocker) */}
      {p.aboveMax ? (
        <div data-testid="os-above-max" data-acknowledged={p.aboveMax.acknowledged ? "true" : "false"} style={{ ...box, borderColor: p.aboveMax.acknowledged ? "#F59E0B55" : "#EF444466" }}>
          {p.aboveMax.acknowledged ? (
            <div style={{ fontSize: "12px", color: "#FCD34D" }}>Above-Max acknowledged: proceeding {money(p.aboveMax.amount)} above Max. Reason: {p.aboveMax.overrideReason}. (This is not the offer's save status.)</div>
          ) : (
            <>
              <div style={{ ...label, color: "#FCA5A5" }}>Above-Max acknowledgement (separate from saving the offer)</div>
              <div data-testid="os-above-max-text" style={{ fontSize: "13px", color: "#FCA5A5", fontWeight: 700, marginTop: "4px" }}>{money(p.aboveMax.offer)} is {money(p.aboveMax.amount)} above Max.</div>
              <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "12px", color: "#CBD5E1", marginTop: "8px" }}>
                <input type="checkbox" data-testid="os-above-max-check" checked={p.aboveMax.checked} onChange={(e) => p.aboveMax!.onChecked(e.target.checked)} />
                I acknowledge this offer exceeds Max and intend to proceed anyway.
              </label>
              <textarea data-testid="os-above-max-reason" rows={2} value={p.aboveMax.reason} onChange={(e) => p.aboveMax!.onReason(e.target.value)} placeholder="Reason for proceeding above Max (required)"
                style={{ ...input, width: "100%", boxSizing: "border-box", marginTop: "6px", fontSize: "12px" }} />
              {p.aboveMax.error ? <div style={{ fontSize: "11px", color: "#FCA5A5" }}>{p.aboveMax.error}</div> : null}
              <button type="button" data-testid="os-above-max-acknowledge" style={{ ...btn2, marginTop: "6px" }} disabled={p.aboveMax.busy} onClick={p.aboveMax.onAcknowledge}>Acknowledge above Max</button>
              <div style={{ fontSize: "11px", color: "#94A3B8", marginTop: "4px" }}>This clears only the above-Max warning. It never makes the deal OFFER READY.</div>
            </>
          )}
        </div>
      ) : null}

      {/* 4. The seller's response */}
      <div style={box}>
        <label htmlFor="os-counter" style={label}>Seller's counter (updates the Seller price)</label>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginTop: "6px" }}>
          <input id="os-counter" data-testid="os-counter" inputMode="decimal" value={p.counterBlocked ? "" : p.counter} disabled={!!p.counterBlocked} onChange={(e) => p.onCounter(e.target.value)} onBlur={p.onCounterBlur}
            onKeyDown={p.onCounterKeyDown} style={input} placeholder="Not yet entered" />
          {p.counterBlocked ? <span data-testid="os-counter-blocked" style={{ fontSize: "11px", color: "#FCD34D" }}>{p.counterBlocked}</span> : null}
          {p.counterStatus ? <span data-testid="os-counter-status" style={{ fontSize: "11px", color: "#94A3B8" }}>{p.counterStatus}</span> : null}
        </div>
        <div data-testid="os-accept" data-available={p.accept.available ? "true" : "false"} style={{ marginTop: "10px", fontSize: "12px", color: p.accept.available ? "#6EE7B7" : "#FCD34D" }}>
          {p.accept.available ? "The seller's acceptance can be recorded." : <>Acceptance cannot be recorded yet: {p.accept.reasons.join(" ")}</>}
        </div>
        <button type="button" data-testid="os-open-outcome" style={{ ...btn2, marginTop: "8px" }} onClick={p.onOpenOutcome}>Record the seller's response (Accept / Follow-Up / Pass)</button>
      </div>
    </div>
  );
}
