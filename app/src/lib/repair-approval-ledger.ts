/**
 * Repairs approval on the selected deal -- ONE rule for Seller Call and (when it integrates) B15-05 / INV-104's server
 * readiness check. Pure: no I/O, no clock, no React; runs in the browser and in Node.
 *
 * Jess, 2026-11-20: an EXPLICITLY APPROVED repair total counts, including $0. A blank stays unknown. A direct GHL entry
 * establishes the AMOUNT, but the amount alone does not establish operator approval. Captain GO 2026-11-20: one
 * deliberate click approves repairs only; reuse valid existing Test evidence; reject a stale deal or amount; show
 * approval only after the evidence is saved; keep the supported legacy-contact case.
 *
 * Why notes: since INV-70 (07fab6d4) Underwriting's Approve writes the total to the deal's Opportunity "Repairs" field
 * -- the same field a direct GHL edit changes -- so the amount cannot tell the two apart. Approval is proven, like ARV
 * (arv-approval-note.ts), by an append-only contact note bound to THIS deal and THIS amount. Both readers already hold
 * the contact's notes: no new read.
 *
 * Two kinds of approval evidence are recognised, both strict (re-render and require byte equality):
 *   - the repair approval ledger note this module writes and reads, `iaos-repair-approval-v1`
 *     (Kind: confirmed_existing from Seller Call's one-click Confirm; underwriting_approve from Underwriting's Approve
 *     once its protected writer is approved);
 *   - the Test-only enabled path's existing evidence note, `iaos-repair-approval-evidence-v1`
 *     (netlify/functions/lib/repair-evidence.ts). Its strict parse recomputes a SHA-256 payload digest; that module
 *     imports node:crypto, so the same parse is reproduced here with a synchronous SHA-256 and proven byte-for-byte
 *     equal to the server's parseEvidence by test-repair-approval-ledger.cjs.
 *
 * The rule (repairApprovalState):
 *   deal total present + the LATEST approval evidence for this deal has the SAME amount ($0 included) -> approved
 *   deal total present + no evidence, or the latest is for another amount                          -> unconfirmed
 *   no deal total + legacy Contact estimated_repairs present (no writer since INV-70)                 -> approved (legacy)
 *   nothing                                                                                          -> blank (unknown)
 */

// ── Shared value rules ───────────────────────────────────────────────────────

const HEX64 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CURRENCY = /^(0|[1-9]\d*)(\.\d{1,2})?$/;

/** One line of printable text: no control characters, no leading/trailing space, bounded. */
const lineSafe = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 512 && v === v.trim() && !/[\u0000-\u001f\u007f]/.test(v);

/** Canonical currency text: cents at most, no trailing zeros, no exponent ("12500", "12500.5", "0"). */
export function canonicalCurrency(n: unknown): string | null {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 1e12) return null;
  if (Math.round(n * 100) / 100 !== n) return null;
  const s = String(n);
  return CURRENCY.test(s) ? s : null;
}
function parseCurrency(s: string): number | null {
  if (!CURRENCY.test(s)) return null;
  const n = Number(s);
  return canonicalCurrency(n) === s ? n : null;
}

// ── SHA-256 (synchronous; for the Test evidence note's digest) ───────────────

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
/** SHA-256 of a string's UTF-8 bytes, as lowercase hex. */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(padded.length - 4, bitLen >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
}

// ── The Test-only enabled path's evidence note (read only; written by repair-approval-save) ──

export const TEST_EVIDENCE_HEADER = "IAOS REPAIR APPROVAL EVIDENCE — iaos-repair-approval-evidence-v1";
const EVIDENCE_LABELS = ["Opportunity", "Contact", "Operation", "Operator", "Total", "Complete", "Line count", "Basis", "Payload digest", "Recorded at"] as const;
const PAYLOAD_SCHEMA = "repair-approval-payload-v1";

function canon(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
}

export type TestEvidence = { opportunityId: string; contactId: string; total: number; recordedAt: string };

/** The server's parseEvidence, reproduced: exact header and labels, well-formed values, then a byte-equal re-render
 *  including the recomputed payload digest. Returns the binding facts, or null. */
