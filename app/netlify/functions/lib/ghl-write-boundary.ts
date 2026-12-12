import { createHash } from "node:crypto";
import { getConfig, UNDER_CONTRACT_STAGE_NOT_PROVISIONED } from "../../../shared/ghl-config";
import type { FieldWrite } from "./write-contracts";
import { serverRepairAuthority } from "./repair-approval-integration";
import type { RepairAuthorityVerdict } from "../../../src/lib/repair-approval-ledger";
export function digest(value: string) { return createHash("sha256").update(value).digest("hex"); }
export class WriteUncertain extends Error {}
/**
 * Board 15 / PR #126 stacked server PR: the dispatch hook for a barrier-owned
 * Current Offer request (lib/current-offer-barrier.ts). `beforeDispatch` claims
 * ownership of the send atomically and runs immediately before the GHL call;
 * `state.dispatched` is set right after it returns and BEFORE the call, so a
 * call that throws part-way is always treated as possibly sent. Callers that
 * pass no hooks behave exactly as before.
 */
export type DispatchHooks = { beforeDispatch: () => Promise<void>; state: { dispatched: boolean }; verify?: (preRead: any) => Promise<void> | void };
async function dispatching(hooks?: DispatchHooks) {
  if (!hooks) return;
  await hooks.beforeDispatch();
  hooks.state.dispatched = true;
}
export class GhlBoundary {
  constructor(readonly token: string, readonly locationId: string, readonly fetcher: typeof fetch = fetch) { if (!token) throw new Error("GHL authentication not configured"); }
  async call(path: string, method = "GET", body?: unknown) {
    const response = await this.fetcher(`https://services.leadconnectorhq.com${path}`, { method, headers: { Authorization: `Bearer ${this.token}`, Version: "2021-07-28", "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!response.ok) throw new Error(`GHL request refused (${response.status})`);
    return response.json();
  }
  async contact(id: string) {
    const data = await this.call(`/contacts/${id}`); const contact = data.contact;
    if (!contact || contact.id !== id || contact.locationId !== this.locationId || !Array.isArray(contact.customFields)) throw new Error("Contact identity or field readback is ambiguous");
    return contact;
  }
  async opportunity(id: string) {
    const data = await this.call(`/opportunities/${id}`); const opportunity = data.opportunity ?? data;
    // INV-98 Board #9: GHL omits `customFields` entirely on an opportunity with
    // no custom values set yet (observed live on the pinned Production fixture,
    // 2026-09-29). Omission alone is an empty field list. A present value that
    // is not an array (null, object, string) is still malformed and refused.
    if (opportunity && typeof opportunity === "object" && !Object.prototype.hasOwnProperty.call(opportunity, "customFields")) opportunity.customFields = [];
    if (opportunity.id !== id || opportunity.locationId !== this.locationId || typeof opportunity.contactId !== "string" || !Array.isArray(opportunity.customFields)) throw new Error("Opportunity identity or field readback is ambiguous");
    await this.contact(opportunity.contactId);
    return opportunity;
  }
  /**
   * B15-04: one page of the contact's Seller Leads deals from GHL search. Returned raw; the caller
   * (seller-deal-set.ts) applies the completeness rule. Search is used only to DISCOVER ids.
   */
  async sellerDeals(contactId: string, pipelineId: string) {
    const q = new URLSearchParams({ location_id: this.locationId, contact_id: contactId, pipeline_id: pipelineId, limit: "100" });
    return this.call(`/opportunities/search?${q}`);
  }
  async notes(id: string) {
    const data = await this.call(`/contacts/${id}/notes`);
    if (!Array.isArray(data.notes) || data.notes.some((n: any) => typeof n.body !== "string")) throw new Error("Notes readback is ambiguous");
    return data.notes as { id: string; body: string; dateAdded?: string }[];
  }
  /**
   * INV-104: the location's underwriting policy, read fresh (GET only) for the server's Offer Readiness check.
   * Exactly the configured customValues ids are kept, as `ghl-underwriting-policy` serves them; a malformed reply is
   * refused (the caller fails closed).
   */
  /** Bones R3 ACCEPT: this deal's Underwriting repair authority (the server reader repair-approval-status serves), for
   *  the readiness / acceptance path. Inactive outside the enabled environment; unreadable there on any failure. */
  async repairAuthority(opportunityId: string): Promise<RepairAuthorityVerdict> { return serverRepairAuthority(opportunityId); }
  async policyValues() {
    const data = await this.call(`/locations/${this.locationId}/customValues`);
    if (!Array.isArray(data?.customValues)) throw new Error("Policy readback is ambiguous");
    const allowed = new Set<string>(Object.values(getConfig(process.env.IAOS_ENV).customValues));
    return data.customValues
      .filter((v: any) => typeof v?.id === "string" && allowed.has(v.id))
      .map((v: any) => ({ id: v.id as string, value: String(v.value ?? "") }));
  }
  async fields(kind: "contact" | "opportunity", id: string, fields: FieldWrite[], hooks?: DispatchHooks) {
    const preRead = await (kind === "contact" ? this.contact(id) : this.opportunity(id));
    // B15-04: an optional caller check on THIS pre-read (the last read before the PUT); a throw sends nothing.
    await hooks?.verify?.(preRead);
    await dispatching(hooks);
    let response: any;
    try { response = await this.call(`/${kind === "contact" ? "contacts" : "opportunities"}/${id}`, "PUT", { customFields: fields.map(({ id, field_value }) => ({ id, field_value })) }); }
    catch { throw new WriteUncertain("Write was not confirmed; independently read back before retrying"); }
    let readback: any;
    try { readback = await (kind === "contact" ? this.contact(id) : this.opportunity(id)); }
    catch { throw new WriteUncertain("Write submitted; readback unavailable. Do not retry blindly"); }
    let results: { id: string; landed: boolean }[];
    try { results = fields.map(field => ({ id: field.id, landed: matchesField(readback.customFields, field, kind) })); }
    catch { throw new WriteUncertain("Write submitted; field readback is ambiguous"); }
    return { response, readback, confirmed: results.every(r => r.landed), results };
  }
  /**
   * Board #9 Phase B (B9-13) -- the Under Contract stage transition.
   * Never called except from the dedicated, independently-re-verified
   * "opportunity.underContractStage" write operation (`ghl-write.ts` ->
   * `write-derived-note.ts`), which itself refuses unless a genuine
   * Under Contract record and a genuine preserved-artifact record both
   * re-derive from fresh evidence. This method adds its own,
   * non-bypassable checks on top -- it never trusts a caller to have
   * already refused the forbidden stage or the wrong pipeline/location.
   *
   * Idempotent: if the opportunity's live current stage already matches
   * `targetStageId`, this returns success with `alreadyInStage: true` and
   * performs NO write -- never a redundant PUT.
   */
  async transitionOpportunityStage(
    opportunityId: string, expectedPipelineId: string, targetStageId: string, forbiddenStageIds: readonly string[],
    // INV-98: beforePut runs after every pre-write refusal and the
    // already-in-stage check, immediately before the PUT; afterConfirmed runs
    // only after the exact pipeline/stage readback. Anything thrown in between
    // (or an interrupted function) skips afterConfirmed.
    hooks: { beforePut?: () => Promise<void>; afterConfirmed?: () => Promise<void> } = {},
  ) {
    if (forbiddenStageIds.includes(targetStageId)) throw new Error("Refusing to transition to a forbidden stage");
    if (!targetStageId || targetStageId === UNDER_CONTRACT_STAGE_NOT_PROVISIONED) throw new Error("Target stage is not provisioned for this environment");
    const before = await this.opportunity(opportunityId);
    if (before.pipelineId !== expectedPipelineId) throw new Error("Opportunity is not in the expected pipeline");
    if (before.pipelineStageId === targetStageId) {
      return { response: null as unknown, readback: before, alreadyInStage: true as const };
    }
    await hooks.beforePut?.();
    let response: any;
    try { response = await this.call(`/opportunities/${opportunityId}`, "PUT", { pipelineStageId: targetStageId }); }
    catch { throw new WriteUncertain("Stage transition was not confirmed; independently read back before retrying"); }
    let readback: any;
    try { readback = await this.opportunity(opportunityId); }
    catch { throw new WriteUncertain("Stage transition submitted; readback unavailable. Do not retry blindly"); }
    if (readback.pipelineId !== expectedPipelineId || readback.pipelineStageId !== targetStageId) {
      throw new WriteUncertain("Stage transition readback does not confirm the exact expected pipeline/stage");
    }
    await hooks.afterConfirmed?.();
    return { response, readback, alreadyInStage: false as const };
  }
  async note(id: string, body: string, hooks?: DispatchHooks) {
    await this.contact(id);
    await dispatching(hooks);
    let response: any;
    try { response = await this.call(`/contacts/${id}/notes`, "POST", { body }); }
    catch { throw new WriteUncertain("Note outcome unknown; read back before retrying"); }
    const noteId = response.note?.id ?? response.id;
    try {
      const matches = (await this.notes(id)).filter(n => n.id === noteId && n.body === body);
      if (!noteId || matches.length !== 1) throw new Error("Note readback mismatch");
    } catch { throw new WriteUncertain("Note submitted; exact readback unavailable"); }
    return response;
  }
}
export function fieldValue(fields: any[], id: string, kind: "contact" | "opportunity") {
  const entries = fields.filter(f => f.id === id);
  if (entries.length > 1) throw new Error("Duplicate field readback");
  if (!entries.length) return { present: false, value: null };
  const key = kind === "contact" ? "value" : "fieldValue";
  if (!Object.prototype.hasOwnProperty.call(entries[0], key)) throw new Error("Malformed field readback");
  return { present: true, value: entries[0][key] };
}
export function matchesField(fields: any[], expected: FieldWrite, kind: "contact" | "opportunity") {
  const actual = fieldValue(fields, expected.id, kind);
  if (expected.field_value === "" || expected.field_value === null) return !actual.present;
  if (!actual.present) return false;
  if (expected.date) return typeof actual.value === "string" && actual.value.slice(0, 10) === String(expected.field_value).slice(0, 10);
  return JSON.stringify(actual.value) === JSON.stringify(expected.field_value);
}
/** `fetcher` is optional: B15-26 B1 (save deadline) and B15-04 (property-answer.ts, its budgeted, bounded transport) pass one; every other caller omits it and keeps the global fetch. */
export function configuredBoundary(token = process.env.GHL_PRIVATE_API_KEY, fetcher?: typeof fetch) { return new GhlBoundary(token ?? "", getConfig(process.env.IAOS_ENV).locationId, fetcher); }
