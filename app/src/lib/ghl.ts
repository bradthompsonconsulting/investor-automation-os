import { writeCommand, confirmedCommand } from "./write-command";
import { appWriteFetch, AppWriteSignInRequired } from "./app-write-session";
import { isReadAuthRefusal, readFetch, ReadUnavailableError } from "./read-session";
/**
 * IAOS GHL Service Module — single entry point for all GHL data access.
 *
 * Phase A (current): every call proxies through a server-side Netlify function
 * that holds GHL_API_TOKEN. The browser never sees the key.
 *
 * Phase B (OAuth): replace the `request` function implementation only.
 * All callers stay the same — pages import from this module, never from GHL directly.
 *
 * Write methods are stubbed with comments so pages can call them
 * without refactoring once implemented.
 */

import { getRuntimeConfig, CURRENT_OFFER_NOT_PROVISIONED } from "../../shared/ghl-config";
import type { LatestInbound } from "../../shared/inbound-message";
/* Board item #2C. The three option LABELS are declared once, in resolver-types,
   and this module reads them rather than retyping them. Retyping would create a
   second list that could drift from the one the resolver parses against, and a
   mode written under a label the resolver does not recognise reads back as an
   unresolved deal with no explanation. Import direction is one-way: nothing
   under lib/underwriting imports this module. */
import { ASSIGNMENT_MODE_OPTIONS } from "./underwriting/resolver-types";
import { type ContractVersionIdentity } from "./board9-contract-model";
import { readAuthCode } from "./calendar-read-state";
import {
  classifyStageTransitionResponse, resolveUncertainStageTransition, STAGE_TRANSITION_UNCERTAIN_MESSAGE,
  type FreshStageReadResolution, type StageTransitionResult,
} from "./contract-stage-transition-model";

// PB-D51 — location id and every field id below resolve from the shared config,
// once at module scope. Values are unchanged; only their source moved.
const CONFIG      = getRuntimeConfig();
const LOCATION_ID = CONFIG.locationId;
const PROXY       = "/.netlify/functions/ghl-proxy";

// Dashboard Phase 2 — confirmed live via /locations/.../customFields (both
// DATE type, contact model). last_call_attempt is the ONLY field this module
// writes outside the already-established offer_/stage/task write paths.
const LAST_CALL_ATTEMPT_ID = CONFIG.fields.lastCallAttempt;

// Companion TEXT field — same DATE-truncation bug as callback_datetime
// (confirmed live: a note saved ~15min prior displayed as "Attempted 16h
// ago" because the DATE field truncates to midnight UTC). last_call_attempt
// is still written for GHL's own UI; this field is our own read path's
// source of truth. Written in the SAME PUT as last_call_attempt — no new
// write action, still inside the three-write invariant.
const LAST_CALL_ATTEMPT_PRECISE_ID = CONFIG.fields.lastCallAttemptPrecise;

// Dashboard Phase 3 — the third and last scoped write (spec guardrails).
// DATE type, contact model, same ID already used for the read side (§14f note:
// this field predates Phase 3's write — Build 2A only read it).
const CALLBACK_DATETIME_ID = CONFIG.fields.callbackDatetime;

// Companion TEXT field — GHL's DATE type silently truncates time-of-day on
// write (confirmed live: a 2pm CT callback round-tripped as "Jul 14, 7pm").
// callback_datetime is still written for GHL's own UI, but this field is our
// own read path's source of truth so overdue/today bucketing survives a
// reload. Written in the SAME PUT as callback_datetime — no new write action.
const CALLBACK_DATETIME_PRECISE_ID = CONFIG.fields.callbackDatetimePrecise;

// Phase B PB-D1 — property_notes, the first Class 1 unlocked field.
// Additional Info > Investor subgroup, TEXT-typed.
export const PROPERTY_NOTES_ID = CONFIG.fields.propertyNotes;
export const ARV_ID = CONFIG.fields.arv; // MONETORY, PB-D16/PB-D17 — B2 unlock
// Board item #2B — the second unlocked MONETORY field and the other half of the
// Gate 1 underwriting pair. ARV was editable and repairs was not, so a deal
// could not be made underwritable from inside the product.
export const ESTIMATED_REPAIRS_ID = CONFIG.fields.estimatedRepairs;

// Board 4 carriers. Exported because the Dashboard and the Contact Workspace
// both read them; the WRITES go through the three named setters below.
export const CALL_DISPOSITION_ID = CONFIG.fields.callDisposition;
export const CALL_ROUTING_ID     = CONFIG.fields.callRouting;
export const DISPOSITION_AT_ID   = CONFIG.fields.dispositionAt;

/* Board #5 S3 — contact.occupancy_status. MULTIPLE_OPTIONS, three options,
   RULED SINGLE-SELECT. Ids read back live from both locations 2026-08-28. */
export const OCCUPANCY_STATUS_ID = CONFIG.fields.occupancyStatus;
/* Board #5 §4B — the CONTACT-side Asking Price. ⚠ READ-ONLY IN THIS TRANCHE.
   It is exported so the record row can LABEL its authority, never so it can be
   written: contact.asking_price is the FALLBACK carrier and §4B writes only the
   authoritative Opportunity value. No setter takes this id. */
export const CONTACT_ASKING_PRICE_ID = CONFIG.fields.askingPrice;

/**
 * The three options, as they exist on the field in BOTH locations (observed
 * 2026-08-28, identical in Production and Test). A union rather than `string`:
 * the setter below then cannot be handed a value the field does not offer.
 */
export type OccupancyStatus = "Owner Occupied" | "Tenant Occupied" | "Vacant";

/** Render order = the option order GHL returns. Not alphabetised. */
export const OCCUPANCY_OPTIONS: readonly OccupancyStatus[] = [
  "Owner Occupied",
  "Tenant Occupied",
  "Vacant",
] as const;

// Dashboard Phase 2B — GHL's public API cannot trigger an outbound call (it
// can only log one that already happened); the click-to-call button hands off
// to GHL's own contact page, where GHL's native dialer applies the Number's
// own softphone/forward config. Pure string builder, no network call.
export function ghlContactDetailUrl(contactId: string): string {
  return `https://app.gohighlevel.com/v2/location/${LOCATION_ID}/contacts/detail/${contactId}`;
}

// B15-07 — GHL's Calendars page for this location. Destination path verified
// by Jess (2026-10-07). Pure string builder, no network call.
export function ghlCalendarsUrl(): string {
  return `https://app.gohighlevel.com/v2/location/${LOCATION_ID}/calendars/view`;
}

// INV-125 — GHL's Contacts list (the "All" smart list) for this location,
// where the + button adds a contact. Destination path verified by Jess
// (2026-10-07). Pure string builder, no network call.
export function ghlContactsListUrl(): string {
  return `https://app.gohighlevel.com/v2/location/${LOCATION_ID}/contacts/smart_list/All`;
}

// ── Shared types ──────────────────────────────────────────────────────────────

export interface ContactRow {
  id:                string;
  firstName:         string;
  lastName:          string;
  phone:             string;
  email:             string;
  address1:          string;
  city:              string;
  state:             string;
  postalCode:        string;
  dateAdded:         string | null;
  tags:              string[];
  // PB-D50 — GHL per-channel DND. Always an object; {} means no DND history.
  dndSettings:       Record<string, { status?: string; message?: string }>;
  motivationScore:   number | null;
  dealScore:         number | null;
  combinedScore:     number | null;
  completenessScore: number | null;
  // Contact-side offer_price (§14e) is DELIBERATELY GONE from this row,
  // INV-70 / B9-07A Phase 3 correction. It fed the Dashboard's "Offers to
  // review" tile, but that field's writer (the MAO calculator) was retired
  // in Phase 2, leaving this the last live application reader of a Family
  // 5 legacy field this document's own audit exists to retire. The tile
  // now reads opportunity.current_offer (Family 5's approved,
  // Opportunity-owned carrier) directly from pipeline data instead --
  // see Dashboard.tsx's offersToReview. contact.offer_price itself is
  // untouched in GHL; only this application-side reader is gone.
  // Dashboard Phase 2/3 fields (ISO strings). Both last_call_attempt and
  // callback_datetime are DATE-typed in GHL and truncate time-of-day on
  // write — each has a TEXT companion field carrying the exact value,
  // written in the same call; prefer the precise field, fall back to the
  // truncated DATE field only if it's ever missing.
  callbackDatetime:        string | null;
  callbackDatetimePrecise: string | null;
  lastCallAttempt:         string | null;
  lastCallAttemptPrecise:  string | null;
  // Contacts grid V1 (§5.1) — the deal's subject-property address, from the
  // contact.property_address custom field (tG4gGFI8JB2VjWeuqYMx). "" when the
  // field is absent. Surfaced by parseContact via the list read — no extra fetch.
  propertyAddress:         string;
  // PB-D53 — contact.phone_status, SINGLE_OPTIONS. Operational state of the
  // primary phone (NOT Phone Type's carrier line type). "" when unset, which
  // is the normal state; "Incorrect Number" excludes the contact from the Lead
  // Queue per PB-D54; "Callable" is set by the reset and does NOT exclude.
  phoneStatus:             string;
  /* Board 4 carriers. callDisposition/callRouting are SINGLE_OPTIONS and parse
     through cfString, so "" is the absent state, never null. dispositionAt is
     TEXT carrying an ISO instant and parses through cfText, so it is null when
     absent — the same shape as lastCallAttemptPrecise. */
  callDisposition:         string;
  callRouting:             string;
  dispositionAt:           string | null;
}

