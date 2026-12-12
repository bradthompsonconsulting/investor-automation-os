import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, ChevronDown, ChevronRight, Copy, ExternalLink, Upload } from "lucide-react";
import { ghl, type ContactDetail, type CustomFieldDef } from "../lib/ghl";
import { runArvWorkspace, subjectSeedFromContact } from "../lib/arv-workspace-model";
import type { CompAssessment, MarketRelationship, TransactionReliability } from "../lib/comp-classification";
import { evaluateCompFile, DISPOSITION_LABEL, type EvaluationDisposition } from "../lib/comp-evaluation";
import { importPropStreamCompCsv } from "../lib/propstream-comp-csv";
/* B15-22 / INV-131 (Captain GO 2026-12-02): the rep confirms which property the file was pulled for; IAOS shows only
   what it can check in the file, as information. */
import {
  checkCompFile, confirmFileLabel, fileLoadedText, fileRemovedText, subdivisionsInFile as fileSubdivisions, useSubdivisionQuestion,
  FILE_CHECK_DISTANCE_NOTE, FILE_CHECK_NOT_VERIFIABLE, FILE_CONFIRM_FIRST, SUBJECT_SUBDIVISION_SOURCE,
} from "../lib/comp-file-check";
import {
  arvPersistGate,
  persistApprovedArv,
  type ArvApproval,
  type ArvPersistResult,
} from "../lib/arv-persist";
import {
  browserHandoffEnvironment,
  copyAddressAgain,
  handoffToPropStream,
  PROPSTREAM_LOGIN_URL,
  type HandoffResult,
} from "../lib/propstream";
/* B15-22 / INV-131 (F44, W2 "historical versus current-session evidence"):
   the approved ARV on record, read through the EXISTING ledger readers --
   the same two Seller Call's ARV provenance uses -- and worded once. */
import { latestArvApprovalForOpportunity, matchingArvApprovalForOpportunity } from "../lib/arv-approval-note";
import {
  ARV_ADDRESS_FIRST, ARV_SHOW_FACTS_ANYWAY, arvOnRecordState, type ArvOnRecord,
  arvConfirmationOnSave, arvOnRecordFor, nextArvReadGeneration,
  type ArvConfirmation, type ArvLedgerRead, type ArvReadGeneration,
} from "../lib/authoritative-figures";
import { ArvOnRecordLine } from "./AuthoritativeFigures";
/* B15-22 / INV-131 historical ARV (Captain GO 2026-12-02): evidence saved and verified before the ARV; history per deal. */
import { approvalCompleted, arvEvidenceAvailable, buildApprovalHistory, NOTES_UNKNOWN_BEFORE_APPROVAL, saveEvidenceBeforeApproval, standinEvidenceStore, type ArvEvidenceStore } from "../lib/arv-evidence-store";
import { useApprovalHistoryData } from "../lib/use-approval-history-data";
import { fingerprint } from "../lib/arv-evidence-snapshot";
import { ArvApprovalHistory } from "./ArvApprovalHistory";
/* B15-22 / INV-131 selected property (Captain GO 2026-12-03): the selected deal's own address, never the contact's. */
import { useDealSubject } from "../lib/arv-subject";

/** `currentArv`: the ARV the page already resolved for this deal (`screen.known.arv`), compared with the ledger exactly as Seller Call compares it. */
/* Seller Workspace Part 2 (Captain 2026-11-29): `onApproved` -- told once an ARV save is CONFIRMED (persistApprovedArv's own
   ok), so the page can re-read the deal and its header shows the new ARV, Target and Max without a refresh. */
type Props = { contact: ContactDetail; opportunityId: string; currentArv: number | null; onApproved?: () => void };

