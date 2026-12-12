/**
 * Repair approval -- "Check again" (Bones R3 ACCEPT, 2026-11-22). EXPLICIT only: one operator press = one request.
 *
 * It never writes to GHL and never sends a TARGET request of any kind. It reads the authority record and, for a
 * recoverable operation, the deal and the RECORDED evidence note (by id only, N0), then moves the record with a
 * conditional write (lib/blob-authority.ts reverifyPending). Reporting "checked" still requires readRepairApproval's
 * full validation (fresh note and field checks, unchanged authority) -- a raw COMPLETED record is never enough.
 *
 * Same gates as repair-approval-save: the server switch, an application WRITE session, the write origin, session
 * revocation, the configuration gate and a bounded deadline from the runtime's remaining time. Its GHL GETs go through
 * the supplemental read meter (ghlReadFetch), like repair-approval-status.
 *
 * Answers (200): { outcome: "checked", text, total } | { outcome: "saving" | "pending" | "needs_review" | "none" |
 * "unknown", text }. Refusals: 401 / 403 / 404 / 405 / 400 / 503, exactly as the save and status functions.
 */
import { getConfig } from "../../shared/ghl-config";
import { REPAIR_APPROVAL_CONFIG, REPAIR_APPROVAL_DISABLED, repairApprovalActiveFor, repairOwnerWindowMs } from "../../shared/repair-approval-config";
import { requireAppWriter } from "./lib/app-write-auth";
import { requireAppWriteOrigin } from "./lib/app-write-origin";
import { sessionWriteRefusal } from "./lib/session-revocation";
import { READER_TEXT, createAuthorityClient, createProductionTargetTransport, readRepairApproval, reverifyPending } from "./lib/blob-authority";
import { approvalScope, approvalSetup, remainingRuntimeMs, saveDeadline } from "./lib/repair-approval-integration";
import { exact, identifier } from "./lib/write-contracts";
import { ghlReadFetch, SupplementalReadRefused, supplementalReadRefusal } from "./lib/supplemental-read-budget";

const json = (statusCode: number, data: unknown) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(data) });
const NOTHING_SENT = "Nothing was sent; the check could not start";

export const handler = async (event: any, context?: unknown) => {
  if (!repairApprovalActiveFor(process.env.IAOS_ENV)) return json(404, { error: "Not found", by: REPAIR_APPROVAL_DISABLED });
  const start = Date.now();
  const remaining0 = remainingRuntimeMs(context);
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
  try { requireAppWriter(event); } catch { return json(401, { error: "Application write sign-in required" }); }
  try { requireAppWriteOrigin(event); } catch { return json(403, { error: "Application write origin refused" }); }
  const writeRevoked = await sessionWriteRefusal(event);
  if (writeRevoked) return writeRevoked;
  const setup = approvalSetup();
  if (setup.kind !== "ready") return json(503, { outcome: "not_sent", code: setup.code, error: NOTHING_SENT });
  let request: any;
  try {
    if (event.isBase64Encoded || Object.keys(event.queryStringParameters ?? {}).length) throw new Error("encoding");
    request = JSON.parse(event.body ?? "null");
    exact(request, ["opportunityId", "requestId"]);
    identifier(request.opportunityId); identifier(request.requestId);
  } catch { return json(400, { outcome: "not_sent", error: "Invalid request" }); }
  if (remaining0 === null) return json(503, { outcome: "not_sent", code: "runtime_budget_unavailable", error: NOTHING_SENT });
  const D = REPAIR_APPROVAL_CONFIG.saveDeadline;
  const deadline = saveDeadline(start, remaining0, D);

  const config = getConfig(process.env.IAOS_ENV);
  let refused: SupplementalReadRefused | null = null;
  try {
    const metered = ghlReadFetch(event, "repair-approval-recheck");
    const readFetch = (async (input: any, init?: any) => {
      try { return await metered(input, init); } catch (e) { if (e instanceof SupplementalReadRefused) refused = refused ?? e; throw e; }
    }) as typeof fetch;
    const client = createAuthorityClient({ siteID: setup.siteID, token: setup.token, timeoutMs: D.authorityTimeoutMs, deadline, minStartMs: D.minStartMs, ownerWindowMs: repairOwnerWindowMs() });
    const transport = createProductionTargetTransport({ fieldIds: { repairEstimate: config.opportunityFacts.repairs, repairApprovalId: setup.approvalFieldId }, readTimeoutMs: D.ghlReadTimeoutMs, readFetch });
    const scope = approvalScope(setup.env, config.locationId, request.opportunityId);
    const r = await reverifyPending(client, transport, scope, request.opportunityId);
    if (refused) return supplementalReadRefusal(refused);
    if (r.kind === "refused") return json(400, { outcome: "not_sent", code: r.reason, error: NOTHING_SENT });
    if (r.kind === "completed") {
      // Verified only through the full reader: fresh note and field validation and an unchanged authority record.
      const v = await readRepairApproval(client, transport, scope, request.opportunityId);
      if (refused) return supplementalReadRefusal(refused);
      if (v.kind === "checked") return json(200, { outcome: "checked", text: v.text, total: v.total });
      return json(200, { outcome: "unknown", text: READER_TEXT.notVerified });
    }
    const text = r.kind === "saving" ? READER_TEXT.saving : r.kind === "pending" ? READER_TEXT.pendingVerification
      : r.kind === "needs_review" ? READER_TEXT.needsReview : READER_TEXT.notVerified;
    return json(200, { outcome: r.kind, text });
  } catch {
    if (refused) return supplementalReadRefusal(refused);
    return json(503, { outcome: "unknown", text: READER_TEXT.notVerified });
  }
};
