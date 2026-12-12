/**
 * Seller Workspace Part 2 correction (Captain GO 2026-11-28) -- evaluate a WHOLE PropStream comparable file without
 * per-comp retyping, and ask for investor judgment only where the file cannot answer.
 *
 * Pure. It wraps, and never changes, the existing B7-05 classifier (comp-classification.ts: its policy constants,
 * gates and dispositions) and the B7-06 valuation engine (arv-reconciliation.ts, via arv-workspace-model.ts). It adds:
 *
 * 1. FACTS THE FILE ESTABLISHES (each with its provenance; no new thresholds):
 *    - buyer market: a comp in the subject's own subdivision is the local market; a comp in a different city or state
 *      than the subject's address is a demonstrably different market (hard exclusion). Anything else -- same city,
 *      another or no subdivision -- is NOT established by the file: the investor decides (Needs Review).
 *    - transaction: a closed sale (MLS Sold / Public Record Sold) with a usable positive price, NO reported sale
 *      situation and NOT multi-parcel is credible from the file's own facts. An MLS source alone is never enough.
 *      A reported sale situation (REO, short sale, ...) or a multi-parcel sale needs the investor (Needs Review). An
 *      unusable price (zero, missing) stays the existing hard exclusion.
 *    An investor's explicit judgment on a comp always takes precedence over the file's answer.
 * 2. NEEDS REVIEW: a comp the existing engine rejects ONLY because a market or transaction judgment is not
 *    established. It says exactly what to confirm and what the comp would be if confirmed.
 * 3. AUTOMATIC EXPANSION ON THE SAME FILE: the existing Level 1 STANDARD criteria (6 months / +/-15%) first; with
 *    fewer than the target of 3 accepted, the existing Level 2 EXPANDED criteria (12 months / +/-20%) on the same
 *    file; only then a request for another export (the existing Level 2 PropStream instruction).
 * 4. BEST MATCHES FIRST, each with its disposition, reasons, warnings and next useful action.
 */
import {
  BOARD_7_COMP_POLICY, LEVEL_2_PROPSTREAM_INSTRUCTION, classifyComp, evaluateCompSearch,
  type ClassifiedComp, type CompAssessment, type CompSearchResult, type SearchLevel, type SubjectForCompClassification,
} from "./comp-classification";
import type { PropStreamComparable } from "./propstream-comp-csv";

export type EvaluationDisposition = "ACCEPTED" | "SUPPORTING" | "NEEDS_REVIEW" | "REJECTED";
export const DISPOSITION_LABEL: Record<EvaluationDisposition, string> = {
  ACCEPTED: "Accepted", SUPPORTING: "Supporting", NEEDS_REVIEW: "Needs Review", REJECTED: "Rejected",
};
export type SubjectLocation = { city: string; state: string; postalCode: string };

export type EvaluatedComp = {
  comp: PropStreamComparable;
  disposition: EvaluationDisposition;
  /** The existing engine's own result for this comp at the evaluated level. */
  engine: ClassifiedComp;
  reasons: readonly string[];
  warnings: readonly string[];
  /** What the investor must confirm (Needs Review only). */
  needs: readonly ("market" | "transaction")[];
  /** What the comp would be if the investor confirms (Needs Review only). */
  ifConfirmed: "ACCEPTED" | "SUPPORTING" | null;
  nextAction: string;
  /** Where each judgment came from: the file, the investor, or not established. */
  provenance: { market: "file" | "investor" | "not established"; transaction: "file" | "investor" | "not established" };
};

export type CompFileEvaluation = {
  level: SearchLevel;
  standard: CompSearchResult;
  expanded: CompSearchResult | null;
  /** The search at `level` -- exactly what the existing engine returned. */
  search: CompSearchResult;
  /** The assessments the engine was given (file facts, overridden by the investor's judgments). */
  assessments: readonly CompAssessment[];
  comps: readonly EvaluatedComp[];
  acceptedCount: number;
  needsReviewCount: number;
  /** Accepted sales still needed to reach the target (0 when met). */
  needed: number;
  message: string;
  nextInstruction: string | null;
  /**
   * Captain 2026-11-29: the subject's subdivision is blank and choosing one the file reports would let more sales
   * qualify -- confirm that first (before asking for another export). Each choice: how many sales would be Accepted.
   */
  subdivisionFirst: boolean;
  subdivisionChoices: readonly { subdivision: string; accepted: number }[];
};