const card = { background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" } as const;
const inputStyle = { background: "#0A0E1A", color: "#E2E8F0", border: "1px solid #334155", borderRadius: "6px", padding: "7px 9px", fontSize: "12px" } as const;

function money(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function numeric(raw: string): number | null {
  const value = Number(raw.replace(/[$,]/g, "").trim());
  return Number.isFinite(value) && value > 0 ? value : null;
}

function defaultAssessment(evidenceId: string): CompAssessment {
  return {
    evidenceId,
    marketRelationship: "UNKNOWN",
    marketReason: "",
    transactionReliability: "UNKNOWN",
    transactionReason: "",
  };
}

export default function ArvCompsWorkspace({ contact, opportunityId, currentArv, onApproved }: Props) {
  const [seedStatus, setSeedStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [subject, setSubject] = useState({
    propertyType: "", squareFeet: "", subdivision: "", beds: "", baths: "", yearBuilt: "",
  });
  const [asOfDate, setAsOfDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [importedAt, setImportedAt] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  /* INV-131: nothing in the file is evaluated, valued or approvable until the rep confirms it is for THIS property. */
  /* INV-131 selected property: the confirmation is for ONE address -- this deal's own. If that address is not known, or is
     no longer the one confirmed, the file is not confirmed. */
  const dealSubject = useDealSubject(contact.id, opportunityId, contact);
  const known = dealSubject.subject.kind === "known" ? dealSubject.subject : null;
  const address = known ? known.display : null;
  const street = known ? known.address.street : "this property";
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);
  const fileConfirmed = address !== null && confirmedFor === address;
  const setFileConfirmed = (yes: boolean) => setConfirmedFor(yes ? address : null);
  const [subjectChecking, setSubjectChecking] = useState(false);
  /* INV-131: a guided step opens this panel on Get Comps, which is off until the deal's property is read. Once it is, the focus
     goes there -- or to Read again when the deal is stopped -- unless the rep is already somewhere else. */
  const sectionRef = useRef<HTMLElement | null>(null);
  const subjectKind = dealSubject.subject.kind;
  useEffect(() => {
    const el = sectionRef.current;
    if (subjectKind === "loading" || !el || el.getAttribute("data-focus-applied") !== "true" || document.activeElement !== document.body) return;
    el.querySelector<HTMLElement>('[data-testid="arv-get-comps"]:not([disabled]), [data-testid="arv-subject-retry"]')?.focus({ preventScroll: true });
  }, [subjectKind]);
  const [fileRemoved, setFileRemoved] = useState(false);
  const [pendingSubdivision, setPendingSubdivision] = useState<string | null>(null);
  const confirmFileRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [assessments, setAssessments] = useState<Record<string, CompAssessment>>({});
  const [showComps, setShowComps] = useState(false);
  const [approval, setApproval] = useState<ArvApproval>({ kind: "none" });
  const [revision, setRevision] = useState(0);
  const revisionRef = useRef(0);
  const [persistState, setPersistState] = useState<ArvPersistResult | { stage: "idle" | "saving" }>({ stage: "idle" });
  const [overrideDraft, setOverrideDraft] = useState("");
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<HandoffResult | null>(null);
  const [handoffBusy, setHandoffBusy] = useState(false);
  /* B15-22: the ARV approval ledger for this contact (one GET, the existing
     ghl.notes.list read), keyed so another deal's record is never shown. */
  const recordKey = `${contact.id}|${opportunityId}`;
  const [arvLedger, setArvLedger] = useState<ArvLedgerRead | null>(null);
  /* B15-22 r3 (Bones P2): the READ GENERATION of the deal facts handed in.
     A newer read -- a new contact object (refresh, sign-in recovery, the
     re-read after another save) or a changed ARV on file -- moves it. Derived
     during render from the previous value; idempotent, so a repeated render
     of the same props leaves it where it is. */
  const readGenRef = useRef<ArvReadGeneration | null>(null);
  readGenRef.current = nextArvReadGeneration(readGenRef.current, contact, currentArv);
  const readGen = readGenRef.current.gen;
  /* An approval this workspace saved and confirmed on this visit, for THIS
     deal and THIS read generation only: the page does not re-read the
     Opportunity after an ARV save, so until a newer read arrives the
     confirmed figure is the record; a newer read retires it. */
  const [savedThisVisit, setSavedThisVisit] = useState<ArvConfirmation | null>(null);
  const saveStartedFor = useRef<{ key: string; gen: number } | null>(null);
  const [showFactsAnyway, setShowFactsAnyway] = useState(false);
  /* B15-22 / INV-131 historical ARV: only where the runtime configuration provides an evidence store (local stand-in);
     hosted has none, so nothing below runs there and Approve is exactly as before. */
  const evidenceOn = arvEvidenceAvailable();
  const evidenceStore = useRef<ArvEvidenceStore>(standinEvidenceStore());
  const [historyReload, setHistoryReload] = useState(0);
  /* r2 (Bones REVISE on a9d2067): the history's own notes + evidence reads, each "loading" / "ok" / "failed" -- a failed
     read is never an empty list -- with "Read again". */
  const historyData = useApprovalHistoryData({ enabled: evidenceOn, contactId: contact.id, opportunityId, store: evidenceStore.current, tick: historyReload });
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [evidencePhase, setEvidencePhase] = useState(false);
  const [openVersion, setOpenVersion] = useState<number | null>(null);
  /* The approval note a confirmed save wrote this visit (persistApprovedArv's own result), so the history shows it at once
     without a second notes read. De-duplicated against the notes read from GHL. */
  const [confirmedNotes, setConfirmedNotes] = useState<{ key: string; body: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    const key = recordKey; const gen = readGen;
    ghl.notes.list(contact.id)
      .then((body) => { if (!cancelled) setArvLedger({ key, gen, notes: Array.isArray(body?.notes) ? body.notes : [] }); })
      .catch(() => { if (!cancelled) setArvLedger({ key, gen, notes: null }); });
    return () => { cancelled = true; };
    // Keyed by the deal AND its read generation: a newer read of the same deal re-reads the ledger
    // (and so recovers after a failed read); a repeated render of the same read does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordKey, readGen]);
  useEffect(() => {
    if (!evidenceOn || !("ok" in persistState) || !persistState.ok) return;
    const body = persistState.note; const key = recordKey;
    setConfirmedNotes((prev) => (prev.some((n) => n.key === key && n.body === body) ? prev : [...prev, { key, body }]));
    setHistoryReload((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistState]);
  /* Observed from the existing outcome state, never set inside the save path:
     the deal and read generation are noted when saving starts, and a
     confirmed save (persistApprovedArv's own ok) counts only if no newer read
     arrived meanwhile. */
  useEffect(() => {
    if (persistState.stage === "saving") { saveStartedFor.current = { key: recordKey, gen: readGen }; return; }
    if ("ok" in persistState && persistState.ok) {
      setSavedThisVisit(arvConfirmationOnSave({ started: saveStartedFor.current, key: recordKey, gen: readGen, amount: persistState.value, basisArv: currentArv }));
      onApproved?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persistState]);
  const arvOnRecord: ArvOnRecord = arvOnRecordFor({
    key: recordKey, gen: readGen, confirmation: savedThisVisit, ledger: arvLedger,
    fromLedger: (notes) => arvOnRecordState({
      latestLedgerArv: latestArvApprovalForOpportunity(notes, opportunityId)?.approvedArv ?? null,
      matchedArv: matchingArvApprovalForOpportunity(notes, opportunityId, currentArv)?.approvedArv ?? null,
      currentArv,
    }),
  });

  /* Board 15 cleanup: seeded once per contact. A re-read of the SAME contact
     (sign-in recovery, a refresh) hands over a new object; re-seeding then
     would overwrite the operator's subject edits. */
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    if (seededFor.current === contact.id) return;
    let cancelled = false;
    ghl.customFields.list()
      .then((body) => {
        if (cancelled) return;
        const next = Array.isArray(body?.customFields) ? body.customFields as CustomFieldDef[] : [];
        const seed = subjectSeedFromContact(contact, next);
        setSubject({
          propertyType: seed.propertyType,
          squareFeet: seed.squareFeet == null ? "" : String(seed.squareFeet),
          subdivision: seed.subdivision,
          beds: seed.beds == null ? "" : String(seed.beds),
          baths: seed.baths == null ? "" : String(seed.baths),
          yearBuilt: seed.yearBuilt == null ? "" : String(seed.yearBuilt),
        });
        setSeedStatus("ready");
        seededFor.current = contact.id;
      })
      .catch(() => { if (!cancelled) setSeedStatus("unavailable"); });
    return () => { cancelled = true; };
  }, [contact]);

  const subjectSquareFeet = numeric(subject.squareFeet);
  const importPreview = useMemo(
    () => csv ? importPropStreamCompCsv(csv, { fileName, importedAt }) : null,
    [csv, fileName, importedAt],
  );
  /* Seller Workspace Part 2 correction (Captain 2026-11-28): the WHOLE file is evaluated from the facts it supplies
     (lib/comp-evaluation.ts), Level 1 then Level 2 automatically on the same file; the investor is asked only where the
     file cannot answer. The existing engine still classifies and values: it is handed the resulting judgments and level. */
  const subjectForEval = useMemo(() => ({
    asOfDate, propertyType: subject.propertyType, squareFeet: subjectSquareFeet ?? 0, subdivision: subject.subdivision,
    beds: numeric(subject.beds), baths: numeric(subject.baths), yearBuilt: numeric(subject.yearBuilt),
  }), [asOfDate, subject, subjectSquareFeet]);
  const subjectCity = known?.address.city ?? "", subjectState = known?.address.state ?? "", subjectZip = known?.address.zip ?? "";
  const evaluation = useMemo(() => {
    if (!fileConfirmed || !importPreview || importPreview.issues.some((i) => i.severity === "error") || !subject.propertyType.trim() || subjectSquareFeet == null) return null;
    return evaluateCompFile({
      subject: subjectForEval,
      location: { city: subjectCity, state: subjectState, postalCode: subjectZip },
      candidates: importPreview.evidence, investor: assessments,
    });
    // The address fields only: a re-read of the same contact (after an approval) must not rebuild the run.
  }, [fileConfirmed, importPreview, subjectForEval, subject.propertyType, subjectSquareFeet, subjectCity, subjectState, subjectZip, assessments]);
  const level = evaluation?.level ?? "STANDARD";
  const run = useMemo(() => {
    if (!csv || !fileConfirmed || !subject.propertyType.trim() || subjectSquareFeet == null) return null;
    return runArvWorkspace({
      csv,
      metadata: { fileName, importedAt },
      subject: {
        asOfDate,
        propertyType: subject.propertyType,
        squareFeet: subjectSquareFeet,
        subdivision: subject.subdivision,
        beds: numeric(subject.beds),
        baths: numeric(subject.baths),
        yearBuilt: numeric(subject.yearBuilt),
      },
      assessments: evaluation ? evaluation.assessments : Object.values(assessments),
      level,
    });
  }, [asOfDate, assessments, evaluation, csv, fileConfirmed, fileName, importedAt, level, subject, subjectSquareFeet]);

  useEffect(() => {
    setApproval({ kind: "none" });
    setPersistState({ stage: "idle" });
    revisionRef.current += 1;
    setRevision(revisionRef.current);
  }, [contact.id, opportunityId, run]);

  const classificationById = useMemo(
    () => new Map((run?.search?.classifications ?? []).map((item) => [item.evidenceId, item])),
    [run],
  );
  const preliminaryArv = run?.reconciliation?.recommendedArv ?? null;
  const subdivisionsInFile = useMemo(() => fileSubdivisions(importPreview?.evidence ?? []), [importPreview]);
  const imported = run?.imported ?? importPreview;
  const fileCheck = useMemo(() => checkCompFile(importPreview?.evidence ?? [], { city: subjectCity, state: subjectState, postalCode: subjectZip }),
    [importPreview, subjectCity, subjectState, subjectZip]);
  /* INV-131: on every import, the address confirmation is the next thing in focus (and on screen). */
  useEffect(() => {
    if (!csv || fileConfirmed) return;
    const el = confirmFileRef.current;
    if (el) { el.scrollIntoView({ block: "center" }); el.focus(); }
  }, [csv, importedAt, fileConfirmed, address]);

  function confirmFile() {
    setFileConfirmed(true);
    setFileRemoved(false);
    setShowComps(true); // as an import did before INV-131: the evaluated sales open once the file is confirmed
  }

  /* INV-131: "Wrong file — remove" forgets the import in this session only. Nothing is sent or written. */
  function removeFile() {
    setCsv(null);
    setFileName("");
    setImportedAt("");
    setAssessments({});
    setApproval({ kind: "none" });
    setShowComps(false);
    setFileConfirmed(false);
    setPendingSubdivision(null);
    setFileRemoved(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function updateSubject(key: keyof typeof subject, value: string) {
    setSubject((current) => ({ ...current, [key]: value }));
  }

  function updateAssessment(evidenceId: string, patch: Partial<CompAssessment>) {
    setAssessments((current) => ({
      ...current,
      [evidenceId]: { ...(current[evidenceId] ?? defaultAssessment(evidenceId)), ...patch },
    }));
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    try {
      const nextCsv = await file.text();
      const now = new Date().toISOString();
      setCsv(nextCsv);
      setFileName(file.name);
      setImportedAt(now);
      setAssessments({});
      setApproval({ kind: "none" });
      setShowComps(false);
      setFileConfirmed(false);
      setFileRemoved(false);
      setPendingSubdivision(null);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "CSV could not be read.");
    } finally {
      /* INV-131 r2 (Bones REVISE on cd6efde): forget the chooser's selection once it has been read, so choosing the SAME
         file again is a real change -- a fresh import that asks again -- while cancelling the chooser still does nothing. */
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function getComps() {
    if (!address || handoffBusy) return;
    setHandoffBusy(true);
    setHandoff(await handoffToPropStream(address, browserHandoffEnvironment()));
    setHandoffBusy(false);
  }

  async function copyAgain() {
    if (!handoff) return;
    setHandoffBusy(true);
    const clipboard = await copyAddressAgain(handoff.address, browserHandoffEnvironment().clipboard);
    setHandoff({ ...handoff, clipboard });
    setHandoffBusy(false);
  }

  async function persist(approved: Exclude<ArvApproval, { kind: "none" }>) {
    if (!run?.reconciliation || !run.search) return;
    setApproval(approved);
    setPersistState({ stage: "saving" });
    const result = await persistApprovedArv(
      ghl,
      contact.id,
      arvPersistGate(approved, revision),
      {
        approvedAt: new Date().toISOString(),
        operator: "Brad Thompson",
        opportunityId,
        evidenceState: run.reconciliation.evidenceState,
        reconciliationOutcome: run.reconciliation.outcome,
        acceptedCompCount: run.search.acceptedCount,
        searchLevel: run.search.level,
        source: run.imported.source,
      },
    );
    if (revisionRef.current === approved.revision) setPersistState(result);
  }

  function approveArv() {
    if (preliminaryArv != null) {
      void persist({ kind: "approved", amount: preliminaryArv, recommendedArv: preliminaryArv, revision });
    }
  }

  function overrideArv() {
    const amount = numeric(overrideDraft);
    if (amount == null) { setOverrideError("Enter a positive ARV amount."); return; }
    setOverrideError(null);
    void persist({ kind: "overridden", recommendedArv: preliminaryArv, amount, revision });
  }

  const reconciliation = run?.reconciliation;
  const acceptedCount = run?.search?.acceptedCount ?? 0;
  const conflict = reconciliation?.outcome === "ARV EVIDENCE CONFLICT" ||
    reconciliation?.outcome === "OUTLIER REVIEW REQUIRED" ||
    reconciliation?.outcome === "INSUFFICIENT EVIDENCE";

  /* B15-22 / INV-131 historical ARV (Captain GO 2026-12-02): with an evidence store, Approve / Override first SAVE AND
     VERIFY the evidence, and only then run the EXISTING approveArv / overrideArv (unchanged, B15-22 pinned). Without a
     store (hosted), they run exactly as before. Nothing is approved when the evidence is not confirmed. */
  const confirmedHere = confirmedNotes.filter((n) => n.key === recordKey).map((n) => ({ body: n.body }));
  /* null = the notes could not be read (never treated as "no notes"); [] only while loading, with the history marked loading. */
  const historyNotes: { body: string }[] | null = historyData.reads.notes.status === "ok" ? [...historyData.reads.notes.value, ...confirmedHere]
    : historyData.reads.notes.status === "failed" ? null : [];
  async function withEvidence(kind: "approved" | "overridden") {
    const proceed = kind === "approved" ? approveArv : overrideArv;
    /* INV-131 selected property: this deal's address is read again NOW, before anything is written (evidence, ARV or note),
       with or without an evidence store. Unless it is still the address the file was confirmed for, nothing happens here;
       the panel shows why. */
    if (!fileConfirmed) return;
    const clicked = revision;
    setSubjectChecking(true);
    const now = await dealSubject.reload();
    setSubjectChecking(false);
    if (now.kind !== "known" || now.display !== confirmedFor || revisionRef.current !== clicked) return;
    if (!evidenceOn) { proceed(); return; }
    const amount = kind === "approved" ? preliminaryArv : numeric(overrideDraft);
    if (!run?.reconciliation || !run.search || amount == null) { proceed(); return; } // the existing checks and messages
    const rev = revision;
    setEvidenceError(null);
    setEvidencePhase(true);
    /* r2: completion (and so whether a stored record may be reused) is decided only from notes actually read. If they are
       not, read them again first; if they still cannot be read, nothing is approved. */
    let notesRead = historyData.reads.notes;
    if (notesRead.status !== "ok") notesRead = (await historyData.reload()).notes;
    if (notesRead.status !== "ok") { setEvidencePhase(false); if (revisionRef.current === rev) setEvidenceError(NOTES_UNKNOWN_BEFORE_APPROVAL); return; }
    const knownNotes = [...notesRead.value, ...confirmedHere];
    const saved = await saveEvidenceBeforeApproval(evidenceStore.current, {
      opportunityId,
      run,
      subject: subjectForEval,
      assessments: evaluation ? evaluation.assessments : Object.values(assessments),
      sourceArtifacts: csv ? [{ kind: "PROPSTREAM_COMP_CSV", fileName, byteLength: new Blob([csv]).size, fingerprint: fingerprint(csv), note: "The PropStream export this valuation was imported from." }] : [],
      decision: { kind: kind === "approved" ? "APPROVED" : "OVERRIDDEN", amount, recommendedArv: preliminaryArv, decidedBy: "Brad Thompson" },
      now: () => new Date().toISOString(),
      // Reuse only evidence whose approval never completed, judged from the notes just read.
      completed: (r) => approvalCompleted(knownNotes, r),
    });
    setEvidencePhase(false);
    setHistoryReload((n) => n + 1);
    if (revisionRef.current !== rev) return; // the evidence on screen changed meanwhile: nothing approved
    if (!saved.ok) { setEvidenceError(saved.error); return; }
    proceed();
  }

  return (
    <section ref={sectionRef} data-testid="arv-comps-workspace" style={{ marginBottom: "22px", ...card, padding: "18px 20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "16px", alignItems: "flex-start", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: "11px", color: "#1EC8FF", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase" }}>ARV evidence</div>
          <h2 style={{ margin: "4px 0 3px", color: "#E2E8F0", fontSize: "18px" }}>Preliminary ARV workspace</h2>
          <div style={{ color: "#64748B", fontSize: "12px" }}>Comp evidence for Brad’s review — not an appraisal report.</div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button data-testid="arv-get-comps" disabled={!address || handoffBusy} onClick={getComps} style={{ ...inputStyle, color: "#1EC8FF", cursor: address ? "pointer" : "not-allowed" }}>
            <ExternalLink size={12} style={{ verticalAlign: "middle", marginRight: "5px" }} />{csv ? "Get More Comps" : "Get Comps"}
          </button>
          <label data-testid="arv-import-label" style={{ ...inputStyle, color: "#1EC8FF", cursor: "pointer" }}>
            <Upload size={12} style={{ verticalAlign: "middle", marginRight: "5px" }} />Import PropStream CSV
            <input ref={fileInputRef} data-testid="arv-csv-input" type="file" accept=".csv,text/csv" onChange={(event) => void importFile(event.target.files?.[0])} style={{ display: "none" }} />
          </label>
        </div>
      </div>

      {/* B15-22 / INV-131: the imported file, and whether it is for THIS property (rep-confirmed; IAOS can't check it). */}
      {csv && !address ? (
        <div data-testid="arv-file-waiting" style={{ marginTop: "12px", padding: "9px 12px", borderRadius: "8px", background: "#0A0E1A", color: "#94A3B8", fontSize: "12px" }}>
          {fileLoadedText(fileName, fileCheck.sales)}. These sales are not used until this deal's property is known.{" "}
          <button type="button" data-testid="arv-file-remove" onClick={removeFile} style={{ ...inputStyle, color: "#F87171", cursor: "pointer" }}>Remove file</button>
        </div>
      ) : csv && !fileConfirmed ? (
        <div data-testid="arv-file-check" role="group" aria-labelledby="arv-file-check-heading" style={{ marginTop: "12px", padding: "14px 16px", borderRadius: "10px", border: "1px solid rgba(30,200,255,.55)", background: "#0A0E1A", color: "#E2E8F0", fontSize: "12px" }}>
          <div data-testid="arv-file-loaded" style={{ color: "#94A3B8" }}>{fileLoadedText(fileName, fileCheck.sales)}</div>
          <div id="arv-file-check-heading" style={{ fontSize: "15px", fontWeight: 700, margin: "6px 0 8px" }}>Is this file for this property?</div>
          <div style={{ display: "grid", gridTemplateColumns: "90px 1fr", gap: "3px 12px" }}>
            <span style={{ color: "#64748B" }}>This deal</span><strong data-testid="arv-file-check-address">{address ?? street}</strong>
            <span style={{ color: "#64748B" }}>File</span><span>{fileName} · {fileCheck.sales} {fileCheck.sales === 1 ? "sale" : "sales"}</span>
          </div>
          <div style={{ color: "#94A3B8", marginTop: "8px" }}>{FILE_CHECK_NOT_VERIFIABLE}</div>
          <div style={{ marginTop: "8px", fontWeight: 600 }}>What IAOS checked in the file:</div>
          <ul data-testid="arv-file-check-facts" style={{ margin: "4px 0 10px", paddingLeft: "18px" }}>
            {fileCheck.zipLine ? <li data-testid="arv-file-check-zip" data-caution={fileCheck.zipLine.caution ? "true" : "false"} style={{ color: fileCheck.zipLine.caution ? "#F59E0B" : "#E2E8F0" }}>{fileCheck.zipLine.caution ? "⚠ " : ""}{fileCheck.zipLine.text}</li> : null}
            {fileCheck.outsideLine ? <li data-testid="arv-file-check-outside">{fileCheck.outsideLine}</li> : null}
            <li style={{ color: "#64748B" }}>{FILE_CHECK_DISTANCE_NOTE}</li>
          </ul>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button ref={confirmFileRef} type="button" data-testid="arv-file-confirm" onClick={confirmFile} style={{ ...inputStyle, background: "#1EC8FF", color: "#0B1220", fontWeight: 700, cursor: "pointer" }}>{confirmFileLabel(street)}</button>
            <button type="button" data-testid="arv-file-remove" onClick={removeFile} style={{ ...inputStyle, color: "#F87171", cursor: "pointer" }}>Wrong file — remove</button>
          </div>
        </div>
      ) : csv && fileConfirmed ? (
        <div data-testid="arv-file-confirmed" style={{ marginTop: "12px", padding: "9px 12px", borderRadius: "8px", background: "#0A0E1A", color: "#E2E8F0", fontSize: "12px" }}>
          <span style={{ color: "#22C55E" }}>✔</span> {fileLoadedText(fileName, fileCheck.sales)} — confirmed for <strong>{address ?? street}</strong>
        </div>
      ) : fileRemoved ? (
        <div data-testid="arv-file-removed" role="status" style={{ marginTop: "12px", padding: "9px 12px", borderRadius: "8px", background: "#0A0E1A", color: "#94A3B8", fontSize: "12px" }}>{fileRemovedText(street)}</div>
      ) : null}

      {handoff ? (
        <div data-testid="arv-handoff-helper" style={{ marginTop: "12px", padding: "10px 12px", borderRadius: "8px", background: "#0A0E1A", color: "#94A3B8", fontSize: "12px", display: "flex", gap: "9px", flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ color: handoff.clipboard === "copied" ? "#22C55E" : "#F59E0B" }}>{handoff.clipboard === "copied" ? "Subject address copied" : "Copy was denied — select the address here"}</span>
          <span style={{ color: "#E2E8F0", userSelect: "all" }}>{handoff.address}</span>
          <button onClick={copyAgain} disabled={handoffBusy} style={inputStyle}><Copy size={11} /> Copy Again</button>
          <a href={PROPSTREAM_LOGIN_URL} target="_blank" rel="noopener noreferrer" style={{ color: "#1EC8FF" }}>Open PropStream</a>
        </div>
      ) : null}

      {/* Pass 1 F44: Get Comps is disabled without an address; say why and
          what to do, instead of leaving an unexplained grey button. */}
      {!address ? (
        <div data-testid="arv-needs-address" style={{ marginTop: "12px", padding: "10px 12px", borderRadius: "8px", background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.3)", color: "#F59E0B", fontSize: "12px" }}>
          {/* INV-131 selected property: why this deal's property is not known, and the way back. Reading again writes nothing. */}
          {dealSubject.subject.kind === "stopped" ? (
            <span data-testid="arv-subject-stop" data-reason={dealSubject.subject.reason} role="alert">
              {dealSubject.subject.message}{" "}
              <button type="button" data-testid="arv-subject-retry" disabled={dealSubject.reading} onClick={() => void dealSubject.reload()} style={{ ...inputStyle, color: "#1EC8FF", cursor: "pointer" }}>{dealSubject.reading ? "Reading…" : "Read again"}</button>
            </span>
          ) : <span data-testid="arv-subject-loading">Reading this deal's property address…</span>}
        </div>
      ) : null}

      <ArvOnRecordLine state={arvOnRecord} />

      {evidenceOn ? (() => {
        const { notes, records } = historyData.reads;
        const loading = notes.status === "loading" || records.status === "loading";
        const history = buildApprovalHistory(historyNotes, opportunityId, records.status === "ok" ? records.value : records.status === "failed" ? null : []);
        return <ArvApprovalHistory history={history} loading={loading}
          onRetry={() => { setEvidenceError(null); void historyData.reload(); }}
          openVersion={openVersion} onToggle={(v) => setOpenVersion((cur) => (cur === v ? null : v))} />;
      })() : null}

      <div data-testid="arv-persistence-boundary" style={{ marginTop: "12px", color: "#94A3B8", fontSize: "11px" }}>
        Approved ARV saves to the selected Opportunity. Each confirmed approval appends one valuation-history note; detailed comps remain session-only.
      </div>

      {/* B15-22 / F44: without a property address the subject-fact grid is
          collapsed -- seven empty fields say nothing -- and the operator is told
          what to do first. Still reachable on request; nothing is gated. */}
      {!address && (dealSubject.subject.kind === "stopped" || !(contact.address1 ?? "").trim()) && !showFactsAnyway ? (
        <div data-testid="arv-subject-facts-collapsed" style={{ marginTop: "14px", padding: "10px 12px", borderRadius: "8px", border: "1px dashed #334155", color: "#94A3B8", fontSize: "12px", display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          <span data-testid="arv-address-first" style={{ color: "#E2E8F0" }}>{ARV_ADDRESS_FIRST}</span>
          <button data-testid="arv-show-subject-facts" onClick={() => setShowFactsAnyway(true)} style={{ ...inputStyle, color: "#1EC8FF", cursor: "pointer" }}>{ARV_SHOW_FACTS_ANYWAY}</button>
        </div>
      ) : (<>
      <div data-testid="arv-subject-facts" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "9px", marginTop: "14px" }}>
        {([
          ["Property type", "propertyType"], ["Living sqft", "squareFeet"], ["Subdivision", "subdivision"],
          ["Beds", "beds"], ["Baths", "baths"], ["Year built", "yearBuilt"],
        ] as const).map(([label, key]) => (
          <label key={key} style={{ display: "flex", flexDirection: "column", gap: "4px", color: "#64748B", fontSize: "10px" }}>
            {label}<input data-testid={`arv-subject-${key}`} value={subject[key]} onChange={(event) => { if (key === "subdivision") setPendingSubdivision(null); updateSubject(key, event.target.value); }} style={inputStyle}
              placeholder={key === "subdivision" ? "From this property's record" : undefined} />
          </label>
        ))}
        <label style={{ display: "flex", flexDirection: "column", gap: "4px", color: "#64748B", fontSize: "10px" }}>
          As-of date<input data-testid="arv-as-of-date" type="date" value={asOfDate} onChange={(event) => setAsOfDate(event.target.value)} style={inputStyle} />
        </label>
        <div data-testid="arv-search-level" data-level={level} style={{ display: "flex", flexDirection: "column", gap: "4px", color: "#64748B", fontSize: "10px" }}>
          Search level
          <span style={{ ...inputStyle, color: "#E2E8F0" }}>{evaluation ? (level === "STANDARD" ? "Level 1 · STANDARD" : "Level 2 · EXPANDED (automatic)") : "Chosen automatically"}</span>
        </div>
      </div>
      <div style={{ marginTop: "6px", fontSize: "10px", color: seedStatus === "unavailable" ? "#F59E0B" : "#475569" }}>
        {seedStatus === "loading" ? "Reading existing subject-property carriers…" : seedStatus === "ready" ? "Subject facts loaded from existing GHL carriers where present; edits stay in this session." : "Existing subject facts could not be read; enter them for this session."}
      </div>
      {/* B15-22 / INV-131 (Captain GO 2026-12-02): the subject's subdivision comes from the SUBJECT's own record. The file's
          subdivisions are a shortcut that asks first, with how many sales each has -- never how many would qualify. */}
      {csv && fileConfirmed && !subject.subdivision.trim() && subdivisionsInFile.length ? (
        <div data-testid="arv-subdivision-step" style={{ marginTop: "10px", padding: "10px 12px", borderRadius: "8px", border: "1px solid #334155", fontSize: "12px", color: "#94A3B8" }}>
          <div style={{ color: "#E2E8F0", fontWeight: 600 }}>Subject's subdivision</div>
          <div style={{ marginTop: "3px" }}>{SUBJECT_SUBDIVISION_SOURCE}</div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginTop: "8px" }}>
            <span>Subdivisions in this file:</span>
            {subdivisionsInFile.map((s, i) => (
              <button key={s.name} type="button" data-testid={`arv-subdivision-chip-${i}`} data-subdivision={s.name} onClick={() => setPendingSubdivision(s.name)}
                style={{ ...inputStyle, borderRadius: "999px", padding: "4px 10px", color: "#1EC8FF", cursor: "pointer" }}>
                {s.name} ({s.sales} {s.sales === 1 ? "sale" : "sales"})
              </button>
            ))}
          </div>
          {pendingSubdivision ? (
            <div data-testid="arv-subdivision-confirm" style={{ marginTop: "8px", padding: "8px 10px", borderRadius: "8px", background: "rgba(30,200,255,.06)", border: "1px solid rgba(30,200,255,.3)", color: "#E2E8F0" }}>
              {useSubdivisionQuestion(pendingSubdivision)}{" "}
              <button type="button" data-testid="arv-subdivision-yes" onClick={() => { updateSubject("subdivision", pendingSubdivision); setPendingSubdivision(null); }} style={{ ...inputStyle, color: "#1EC8FF", cursor: "pointer" }}>Yes</button>{" "}
              <button type="button" data-testid="arv-subdivision-no" onClick={() => setPendingSubdivision(null)} style={{ ...inputStyle, cursor: "pointer" }}>No</button>
            </div>
          ) : null}
        </div>
      ) : null}
      </>)}

      {fileError ? <div style={{ color: "#F87171", fontSize: "12px", marginTop: "10px" }}>{fileError}</div> : null}
      {imported?.issues.filter((issue) => issue.severity === "error").map((issue, index) => (
        <div key={`${issue.code}-${index}`} style={{ color: "#F87171", fontSize: "12px", marginTop: "8px" }}>{issue.code}: {issue.message}</div>
      ))}

      <div data-testid="arv-summary" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "10px", marginTop: "16px" }}>
        {[
          ["Preliminary ARV", money(preliminaryArv)],
          ["Evidence state", reconciliation?.evidenceState ?? "—"],
          ["Accepted comps", run?.search ? String(acceptedCount) : "—"],
          ["Median sale", money(reconciliation?.primaryMedianSoldPrice)],
          ["PPSF cross-check", money(reconciliation?.pricePerSquareFootCrossCheck)],
        ].map(([label, value]) => (
          <div key={label} style={{ padding: "11px 12px", background: "#0A0E1A", borderRadius: "8px" }}>
            <div style={{ color: "#475569", fontSize: "9px", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
            <div style={{ color: label === "Preliminary ARV" ? "#1EC8FF" : "#E2E8F0", fontWeight: 700, fontSize: "17px", marginTop: "3px" }}>{value}</div>
          </div>
        ))}
      </div>

      {evaluation ? (
        <div data-testid="arv-evaluation-summary" data-needed={evaluation.needed} data-accepted={evaluation.acceptedCount} style={{ marginTop: "12px", padding: "12px", border: `1px solid ${evaluation.needed ? "rgba(245,158,11,.35)" : "rgba(34,197,94,.35)"}`, borderRadius: "8px", color: evaluation.needed ? "#FBBF24" : "#86EFAC", fontSize: "12px" }}>
          {/* INV-131: when the subdivision is the missing fact, say so without naming what would make sales qualify. */}
          {evaluation.subdivisionFirst
            ? "Enter the subject's subdivision first (above): it is blank, so the file cannot show which sales share the subject's market."
            : evaluation.message}
        </div>
      ) : csv && !fileConfirmed ? (
        <div data-testid="arv-file-gate" style={{ marginTop: "12px", color: "#94A3B8", fontSize: "12px" }}>{FILE_CONFIRM_FIRST} The preliminary ARV, Approve ARV and Override stay off until then.</div>
      ) : imported?.evidence.length ? (
        <div data-testid="arv-evaluation-waiting" style={{ marginTop: "12px", color: "#F59E0B", fontSize: "12px" }}>Enter the subject's property type and living sqft to evaluate this file.</div>
      ) : null}
      {evaluation?.nextInstruction ? (
        <div data-testid="arv-search-instruction" style={{ marginTop: "12px", padding: "12px", border: "1px solid rgba(245,158,11,.35)", borderRadius: "8px", color: "#FBBF24", fontSize: "12px" }}>
          <strong>Get More Comps:</strong> {evaluation.nextInstruction}
        </div>
      ) : null}
      {conflict ? (
        <div data-testid="arv-manual-review" style={{ marginTop: "12px", padding: "12px", border: "1px solid rgba(239,68,68,.35)", borderRadius: "8px", color: "#FCA5A5", fontSize: "12px" }}>
          <AlertCircle size={13} style={{ verticalAlign: "middle", marginRight: "5px" }} />
          <strong>{reconciliation?.outcome}</strong> · Manual review required. {reconciliation?.reasons.join(" ")}
        </div>
      ) : null}

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "14px", alignItems: "center" }}>
        <button data-testid="arv-view-comps" disabled={!imported?.evidence.length} onClick={() => setShowComps((value) => !value)} style={inputStyle}>
          {showComps ? <ChevronDown size={12} /> : <ChevronRight size={12} />} View Comps
        </button>
        <button data-testid="arv-approve" disabled={preliminaryArv == null || persistState.stage === "saving" || evidencePhase || subjectChecking} onClick={() => void withEvidence("approved")} style={{ ...inputStyle, background: preliminaryArv == null ? "#1E293B" : "#1EC8FF", color: preliminaryArv == null ? "#64748B" : "#0B1220", fontWeight: 700 }}>
          <Check size={12} /> Approve ARV
        </button>
        <input data-testid="arv-override-input" value={overrideDraft} onChange={(event) => setOverrideDraft(event.target.value)} placeholder="Override ARV" style={{ ...inputStyle, width: "120px" }} />
        <button data-testid="arv-override" disabled={persistState.stage === "saving" || evidencePhase || subjectChecking || !address || (!!csv && !fileConfirmed)} title={csv && !fileConfirmed ? FILE_CONFIRM_FIRST : undefined} onClick={() => void withEvidence("overridden")} style={inputStyle}>Override</button>
        {approval.kind !== "none" ? (
          <span data-testid="arv-approval-state" style={{ color: "#94A3B8", fontSize: "12px" }}>
            {approval.kind === "approved" ? `Approval selected: ${money(approval.amount)}.` : `Override selected: ${money(approval.amount)}; preliminary ARV was ${money(approval.recommendedArv)}.`}
          </span>
        ) : null}
        {subjectChecking ? <span data-testid="arv-subject-checking">Checking this deal's property…</span> : null}
        {evidencePhase ? <span data-testid="arv-evidence-saving">Saving and verifying the evidence first…</span> : null}
        {persistState.stage === "saving" ? <span data-testid="arv-persist-saving">Saving and verifying…</span> : null}
        {evidenceError ? <span data-testid="arv-evidence-error" role="alert" style={{ color: "#F87171" }}>{evidenceError}</span> : null}
        {"ok" in persistState && persistState.ok ? <span data-testid="arv-persist-success" style={{ color: "#22C55E" }}>ARV saved and valuation history appended.</span> : null}
        {"ok" in persistState && !persistState.ok ? <span data-testid="arv-persist-failure" style={{ color: "#F87171" }}>{persistState.error}</span> : null}
        {overrideError ? <span style={{ color: "#F87171", fontSize: "11px" }}>{overrideError}</span> : null}
      </div>

      {showComps && imported ? (
        <div data-testid="arv-comp-detail" style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "14px" }}>
          {(evaluation ? evaluation.comps.map((e) => ({ comp: e.comp, e })) : imported.evidence.map((comp) => ({ comp, e: null }))).map(({ comp, e }) => {
            const assessment = assessments[comp.evidenceId] ?? defaultAssessment(comp.evidenceId);
            const disposition: EvaluationDisposition | null = e ? e.disposition : null;
            const color = disposition === "ACCEPTED" ? "#22C55E" : disposition === "SUPPORTING" ? "#F59E0B" : disposition === "NEEDS_REVIEW" ? "#38BDF8" : "#F87171";
            const judgment = (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "8px", marginTop: "10px" }}>
                <select value={assessment.marketRelationship} onChange={(event) => updateAssessment(comp.evidenceId, { marketRelationship: event.target.value as MarketRelationship, ...(assessment.marketReason.trim() ? {} : { marketReason: "Confirmed by the investor" }) })} style={inputStyle} aria-label="Market relationship" data-testid={`arv-market-${comp.evidenceId}`}>
                  <option value="UNKNOWN">Market · use the file</option><option value="LOCAL_COMPETITIVE_MARKET">Local competitive market</option><option value="IMMEDIATE_COMPETITIVE_AREA">Immediate competitive area</option><option value="OUTSIDE_COMPETITIVE_AREA">Outside competitive area</option>
                </select>
                <input value={assessment.marketReason} onChange={(event) => updateAssessment(comp.evidenceId, { marketReason: event.target.value })} placeholder="Market reason / source" style={inputStyle} data-testid={`arv-market-reason-${comp.evidenceId}`} />
                <select value={assessment.transactionReliability} onChange={(event) => updateAssessment(comp.evidenceId, { transactionReliability: event.target.value as TransactionReliability, ...(assessment.transactionReason.trim() ? {} : { transactionReason: "Confirmed by the investor" }) })} style={inputStyle} aria-label="Transaction reliability" data-testid={`arv-transaction-${comp.evidenceId}`}>
                  <option value="UNKNOWN">Transaction · use the file</option><option value="CREDIBLE">Credible transaction</option><option value="UNRELIABLE">Unreliable transaction</option>
                </select>
                <input value={assessment.transactionReason} onChange={(event) => updateAssessment(comp.evidenceId, { transactionReason: event.target.value })} placeholder="Transaction reason / source" style={inputStyle} data-testid={`arv-transaction-reason-${comp.evidenceId}`} />
                <input value={assessment.obviousAnomaly ?? ""} onChange={(event) => updateAssessment(comp.evidenceId, { obviousAnomaly: event.target.value })} placeholder="Anomaly / outlier reason (optional)" style={inputStyle} />
              </div>
            );
            return (
              <article key={comp.evidenceId} data-testid={`arv-comp-${comp.evidenceId}`} data-disposition={disposition ?? ""} style={{ ...card, padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
                  <div><strong style={{ color: "#E2E8F0" }}>{comp.address.formatted || `Source row ${comp.rowNumber}`}</strong><div style={{ color: "#64748B", fontSize: "11px" }}>{comp.saleSource} · {comp.saleDate ?? "date unavailable"} · {money(comp.salePrice)} · {comp.squareFeet ?? "—"} sqft · {comp.distanceMiles == null ? "distance n/a" : `${comp.distanceMiles} mi`}{comp.subdivision ? ` · ${comp.subdivision}` : ""}</div></div>
                  <span data-testid={`arv-disposition-${comp.evidenceId}`} style={{ color, fontSize: "12px", fontWeight: 700 }}>{disposition ? DISPOSITION_LABEL[disposition] : "Not evaluated yet"}</span>
                </div>
                <div data-testid={`arv-reasons-${comp.evidenceId}`} style={{ color: "#94A3B8", fontSize: "11px", marginTop: "9px" }}><strong>Why:</strong> {e ? e.reasons.join(" ") : !fileConfirmed ? FILE_CONFIRM_FIRST : "Enter the subject facts above to evaluate."}</div>
                {e ? <div data-testid={`arv-next-${comp.evidenceId}`} style={{ color: "#E2E8F0", fontSize: "11px", marginTop: "5px" }}><strong>Next:</strong> {e.nextAction}</div> : null}
                <div data-testid={`arv-warnings-${comp.evidenceId}`} style={{ color: "#FBBF24", fontSize: "11px", marginTop: "5px" }}><strong>Warnings:</strong> {e && e.warnings.length ? e.warnings.join(" ") : "None"}</div>
                {/* Judgment is asked for only where the file cannot answer; elsewhere it stays available, collapsed. */}
                {disposition === "NEEDS_REVIEW" ? judgment : (
                  <details style={{ marginTop: "7px", color: "#64748B", fontSize: "11px" }} data-testid={`arv-change-judgment-${comp.evidenceId}`}><summary>Change judgment</summary>{judgment}</details>
                )}
                <details style={{ marginTop: "7px", color: "#64748B", fontSize: "11px" }}><summary>Imported source evidence</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "#94A3B8" }}>{JSON.stringify(comp.raw, null, 2)}</pre></details>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
