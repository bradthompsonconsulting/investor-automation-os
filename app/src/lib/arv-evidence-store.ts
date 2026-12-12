/**
 * B15-22 / INV-131 (Captain GO 2026-12-02) -- "view the sales behind this approval".
 *
 * Evidence for an ARV approval is SAVED AND VERIFIED BEFORE the ARV is recorded. One EvidenceRecord per opportunity per
 * version holds the valuation snapshot built by the EXISTING model (arv-evidence-snapshot.ts appendValuation) and the
 * decision being made. The approval note (arv-persist.ts, unchanged) then carries the record's own decision time, which
 * is how an approval is matched to its evidence later.
 *
 * STORAGE IS A STAND-IN. No hosted carrier is authorized (Captain: hosted storage needs a separate GO). The client below
 * talks to `/.netlify/functions/arv-evidence-standin`, which only local servers answer, and only while the runtime
 * configuration carries `arvEvidence.active === true` (the hosted runtime configuration never does). Without it the
 * approval path is exactly as before.
 *
 * RETRIES ARE SAFE: a record is written only if its version is still free; a retry of the SAME run and decision finds and
 * reuses the record already stored (same version, same decision time), so a repeated or interrupted Approve never makes
 * a second version and the eventual approval note always matches one record. An unconfirmed write is settled by reading
 * the store back, never by writing again blind.
 */
import {
  appendValuation, createLedger, fingerprint, VALUATION_LEDGER_SCHEMA,
  type ValuationSnapshot, type ValuationSourceArtifact,
} from "./arv-evidence-snapshot";
import type { ArvWorkspaceRun } from "./arv-workspace-model";
import type { CompAssessment, SubjectForCompClassification } from "./comp-classification";
import { parseArvApprovalNote } from "./arv-approval-note";
import { getRuntimeConfig } from "../../shared/ghl-config";
import { readFetch } from "./read-session";
import { AppWriteSignInRequired, appWriteFetch } from "./app-write-session";

export const EVIDENCE_RECORD_SCHEMA = "iaos-arv-evidence-record-v1" as const;
export const ARV_EVIDENCE_STANDIN_ENDPOINT = "/.netlify/functions/arv-evidence-standin";

export type EvidenceDecision = {
  kind: "APPROVED" | "OVERRIDDEN";
  amount: number;
  recommendedArv: number | null;
  decidedBy: string;
  decidedAt: string;
};
export type EvidenceRecord = {
  schema: typeof EVIDENCE_RECORD_SCHEMA;
  opportunityId: string;
  version: number;
  snapshot: ValuationSnapshot;
  decision: EvidenceDecision;
  fingerprint: string;
};

/** Only while the runtime configuration says so (local harness / local servers). Hosted: never. */
export function arvEvidenceAvailable(runtime: unknown = getRuntimeConfig()): boolean {
  const r = (runtime as { arvEvidence?: unknown } | null)?.arvEvidence;
  return !!r && typeof r === "object" && (r as { active?: unknown }).active === true;
}

const recordBody = (r: Omit<EvidenceRecord, "fingerprint">) => ({ schema: r.schema, opportunityId: r.opportunityId, version: r.version, snapshot: r.snapshot, decision: r.decision });

export function buildEvidenceRecord(opportunityId: string, snapshot: ValuationSnapshot, decision: EvidenceDecision): EvidenceRecord {
  const body = { schema: EVIDENCE_RECORD_SCHEMA, opportunityId, version: snapshot.version, snapshot, decision };
  return { ...body, fingerprint: fingerprint(body) };
}

/** The run's evidence content, without version, capture time or fingerprint: equal for a retry of the SAME run. */
export function runContentKey(s: Pick<ValuationSnapshot, "source" | "subject" | "assessments" | "comps" | "search" | "reconciliation">): string {
  return fingerprint({ source: s.source, subject: s.subject, assessments: s.assessments, comps: s.comps, search: s.search, reconciliation: s.reconciliation });
}