export function parseTestEvidenceNote(body: unknown): TestEvidence | null {
  if (typeof body !== "string") return null;
  const lines = body.split("\n");
  if (lines.length !== EVIDENCE_LABELS.length + 1 || lines[0] !== TEST_EVIDENCE_HEADER) return null;
  const v: string[] = [];
  for (let i = 0; i < EVIDENCE_LABELS.length; i++) {
    const prefix = `${EVIDENCE_LABELS[i]}: `;
    if (!lines[i + 1].startsWith(prefix)) return null;
    v.push(lines[i + 1].slice(prefix.length));
  }
  const [opportunityId, contactId, opId, operator, totalText, complete, lineCountText, basisDigest, digestLine, recordedAt] = v;
  const total = parseCurrency(totalText);
  /* Captain 2026-11-21: "false" = approved with untouched "Not asked" rows (unknown, not in the total); the approved
     TOTAL is what this note proves, either way. */
  if (total === null || (complete !== "true" && complete !== "false") || !/^[1-9]\d{0,8}$/.test(lineCountText)) return null;
  if (!HEX64.test(digestLine) || !ISO.test(recordedAt) || !lineSafe(opId)) return null;
  if (!lineSafe(opportunityId) || !lineSafe(contactId) || !lineSafe(operator) || !HEX64.test(basisDigest)) return null;
  const lineCount = Number(lineCountText);
  if (!Number.isSafeInteger(lineCount) || lineCount < 1) return null;
  const payload = { opportunityId, contactId, operator, total, complete: complete === "true", lineCount, basisDigest };
  const digest = sha256Hex(canon({ schema: PAYLOAD_SCHEMA, ...payload }));
  const values = [opportunityId, contactId, opId, operator, canonicalCurrency(total), complete, String(lineCount), basisDigest, digest, recordedAt];
  const rendered = [TEST_EVIDENCE_HEADER, ...EVIDENCE_LABELS.map((l, i) => `${l}: ${values[i]}`)].join("\n");
  return rendered === body ? { opportunityId, contactId, total, recordedAt } : null;
}

// ── The repair approval ledger note (this module's carrier) ─────────────────

export const REPAIR_APPROVAL_HEADER = "IAOS REPAIR APPROVAL — iaos-repair-approval-v1";
const LEDGER_LABELS = ["Opportunity", "Approved repairs", "Kind", "Approved at", "Operator"] as const;
export type RepairApprovalKind = "confirmed_existing" | "underwriting_approve";
const KINDS: readonly RepairApprovalKind[] = ["confirmed_existing", "underwriting_approve"];

/** `operator` is null when the note records UNAVAILABLE (the server note guard reads it the same way as every carrier). */
export type RepairApprovalNote = { opportunityId: string; amount: number; kind: RepairApprovalKind; at: string; operator: string | null };

/** Renders the ledger note. Throws on anything that would not read back (a write must never produce an unreadable note).
 *  Operator identity is not plumbed into Seller Call notes: null renders UNAVAILABLE, never a fabricated name. */
export function formatRepairApprovalNote(n: { opportunityId: string; amount: number; kind: RepairApprovalKind; at: string; operator: string | null }): string {
  const amount = canonicalCurrency(n.amount);
  const operator = n.operator ?? "UNAVAILABLE";
  if (!lineSafe(n.opportunityId) || amount === null || !KINDS.includes(n.kind) || !ISO.test(n.at) || !lineSafe(operator)) {
    throw new Error("formatRepairApprovalNote: refusing to write a repair approval that would not read back");
  }
  const values = [n.opportunityId, amount, n.kind, n.at, operator];
  return [REPAIR_APPROVAL_HEADER, ...LEDGER_LABELS.map((l, i) => `${l}: ${values[i]}`)].join("\n");
}