const norm = (v: string | undefined | null) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The judgments the file itself establishes for one comp (UNKNOWN where it cannot). */
export function fileAssessment(subject: SubjectForCompClassification, location: SubjectLocation, comp: PropStreamComparable): CompAssessment {
  let marketRelationship: CompAssessment["marketRelationship"] = "UNKNOWN";
  let marketReason: string;
  const cityKnown = norm(location.city) !== "" && norm(comp.address.city) !== "";
  const stateKnown = norm(location.state) !== "" && norm(comp.address.state) !== "";
  if ((stateKnown && norm(location.state) !== norm(comp.address.state)) || (cityKnown && norm(location.city) !== norm(comp.address.city))) {
    marketRelationship = "OUTSIDE_COMPETITIVE_AREA";
    marketReason = `different market: the comp is in ${comp.address.city || "?"}, ${comp.address.state || "?"}; the subject is in ${location.city || "?"}, ${location.state || "?"}`;
  } else if (norm(subject.subdivision) !== "" && norm(subject.subdivision) === norm(comp.subdivision)) {
    marketRelationship = "LOCAL_COMPETITIVE_MARKET";
    marketReason = `Same subdivision as the subject (${comp.subdivision.trim()}), from the file`;
  } else {
    const where = [comp.subdivision.trim() ? `subdivision ${comp.subdivision.trim()}` : "no subdivision reported", comp.distanceMiles != null ? `${comp.distanceMiles} mi away` : "distance not reported"].join(", ");
    marketReason = `the file does not show whether this sale competes for the subject's buyers (${where})`;
  }
  let transactionReliability: CompAssessment["transactionReliability"] = "UNKNOWN";
  let transactionReason: string;
  const closed = comp.saleSource === "MLS" || comp.saleSource === "PUBLIC_RECORD";
  if (comp.salePriceState !== "VALID") {
    transactionReliability = "UNRELIABLE";
    transactionReason = "the reported price is not usable";
  } else if (comp.saleSituation.trim()) {
    transactionReason = `the file reports a sale situation ("${comp.saleSituation.trim()}"), so the price may not be a market sale`;
  } else if (comp.multiParcel === true) {
    transactionReason = "the file reports a multi-parcel sale, so the price may cover more than this property";
  } else if (closed) {
    transactionReliability = "CREDIBLE";
    transactionReason = "Closed sale with a usable price, no reported sale situation and a single parcel, from the file";
  } else {
    transactionReason = "the file does not show a closed sale";
  }
  return { evidenceId: comp.evidenceId, marketRelationship, marketReason, transactionReliability, transactionReason };
}

/** The investor's explicit judgment, where given, over the file's answer. */
export function effectiveAssessment(file: CompAssessment, investor: CompAssessment | undefined): { assessment: CompAssessment; provenance: EvaluatedComp["provenance"] } {
  const inv = investor && investor.evidenceId === file.evidenceId ? investor : undefined;
  const useMarket = !!inv && inv.marketRelationship !== "UNKNOWN";
  const useTx = !!inv && inv.transactionReliability !== "UNKNOWN";
  return {
    assessment: {
      evidenceId: file.evidenceId,
      marketRelationship: useMarket ? inv!.marketRelationship : file.marketRelationship,
      marketReason: useMarket ? inv!.marketReason : file.marketReason,
      transactionReliability: useTx ? inv!.transactionReliability : file.transactionReliability,
      transactionReason: useTx ? inv!.transactionReason : file.transactionReason,
      ...(inv?.obviousAnomaly?.trim() ? { obviousAnomaly: inv.obviousAnomaly } : {}),
      ...(inv?.physicalDifferenceWarnings ? { physicalDifferenceWarnings: inv.physicalDifferenceWarnings } : {}),
    },
    provenance: {
      market: useMarket ? "investor" : file.marketRelationship === "UNKNOWN" ? "not established" : "file",
      transaction: useTx ? "investor" : file.transactionReliability === "UNKNOWN" ? "not established" : "file",
    },
  };
}