/** Whether a record read back is exactly what it claims: schema, deal, version, snapshot fingerprint, record fingerprint. */
export function verifyEvidenceRecord(raw: unknown, expect: { opportunityId: string; version?: number }): { ok: true; record: EvidenceRecord } | { ok: false; reason: string } {
  const r = raw as EvidenceRecord | null;
  if (!r || typeof r !== "object") return { ok: false, reason: "not a record" };
  if (r.schema !== EVIDENCE_RECORD_SCHEMA) return { ok: false, reason: "unknown record schema" };
  if (r.opportunityId !== expect.opportunityId) return { ok: false, reason: "the record belongs to another deal" };
  if (expect.version !== undefined && r.version !== expect.version) return { ok: false, reason: "the record is for another version" };
  const s = r.snapshot as ValuationSnapshot | null;
  if (!s || s.schema !== VALUATION_LEDGER_SCHEMA || s.version !== r.version) return { ok: false, reason: "the snapshot is missing or mismatched" };
  const { fingerprint: snapFp, ...snapBody } = s;
  if (fingerprint(snapBody) !== snapFp) return { ok: false, reason: "the evidence no longer matches its fingerprint" };
  const d = r.decision;
  if (!d || (d.kind !== "APPROVED" && d.kind !== "OVERRIDDEN") || !(typeof d.amount === "number" && d.amount > 0) || !d.decidedAt) return { ok: false, reason: "the decision is incomplete" };
  if (fingerprint(recordBody(r)) !== r.fingerprint) return { ok: false, reason: "the record no longer matches its fingerprint" };
  return { ok: true, record: r };
}

/* ---------------- the store (stand-in client) ---------------- */

export type PutOutcome = { kind: "created" } | { kind: "exists" } | { kind: "conflict" } | { kind: "refused"; message: string } | { kind: "uncertain"; message: string };
export interface ArvEvidenceStore {
  /** Every stored record for this deal, raw (verification is the caller's). Throws when it cannot be read. */
  list(opportunityId: string): Promise<unknown[]>;
  /** One version, raw, or null when absent. Throws when it cannot be read. */
  get(opportunityId: string, version: number): Promise<unknown | null>;
  /** Writes only if the version is free. "exists" = an identical record is already there. */
  putIfAbsent(record: EvidenceRecord): Promise<PutOutcome>;
}

/** The local stand-in, through the app's own read and write helpers (read session; app-write session for the put). */
export function standinEvidenceStore(
  readImpl: (url: string, init?: RequestInit) => Promise<Response> = readFetch,
  writeImpl: (url: string, init: RequestInit) => Promise<Response> = appWriteFetch,
): ArvEvidenceStore {
  const url = (q: Record<string, string>) => `${ARV_EVIDENCE_STANDIN_ENDPOINT}?${new URLSearchParams(q).toString()}`;
  const read = async (q: Record<string, string>) => {
    const res = await readImpl(url(q), { method: "GET", headers: { Accept: "application/json" }, cache: "no-store" });
    if (res.status === 404 && q.version) return null;
    if (!res.ok) throw new Error(`evidence store answered ${res.status}`);
    return res.json();
  };
  return {
    async list(opportunityId) { const b = await read({ opportunityId }); return Array.isArray(b?.records) ? b.records : []; },
    async get(opportunityId, version) { const b = await read({ opportunityId, version: String(version) }); return b === null ? null : b?.record ?? null; },
    async putIfAbsent(record) {
      let res: Response;
      try {
        res = await writeImpl(ARV_EVIDENCE_STANDIN_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ record }) });
      } catch (e) {
        if (e instanceof AppWriteSignInRequired) return { kind: "refused", message: e.message };
        return { kind: "uncertain", message: `the evidence save did not answer (${(e as Error).message})` };
      }
      if (res.status === 201) return { kind: "created" };
      if (res.status === 200) return { kind: "exists" };
      if (res.status === 409) return { kind: "conflict" };
      if (res.status >= 400 && res.status < 500) return { kind: "refused", message: `the evidence save was refused (${res.status})` };
      return { kind: "uncertain", message: `the evidence save answered ${res.status}` };
    },
  };
}