// ── Contacts surface (Phase A) types ──────────────────────────────────────────
// Read layer for the /contacts/:id detail view (CONTACTS_OPPORTUNITIES_SPEC.md
// §5.2 Phase A). Unlike ContactRow (a curated Dashboard subset), ContactDetail
// carries the native identity fields plus the SPARSE populated custom-field
// values from the wire — only the fields this contact has a value for (3 on
// bradt75), NOT all 96 — straight from GHL's single-record endpoint. Read-only.
// The all-96 SUPERSET (field definitions, order, folder headings, Additional
// Info subgroups) is the separate render-config layer from
// docs/CONTACT_FIELD_REFERENCE.md (a later step); the detail view joins the 96
// definitions against these sparse values to render all 96.

export interface ContactDetailField {
  id:    string;   // custom-field id — matches CONTACT_FIELD_REFERENCE.md Part 1
  value: unknown;  // GHL-typed value; the render layer formats per dataType
}

export interface ContactDetail {
  id:         string;
  firstName:  string;
  lastName:   string;
  email:      string;   // primary email — identity, read-only in edit (§4.3)
  phone:      string;   // primary phone — identity, read-only in edit (§4.3)
  address1:   string;   // address-identity block (§4.3) — country EXCLUDED
  city:       string;
  state:      string;
  postalCode: string;
  customFields: ContactDetailField[]; // sparse: only this contact's populated values (3 on bradt75), by id — NOT all 96
  dndSettings?: Record<string, { status?: string; message?: string }>;
}

// Render-config field definition (§5.4) — LIVE superset via GET /locations/{id}/customFields.
export interface CustomFieldDef {
  id: string;
  fieldKey: string;
  name: string;
  dataType: string;
  parentId: string;
  position: number;
}

// Folder record (§5.4) — resolved via GET /locations/{id}/customFields/{id}
// (documentType "folder"). The list endpoint carries only fields, not folders.
export interface CustomFieldFolder {
  id: string;
  name: string;
  documentType: string;
  position: number;
}

// Folder-record cache (§5.4) — module-scope, page-session lifetime. getFolder
// populates it; nothing clears or invalidates it.
const folderCache = new Map<string, CustomFieldFolder>();

// Contacts grid V1 row (§5.1 Grid layout) — the five displayed column fields
// (Name · Phone · Email · Property Address · Date Added) plus a NON-VISIBLE
// `id`. A read-only projection of ContactRow. `name` is firstName+lastName
// joined; listAll lowercases names (existing finding), so display-casing is the
// grid component's job, not this read.
export interface ContactGridRow {
  // NON-VISIBLE — carried only for the row → /contacts/:id link (§5.1 / §3 /
  // Workspace §8 step 2b) and React row keys. NOT a sixth column: do not render
  // it. (B15-20 adds Stage and Last call attempt columns; this id is still
  // not one of them.)
  id:              string;
  name:            string;      // firstName + lastName, joined; "" if both empty
  phone:           string;
  email:           string;
  propertyAddress: string;      // contact.property_address; "" when absent
  /* R-C1 (Jess, 2026-10-31): the native address parts, carried as read so the
     grid shows and searches the native address first, else propertyAddress
     (lib/pipeline-property contactPropertyAddress). */
  address1:        string;
  city:            string;
  state:           string;
  postalCode:      string;
  dateAdded:       string | null;
  /* B15-20 (F17): the existing last_call_attempt carrier, both forms, for the
     Last call attempt column (precise TEXT first, DATE fallback). */
  lastCallAttemptPrecise: string | null;
  lastCallAttempt:        string | null;
}

// ── Bucket tag helpers ────────────────────────────────────────────────────────
// Bucket tags (hot/warm/low) are written by the scoring function (motivation-score.ts)
// as the source of truth for tier assignment. This module only reads them.

export type BucketTag = "hot" | "warm" | "low";
const BUCKET_TAGS: BucketTag[] = ["hot", "warm", "low"];

export function getBucketTag(contact: ContactRow): BucketTag {
  return BUCKET_TAGS.find((t) => contact.tags.includes(t)) ?? "low";
}

export function isProbate(contact: ContactRow): boolean {
  return contact.tags.includes("probate");
}

// ── Mailer types ─────────────────────────────────────────────────────────────

export type Tier = "hot" | "warm" | "low";
export type MailerType = "Primary" | "Postcard";

export interface MailerTaskRow {
  taskId:          string;
  contactId:       string;
  contactName:     string;
  address:         string;
  hasAddress:      boolean;
  tier:            Tier;
  mailerType:      MailerType;
  touchNumber:     number;
  dueDate:         string;
  dueDateCT:       string;
  completed:       boolean;
  hasBusinessName: boolean;
  companyName:     string | null;
}

export interface MailerGroup {
  key:   string;
  label: string;
  rows:  MailerTaskRow[];
}

export interface MailerDigest {
  weekStartCT: string;
  weekEndCT:   string;
  thisWeekReady:    MailerGroup[];
  thisWeekBusiness: MailerGroup[];
  overdue:          MailerGroup[];
  noAddress:        MailerTaskRow[];
  totals: {
    ready:     number;
    business:  number;
    overdue:   number;
    noAddress: number;
    byMailerType: Record<string, number>;
  };
}

// ── Conversations types ───────────────────────────────────────────────────────

export interface UnansweredInboundRow {
  conversationId:  string;
  contactId:       string;
  contactName:     string;
  phone:           string;
  email:           string;
  lastMessageDate: number;
  preview:         string;
  unreadCount:     number;
  /** B15-08: the latest inbound message from this conversation's own messages (absent from an older function). */
  latestInbound?:  LatestInbound;
}

// Conversations phase — full thread-list row (read-only). Mirrors the
// ghl-conversations ?scope=all response. Superset of the unanswered row + the
// last message's direction so the inbox can show a sent/received hint.
export interface ThreadRow {
  conversationId:  string;
  contactId:       string;
  contactName:     string;
  phone:           string;
  email:           string;
  lastMessageDate: number;
  lastMessageDirection: string; // "inbound" | "outbound"
  preview:         string;
  unreadCount:     number;
}

// Contact Workspace §8 step 5 — per-contact message history (read-only). Mirrors
// the ghl-contact-conversations function's response shape. PENDING live shape
// confirmation (message field names) — see spec §8 step 5 open questions.
export interface ConvMessageRow {
  id:             string;
  conversationId: string;
  contactId:      string;
  direction:      string; // "inbound" | "outbound"
  channel:        string; // friendly label (SMS / Email / Call / …)
  messageType:    string; // raw GHL enum
  body:           string;
  /** B15-08 (r2): GHL's own body format, when the function supplies it. */
  contentType?:   string;
  dateAdded:      string; // ISO
}
export interface ContactConversations {
  contactId:         string;
  conversationCount: number;
  messages:          ConvMessageRow[];
}

// Calendars read view (CALENDARS_SPEC §3) — one appointment row. Mirrors the
// ghl-calendar-events response. `status` is the correctly-spelled
// appointmentStatus (never the misspelled appoinmentStatus GHL also ships).
export interface CalendarEventRow {
  id:             string;
  calendarId:     string;
  calendarName:   string;
  title:          string;
  startTime:      string; // ISO w/ tz, as GHL returns
  endTime:        string;
  status:         string;
  contactId:      string;
  assignedUserId: string;
  notes:          string;
}
export interface CalendarEventsResult {
  window:    { startTime: number; endTime: number };
  calendars: { id: string; name: string }[];
  events:    CalendarEventRow[];
}

// ── Pipeline types ────────────────────────────────────────────────────────────

export interface PipelineStage {
  id:       string;
  name:     string;
  position: number;
}

export interface OpportunityRow {
  id:              string;
  contactId:       string;
  contactName:     string;
  opportunityName: string;
  phone:           string;
  email:           string;
  stageId:         string;
  customFields:    { id: string; [key: string]: unknown }[];
}

export interface PipelineData {
  pipelineId:    string;
  stages:        PipelineStage[];
  opportunities: OpportunityRow[];
}

// ── Underwriting policy ───────────────────────────────────────────────────────

/**
 * One investor-policy Custom Value as the allowlisted endpoint returns it.
 * Structurally the resolver's PolicyValue: flat strings carrying no symbols
 * -- "10" not "10%", "5000" not "$5,000".
 */
export interface PolicyValueRow {
  id:    string;
  value: string;
}

export interface PolicyValuesResponse {
  values: PolicyValueRow[];
}

// ── Approve write, PB-D59 ─────────────────────────────────────────────────────