/** Strict: exact header and labels in order, well-formed values, byte-equal re-render. */
export function parseRepairApprovalNote(body: unknown): RepairApprovalNote | null {
  if (typeof body !== "string") return null;
  const lines = body.split("\n");
  if (lines.length !== LEDGER_LABELS.length + 1 || lines[0] !== REPAIR_APPROVAL_HEADER) return null;
  const v: string[] = [];
  for (let i = 0; i < LEDGER_LABELS.length; i++) {
    const prefix = `${LEDGER_LABELS[i]}: `;
    if (!lines[i + 1].startsWith(prefix)) return null;
    v.push(lines[i + 1].slice(prefix.length));
  }
  const [opportunityId, amountText, kind, at, operator] = v;
  const amount = parseCurrency(amountText);
  if (amount === null || !lineSafe(opportunityId) || !KINDS.includes(kind as RepairApprovalKind) || !ISO.test(at) || !lineSafe(operator)) return null;
  const note = { opportunityId, amount, kind: kind as RepairApprovalKind, at, operator: operator === "UNAVAILABLE" ? null : operator };
  try { return formatRepairApprovalNote(note) === body ? note : null; } catch { return null; }
}

// ── Matching and the rule ───────────────────────────────────────────────────

export type RepairApprovalEvidence = { source: "ledger" | "test_evidence"; opportunityId: string; amount: number; at: string; kind?: RepairApprovalKind };

/** The LATEST approval evidence (either kind) for this deal on this contact, or null. Evidence for another deal, or a
 *  Test evidence note naming another contact, is ignored. Two records at the same instant with different amounts are
 *  contradictory and prove nothing (null). */
export function latestRepairApprovalForOpportunity(notes: readonly { body: string }[], opportunityId: string, contactId: string,
  acceptTestEvidence: (amount: number) => boolean = () => true): RepairApprovalEvidence | null {
  let latest: RepairApprovalEvidence | null = null;
  let contradictory = false;
  for (const n of notes) {
    let e: RepairApprovalEvidence | null = null;
    const ledger = parseRepairApprovalNote(n.body);
    if (ledger && ledger.opportunityId === opportunityId) e = { source: "ledger", opportunityId, amount: ledger.amount, at: ledger.at, kind: ledger.kind };
    else {
      const test = parseTestEvidenceNote(n.body);
      if (test && test.opportunityId === opportunityId && test.contactId === contactId && acceptTestEvidence(test.total)) e = { source: "test_evidence", opportunityId, amount: test.total, at: test.recordedAt };
    }
    if (!e) continue;
    if (!latest || e.at > latest.at) { latest = e; contradictory = false; }
    else if (e.at === latest.at && e.amount !== latest.amount) contradictory = true;
  }
  return contradictory ? null : latest;
}

export type RepairApprovalState =
  | { kind: "approved"; amount: number; source: "ledger" | "test_evidence" | "legacy_contact"; evidence: RepairApprovalEvidence | null }
  | { kind: "unconfirmed"; amount: number; latest: RepairApprovalEvidence | null }
  /* Bones R3 ACCEPT: an unresolved Underwriting save on this deal (saving / verification pending / needs review), or an
     authority that could not be read where the path is active. Never approved; no Confirm is offered. */
  | { kind: "pending"; amount: number | null; stage: "saving" | "verification" | "review" | "unverifiable" }
  | { kind: "blank" };

/**
 * The Underwriting enabled path's authority, as the SAME server reader (blob-authority readRepairApproval, served by
 * repair-approval-status) reports it for this deal. `inactive`: the path is not active in this environment (the rule
 * is exactly as before). Bones R3 ACCEPT:
 *   - an unresolved ADMITTED / NOTED / VERIFY_PENDING / HELD_RECOVERY operation blocks approval on that deal; neither
 *     an older nor a newer Seller Call confirmation, underwriting ledger note, legacy seed or previous completed
 *     approval overrides it;
 *   - in the active environment an unreadable authority is UNVERIFIED (the absence of an unresolved operation is
 *     never assumed);
 *   - an Underwriting (Test evidence) approval counts only when the reader says `checked` for that exact total -- a raw
 *     COMPLETED record or an evidence note alone is never enough.
 */
export type RepairAuthorityVerdict =
  | { kind: "inactive" }
  | { kind: "unreadable" }
  | { kind: "unresolved"; stage: "saving" | "verification" | "review" }
  | { kind: "checked"; total: number }
  /** A current Underwriting approval exists for this deal but does not validate now (Bones REVISE on 48a08bf). */
  | { kind: "unverified" }
  | { kind: "clear" };