/* ---------------- save and verify BEFORE the ARV ---------------- */

export type SaveEvidenceInput = {
  opportunityId: string;
  run: Pick<ArvWorkspaceRun, "imported" | "search" | "reconciliation">;
  subject: SubjectForCompClassification;
  assessments: readonly CompAssessment[];
  sourceArtifacts?: readonly ValuationSourceArtifact[];
  decision: Omit<EvidenceDecision, "decidedAt">;
  now: () => string;
  /**
   * Whether a stored record's approval already COMPLETED (an approval note carries its decision time and amount). Only an
   * incomplete record is reused by a retry; a completed one never is, so re-approving identical evidence later makes a
   * new version instead of a second note with an old time. Omitted: nothing is treated as completed.
   */
  completed?: (record: EvidenceRecord) => boolean;
};
export type SaveEvidenceResult = { ok: true; record: EvidenceRecord; reused: boolean } | { ok: false; error: string };

const NOTHING_APPROVED = "Nothing was approved.";

/** Builds the next snapshot with the EXISTING model, at the given version (a ledger of `version - 1` earlier entries). */
function snapshotAtVersion(opportunityId: string, version: number, input: SaveEvidenceInput, capturedAt: string): ValuationSnapshot {
  const prior = { ...createLedger(opportunityId), snapshots: new Array(version - 1).fill(null) } as unknown as ReturnType<typeof createLedger>;
  const next = appendValuation(prior, { run: input.run, subject: input.subject, assessments: input.assessments, capturedAt, sourceArtifacts: input.sourceArtifacts ?? [] });
  return next.snapshots[next.snapshots.length - 1];
}

export async function saveEvidenceBeforeApproval(store: ArvEvidenceStore, input: SaveEvidenceInput): Promise<SaveEvidenceResult> {
  const opp = input.opportunityId;
  const listed = async () => {
    const raw = await store.list(opp);
    const valid = raw.map((r) => verifyEvidenceRecord(r, { opportunityId: opp })).filter((v): v is { ok: true; record: EvidenceRecord } => v.ok).map((v) => v.record);
    const versions = raw.map((r) => (r as { version?: unknown })?.version).filter((v): v is number => typeof v === "number" && Number.isInteger(v) && v > 0);
    return { valid, maxVersion: versions.length ? Math.max(...versions) : 0 };
  };
  const probe = snapshotAtVersion(opp, 1, input, "probe");
  const key = runContentKey(probe);
  const done = input.completed ?? (() => false);
  const sameDecision = (r: EvidenceRecord) => runContentKey(r.snapshot) === key && r.decision.kind === input.decision.kind && r.decision.amount === input.decision.amount && !done(r);
  const readBack = async (rec: EvidenceRecord): Promise<SaveEvidenceResult> => {
    let raw: unknown;
    try { raw = await store.get(opp, rec.version); } catch (e) { return { ok: false, error: `The saved evidence could not be read back (${(e as Error).message}). ${NOTHING_APPROVED} Try Approve again.` }; }
    const v = verifyEvidenceRecord(raw, { opportunityId: opp, version: rec.version });
    if (!v.ok) return { ok: false, error: `The saved evidence did not verify (${v.reason}). ${NOTHING_APPROVED}` };
    if (v.record.fingerprint !== rec.fingerprint) return { ok: false, error: `The saved evidence is not what was sent. ${NOTHING_APPROVED}` };
    return { ok: true, record: v.record, reused: false };
  };

  let state;
  try { state = await listed(); } catch (e) { return { ok: false, error: `Saved evidence for this deal could not be read (${(e as Error).message}). ${NOTHING_APPROVED} Try again.` }; }
  const existing = state.valid.find(sameDecision);
  if (existing) { const r = await readBack(existing); return r.ok ? { ...r, reused: true } : r; }

  const version = state.maxVersion + 1;
  const decidedAt = input.now();
  const record = buildEvidenceRecord(opp, snapshotAtVersion(opp, version, input, decidedAt), { ...input.decision, decidedAt });
  const put = await store.putIfAbsent(record);
  if (put.kind === "conflict") return { ok: false, error: `Another save took evidence version ${version} first. ${NOTHING_APPROVED} Try Approve again.` };
  if (put.kind === "refused") return { ok: false, error: `The evidence was not saved: ${put.message}. ${NOTHING_APPROVED}` };
  if (put.kind === "uncertain") {
    // Settle it by reading, never by writing again blind.
    try { state = await listed(); } catch { return { ok: false, error: `${put.message}; whether it was saved is not known yet. ${NOTHING_APPROVED} Try Approve again: a saved copy is found and reused, never duplicated.` }; }
    const landed = state.valid.find(sameDecision);
    if (!landed) return { ok: false, error: `${put.message}; it is not in the store. ${NOTHING_APPROVED} Try Approve again.` };
    const r = await readBack(landed); return r.ok ? { ...r, reused: true } : r;
  }
  return readBack(record);
}