/**
 * Reads a custom-field value from a SINGULAR opportunity GET.
 *
 * ONE PARSER FOR EVERY dataType, and that is the finding it encodes.
 * OBSERVED 2026-08-17 across PB-D58 and PB-D59 Proofs A and B: the
 * singular `GET /opportunities/{id}` returns every custom-field value
 * under `fieldValue`, while the LIST endpoint varies by dataType --
 * `fieldValueNumber` for NUMERICAL, `fieldValueString` for
 * SINGLE_OPTIONS, each with a `type` key the singular shape omits.
 *
 *                    singular GET     list endpoint
 *   NUMERICAL        fieldValue       fieldValueNumber + type
 *   SINGLE_OPTIONS   fieldValue       fieldValueString + type
 *
 * DO NOT REUSE THE RESOLVER'S READERS HERE. `readNumberField` reads
 * `fieldValueNumber` only and `readStringField` reads
 * `fieldValueString ?? value`; against the singular shape both return
 * null, every carrier would report absent, and Approve would fail on a
 * write that actually succeeded -- silently, with a plausible message.
 * Both are correct for the list shape the Underwriting Workspace consumes
 * and must stay that way. Recorded in PB-D59 section III as amended.
 *
 * Strict about WHICH key, deliberately, following the resolver's
 * precedent: a value arriving under an unexpected key reads as absent
 * rather than being coalesced. That makes a wire-shape change visible as
 * a failed readback instead of silently working until it does not.
 */
function readSingularFieldValue(entry: any): number | string | null {
  if (entry === null || entry === undefined) return null;
  const raw = entry.fieldValue;
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string") return raw;
  return null;
}

/**
 * Rounds a monetary output to cents before it is persisted.
 *
 * WHY THIS EXISTS, and it is a real gap rather than tidiness. Every
 * NUMERICAL value the PB-D58 and PB-D59 proofs put on the wire carried
 * exactly two decimal places -- 8271.31, 313370.42, 486210.73, 571204.86,
 * 398715.29 -- and each round-tripped byte-exact. What GHL does with a
 * full-precision float such as 145143.47283948 is NOT established by any
 * proof. `computeUnderwriting` produces exactly that: Seller MAO is a
 * division result, not a round number.
 *
 * Sending an unrounded float would step outside the proven serialization
 * envelope at the write boundary, and the readback comparison is strict
 * equality -- so a value GHL altered in the eighth decimal would report
 * as not landed, and Approve would fail on a write that succeeded.
 *
 * Cents are also the right persisted representation for currency. The
 * workspace already displays these to whole dollars, so no precision the
 * operator ever sees is lost.
 */
function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The three carriers Approve persists, PB-D59 section I. Exactly these,
 * never more: the opportunity name, stage, status, monetary value, tags,
 * the seven `offer_` fields and the deal-fact inputs are all excluded.
 *
 * `assignmentMode` carries one of PB-D56 section II's three option strings.
 * OBSERVED 2026-08-17 (PB-D59 Proof A): GHL stores this picklist by LABEL,
 * not by option id, so the literal string is what goes on the wire.
 */
export interface UnderwritingApproval {
  endBuyerMaxPrice: number;
  sellerMAO:        number;
  assignmentMode:   string;
}

/**
 * One carrier's readback outcome. Approve succeeds only when all three
 * report `landed: true` -- PB-D59 section III.
 */
export interface CarrierReadback {
  key:      keyof UnderwritingApproval;
  fieldId:  string;
  sent:     number | string;
  observed: number | string | null;
  landed:   boolean;
}

/**
 * What `saveUnderwritingFields` returns. `ok` is true only when every
 * carrier landed. A partial result is a FAILURE that names which carriers
 * did and did not land, per PB-D59 section IV -- it is reported, never
 * silently compensated.
 */
export interface UnderwritingWriteResult {
  ok:        boolean;
  putStatus: number;
  carriers:  CarrierReadback[];
  landed:    number;
}

// ── Transport (swap this block for OAuth in Phase B) ─────────────────────────

/**
 * B15-29 D19 (Bones, review of 64a0959; Captain GO 2026-11-15): a READ failure names the endpoint and the HTTP status with a
 * fixed, safe description -- never the response body. A refusal or an upstream error passed through the proxy could
 * carry data, and the page renders this message (e.g. the Dashboard's "Failed to load dashboard"). The format
 * "<label> → <status>: <text>" is kept, so existing status matching (e.g. /→ 404/) is unchanged. Write (PUT) errors are
 * NOT changed here: their server body is parsed (current-offer-save-coordinator).
 */
export function safeReadFailureText(status: number): string {
  if (status === 401) return "IAOS read sign-in required";
  if (status === 403) return "not permitted";
  if (status === 404) return "not found";
  if (status === 429) return "too many requests; try again shortly";
  if (status >= 500) return "the server could not complete the read";
  return "the read was not completed";
}
export function readerFailure(label: string, status: number): Error {
  return new Error(`${label} → ${status}: ${safeReadFailureText(status)}`);
}

