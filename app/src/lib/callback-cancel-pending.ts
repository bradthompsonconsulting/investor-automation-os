/**
 * B15-30 / INV-140 (Bones REVISE on 68ec21e, 2026-12-02) -- a property-callback cancellation whose write was NOT
 * confirmed stays UNRESOLVED, in this browser, until the record settles it.
 *
 * The exact note body is kept from the moment it is about to be sent. While an entry exists, nothing more is sent for that
 * property's callback: the Dashboard offers only a read-only Check again. It is settled ONLY by evidence:
 *   - the record holds that exact cancellation note (it landed)            -> resolved, cancelled;
 *   - the write was PROVEN not sent (cancelProvenNotSent below)            -> removed, nothing changed, may be retried.
 * A note missing from a read proves nothing (the original request may still land): the entry stays.
 * Malformed stored data is dropped. If this browser cannot keep the entry, the cancellation is NOT sent (fail closed).
 */
import { isDefiniteFailure } from "./contact-drafts";
import { WriteRefusedError } from "./write-command";
import { parseCallbackCancelNote } from "./callback-cancel-note";

export type PendingCancel = {
  contactId: string;
  opportunityId: string;
  property: string;
  cancelledCallback: string;
  /** The exact note body that was (or was about to be) sent. */
  body: string;
};

const KEY = (env: string) => `iaos:callback-cancel-pending:v1:${env}`;
function storage(): Storage | null {
  try { const s = (globalThis as { localStorage?: Storage }).localStorage; if (!s) return null; s.setItem("iaos:probe", "1"); s.removeItem("iaos:probe"); return s; } catch { return null; }
}
export function parsePending(raw: string | null): PendingCancel[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(v)) return [];
  return v.filter((p): p is PendingCancel => !!p && typeof p === "object"
    && ["contactId", "opportunityId", "property", "cancelledCallback", "body"].every((k) => typeof (p as Record<string, unknown>)[k] === "string")
    && (() => { const c = parseCallbackCancelNote((p as PendingCancel).body); return !!c && c.opportunityId === (p as PendingCancel).opportunityId && c.cancelledCallback === (p as PendingCancel).cancelledCallback; })());
}
export function loadPending(env: string): PendingCancel[] { const s = storage(); return s ? parsePending(s.getItem(KEY(env))) : []; }
/** True only when the browser kept the list. */
export function savePending(env: string, list: readonly PendingCancel[]): boolean {
  const s = storage(); if (!s) return false;
  try { if (list.length) s.setItem(KEY(env), JSON.stringify(list)); else s.removeItem(KEY(env)); return true; } catch { return false; }
}
/** The server's pre-send refusal (outcome "not_sent") or the client's own sign-in refusal. Anything else is uncertain. */
export function cancelProvenNotSent(e: unknown): boolean {
  return e instanceof WriteRefusedError || isDefiniteFailure(e);
}
export const pendingKey = (p: { contactId: string; opportunityId: string; cancelledCallback: string }) => `${p.contactId}|${p.opportunityId}|${Date.parse(p.cancelledCallback)}`;
/** Read-only evidence: did that exact cancellation reach the record? */
export function pendingLanded(p: PendingCancel, notes: readonly { body: string }[]): boolean {
  return notes.some((n) => n.body === p.body);
}