/* ---------------- the history of this deal's approvals ---------------- */

export type HistoryEntry =
  | { kind: "evidence"; at: string; amount: number; decision: string; record: EvidenceRecord }
  | { kind: "summary-only"; at: string; amount: number; decision: string; evidenceState: string; summary: [string, string][] }
  | { kind: "evidence-without-approval"; at: string; amount: number; record: EvidenceRecord }
  /* r2 (Bones REVISE on a9d2067): the approval notes could not be read -- whether this evidence was approved is UNKNOWN. */
  | { kind: "evidence-status-unknown"; at: string; amount: number; record: EvidenceRecord }
  /* r2: the evidence store could not be read -- this approval's evidence is UNKNOWN, which is not "summary only". */
  | { kind: "evidence-unavailable"; at: string; amount: number; decision: string; summary: [string, string][] };
export type ApprovalHistory = { entries: HistoryEntry[]; refused: number; notesUnavailable: boolean; evidenceUnavailable: boolean };

const noteFields = (body: string): [string, string][] => body.split("\n").slice(1).map((l) => { const i = l.indexOf(": "); return i < 0 ? null : [l.slice(0, i), l.slice(i + 2)] as [string, string]; }).filter((x): x is [string, string] => x !== null);

type ParsedNote = { body: string; p: NonNullable<ReturnType<typeof parseArvApprovalNote>>; importedAt: string | null };
const NOTE_KIND = { APPROVED: "APPROVED", OVERRIDE: "OVERRIDDEN" } as const;

/**
 * Pairs THIS deal's approval notes with its evidence records. The approval note format is unchanged (arv-persist.ts), so a
 * note matches the LATEST unused record of the same deal, amount, decision kind and import whose evidence was saved no
 * later than the note: the evidence is always saved before its approval, and a re-approval of identical evidence makes a
 * new record with a later time.
 */
function pairNotes(notes: readonly { body: string }[], opportunityId: string, records: readonly EvidenceRecord[]) {
  const parsed: ParsedNote[] = notes
    .map((n) => ({ body: n.body, p: parseArvApprovalNote(n.body), importedAt: noteFields(n.body).find(([k]) => k === "Imported at")?.[1] ?? null }))
    .filter((x): x is ParsedNote => !!x.p && x.p.opportunityId === opportunityId)
    .sort((a, b) => Date.parse(a.p.approvedAt) - Date.parse(b.p.approvedAt));
  const used = new Set<EvidenceRecord>();
  const byRecord = new Map<ParsedNote, EvidenceRecord>();
  const seen = new Set<string>();
  for (const n of parsed) {
    if (seen.has(n.body)) continue; // the same note read twice (fetched and confirmed this visit)
    seen.add(n.body);
    const at = Date.parse(n.p.approvedAt);
    const candidates = records.filter((r) => !used.has(r) && r.decision.amount === n.p.approvedArv && r.decision.kind === NOTE_KIND[n.p.decision]
      && n.importedAt !== null && r.snapshot.source.importedAt === n.importedAt && Date.parse(r.decision.decidedAt) <= at);
    const rec = candidates.sort((a, b) => Date.parse(b.decision.decidedAt) - Date.parse(a.decision.decidedAt))[0];
    if (rec) { used.add(rec); byRecord.set(n, rec); }
  }
  return { parsed: parsed.filter((n, i) => parsed.findIndex((m) => m.body === n.body) === i), byRecord, used };
}