const RANK: Record<EvaluationDisposition, number> = { ACCEPTED: 0, SUPPORTING: 1, NEEDS_REVIEW: 2, REJECTED: 3 };

function evaluateAt(subject: SubjectForCompClassification, candidates: readonly PropStreamComparable[], effective: Map<string, { assessment: CompAssessment; provenance: EvaluatedComp["provenance"] }>, level: SearchLevel) {
  const search = evaluateCompSearch({ subject, candidates, assessments: [...effective.values()].map((e) => e.assessment), level });
  const byId = new Map(search.classifications.map((c) => [c.evidenceId, c]));
  const comps: EvaluatedComp[] = candidates.map((comp) => {
    const engine = byId.get(comp.evidenceId)!;
    const { assessment, provenance } = effective.get(comp.evidenceId)!;
    const needs: ("market" | "transaction")[] = [];
    if (assessment.marketRelationship === "UNKNOWN") needs.push("market");
    if (assessment.transactionReliability === "UNKNOWN") needs.push("transaction");
    if (engine.disposition === "REJECTED" && needs.length > 0) {
      // Would the existing engine keep it if the investor confirmed what is missing? Then it is a judgment, not a rejection.
      const confirmed: CompAssessment = {
        ...assessment,
        ...(needs.includes("market") ? { marketRelationship: "LOCAL_COMPETITIVE_MARKET" as const, marketReason: "confirmed" } : {}),
        ...(needs.includes("transaction") ? { transactionReliability: "CREDIBLE" as const, transactionReason: "confirmed" } : {}),
      };
      const hypo = classifyComp(subject, comp, confirmed, level);
      if (hypo.disposition !== "REJECTED") {
        const what = needs.map((n) => (n === "market" ? `that it competes for the subject's buyers (${assessment.marketReason})` : `that the price was a market sale (${assessment.transactionReason})`));
        return {
          comp, disposition: "NEEDS_REVIEW", engine, needs, ifConfirmed: hypo.disposition as "ACCEPTED" | "SUPPORTING", provenance,
          reasons: [`Your judgment is needed: ${what.join("; and ")}.`],
          warnings: hypo.warnings,
          nextAction: `Confirm or reject below. If confirmed it would be ${hypo.disposition === "ACCEPTED" ? "Accepted and count toward the ARV" : "Supporting (context only)"}.`,
        };
      }
      return {
        comp, disposition: "REJECTED", engine, needs: [], ifConfirmed: null, provenance,
        reasons: hypo.reasons, warnings: engine.warnings, nextAction: "Excluded from the ARV. Nothing to do.",
      };
    }
    const disposition = engine.disposition as EvaluationDisposition;
    return {
      comp, disposition, engine, needs: [], ifConfirmed: null, provenance,
      reasons: engine.reasons, warnings: engine.warnings,
      nextAction: disposition === "ACCEPTED" ? "Counts toward the ARV."
        : disposition === "SUPPORTING" ? "Context only: not counted in the ARV."
          : "Excluded from the ARV. Nothing to do.",
    };
  });
  return { search, comps };
}

function closeness(subject: SubjectForCompClassification, c: PropStreamComparable): [number, number, number] {
  const dist = c.distanceMiles ?? Number.POSITIVE_INFINITY;
  const size = c.squareFeet != null && subject.squareFeet > 0 ? Math.abs(c.squareFeet - subject.squareFeet) / subject.squareFeet : Number.POSITIVE_INFINITY;
  const age = c.saleDate ? -new Date(`${c.saleDate}T00:00:00Z`).getTime() : Number.POSITIVE_INFINITY;
  return [dist, size, age];
}

