/**
 * Repair-save completion integration -- browser side (B15-26 B1). The page
 * reaches these functions' endpoints only while repairApprovalAvailable() is
 * true, i.e. while the server's runtime configuration reports the approval
 * path active in its environment (iaos-runtime-config).
 *
 * The browser sends ONLY the operator's answers (plus the opportunity and a
 * fresh request id). It never sends a total, contact, operator or note: the
 * server recomputes and derives all of them. One click = one request id; the
 * browser never retries a save on its own.
 */
import { AppWriteSignInRequired, appWriteFetch } from "./app-write-session";
import { readFetch } from "./read-session";
import { getRuntimeConfig } from "../../shared/ghl-config";
import type { Answers, MiscAnswer } from "./repair-estimation/operator-model";

/**
 * Whether this page offers the repair-approval path: ONLY when the server's
 * runtime configuration says so (`repairApproval.active === true`, from
 * iaos-runtime-config, the same predicate the server enforces). Anything else
 * -- absent or malformed -- is false, and the page keeps the legacy control,
 * whose write ghl-write refuses wherever the approval path is active. A failed
 * configuration load never reaches this: the application is not started.
 */
export function repairApprovalAvailable(runtime: unknown = getRuntimeConfig()): boolean {
  const r = (runtime as { repairApproval?: unknown } | null)?.repairApproval;
  return typeof r === "object" && r !== null && (r as { active?: unknown }).active === true;
}

export const REPAIR_APPROVAL_SAVE_ENDPOINT = "/.netlify/functions/repair-approval-save";
export const REPAIR_APPROVAL_STATUS_ENDPOINT = "/.netlify/functions/repair-approval-status";
/** Bones R3 ACCEPT: the explicit "Check again" (no GHL write; see repair-approval-recheck.ts). */
export const REPAIR_APPROVAL_RECHECK_ENDPOINT = "/.netlify/functions/repair-approval-recheck";
export const REPAIR_APPROVAL_CHECK_AGAIN_LABEL = "Check again";
/** The enabled path's button label: the same words as the existing control (only one of the two ever renders). */
export const REPAIR_APPROVAL_APPROVE_LABEL = "Approve and save repair total";
/** Shown while the single save request is in flight (one request: write, then verify in GHL). */
export const REPAIR_APPROVAL_SAVING_TEXT = "Saving the repair approval to this deal, then verifying it in GHL…";

export type RepairApprovalSaveResult =
  | { outcome: "verified"; total: number; text: string }
  | { outcome: "blocked"; code: string; text: string }
  | { outcome: "not_sent"; code?: string; text?: string; error?: string }
  | { outcome: "unknown"; error: string };

/** One save request. The server decides everything; this only relays its answer. */
export async function saveRepairApproval(opportunityId: string, answers: Answers, misc: MiscAnswer, requestId: string = crypto.randomUUID()): Promise<RepairApprovalSaveResult> {
  let res: Response;
  try {
    res = await appWriteFetch(REPAIR_APPROVAL_SAVE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opportunityId, requestId, answers, misc }),
    });
  } catch (e) {
    // Thrown before any request is sent (no write session): nothing was submitted.
    if (e instanceof AppWriteSignInRequired) return { outcome: "not_sent", code: "sign_in_required", error: e.message };
    // Otherwise the request may or may not have reached the server: say so, never "nothing was sent".
    return { outcome: "unknown", error: "The save could not be confirmed. Do not retry; refresh to see the recorded approval status." };
  }
  const body = await res.json().catch(() => null);
  // repair-approval-save refuses these two before any I/O; only its exact refusals are read as "nothing sent".
  if (res.status === 401 && body?.error === "Application write sign-in required") return { outcome: "not_sent", code: "sign_in_required", error: "Sign in for application writes before saving. Your edits have not been submitted." };
  if (res.status === 403 && body?.error === "Application write origin refused") return { outcome: "not_sent", code: "origin_refused", error: "Nothing was sent; the save could not start" };
  if (body && (body.outcome === "verified" || body.outcome === "blocked" || body.outcome === "not_sent")) return body as RepairApprovalSaveResult;
  return { outcome: "unknown", error: "The save could not be confirmed. Do not retry; refresh to see the recorded approval status." };
}