/** Whether this record's approval already completed (an approval note pairs with it). */
export function approvalCompleted(notes: readonly { body: string }[], record: EvidenceRecord): boolean {
  return pairNotes(notes, record.opportunityId, [record]).used.has(record);
}

/**
 * INV-131 (Captain GO 2026-12-03): do VERIFIED saved sales match this approval? "damaged" = a stored record of this deal
 * fails verification and no verified one matches; "none" = nothing matching is stored (made before sales were saved, or the
 * record is missing -- the approval note does not name its record, so these cannot be told apart).
 */
export function approvalSalesState(notes: readonly { body: string }[], opportunityId: string, approval: { approvedAt: string; approvedArv: number }, rawRecords: readonly unknown[]): "verified" | "damaged" | "none" {
  const checked = rawRecords.map((r) => verifyEvidenceRecord(r, { opportunityId }));
  const records = checked.filter((v): v is { ok: true; record: EvidenceRecord } => v.ok).map((v) => v.record);
  const { parsed, byRecord } = pairNotes(notes, opportunityId, records);
  const mine = parsed.filter((n) => n.p.approvedAt === approval.approvedAt && n.p.approvedArv === approval.approvedArv);
  if (mine.length > 0 && mine.every((n) => byRecord.has(n))) return "verified";
  return records.length < checked.length ? "damaged" : "none";
}

/**
 * THIS deal only: its approval notes (from the seller's notes, which hold every deal) with the evidence behind each.
 *
 * `null` means "could not be read", never "empty" (r2, Bones REVISE on a9d2067):
 *   - notes null: no completion is classified. Each verified record is "evidence-status-unknown"; nothing is called
 *     incomplete and nothing asks for a repeat approval.
 *   - records null: an approval whose evidence cannot be paired is "evidence-unavailable", never "summary-only" (that
 *     label asserts the evidence never existed).
 */
export function buildApprovalHistory(notes: readonly { body: string }[] | null, opportunityId: string, rawRecords: readonly unknown[] | null): ApprovalHistory {
  const checked = (rawRecords ?? []).map((r) => verifyEvidenceRecord(r, { opportunityId }));
  const records = checked.filter((v): v is { ok: true; record: EvidenceRecord } => v.ok).map((v) => v.record);
  const notesUnavailable = notes === null, evidenceUnavailable = rawRecords === null;
  const entries: HistoryEntry[] = [];
  if (notesUnavailable) {
    for (const r of records) entries.push({ kind: "evidence-status-unknown", at: r.decision.decidedAt, amount: r.decision.amount, record: r });
  } else {
    const { parsed, byRecord, used } = pairNotes(notes, opportunityId, records);
    for (const n of parsed) {
      const rec = byRecord.get(n);
      if (rec) entries.push({ kind: "evidence", at: n.p.approvedAt, amount: n.p.approvedArv, decision: n.p.decision, record: rec });
      else if (evidenceUnavailable) entries.push({ kind: "evidence-unavailable", at: n.p.approvedAt, amount: n.p.approvedArv, decision: n.p.decision, summary: noteFields(n.body) });
      else entries.push({ kind: "summary-only", at: n.p.approvedAt, amount: n.p.approvedArv, decision: n.p.decision, evidenceState: n.p.evidenceState, summary: noteFields(n.body) });
    }
    for (const r of records) if (!used.has(r)) entries.push({ kind: "evidence-without-approval", at: r.decision.decidedAt, amount: r.decision.amount, record: r });
  }
  entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { entries, refused: checked.length - records.length, notesUnavailable, evidenceUnavailable };
}

export const NOTES_UNKNOWN_BEFORE_APPROVAL =
  "Nothing was approved: the approval notes for this deal could not be read, so IAOS cannot tell whether saved evidence was already approved. Use Read again, then approve.";