async function request<T = unknown>(
  path: string,
  method: "GET" = "GET",
  body?: unknown,
): Promise<T> {
  const res = await readFetch(`${PROXY}?path=${encodeURIComponent(path)}`, {
    method,
    headers: body != null ? { "Content-Type": "application/json" } : {},
    body: body != null ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    if (await isReadAuthRefusal(res)) throw new ReadUnavailableError(res.status, `GHL ${method} ${path}`);
    throw readerFailure(`GHL ${method} ${path}`, res.status);
  }
  return res.json() as Promise<T>;
}

/**
 * READ-AUTH -- the independent Opportunity readback each named writer performs
 * after its write was accepted. Returns the opportunity record the writer
 * compares against, exactly as before.
 *
 * When the read session is missing or expired the browser readback is refused
 * (never an upstream GHL failure -- see isReadAuthRefusal). The write's OWN
 * response then decides what may be said:
 *  - ghl-write answered 200 with its server-side readback of THIS opportunity
 *    (singular GET, location-checked in ghl-write-boundary.ts): that is real
 *    observed state, so the writer's comparison runs against it. A landed write
 *    is never reported as failed merely because the browser could not read.
 *  - anything else -- the indeterminate path (202) or no usable server
 *    readback -- is uncertain: nothing is claimed saved, and the caller gets a
 *    ReadUnavailableError telling Brad to sign in, refresh and inspect.
 */
/** The ONE Under Contract stage operation. Named once; never parameterized over a stage. */
const UNDER_CONTRACT_STAGE_OPERATION = "opportunity.underContractStage";

/**
 * INV-98 -- one Under Contract stage-transition request, classified.
 *
 * Deliberately NOT confirmedCommand: that helper treats writeCommand's 202
 * "indeterminate" response, and any 2xx body without `confirmed: false`, as
 * success. For this write only an explicit, exact confirmation counts
 * (classifyStageTransitionResponse). Anything uncertain -- including a
 * network failure after the request may have left -- is returned as
 * "uncertain", never thrown and never shown as success. The pending
 * requestId is kept, so the server refuses a blind re-send as a duplicate.
 */
async function transitionUnderContractStage(opportunityId: string, agreementAt: string, version: ContractVersionIdentity): Promise<StageTransitionResult> {
  let res: Response;
  try {
    res = await writeCommand(UNDER_CONTRACT_STAGE_OPERATION, opportunityId, { agreementAt, version });
  } catch (e) {
    if (e instanceof AppWriteSignInRequired) return { kind: "refused", message: e.message };
    return { kind: "uncertain", message: STAGE_TRANSITION_UNCERTAIN_MESSAGE };
  }
  const body = await res.json().catch(() => null);
  return classifyStageTransitionResponse({
    status: res.status, body, opportunityId,
    expectedPipelineId: CONFIG.pipelines.sellerLeads, targetStageId: CONFIG.stages.underContract,
  });
}

/**
 * INV-98 -- a FRESH, independent GHL read after an uncertain transition (a
 * read, never a write). It reports what GHL shows now and settles nothing
 * about the original request: the held requestId is NEVER released here, so
 * any re-send is still refused by the server as a duplicate.
 */
async function recheckUnderContractStage(opportunityId: string, agreementAt: string, version: ContractVersionIdentity): Promise<FreshStageReadResolution> {
  let fresh: unknown;
  try { fresh = await request<any>(`/opportunities/${opportunityId}`); }
  catch { return "read_failed"; }
  return resolveUncertainStageTransition({
    fresh, opportunityId,
    expectedPipelineId: CONFIG.pipelines.sellerLeads, targetStageId: CONFIG.stages.underContract,
  });
}

async function readbackOpportunity(label: string, opportunityId: string, putRes: Response): Promise<any> {
  const readRes = await readFetch(`${PROXY}?path=${encodeURIComponent(`/opportunities/${opportunityId}`)}`);
  if (readRes.ok) {
    const readBody = await readRes.json();
    return readBody.opportunity ?? readBody;
  }
  if (await isReadAuthRefusal(readRes)) {
    const write = putRes.status === 200 ? await putRes.clone().json().catch(() => null) : null;
    const server = write?.readback;
    if (server && server.id === opportunityId && Array.isArray(server.customFields)) return server;
    throw new ReadUnavailableError(readRes.status, `${label}: the save was NOT confirmed and cannot be read back -- inspect in GHL before retrying`);
  }
  throw readerFailure(`${label} readback`, readRes.status);
}

// ── Public API ────────────────────────────────────────────────────────────────

/** setRepairEstimate's result: the write's own readback facts, plus the deal's contact (repairs approval, 2026-11-20). */
type RepairEstimateReadback = { ok: boolean; putStatus: number; sent: number; observed: number | string | null; contactId: string | null };

export const ghl = {
  contacts: {
    // Returns all contacts with scores, paged server-side. Reads GHL's
    // eventually-consistent LIST endpoint — can lag/drop a record mid-reindex
    // (CONTACT_WORKSPACE_SPEC_v2.md §11). Prefer getOne() when you need one
    // contact fresh (e.g. right after a write).
    listAll: async (): Promise<ContactRow[]> => {
      const res = await readFetch("/.netlify/functions/ghl-contacts");
      if (!res.ok) {
        throw readerFailure("ghl-contacts", res.status);
      }
      return res.json() as Promise<ContactRow[]>;
    },

    // Returns ONE parsed ContactRow from GHL's immediate single-record endpoint
    // (no list-index lag). Read-only. Same parser as listAll, so the shape is
    // identical. Used by the Contact Workspace so a reload right after a write
    // shows fresh data.
    getOne: async (id: string): Promise<ContactRow> => {
      const res = await readFetch(`/.netlify/functions/ghl-contact?id=${encodeURIComponent(id)}`);
      if (!res.ok) {
        throw readerFailure("ghl-contact", res.status);
      }
      return res.json() as Promise<ContactRow>;
    },

    // Contacts surface Phase A (§5.2) — single-contact read for the /contacts/:id
    // detail view: native identity + the SPARSE populated custom-field values
    // from the wire (only the fields this contact has a value for — 3 on
    // bradt75; NOT the curated ContactRow, and NOT all 96). Read-only, via the
    // immediate single-record endpoint (GET /contacts/{id}). GHL omits unset
    // native keys (e.g. address on a contact with none — CONTACT_FIELD_REFERENCE
    // caveat 1), so each defaults to ""; customFields carries only populated
    // values. The all-96 SUPERSET (field definitions + render order) is the
    // separate render-config layer (CONTACT_FIELD_REFERENCE Part 1); the detail
    // view joins the 96 definitions against these sparse values to render all 96.
    getDetail: async (id: string): Promise<ContactDetail> => {
      const raw = await request<any>(`/contacts/${id}`);
      const c   = raw.contact ?? raw;
      return {
        id:         c.id,
        firstName:  c.firstName  ?? "",
        lastName:   c.lastName   ?? "",
        email:      c.email      ?? "",
        phone:      c.phone      ?? "",
        address1:   c.address1   ?? "",
        city:       c.city       ?? "",
        state:      c.state      ?? "",
        postalCode: c.postalCode ?? "",
        customFields: Array.isArray(c.customFields)
          ? c.customFields.map((f: any) => ({ id: f.id, value: f.value }))
          : [],
        dndSettings: c.dndSettings,
      };
    },

    // Contacts grid V1 (§5.1) — read-only projection of listAll() down to the
    // five displayed column fields (name / phone / email / propertyAddress /
    // dateAdded) plus a NON-VISIBLE id, carried only for the §5.1 line 166 row →
    // /contacts/:id link and the React row key (NOT a sixth column — do not
    // render it; the displayed columns and the §5.3 floor of 122 are unchanged).
    // Tolerates the carried transient — the list endpoint has
    // returned a blank/non-JSON body once this session, on which listAll()
    // throws (JSON.parse) — with ONE retry, then SURFACES the failure; never a
    // silent empty array.
    gridRows: async (): Promise<ContactGridRow[]> => {
      const toRow = (c: ContactRow): ContactGridRow => ({
        id:              c.id,
        name:            [c.firstName, c.lastName].filter(Boolean).join(" "),
        phone:           c.phone,
        email:           c.email,
        propertyAddress: c.propertyAddress,
        address1:        c.address1,
        city:            c.city,
        state:           c.state,
        postalCode:      c.postalCode,
        dateAdded:       c.dateAdded,
        lastCallAttemptPrecise: c.lastCallAttemptPrecise,
        lastCallAttempt:        c.lastCallAttempt,
      });
      try {
        return (await ghl.contacts.listAll()).map(toRow);
      } catch (first) {
        try {
          return (await ghl.contacts.listAll()).map(toRow);
        } catch (second) {
          throw new Error(
            `contacts.gridRows: list read failed after one retry — ${second instanceof Error ? second.message : String(second)}`,
          );
        }
      }
    },
    list: (params?: Record<string, string>) => {
      const qs = new URLSearchParams({ locationId: LOCATION_ID, limit: "25", ...params }).toString();
      return request<any>(`/contacts?${qs}`);
    },
    get: (id: string) => request<any>(`/contacts/${id}`),

    // Dashboard Phase 2 — the note-is-the-attempt rule (spec §5). Still ONE
    // write action: a single PUT carrying exactly these two customFields
    // entries, nothing else (no tags/stage/offer_ keys). last_call_attempt is
    // DATE-typed in GHL and truncates time-of-day, so last_call_attempt_precise
    // (TEXT) rides along in the same call as the exact value our own read path
    // uses. Called exactly once, right after a note saves — never on its own,
    // never from a Call click.
    setLastCallAttempt: (contactId: string, iso: string, opts?: { requestId?: string }) => confirmedCommand("contact.lastCallAttempt", contactId, { value: iso }, opts?.requestId),

    // Dashboard Phase 3 — the schedule-callback control. Still ONE write
    // action: a single PUT carrying exactly these two customFields entries,
    // nothing else (no tags/stage/offer_ keys). callback_datetime is DATE-typed
    // in GHL and truncates time-of-day, so callback_datetime_precise (TEXT)
    // rides along in the same call as the exact value our own read path uses.
    // Pass null (not "") to clear both — GHL silently ignores an empty string.
    setCallbackDatetime: (contactId: string, iso: string | null, opts?: { requestId?: string }) => confirmedCommand("contact.callback", contactId, { value: iso }, opts?.requestId),
    // B14-12: the deliberate Set/Clear Callback action (Contact page, Dashboard
    // row). Same fields, distinct operation — see explicitCallbackClient below.
    setExplicitCallback: (contactId: string, iso: string | null) => confirmedCommand("contact.explicitCallback", contactId, { value: iso }),

    // Phase B PB-D1 — the first authorized Class 1 app write and the fourth
    // named GHL write. ONE field per PUT: this body carries exactly one
    // customFields entry and nothing else (no tags/stage/offer_ keys).
    // property_notes is TEXT-typed. Unlike callback_datetime above, an empty
    // string is a REAL clear here: field_value "" removes the key from
    // customFields entirely (KEY_ABSENT, OBSERVED in the inert-proof). Do NOT
    // copy the null-to-clear pattern from setCallbackDatetime — that is
    // DATE-field behavior and does not apply to this field.
    setPropertyNotes: (contactId: string, value: string) => confirmedCommand("contact.propertyNotes", contactId, { value }),

    // INV-95: all field IDs and GHL PUT bodies are owned by server operations.

    // PB-D16 — fifth named write. ARV only. Empty string is a real clear, not a skip.
    setARV: (contactId: string, value: number | "") =>
      confirmedCommand("contact.arv", contactId, { value }),

    // INV-70 / B9-07A Phase 2 correction round 3 -- REMOVED
    // setEstimatedRepairs (Board item #2B's sixth named write). Family 3's
    // approved ruling makes contact.estimated_repairs a read-only legacy
    // fallback/migration input; a repository-wide audit found and closed
    // its last two callers (UnderwritingWorkspace.tsx, already switched to
    // setRepairEstimate below in the earlier Phase 2 pass, and
    // DealCalculator.tsx's own save-back action, removed this round, and
    // ContactWorkspace.tsx's general field-edit row, also converted to
    // read-only this round). ESTIMATED_REPAIRS_ID (below) remains -- it is
    // still needed to IDENTIFY the field for display/dispatch, just no
    // longer to write it. The former generic helper is removed by INV-95.

    // Board 4 — the three carrier writes. Each is a named public method by its
    // own decision; none takes a field id from the caller.
    //
    // ⚠ NOTHING CALLS THESE YET. S2 is inert plumbing: the carriers exist, the
    // setters exist, and no UI path reaches them until S3.
    //
    // ⚠ EMPTY IS NOT A CLEAR HERE, AND IT IS NOT MEASURED. GHL's ""-clears-to-
    // KEY_ABSENT behaviour is OBSERVED for TEXT and MONETORY only; SINGLE_OPTIONS
    // has never been measured. No caller writes "" to either select field —
    // "Stay in Cold Outreach" is an explicit value precisely so that clearing is
    // never required. Do not add a clear path on the assumption that it works.
    setCallDisposition: (contactId: string, value: string) =>
      confirmedCommand("contact.disposition", contactId, { value: value }),

    setCallRouting: (contactId: string, value: string) =>
      confirmedCommand("contact.routing", contactId, { value: value }),

    // The bell. An ISO instant, written LAST in the disposition sequence, and
    // the trigger the four migrated workflows watch. TEXT, not DATE.
    setDispositionAt: (contactId: string, iso: string) =>
      confirmedCommand("contact.dispositionAt", contactId, { value: iso }),

    // B14-12 recording-only call log: the result field ONLY. The server's
    // contact.callLogResult operation cannot write iaos_disposition_at or
    // iaos_call_routing, so recording a result fires no GHL workflow.
    setCallLogResult: (contactId: string, value: string) =>
      confirmedCommand("contact.callLogResult", contactId, { value }),

    /* Board #5 S3 — PRIVATE options transport, the counterpart to
       _putMonetaryField and _putStringField and permitted by the same PB-D16
       §4.4 sentence: a private one-field PUT helper is allowed, a PUBLIC setter
       parameterized over field ID is not.

       ⚠ THIS HELPER CARRIES NO CARDINALITY OPINION. It sends whatever array it
       is given. Deciding that occupancy is one element is the named setter's
       job below, because that is a ruling about ONE FIELD and not a property of
       MULTIPLE_OPTIONS. A future multi-valued field would pass a longer array
       through this same helper and would need its OWN named setter and its OWN
       ruling. Do not add a `single` flag here and do not branch on dataType. */


    /* Board #5 S3 — occupancy_status. A named method by its own decision; it
       takes no field id from the caller.
       ⚠ NOTHING CALLS THIS YET. S3a is inert plumbing: the id exists, the
       setter exists, and no UI path reaches it until S3b.

       THE WIRE CONTRACT, and the only part of MULTIPLE_OPTIONS that is proven:
         selected -> a ONE-ELEMENT ARRAY   ["Vacant"]
         clear    -> ""                     (empty string, NOT an empty array)
       Both were exercised through the four-stage inert-proof runner on two
       contacts — PB-D37/D38 on probe HGZAby6snRZfpl0go2Yb and PB-D40/D41 on
       bradt75. FIELD_REGISTER records the asymmetry that makes the clear value
       matter: "empty string -> KEY_ABSENT; empty array leaves the key present".
       An empty array does NOT clear the field. Do not "simplify" "" to [].

       MULTI-ELEMENT SERIALIZATION IS NOT PROVEN AND IS NOT USED HERE. The
       single-option parameter is what keeps this setter inside what was
       measured. */
    setOccupancyStatus: (contactId: string, value: OccupancyStatus | "") =>
      confirmedCommand("contact.occupancy", contactId, { value }),
  },

  notes: {
    // Dashboard Phase 2 — the ONLY note-write path. Always a NEW note, never
    // an overwrite/edit of a prior one (GHL has no "edit" call site here).
    create: (contactId: string, body: string, opts?: { requestId?: string }) =>
      confirmedCommand("note.create", contactId, { body }, opts?.requestId),

    // Contact Workspace §8 step 2 — READ-ONLY note history. GET only; not a
    // write, does not touch the three-write invariant. Returns GHL's
    // { notes: [{ id, body, dateAdded, ... }] } shape verbatim (no shadow copy).
    list: (contactId: string) =>
      request<{ notes?: { id: string; body: string; dateAdded: string }[] }>(
        `/contacts/${contactId}/notes`,
      ),
  },

  customFields: {
    list: () => request<{ customFields: CustomFieldDef[] }>(`/locations/${LOCATION_ID}/customFields`),
    // Folder record (§5.4) — cache-first (module-scope folderCache, page-session
    // lifetime). Returns the cached record if present; otherwise fetches, caches,
    // and returns. Never clears/invalidates.
    getFolder: async (id: string): Promise<CustomFieldFolder> => {
      const cached = folderCache.get(id);
      if (cached) return cached;
      const body = await request<{ customField: CustomFieldFolder }>(`/locations/${LOCATION_ID}/customFields/${id}`);
      folderCache.set(id, body.customField);
      return body.customField;
    },
  },

  pipelines: {
    list: () => request<any>(`/opportunities/pipelines?locationId=${LOCATION_ID}`),
  },

  opportunities: {
    list: (params?: Record<string, string>) => {
      const qs = new URLSearchParams({ location_id: LOCATION_ID, ...params }).toString();
      return request<any>(`/opportunities/search?${qs}`);
    },
    get: (id: string) => request<any>(`/opportunities/${id}`),
    // create: (data: unknown) => request("/opportunities/", "POST", data),

    // Returns Seller Leads Pipeline opportunities + stage list, paged server-side
    listPipeline: async (): Promise<PipelineData> => {
      const res = await readFetch("/.netlify/functions/ghl-opportunities");
      if (!res.ok) {
        throw readerFailure("ghl-opportunities", res.status);
      }
      return res.json() as Promise<PipelineData>;
    },

    // The ONLY write action in the Pipeline page. Goes through GHL's standard
    // opportunity-update API (PUT /opportunities/:id) so GHL's own stage-change
    // triggers fire exactly as they would from a manual move inside GHL — this
    // never bypasses those triggers.

    /**
     * Board #9 Phase B (B9-13) -- the Under Contract stage transition.
     * NAMED, not a generalized "set any stage" setter -- same PB-D16 §4.4
     * discipline as `setAskingPrice` below. The server-side operation
     * contract (`write-contracts.ts` / `ghl-write.ts`) hard-codes the ONE
     * target stage (`config.stages.underContract`) and unconditionally
     * refuses the ONE forbidden stage (`config.stages.sellerClosedWon`);
     * this call site supplies only `agreementAt`/`version`, identifying
     * WHICH already-verified execution to transition for -- never a
     * stage id, never a pipeline id. The server independently re-derives
     * both the Under Contract evidence AND the preserved executed
     * artifact from fresh evidence before ever attempting the write.
     */
    transitionToUnderContractStage: (opportunityId: string, agreementAt: string, version: ContractVersionIdentity) =>
      transitionUnderContractStage(opportunityId, agreementAt, version),
    /** Fresh, independent GHL read that settles an uncertain transition. Never writes. */
    recheckUnderContractStage: (opportunityId: string, agreementAt: string, version: ContractVersionIdentity) =>
      recheckUnderContractStage(opportunityId, agreementAt, version),

    /**
     * Board #5 §4B — the Opportunity Asking Price setter. ONE FIELD, NAMED.
     *
     * ⚠ NOT A GENERALIZED OPPORTUNITY SETTER. PB-D16 §4.4 forbids a PUBLIC
     * setter parameterized over field id; this one names its field and cannot
     * be pointed at another. A second field owes a second named setter and its
     * own inert proof -- PB-D58 §IV, and PB-D60 restated it: three proven
     * opportunity fields do not prove a fourth.
     *
     * ⚠ CUSTOM-FIELDS-ONLY BODY. No pipelineStageId, no status, no name, no
     * monetaryValue, no tags. PB-D58 §II: "That is the mechanism the whole
     * proof rests on, and a PUT body carrying anything else forfeits it."
     *
     * ⚠ READBACK IS THE SINGULAR GET, PARSED BY readSingularFieldValue -- AND
     * THE RESOLVER'S READERS MAY NOT BE USED HERE. PB-D60 reproduced the
     * hazard against a live payload with a positive control: the singular GET
     * returned this very field under `fieldValue` with no `fieldValueNumber`,
     * and resolver.ts's readNumberField returned undefined against that same
     * PRESENT entry ("listShapedReaderWouldMisreadAsAbsent": true). A
     * list-shaped reader here would report a landed write as failed and -- the
     * sharper failure -- would report a failed restoration as cleared, because
     * a reader that calls everything absent cannot tell CLEARED from UNCHANGED.
     *
     * ⚠ NOTHING CONTACT-SCOPED APPEARS IN THIS PATH. The write and the readback
     * are both the opportunity object. Do NOT verify through
     * ghl.contacts.getDetail the way MonetaryRow does -- that is the right
     * parser on the wrong object, and it is a separate failure from the one
     * above. Neither guard catches the other.
     *
     * ⚠ THIS WRITES THE AUTHORITATIVE VALUE AND NOTHING ELSE. It must never be
     * paired with a write to contact.asking_price. The two carriers have
     * precedence (resolver.ts:329), deliberately; synchronizing them would
     * destroy the fallback's meaning and is forbidden in this tranche.
     *
     * `value === null` CLEARS, via `field_value: ""` -- the mechanism PB-D58
     * §VI OBSERVED and PB-D60 reproduced on this field, clearing to KEY_ABSENT.
     * Success is then the id being GONE from customFields, not an entry
     * carrying "" or 0: PB-D24 makes those different states.
     *
     * VALIDATION IS FINITENESS ONLY, matching the existing precedent for
     * monetary writes in this file. ⚠ No upper bound is imposed here. There is
     * none anywhere in this codebase today, and §4B is not authorized to
     * introduce one -- that is a product decision, and inventing a bound to
     * suit a proof would be a guard bent for the test.
     *
     * A 200 IS NOT SUCCESS. The caller must check `ok`.
     */
    setAskingPrice: async (
      opportunityId: string,
      value: number | null,
    ): Promise<{ ok: boolean; putStatus: number; sent: number | ""; observed: number | string | null }> => {
      const fieldId = CONFIG.opportunityFacts.askingPrice;
      if (!fieldId) throw new Error("setAskingPrice: no configured id for opportunityFacts.askingPrice");

      if (value !== null && (typeof value !== "number" || !Number.isFinite(value))) {
        throw new Error(
          `setAskingPrice: ${JSON.stringify(value)} is not a finite number. ` +
            "Refusing rather than writing a value the readback cannot compare.",
        );
      }

      /* Rounded BEFORE the request, so the strict-equality readback below
         compares the value that was actually sent. Comparing an unrounded
         input against a rounded stored value would fail a write that landed. */
      const sent: number | "" = value === null ? "" : roundCurrency(value);

      const body = { customFields: [{ id: fieldId, field_value: sent }] };

      const putRes = await writeCommand("opportunity.askingPrice", opportunityId, { value: sent });
      const putStatus = putRes.status;
      if (!putRes.ok) {
        const text = await putRes.text();
        throw new Error(`setAskingPrice PUT → ${putStatus}: ${text}`);
      }

      const opp = await readbackOpportunity("setAskingPrice", opportunityId, putRes);
      /* STRUCTURAL absence -- the id gone from the array -- never a parser
         returning undefined. A mis-shaped parser cannot manufacture absence
         out of a key that is present, which is the whole protection. */
      const entry = (opp.customFields ?? []).find((f: any) => f.id === fieldId) ?? null;
      const observed = entry === null ? null : readSingularFieldValue(entry);

      const ok = sent === "" ? entry === null : observed === sent;
      return { ok, putStatus, sent, observed };
    },

    /** PB-D62 / INV-25 — one named writer for the authoritative deal ARV. */
    setApprovedArv: async (
      opportunityId: string,
      value: number,
    ): Promise<{ ok: boolean; putStatus: number; sent: number; observed: number | string | null }> => {
      const fieldId = CONFIG.opportunityFacts.arv;
      if (!fieldId) throw new Error("setApprovedArv: no configured id for opportunityFacts.arv");
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        throw new Error("setApprovedArv: value must be a positive finite number");
      }

      const sent = roundCurrency(value);
      const body = { customFields: [{ id: fieldId, field_value: sent }] };
      const putRes = await writeCommand("opportunity.arv", opportunityId, { value: sent });
      const putStatus = putRes.status;
      if (!putRes.ok) {
        const text = await putRes.text();
        throw new Error(`setApprovedArv PUT → ${putStatus}: ${text}`);
      }

      const opportunity = await readbackOpportunity("setApprovedArv", opportunityId, putRes);
      const entry = (opportunity.customFields ?? [])
        .find((field: any) => field.id === fieldId) ?? null;
      const observed = entry === null ? null : readSingularFieldValue(entry);
      return { ok: entry !== null && observed === sent, putStatus, sent, observed };
    },

    /**
     * INV-70 / B9-07A Phase 2. One named writer for the authoritative deal
     * repairs figure, matching `setApprovedArv` exactly. Before this writer
     * existed, `opportunity.repair_estimate` had no writer at all
     * (`docs/BOARD8_ECONOMICS_INVENTORY_V1.md`, "Repairs" row; independently
     * confirmed in `docs/UNDERWRITING_FIELD_REFERENCE.md:84`), so
     * `resolveDealFacts`'s seed-then-supersede path
     * (`underwriting/resolver.ts:327`) always fell through to
     * `contact.estimated_repairs` -- PB-D55's design was correct, the
     * carrier just never got its writer. This closes that gap.
     *
     * ⚠ THIS WRITES THE AUTHORITATIVE VALUE AND NOTHING ELSE. It must never
     * be paired with a write to `contact.estimated_repairs` -- the two
     * carriers have precedence (Opportunity wins, seed-only on Contact,
     * PB-D55), and synchronizing them would destroy the fallback's meaning,
     * exactly as `setAskingPrice`'s own comment already states for its pair.
     */
    setRepairEstimate: async (
      opportunityId: string,
      value: number,
    ): Promise<RepairEstimateReadback> => {
      const fieldId = CONFIG.opportunityFacts.repairs;
      if (!fieldId) throw new Error("setRepairEstimate: no configured id for opportunityFacts.repairs");
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new Error("setRepairEstimate: value must be a non-negative finite number");
      }

      const sent = roundCurrency(value);
      const body = { customFields: [{ id: fieldId, field_value: sent }] };
      const putRes = await writeCommand("opportunity.repairs", opportunityId, { value: sent });
      const putStatus = putRes.status;
      if (!putRes.ok) {
        const text = await putRes.text();
        throw new Error(`setRepairEstimate PUT → ${putStatus}: ${text}`);
      }

      const opportunity = await readbackOpportunity("setRepairEstimate", opportunityId, putRes);
      const entry = (opportunity.customFields ?? [])
        .find((field: any) => field.id === fieldId) ?? null;
      const observed = entry === null ? null : readSingularFieldValue(entry);
      /* Repairs approval (Jess D1, 2026-11-20): the deal's contact, from this same readback, so the approval note can
         be appended to the contact that owns the deal. No extra read. */
      const contactId = typeof opportunity.contactId === "string" && opportunity.contactId !== "" ? opportunity.contactId : null;
      return { ok: entry !== null && observed === sent, putStatus, sent, observed, contactId };
    },

    /**
     * INV-70 / B9-07A Phase 2. The single Opportunity-owned Current Offer
     * carrier. Before Agreement Reached it mirrors the live negotiation
     * value (`docs/BOARD9_GHL_IAOS_FIELD_CANONICALIZATION_V1.md` Family 5's
     * approved ruling); at Agreement Reached the same field freezes at the
     * accepted price. This module performs no freeze check itself -- that
     * is `current-offer-carrier.ts`'s `currentOfferWriteGate`, a pure
     * function, so the freeze rule is provable without a network call.
     * This writer only ever sends what the gate already allowed.
     *
     * ⚠ NOT ONE OF THE FOURTEEN LEGACY `offer_*` FIELDS. This is a
     * deliberately NEW carrier, precisely so nothing here can be confused
     * with, or accidentally reuses, `contact.offer_price` /
     * `opportunity.offer_price` or any of their twelve siblings -- all
     * fourteen are retired and must receive no new writes (Family 5's
     * approved ruling). `opportunityFacts.currentOffer` is a distinct
     * config key from every legacy `offer_*` id.
     *
     * ⚠ PRODUCTION IS NOT YET PROVISIONED. `CONFIG.opportunityFacts.
     * currentOffer` is a deliberately-fake, obviously-invalid sentinel in
     * Production (see `ghl-config.ts`'s `CURRENT_OFFER_NOT_PROVISIONED`) --
     * this writer refuses immediately, before any network call, when the
     * configured id equals that sentinel, rather than sending a PUT that
     * targets a field which does not exist in that location.
     */
    setCurrentOffer: async (
      opportunityId: string,
      value: number,
      opts?: { requestId?: string },
    ): Promise<{ ok: boolean; putStatus: number; sent: number; observed: number | string | null }> => {
      const fieldId = CONFIG.opportunityFacts.currentOffer;
      if (!fieldId) throw new Error("setCurrentOffer: no configured id for opportunityFacts.currentOffer");
      if (fieldId === CURRENT_OFFER_NOT_PROVISIONED) {
        throw new Error(
          "setCurrentOffer: this environment has no provisioned Current Offer field yet " +
            "(CURRENT_OFFER_NOT_PROVISIONED sentinel) -- refusing before any network call.",
        );
      }
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        throw new Error("setCurrentOffer: value must be a positive finite number");
      }

      const sent = roundCurrency(value);
      const body = { customFields: [{ id: fieldId, field_value: sent }] };
      const putRes = await writeCommand("opportunity.currentOffer", opportunityId, { value: sent }, opts?.requestId);
      const putStatus = putRes.status;
      if (!putRes.ok) {
        const text = await putRes.text();
        throw new Error(`setCurrentOffer PUT → ${putStatus}: ${text}`);
      }

      /* PR #126 fifth re-review: a readback failure carries the PUT's status, so
         the caller can tell a finished write (200) from an indeterminate one
         (202) whose request may still land. */
      let opportunity: any;
      try {
        opportunity = await readbackOpportunity("setCurrentOffer", opportunityId, putRes);
      } catch (e) {
        if (e && typeof e === "object") (e as { putStatus?: number }).putStatus = putStatus;
        throw e;
      }
      const entry = (opportunity.customFields ?? [])
        .find((field: any) => field.id === fieldId) ?? null;
      const observed = entry === null ? null : readSingularFieldValue(entry);
      return { ok: entry !== null && observed === sent, putStatus, sent, observed };
    },

  },

  /** Read-only GHL document discovery and independent readback. */
  proposals: {
    // GET /proposals/templates -- read-only discovery. Used ONLY as a
    // pre-flight drift check: does the locked, config-verified templateId
    // still exist, still carry its expected name, and remain undeleted?
    // Never used to resolve WHICH template gets sent -- that is the
    // server-enforced, config-locked id.
    listTemplates: (params: { name?: string } = {}) => {
      const qs = new URLSearchParams({ locationId: LOCATION_ID, ...params }).toString();
      return request<{ data: { id: string; name: string; type: string; deleted: boolean; version?: number }[]; total: number }>(
        `/proposals/templates?${qs}`,
      );
    },

    // GET /proposals/document -- "List Documents". Read-only provider
    // READBACK, general-purpose read. NOT used by the send flow itself
    // (see `readback()` below, which is server-side because it must
    // cross-check against secrets this client is never given) -- kept as
    // a plain, honest read capability, e.g. for a future "view sent
    // documents" surface. Filtered client-side by matching `documentId`
    // if the caller wants a specific one -- the documented query
    // parameters have no documentId filter, only
    // status/paymentStatus/date-range/limit/skip/query.
    listDocuments: async (params: { status?: string; limit?: number } = {}): Promise<
      | { kind: "network_error"; message: string }
      | { kind: "http_response"; status: number; body: unknown }
    > => {
      const qs = new URLSearchParams({ locationId: LOCATION_ID });
      if (params.status) qs.set("status", params.status);
      if (params.limit) qs.set("limit", String(params.limit));
      try {
        const res = await readFetch(`${PROXY}?path=${encodeURIComponent(`/proposals/document?${qs.toString()}`)}`);
        const text = await res.text();
        let parsed: unknown = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = text;
        }
        return { kind: "http_response", status: res.status, body: parsed };
      } catch (e: any) {
        return { kind: "network_error", message: e?.message ?? "Network error calling GHL Documents & Contracts (readback)" };
      }
    },

    // POST /.netlify/functions/ghl-contract-send-readback -- the ONLY
    // path to live provider readback. INV-98 gate-review hardening round:
    // takes ONLY an opportunityId (never a documentId -- the server
    // independently derives the accepted send's own document identity,
    // never trusts a caller claim). Server-side, not client-classified:
    // the cross-checks against the TRUE expected sender/recipient require
    // secrets this client is never given, AND the server now performs
    // signer-completion/buyer-identity verification itself so that no
    // raw GHL document row, recipient object, or sender/recipient
    // metadata is ever returned to this client -- only the normalized
    // verdict fields below. This client never reinterprets or trusts a
    // browser-supplied document identity.
    readback: async (args: { opportunityId: string }): Promise<{
      status: "accepted" | "failed" | "ambiguous";
      failureReason: string | null;
      providerDocumentId: string | null;
      documentStatus: string | null;
      documentRevision: number | null;
      providerCompletion:
        | { ok: true; completedAt: string }
        | { ok: false; reasons: { code: string; message: string }[] };
      availableProviderRecipientIds: string[];
      signerCompletion:
        | { ok: true; matches: { role: string; displayName: string; providerRecipientId: string; providerCompletedAt: string | null }[] }
        | { ok: false; reasons: { code: string; message: string }[] };
      buyerIdentity: { ok: boolean; reasons: { code: string; message: string }[] };
    }> => {
      const res = await appWriteFetch("/.netlify/functions/ghl-contract-send-readback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`ghl-contract-send-readback → ${res.status}: ${text}`);
      }
      return res.json();
    },
  },

  contracts: {
    // POST /.netlify/functions/generate-contract-pdf -- Board #9 Phase B.
    // The ONLY client entry point for generating the current populated
    // TREC 20-19 PDF. Takes ONLY an opportunityId; the server fetches live
    // canonical facts and generates itself -- this client never computes,
    // claims, or supplies a hash of any kind, and never sends facts of its
    // own. Returns the generator's own evidence record plus the PDF bytes
    // (base64) -- callers bind authorization to `evidence`'s own fields,
    // never to a value this client derived independently.
    generatePdf: async (args: { opportunityId: string }): Promise<{
      pdfBase64: string;
      evidence: { outputSha256: string; sourceSha256: string; generatorVersion: string; manifestVersion: string; manifestTotals: { totalRows: number; convertedCount: number; deferredCount: number } };
    }> => {
      const res = await appWriteFetch("/.netlify/functions/generate-contract-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`generate-contract-pdf → ${res.status}: ${text}`);
      }
      return res.json();
    },
  },

  conversations: {
    // Dashboard §2.1 — conversations whose last message is inbound with no
    // outbound reply since, oldest first. Read-only: GET /conversations/search.
    unansweredInbound: async (): Promise<UnansweredInboundRow[]> => {
      const res = await readFetch("/.netlify/functions/ghl-conversations");
      if (!res.ok) {
        throw readerFailure("ghl-conversations", res.status);
      }
      return res.json() as Promise<UnansweredInboundRow[]>;
    },

    // Conversations phase — full thread list (every conversation, newest first),
    // read-only. Opts into the unfiltered branch via ?scope=all on the SAME
    // function; no new endpoint (default stays unanswered-filtered above).
    threads: async (): Promise<ThreadRow[]> => {
      const res = await readFetch("/.netlify/functions/ghl-conversations?scope=all");
      if (!res.ok) {
        throw readerFailure("ghl-conversations?scope=all", res.status);
      }
      return res.json() as Promise<ThreadRow[]>;
    },

    // Contact Workspace §8 step 5 — ONE contact's message history, oldest→newest,
    // read-only. Scoped by explicit contactId via the CONVERSATIONS API (search
    // by contactId → that conversation's messages); never the contacts list
    // endpoint, so it does not inherit §11's listAll lag/drop. No writes.
    forContact: async (contactId: string): Promise<ContactConversations> => {
      const res = await readFetch(`/.netlify/functions/ghl-contact-conversations?id=${encodeURIComponent(contactId)}`);
      if (!res.ok) {
        throw readerFailure("ghl-contact-conversations", res.status);
      }
      return res.json() as Promise<ContactConversations>;
    },
  },

  calendars: {
    // Calendars read view (CALENDARS_SPEC §3) — appointments across the location's
    // calendars for a window, read-only. The server fans over each calendarId.
    // Pass an explicit window (ms epoch); the server defaults to now → +30 days.
    events: async (startTime?: number, endTime?: number): Promise<CalendarEventsResult> => {
      const qs = new URLSearchParams();
      if (startTime != null) qs.set("startTime", String(startTime));
      if (endTime   != null) qs.set("endTime",   String(endTime));
      const url = `/.netlify/functions/ghl-calendar-events${qs.toString() ? `?${qs}` : ""}`;
      const res = await readFetch(url);
      if (!res.ok) {
        const text = await res.text();
        // B15-07 / Pass 1 F47: carry the server's stable code so the page can
        // explain a GHL permission refusal instead of printing raw JSON.
        let code: string | null = null;
        try { code = typeof JSON.parse(text)?.code === "string" ? JSON.parse(text).code : null; } catch { /* not JSON */ }
        // B15-07: an IAOS read sign-in refusal is named as such (by the boundary's own marker), never blamed on GHL.
        if (code === null) { try { code = readAuthCode(res.status, JSON.parse(text)?.by); } catch { /* not JSON */ } }
        throw Object.assign(readerFailure("ghl-calendar-events", res.status), { code });
      }
      return res.json() as Promise<CalendarEventsResult>;
    },
  },

  mailers: {
    // Shared query — this-week-ready / business-flagged / overdue / no-address
    list: async (): Promise<MailerDigest> => {
      const res = await readFetch("/.netlify/functions/ghl-mailers");
      if (!res.ok) {
        throw readerFailure("ghl-mailers", res.status);
      }
      return res.json() as Promise<MailerDigest>;
    },

    // The ONLY write action on the Mailers page. Body carries nothing but
    // { completed: true }, sent to GHL's dedicated task-completion sub-resource,
    // so it cannot touch the task's title/dueDate/assignedTo, or any
    // contact/tag/pipeline field.
    completeTask: (contactId: string, taskId: string) =>
      confirmedCommand("task.complete", contactId, { taskId }),
  },

  underwriting: {
    // PB-D57 -- the allowlisted investor-policy read. Returns ONLY the
    // eleven Custom Values named in shared config, never the collection.
    // The endpoint filters server-side by positive allowlist; this client
    // does no filtering of its own and must not start.
    //
    // Response shape is the resolver's PolicyValue[] contract, so the
    // result feeds parsePolicy directly. Parsing, unit conversion and
    // malformed-vs-absent handling stay in parsePolicy -- nothing here
    // interprets a value.
    //
    // `policy` is read-only and must never acquire a write path.
    // Underwriting mutations are exposed separately through explicitly
    // named methods in this namespace -- see saveUnderwritingFields below.
    policy: async (): Promise<PolicyValuesResponse> => {
      const res = await readFetch("/.netlify/functions/ghl-underwriting-policy");
      if (!res.ok) {
        throw readerFailure("ghl-underwriting-policy", res.status);
      }
      return res.json() as Promise<PolicyValuesResponse>;
    },

    /**
     * PB-D59 -- the Approve write. THE ONLY PATH by which underwriting is
     * persisted. No component composes its own PUT and no generic write
     * helper is reused; this method exists so that every underwriting
     * write is one grep away from being found.
     *
     * ONE PUT CARRYING ALL THREE CARRIERS, custom-fields-only. Not three
     * PUTs: three requests would triple the window in which a partial
     * state is visible and would require compensating writes on failure
     * at the second or third. The body is built from the three ids below
     * and nothing else -- a body carrying pipelineStageId, status, name,
     * monetaryValue or tags forfeits the mechanism the whole write rests
     * on, which is that a custom-fields-only PUT cannot fire stage
     * triggers.
     *
     * READBACK PARSES `fieldValue`. OBSERVED 2026-08-17 across PB-D58 and
     * PB-D59 Proofs A and B: the singular GET returns every dataType under
     * `fieldValue`, while the LIST endpoint varies -- `fieldValueNumber`
     * for NUMERICAL, `fieldValueString` for SINGLE_OPTIONS. Neither
     * `readNumberField` nor `readStringField` in the resolver may be used
     * here: against the singular shape both return null, all three
     * carriers would report absent, and Approve would fail on a write that
     * actually succeeded.
     *
     * A 200 IS NOT SUCCESS. It means the server accepted a request.
     * Success is all three carriers confirmed on readback, and the caller
     * must check `ok` rather than assuming the absence of a throw means
     * the underwriting is durable.
     *
     * NO COMPENSATING WRITE ON PARTIAL. PB-D59 section IV: GHL documents
     * no transaction and this method does not pretend otherwise. A partial
     * result is returned with per-carrier detail so the caller can report
     * which fields landed. Reverting a partially applied field would
     * itself be a mutation and is not attempted here.
     *
     * Proven inert on a disposable fixture before this method existed:
     * PB-D58 section II, PB-D59 Proofs A0, A and B. Twenty proof steps,
     * ten mutations, every one restored.
     */
    saveUnderwritingFields: async (
      opportunityId: string,
      approval: UnderwritingApproval,
    ): Promise<UnderwritingWriteResult> => {
      const ids = CONFIG.opportunityFields;

      /* The two monetary carriers are rounded to cents BEFORE the plan is
         built, so `plan` holds what is actually persisted. Everything
         downstream reads from it -- the request body, the `sent` field of
         each readback, and the strict equality that sets `landed`. A
         partial report therefore names the figure Approve sent, never the
         higher-precision figure compute produced internally. Confusing
         those two would make a failure report unactionable. */
      const plan: { key: keyof UnderwritingApproval; fieldId: string; value: number | string }[] = [
        { key: "endBuyerMaxPrice", fieldId: ids.endBuyerMaxPrice, value: roundCurrency(approval.endBuyerMaxPrice) },
        { key: "sellerMAO",        fieldId: ids.sellerMAO,        value: roundCurrency(approval.sellerMAO) },
        { key: "assignmentMode",   fieldId: ids.assignmentMode,   value: approval.assignmentMode },
      ];

      /* The finiteness guards read the INPUT, not the plan. roundCurrency
         of NaN is NaN and of Infinity is Infinity, so guarding after the
         rounding would let either through as a plan value and onto the
         wire. */
      if (typeof approval.endBuyerMaxPrice !== "number" || !Number.isFinite(approval.endBuyerMaxPrice)) {
        throw new Error("saveUnderwritingFields: endBuyerMaxPrice must be a finite number");
      }
      if (typeof approval.sellerMAO !== "number" || !Number.isFinite(approval.sellerMAO)) {
        throw new Error("saveUnderwritingFields: sellerMAO must be a finite number");
      }

      // Guards on the payload itself, before it is sent. Each protects a
      // property PB-D59 requires and none is redundant with the others.
      for (const p of plan) {
        if (!p.fieldId) throw new Error(`saveUnderwritingFields: no configured id for ${p.key}`);
        if (p.value === "" || p.value === null || p.value === undefined) {
          throw new Error(`saveUnderwritingFields: ${p.key} is empty; this method clears nothing`);
        }
      }
      if (typeof approval.assignmentMode !== "string") {
        throw new Error("saveUnderwritingFields: assignmentMode must be a string");
      }
      if (new Set(plan.map((p) => p.fieldId)).size !== 3) {
        throw new Error("saveUnderwritingFields: the three carrier ids are not distinct");
      }

      const putRes = await writeCommand("opportunity.underwriting", opportunityId, { endBuyerMaxPrice: plan[0].value, sellerMAO: plan[1].value, assignmentMode: plan[2].value });
      const putStatus = putRes.status;
      if (!putRes.ok) {
        const text = await putRes.text();
        throw new Error(`saveUnderwritingFields PUT → ${putStatus}: ${text}`);
      }

      // Readback on the SINGULAR GET, parsing fieldValue. Not the list
      // endpoint, whose shape varies by dataType.
      const opp = await readbackOpportunity("saveUnderwritingFields", opportunityId, putRes);
      const byId = new Map<string, any>((opp.customFields ?? []).map((f: any) => [f.id, f]));

      const carriers: CarrierReadback[] = plan.map((p) => {
        const entry = byId.get(p.fieldId) ?? null;
        const observed = entry === null ? null : readSingularFieldValue(entry);
        return {
          key: p.key,
          fieldId: p.fieldId,
          sent: p.value,
          observed,
          landed: observed === p.value,
        };
      });

      const landed = carriers.filter((c) => c.landed).length;
      return { ok: landed === 3, putStatus, carriers, landed };
    },

    /**
     * Board item #2C -- set Assignment Mode alone, BEFORE underwriting resolves.
     *
     * WHY THIS IS NOT saveUnderwritingFields. That method writes all three
     * carriers in one PUT and is only reachable on a RESOLVED deal, because two
     * of its three values are figures the calculation produced. Assignment Mode
     * is the opposite case: it is a deal FACT with no starter fallback and no
     * policy value that can supply it, so an unset mode is itself what leaves
     * underwriting unresolved. A method that can only run after resolution
     * cannot fix the thing that prevents resolution. Modelled on it; not reused.
     *
     * CUSTOM-FIELDS-ONLY, and this is the load-bearing property. The body
     * carries `customFields` and nothing else. A body carrying pipelineStageId,
     * status, name, monetaryValue or tags forfeits the mechanism the whole
     * write rests on -- that a custom-fields-only PUT cannot fire stage
     * triggers. Do not add a key here for convenience.
     *
     * ONE FIELD, and the value is checked against the declared option labels
     * BEFORE the request. GHL's field is a picker; a string it does not offer
     * is not a value it stores, and the resolver parses the label back through
     * MODE_BY_OPTION. Rejecting locally means a typo fails as a typo instead of
     * as an unexplained unresolved deal.
     *
     * A 200 IS NOT SUCCESS. It means the server accepted a request. Success is
     * the value confirmed on readback, and the caller must check `ok`.
     *
     * READBACK USES THE SINGULAR GET, parsing `fieldValue` via
     * readSingularFieldValue. The singular and list endpoints return different
     * wire shapes -- OBSERVED 2026-08-17, the list varies by dataType
     * (fieldValueString for SINGLE_OPTIONS) while the singular does not. The
     * three readers in this file are not interchangeable, and reading the wrong
     * one here would report a failure on a write that succeeded.
     *
     * The proxy already allowlists PUT /opportunities/{ID}. No proxy change.
     */
    setAssignmentMode: async (
      opportunityId: string,
      optionLabel: string,
    ): Promise<{ ok: boolean; putStatus: number; sent: string; observed: number | string | null }> => {
      const fieldId = CONFIG.opportunityFields.assignmentMode;
      if (!fieldId) throw new Error("setAssignmentMode: no configured id for assignmentMode");

      const allowed = ASSIGNMENT_MODE_OPTIONS.map(([label]) => label);
      if (typeof optionLabel !== "string" || !allowed.includes(optionLabel)) {
        throw new Error(
          `setAssignmentMode: ${JSON.stringify(optionLabel)} is not one of the declared ` +
            `Assignment Mode options (${allowed.map((l) => JSON.stringify(l)).join(", ")}). ` +
            "Refusing rather than writing a label the resolver cannot read back.",
        );
      }

      const body = { customFields: [{ id: fieldId, field_value: optionLabel }] };

      const putRes = await writeCommand("opportunity.assignmentMode", opportunityId, { value: optionLabel });
      const putStatus = putRes.status;
      if (!putRes.ok) {
        const text = await putRes.text();
        throw new Error(`setAssignmentMode PUT → ${putStatus}: ${text}`);
      }

      const opp = await readbackOpportunity("setAssignmentMode", opportunityId, putRes);
      const entry = (opp.customFields ?? []).find((f: any) => f.id === fieldId) ?? null;
      const observed = entry === null ? null : readSingularFieldValue(entry);

      return { ok: observed === optionLabel, putStatus, sent: optionLabel, observed };
    },

  },
};

/**
 * B14-12 (Bones, PR #118) — the explicit Set/Clear Callback action's client.
 * The same gated sequence (scheduleCallbackGated) and the same two callback
 * fields, but through the distinct `contact.explicitCallback` operation, so
 * Production can permit Brad's deliberate callback action without permitting
 * the generic `contact.callback` that Seller Call Follow-Up uses.
 */
export const explicitCallbackClient = {
  contacts: {
    setCallbackDatetime: (id: string, iso: string | null) => ghl.contacts.setExplicitCallback(id, iso),
    setLastCallAttempt: (id: string, iso: string) => ghl.contacts.setLastCallAttempt(id, iso),
  },
  notes: { create: (id: string, body: string) => ghl.notes.create(id, body) },
};