export type RepairApprovalStatus =
  | { kind: "checked"; text: string; checkedAt: string; total: number }
  | { kind: "needs_review"; text: string }
  | { kind: "saving"; text: string }
  | { kind: "pending_verification"; text: string }
  | { kind: "not_verified"; reason: string; text: string; total: number | null }
  | { kind: "none" }
  | { kind: "unavailable" };

/** The approval display's reader. Any failure is "unavailable" -- never a checked or approved claim. */
export async function fetchRepairApprovalStatus(opportunityId: string): Promise<RepairApprovalStatus> {
  try {
    const res = await readFetch(`${REPAIR_APPROVAL_STATUS_ENDPOINT}?opportunityId=${encodeURIComponent(opportunityId)}`, { method: "GET" });
    if (!res.ok) return { kind: "unavailable" };
    const body = await res.json();
    if (body && ["checked", "needs_review", "saving", "pending_verification", "not_verified", "none"].includes(body.kind)) return body as RepairApprovalStatus;
    return { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

export type RepairRecheckResult =
  | { outcome: "checked"; text: string; total: number }
  | { outcome: "saving" | "pending" | "needs_review" | "none" | "unknown"; text: string }
  | { outcome: "not_sent"; error: string };

/** One explicit Check again. The server reads and verifies; it never writes to GHL. Any failure is reported as such. */
export async function recheckRepairApproval(opportunityId: string, requestId: string = crypto.randomUUID()): Promise<RepairRecheckResult> {
  let res: Response;
  try {
    res = await appWriteFetch(REPAIR_APPROVAL_RECHECK_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opportunityId, requestId }) });
  } catch (e) {
    if (e instanceof AppWriteSignInRequired) return { outcome: "not_sent", error: "Sign in for application writes before checking again." };
    return { outcome: "unknown", text: "Repair approval could not be verified" };
  }
  const body = await res.json().catch(() => null);
  if (body && ["checked", "saving", "pending", "needs_review", "none", "unknown"].includes(body.outcome) && typeof body.text === "string") return body as RepairRecheckResult;
  if (res.status === 401) return { outcome: "not_sent", error: "Sign in for application writes before checking again." };
  return { outcome: "unknown", text: "Repair approval could not be verified" };
}

/** Plain-language explanations of the reader's not_verified reasons (Jess, 2026-10-22). A raw reason code is never shown. */
const REASON_TEXT: Readonly<Record<string, string>> = Object.freeze({
  no_recorded_approval: "No recorded approval is available for this total.",
  evidence_unavailable: "The approval evidence could not be read.",
  evidence_mismatch: "The saved details do not match the recorded approval.",
  evidence_ambiguous: "The saved approval details are ambiguous.",
  record_changed: "The approval record changed during the check.",
});
/** The explanation for a reason, or null for one this page does not know (then only the lead sentence is shown). */
export function repairApprovalReasonText(reason: string): string | null {
  return Object.prototype.hasOwnProperty.call(REASON_TEXT, reason) ? REASON_TEXT[reason] : null;
}

/** The reader's recorded total, labelled as such: never the on-screen draft total. */
export function recordedRepairTotalText(total: number): string {
  return `Recorded repair total: ${total.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 })}.`;
}

export const REPAIR_APPROVAL_EDITS_NOT_APPROVED = "Current edits have not been approved.";
/** Used when the draft cannot be compared with the recorded basis: claims neither a match nor a difference. */
export const REPAIR_APPROVAL_EDITS_NOT_CHECKED = "Current edits have not been checked against the recorded approval.";

/**
 * The line comparing the operator's current edits with a CHECKED recorded
 * approval. The reader returns the recorded total but neither the answers
 * behind it nor the operation it belongs to, so only what the displayed record
 * supports is claimed: an incomplete estimate or a different total has not
 * been approved. An equal total is never read as a match or a difference --
 * not even against answers this page itself saved, because the record shown
 * may since have been replaced by another viewer's approval at the same total.
 */
export function repairApprovalDraftNotice(
  status: RepairApprovalStatus | null,
  draft: { total: number; incomplete: boolean; edited: boolean },
): string | null {
  if (status?.kind !== "checked" || !draft.edited) return null;
  const draftTotal = Math.round(draft.total * 100) / 100; // as the server rounds the total it records
  if (draft.incomplete || draftTotal !== status.total) return REPAIR_APPROVAL_EDITS_NOT_APPROVED;
  return REPAIR_APPROVAL_EDITS_NOT_CHECKED;
}