/** The reader's (or repair-approval-status's) answer as a verdict. Anything unrecognised, missing, or an answer that
 *  cannot rule out an unresolved operation (the record unreadable or changed during the read) is `unreadable`. */
export function repairAuthorityVerdict(status: unknown): RepairAuthorityVerdict {
  const s = status as { kind?: unknown; total?: unknown; reason?: unknown } | null;
  if (!s || typeof s !== "object") return { kind: "unreadable" };
  switch (s.kind) {
    case "checked": return typeof s.total === "number" && Number.isFinite(s.total) && s.total >= 0 ? { kind: "checked", total: s.total } : { kind: "unreadable" };
    case "saving": return { kind: "unresolved", stage: "saving" };
    case "pending_verification": return { kind: "unresolved", stage: "verification" };
    case "needs_review": return { kind: "unresolved", stage: "review" };
    case "none": return { kind: "clear" };
    /* Bones REVISE on 48a08bf: ONLY the absence of any Underwriting record (no recorded approval for this deal's total) is
       clear -- Seller Call confirmations then stand. A CURRENT Underwriting approval that does not validate (evidence
       mismatch or ambiguity, the record changed during the read, the evidence unreadable) is a conflicting current
       approval: repairs stay unverified, whatever older or newer confirmation is on file. */
    case "not_verified":
      return s.reason === "no_recorded_approval" ? { kind: "clear" } : { kind: "unverified" };
    default: return { kind: "unreadable" };
  }
}

/**
 * THE rule. `oppRepairs`: the deal's own Opportunity "Repairs" amount (null = blank). `seedRepairs`: the legacy Contact
 * estimated_repairs (null = blank). `notes`: the contact's notes as read.
 */
export function repairApprovalState(args: {
  opportunityId: string;
  contactId: string;
  oppRepairs: number | null;
  seedRepairs: number | null;
  notes: readonly { body: string }[];
  /** This deal's Underwriting authority verdict; omitted = inactive (the rule as before). */
  authority?: RepairAuthorityVerdict;
}): RepairApprovalState {
  const authority = args.authority ?? { kind: "inactive" as const };
  // Same-deal precedence first: nothing on file overrides an unresolved Underwriting save, or an unreadable authority.
  if (authority.kind === "unresolved") return { kind: "pending", amount: args.oppRepairs, stage: authority.stage };
  if (authority.kind === "unreadable" || authority.kind === "unverified") return { kind: "pending", amount: args.oppRepairs, stage: "unverifiable" };
  const acceptTest = authority.kind === "inactive" ? () => true
    : authority.kind === "checked" ? (amount: number) => amount === authority.total
      : () => false;
  if (args.oppRepairs !== null) {
    const latest = latestRepairApprovalForOpportunity(args.notes, args.opportunityId, args.contactId, acceptTest);
    if (latest && latest.amount === args.oppRepairs) return { kind: "approved", amount: args.oppRepairs, source: latest.source, evidence: latest };
    return { kind: "unconfirmed", amount: args.oppRepairs, latest };
  }
  if (args.seedRepairs !== null) return { kind: "approved", amount: args.seedRepairs, source: "legacy_contact", evidence: null };
  return { kind: "blank" };
}

/** Reads the deal's "Repairs" amount from a SINGULAR Opportunity read (`GET /opportunities/{id}`), for the stale check
 *  right before Confirm writes. Exactly one entry or none; anything else is unreadable (never resolved by picking). */
export function readSingularRepairs(customFields: unknown, fieldId: string): { kind: "value"; value: number } | { kind: "blank" } | { kind: "unreadable" } {
  if (customFields === undefined) return { kind: "blank" };
  if (!Array.isArray(customFields)) return { kind: "unreadable" };
  const entries = customFields.filter((f) => f && typeof f === "object" && (f as { id?: unknown }).id === fieldId);
  if (entries.length === 0) return { kind: "blank" };
  if (entries.length > 1) return { kind: "unreadable" };
  const e = entries[0] as { fieldValue?: unknown; fieldValueNumber?: unknown; value?: unknown };
  const raw = e.fieldValue ?? e.fieldValueNumber ?? e.value;
  if (raw === null || raw === undefined || raw === "") return { kind: "blank" };
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? { kind: "value", value: n } : { kind: "unreadable" };
}
