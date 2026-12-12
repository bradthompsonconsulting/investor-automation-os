/**
 * B15-30 / INV-140 (Captain GO 2026-12-02) -- cancelling ONE property's callback.
 *
 * Pure. No I/O, no React, no GHL identifiers. The smallest durable record that names the cancelled deal and callback:
 * one structured, append-only note (the same carrier pattern as the outcome ledger), opportunity-scoped, with the exact
 * callback instant it cancels. It never edits or deletes anything. It cancels that callback only: a LATER Follow-Up of
 * the same deal (even at the same time) is a new callback and is active again.
 *
 *   IAOS SELLER CALL CALLBACK CANCELLED — iaos-callback-cancel-v1
 *   Cancelled at: <ISO>
 *   Operator: <name or UNAVAILABLE>
 *   Opportunity: <id>
 *   Cancelled callback: <ISO>
 *
 * Declared to the server's ledger-note guard (write-note-guard.ts), so the deal must belong to the contact.
 */
export const CALLBACK_CANCEL_HEADER = "IAOS SELLER CALL CALLBACK CANCELLED — iaos-callback-cancel-v1";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isoOk = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v));

export type CallbackCancellation = { opportunityId: string; at: string; operator: null; cancelledCallback: string };

export function formatCallbackCancelNote(c: { opportunityId: string; at: string; cancelledCallback: string }): string {
  if (!ID.test(c.opportunityId)) throw new Error("The opportunity id must be an identifier.");
  if (!isoOk(c.at) || !isoOk(c.cancelledCallback)) throw new Error("Times must be canonical ISO timestamps.");
  return [CALLBACK_CANCEL_HEADER, `Cancelled at: ${c.at}`, "Operator: UNAVAILABLE", `Opportunity: ${c.opportunityId}`, `Cancelled callback: ${c.cancelledCallback}`].join("\n");
}

/** Strict: exactly the five lines above, or null. */
export function parseCallbackCancelNote(body: string): CallbackCancellation | null {
  if (typeof body !== "string") return null;
  const l = body.split("\n");
  if (l.length !== 5 || l[0] !== CALLBACK_CANCEL_HEADER) return null;
  const val = (i: number, label: string) => (l[i].startsWith(`${label}: `) ? l[i].slice(label.length + 2) : null);
  const at = val(1, "Cancelled at"), op = val(2, "Operator"), opp = val(3, "Opportunity"), cb = val(4, "Cancelled callback");
  if (at === null || op !== "UNAVAILABLE" || opp === null || cb === null) return null;
  if (!isoOk(at) || !isoOk(cb) || !ID.test(opp)) return null;
  return { opportunityId: opp, at, operator: null, cancelledCallback: cb };
}

/**
 * True when this deal's Follow-Up (its outcome time and callback instant) has been cancelled: a cancellation of the
 * SAME callback instant, recorded at or after that Follow-Up. A newer Follow-Up is never cancelled by an older note.
 */
export function isCallbackCancelled(notes: readonly { body: string }[], opportunityId: string, followUp: { at: string; followUpAt: string }): boolean {
  const cbMs = Date.parse(followUp.followUpAt), fuMs = Date.parse(followUp.at);
  return notes.some((n) => {
    const c = parseCallbackCancelNote(n.body);
    return !!c && c.opportunityId === opportunityId && Date.parse(c.cancelledCallback) === cbMs && Date.parse(c.at) >= fuMs;
  });
}