export function evaluateCompFile(input: {
  subject: SubjectForCompClassification;
  location: SubjectLocation;
  candidates: readonly PropStreamComparable[];
  investor: Readonly<Record<string, CompAssessment>>;
}): CompFileEvaluation {
  const effective = new Map(input.candidates.map((c) => [c.evidenceId, effectiveAssessment(fileAssessment(input.subject, input.location, c), input.investor[c.evidenceId])]));
  const target = BOARD_7_COMP_POLICY.targetAcceptedCompCount;
  const std = evaluateAt(input.subject, input.candidates, effective, "STANDARD");
  const exp = std.search.acceptedCount >= target ? null : evaluateAt(input.subject, input.candidates, effective, "EXPANDED");
  const chosen = exp ?? std;
  const level: SearchLevel = exp ? "EXPANDED" : "STANDARD";
  const comps = [...chosen.comps].sort((a, b) => {
    const r = RANK[a.disposition] - RANK[b.disposition];
    if (r !== 0) return r;
    const ca = closeness(input.subject, a.comp), cb = closeness(input.subject, b.comp);
    for (let i = 0; i < 3; i++) if (ca[i] !== cb[i]) return ca[i] < cb[i] ? -1 : 1;
    return a.comp.rowNumber - b.comp.rowNumber;
  });
  const acceptedCount = chosen.search.acceptedCount;
  const needsReviewCount = comps.filter((c) => c.disposition === "NEEDS_REVIEW").length;
  const needed = Math.max(0, target - acceptedCount);
  const l1 = `Level 1 (6 months, +/-15% size) accepted ${std.search.acceptedCount}`;
  const message = needed === 0
    ? (exp ? `${l1}; the same file under Level 2 (12 months, +/-20% size) accepted ${acceptedCount}. The target of ${target} is met.` : `${l1}. The target of ${target} is met.`)
    : `${acceptedCount} usable sale${acceptedCount === 1 ? "" : "s"} after Level 1 and Level 2 on this file: you need ${needed} more.${needsReviewCount ? ` ${needsReviewCount} sale${needsReviewCount === 1 ? "" : "s"} below need${needsReviewCount === 1 ? "s" : ""} your judgment and may count once confirmed.` : ""}`;
  /* The subject's subdivision is the missing fact when it is blank and a subdivision the file reports (in the
     subject's own city) would let more sales qualify. Each choice runs the SAME evaluation with that subdivision. */
  let subdivisionChoices: { subdivision: string; accepted: number }[] = [];
  if (norm(input.subject.subdivision) === "") {
    const local = input.candidates.filter((c) => fileAssessment(input.subject, input.location, c).marketRelationship !== "OUTSIDE_COMPETITIVE_AREA");
    const names = [...new Set(local.map((c) => c.subdivision.trim()).filter(Boolean))];
    subdivisionChoices = names
      .map((subdivision) => ({ subdivision, accepted: evaluateCompFile({ ...input, subject: { ...input.subject, subdivision } }).acceptedCount }))
      .filter((c) => c.accepted > acceptedCount)
      .sort((a, b) => b.accepted - a.accepted || a.subdivision.localeCompare(b.subdivision));
  }
  const subdivisionFirst = subdivisionChoices.length > 0;
  const best = subdivisionChoices[0];
  return {
    level, standard: std.search, expanded: exp?.search ?? null, search: chosen.search,
    assessments: [...effective.values()].map((e) => e.assessment),
    comps, acceptedCount, needsReviewCount, needed,
    message: subdivisionFirst
      ? `Confirm the subject's subdivision first: it is blank, so the file cannot show which sales share the subject's market. If the subject is in ${best.subdivision}, ${best.accepted} sale${best.accepted === 1 ? "" : "s"} in this file qualify.`
      : message,
    nextInstruction: needed > 0 && !(subdivisionFirst && best.accepted >= target) ? LEVEL_2_PROPSTREAM_INSTRUCTION : null,
    subdivisionFirst, subdivisionChoices,
  };
}
