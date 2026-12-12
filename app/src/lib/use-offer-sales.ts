/**
 * B15-22 / INV-131 (Captain GO 2026-12-03) -- a NEW offer needs verified saved sales matching the deal's current ARV approval.
 *
 * Reads this deal's saved sales records (read-only) for Offer Strategy and classifies them with the SAME pairing the
 * approval history uses (arv-evidence-store.ts). Only while the evidence store is on (local stand-in); hosted: "off", and
 * everything is as before.
 *
 * TRANSIENT BY DESIGN: the result never enters the readiness evidence snapshot. A failed read there would look like changed
 * evidence, and the page would save a permanent invalidation of the deal's recorded readiness decision.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ParsedArvApprovalNote } from "./arv-approval-note";
import { approvalSalesState, arvEvidenceAvailable, standinEvidenceStore } from "./arv-evidence-store";
import type { ReadinessResult } from "./underwriting/offer-readiness";

export type OfferSales = "off" | "checking" | "unavailable" | "verified" | "damaged" | "none" | "no_approval";

/** Why a new offer is withheld, or null when the saved sales do not withhold it. */
export function offerSalesReason(s: OfferSales): string | null {
  switch (s) {
    case "off": case "verified": return null;
    case "checking": return "Checking the saved sales behind this ARV.";
    case "unavailable": return "The saved sales behind this ARV could not be read right now. Use Read again.";
    case "damaged": return "A saved sales record on this deal failed verification, and no verified sales match this ARV approval. Import the comps again and approve the ARV.";
    case "none": return "No saved sales were found for this ARV approval. It may have been made before sales were saved, or the record is missing. Import the comps again and approve the ARV.";
    case "no_approval": return "This ARV has no matching approval. Import the comps and approve the ARV.";
  }
}

/** Readiness for a NEW offer. An override may clear other requirements, never missing proof of the sales. */
export function readinessForNewOffer(r: ReadinessResult | null, reason: string | null): ReadinessResult | null {
  if (!r || reason === null) return r;
  return {
    ...r, status: "NOT_READY", effectiveStatus: "NOT_READY", categories: { ...r.categories, arv: "UNKNOWN" },
    reasons: [{ kind: "material_unknown", unknownCode: "ARV_SALES", code: "MATERIAL_UNKNOWN", message: reason }, ...r.reasons],
  };
}

type Read = { key: string; records: unknown[] | "failed" } | null;

export function useOfferSales(o: { opportunityId: string | null; notes: readonly { body: string }[] | null; approval: ParsedArvApprovalNote | null; tick: number }) {
  const enabled = arvEvidenceAvailable();
  const [read, setRead] = useState<Read>(null);
  const attempt = useRef(0);
  const deal = o.opportunityId;
  /* Keyed by deal AND numbered: an answer for an earlier deal or an earlier attempt is dropped. */
  const reload = useCallback(() => {
    const mine = ++attempt.current;
    setRead(null);
    if (!enabled || deal === null) return;
    standinEvidenceStore().list(deal)
      .then((records): Read => ({ key: deal, records }), (): Read => ({ key: deal, records: "failed" }))
      .then((r) => { if (mine === attempt.current) setRead(r); });
  }, [enabled, deal]);
  useEffect(() => { reload(); return () => { attempt.current++; }; }, [reload, o.tick]);

  let state: OfferSales;
  if (!enabled) state = "off";
  else if (deal === null || o.notes === null || !read || read.key !== deal) state = "checking";
  else if (o.approval === null) state = "no_approval";
  else if (read.records === "failed") state = "unavailable";
  else state = approvalSalesState(o.notes, deal, o.approval, read.records);
  return { state, reason: offerSalesReason(state), reload };
}
