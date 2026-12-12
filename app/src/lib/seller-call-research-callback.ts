/**
 * B15-30 / INV-140 (with INV-105, INV-103, INV-101; reuses B8-10 / INV-53) -- finish-and-resume seller call,
 * first local increment (Captain GO 2026-12-01).
 *
 * Pure. No I/O, no React, no GHL identifiers. NO NEW RECORD (Captain 2026-12-01): the research list and the seller's
 * callback answer are written as a fixed block inside the EXISTING conversation note's "Summary & agreed next step"
 * answer (lib/seller-conversation-note.ts, saved by the existing Save at Summary). The agreed time goes through the
 * EXISTING Follow-Up outcome (lib/seller-call-outcome.ts + scheduleCallbackGated). This module only:
 *   - suggests what is still open (from statuses and facts the page already has; nothing re-derived);
 *   - composes / parses the Summary block (operator recap above it is kept verbatim);
 *   - builds the resume brief from records already read (latest saved conversation, latest outcome, on-record facts);
 *   - finds which deal of a contact a scheduled callback belongs to (exact match on the deal's own outcome note).
 */
import type { AnswerStatus, ConversationDraft, OnRecord, QuestionId } from "./seller-conversation";
import { ASIS_CHOICES, QUESTIONS, SAVED_CALL_SOURCE, noteFor } from "./seller-conversation";
/** Captain 2026-12-02: exactly four minute choices. */
export const CALLBACK_MINUTES = ["00", "15", "30", "45"] as const;
/**
 * Captain 2026-12-02 (correction): the hour the seller AGREED to, any hour of the day, Central. B15-20's 9 AM-7 PM
 * window (lib/callback-default.ts CALLBACK_WINDOW) applies only to SUGGESTED times, never to an agreed one.
 */
export const CALLBACK_HOURS: readonly { value: string; label: string }[] = Array.from(
  { length: 24 },
  (_, h) => ({ value: String(h), label: `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}` }),
);
/**
 * Captain build GO 2026-12-02: ONE readable Central time field -- every hour, quarter-hour minutes only. Value "HH:MM"
 * (24-hour), label "8:15 AM". A select, so typing "8:15" jumps to it.
 */
export const CALLBACK_TIMES: readonly { value: string; label: string }[] = CALLBACK_HOURS.flatMap((h) =>
  CALLBACK_MINUTES.map((m) => ({ value: `${h.value.padStart(2, "0")}:${m}`, label: `${h.label.split(" ")[0]}:${m} ${h.label.split(" ")[1]}` })));
/** The Central "HH:MM" of an instant, when it is on a quarter hour (else ""). */
export function callbackTimeCT(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: CALLBACK_TIME_ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  const v = `${p.hour}:${p.minute}`;
  return CALLBACK_TIMES.some((t) => t.value === v) ? v : "";
}
/** The callback reason as the Follow-Up note's one-line Reason: trimmed, line breaks folded, at most 200 characters. */
export function oneLineReason(v: string): string {
  return v.replace(/\s+/g, " ").trim().slice(0, 200);
}

export const RESEARCH_HEADING = "Still to research:";
export const CALLBACK_AGREED_PREFIX = "Callback agreed: ";
export const CALLBACK_DECLINED_LINE = "Callback: the seller declined. Nothing scheduled.";
export const CALLBACK_TIME_ZONE = "America/Chicago";

/** "Fri, Dec 4, 10:00 AM CT". Always Central (Brad's market), whatever the browser's zone. */
export function formatCallbackCT(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const s = new Intl.DateTimeFormat("en-US", { timeZone: CALLBACK_TIME_ZONE, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
  return `${s} CT`;
}

/** Offset of Central time from UTC at instant `t` (ms). */
function centralOffsetMs(t: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: CALLBACK_TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - t;
}
/** A `datetime-local` value ("2026-12-04T10:00") read as CENTRAL time, whatever the browser's zone; null if malformed. */
export function centralLocalToIso(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = wall;
  for (let i = 0; i < 2; i++) t = wall - centralOffsetMs(t);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/* ---------------- suggestions ---------------- */

export type ResearchFacts = {
  /** QUESTIONS order. */
  statuses: readonly AnswerStatus[];
  /** The seller's own words on condition, if any ("" when blank). */
  conditionWords: string;
  /** An approved ARV is on record for this deal. */
  arvApproved: boolean;
  /** The repairs figure is operator-approved for this deal. */
  repairsApproved: boolean;
  /** The property identity is confirmed for this deal. */
  addressConfirmed: boolean;
};

const ASK_NEXT_SKIP: ReadonlySet<QuestionId> = new Set<QuestionId>(["opening", "summary", "condition", "address"]);

/** What is still open, in a fixed order. Each line is plain operator text; the operator can untick or add lines. */
export function suggestResearch(f: ResearchFacts): string[] {
  const out: string[] = [];
  const at = (id: QuestionId) => f.statuses[QUESTIONS.findIndex((q) => q.id === id)];
  const cond = at("condition");
  const words = f.conditionWords.trim();
  if (cond === "seller_doesnt_know") out.push(`Condition: the seller doesn't know${words ? ` ("${words}")` : ""}. Verify before estimating repairs.`);
  else if (cond === "unanswered" || cond === "skipped") out.push("Condition: not discussed yet.");
  if (!f.arvApproved) out.push("Comparable sales: not enough qualifying sales for an approved ARV yet.");
  if (!f.repairsApproved) out.push("Repairs: no approved repair estimate yet.");
  if (!f.addressConfirmed) out.push("Property verification: the address is not confirmed for this deal.");
  QUESTIONS.forEach((q, i) => {
    if (ASK_NEXT_SKIP.has(q.id)) return;
    const s = f.statuses[i];
    if (s === "unanswered" || s === "skipped" || s === "seller_doesnt_know") out.push(`Ask next call: ${q.title}.`);
  });
  return out;
}

/* ---------------- the Summary block ---------------- */

export type CallbackAnswer = { kind: "agreed"; at: string } | { kind: "declined" };
export type ParsedSummary = { recap: string; research: string[]; callback: { kind: "agreed"; text: string } | { kind: "declined" } | null };

/** Splits a Summary answer into the operator's recap and this module's block. Text the operator typed is never lost. */
export function parseSummaryBlock(text: string): ParsedSummary {
  const lines = (text ?? "").split("\n");
  const research: string[] = [];
  let callback: ParsedSummary["callback"] = null;
  let blockStart = lines.length;
  const h = lines.findIndex((l) => l.trim() === RESEARCH_HEADING);
  if (h >= 0) {
    blockStart = h;
    for (let i = h + 1; i < lines.length && lines[i].startsWith("- "); i++) research.push(lines[i].slice(2).trim());
  }
  lines.forEach((l, i) => {
    const t = l.trim();
    if (t.startsWith(CALLBACK_AGREED_PREFIX)) { callback = { kind: "agreed", text: t.slice(CALLBACK_AGREED_PREFIX.length) }; blockStart = Math.min(blockStart, i); }
    else if (t === CALLBACK_DECLINED_LINE) { callback = { kind: "declined" }; blockStart = Math.min(blockStart, i); }
  });
  return { recap: lines.slice(0, blockStart).join("\n").trim(), research: research.filter((r) => r !== ""), callback };
}

/** The Summary answer with this call's block (replacing any earlier block; the recap above it is kept). */
export function composeSummaryBlock(existing: string, research: readonly string[], callback: CallbackAnswer): string {
  const recap = parseSummaryBlock(existing).recap;
  const items = research.map((r) => r.trim()).filter((r) => r !== "");
  const parts: string[] = [];
  if (recap) parts.push(recap);
  if (items.length) parts.push([RESEARCH_HEADING, ...items.map((r) => `- ${r}`)].join("\n"));
  parts.push(callback.kind === "agreed" ? `${CALLBACK_AGREED_PREFIX}${formatCallbackCT(callback.at)}` : CALLBACK_DECLINED_LINE);
  return parts.join("\n\n");
}

/** YYYY-MM-DD of the callback in Central time, for the Summary "Follow-up date" answer. */
export function callbackDateCT(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: CALLBACK_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return p;
}

/* ---------------- resume ---------------- */

/** The saved conversation (lib/seller-conversation-note.ts ParsedSellerConversation), structurally. */
export type SavedCall = { at: string; callId: string; questions: readonly { id: string; dontKnow: boolean; answers: Readonly<Record<string, string>> }[]; opening?: string; general?: string;
  /** INV-147: every saved call's General notes, exactly as saved, newest first. */
  generalNotes?: readonly { at: string; text: string }[] };

/**
 * Captain 2026-12-02 (a repeated Finish sends nothing extra): true when the note this draft would write ADDS NOTHING to
 * what this deal's saved call notes already hold -- every non-blank answer, every "seller doesn't know" mark and any
 * General notes are already saved as they are, and the Summary's recap, research list and callback answer match the
 * saved Summary. A blank field adds nothing (it is not an answer). Compared with the record read back, never assumed.
 */
export function addsNothingToSavedCall(d: ConversationDraft, saved: SavedCall): boolean {
  for (const r of noteFor(d)) {
    if (r.kind === "general") { if (r.value.trim() !== "" && r.value !== (saved.general ?? "")) return false; continue; }
    const q = saved.questions.find((x) => x.id === r.id);
    if (r.id === "summary") {
      const mine = parseSummaryBlock(r.answers.find((a) => a.fieldId === "next")?.value ?? "");
      const theirs = parseSummaryBlock(q?.answers.next ?? "");
      if (mine.recap !== "" && mine.recap !== theirs.recap) return false;
      if (mine.research.join("\n") !== theirs.research.join("\n")) return false;
      if (JSON.stringify(mine.callback) !== JSON.stringify(theirs.callback)) return false;
      const fu = r.answers.find((a) => a.fieldId === "followup")?.value ?? "";
      if (fu !== "" && fu !== (q?.answers.followup ?? "")) return false;
      continue;
    }
    if (r.dontKnow && !(q && q.dontKnow)) return false;
    for (const a of r.answers) if (a.value.trim() !== "" && a.value !== (q?.answers[a.fieldId] ?? "")) return false;
  }
  return true;
}

const isAsIsChoice = (v: string) => (ASIS_CHOICES as readonly string[]).includes(v);

/**
 * Captain walkthrough 2026-12-02 (a later call must never blank out an earlier one): this deal's saved call notes as ONE
 * view, oldest to newest -- each field keeps its latest NON-BLANK answer; a question's "seller doesn't know" follows the
 * latest call that said anything about it; General notes and the opening follow the latest call. Read-only.
 */
export function mergeSavedCalls<T extends SavedCall>(calls: Iterable<T>): SavedCall | null {
  const list = [...calls].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (list.length === 0) return null;
  const qs = new Map<string, { id: string; dontKnow: boolean; answers: Record<string, string> }>();
  let general = "";
  const generalNotes: { at: string; text: string }[] = [];
  for (const c of list) {
    for (const q of c.questions) {
      const cur = qs.get(q.id) ?? { id: q.id, dontKnow: false, answers: {} };
      const said = Object.values(q.answers).some((v) => v.trim() !== "");
      /* INV-147: a listed as-is choice never hides what the seller said in their own words on an earlier call. */
      const asIs = cur.answers.priorities?.trim() ?? "";
      if (q.id === "asis" && asIs !== "" && !isAsIsChoice(asIs) && isAsIsChoice(q.answers.priorities?.trim() ?? "")) cur.answers.earlier = asIs;
      for (const [k, v] of Object.entries(q.answers)) if (v.trim() !== "" || !(k in cur.answers)) cur.answers[k] = v.trim() !== "" ? v : (cur.answers[k] ?? v);
      if (q.dontKnow) cur.dontKnow = true; else if (said) cur.dontKnow = false;
      qs.set(q.id, cur);
    }
    if ((c.general ?? "").trim() !== "") general = c.general ?? "";
    if ((c.general ?? "").trim() !== "" && generalNotes[0]?.text !== c.general) generalNotes.unshift({ at: c.at, text: c.general ?? "" });
  }
  const last = list[list.length - 1];
  return { at: last.at, callId: last.callId, opening: last.opening, general, generalNotes, questions: [...qs.values()] };
}
export type SavedOutcome = { kind: "accept" | "follow_up" | "pass"; at: string; followUpAt: string | null; reason?: string | null } | null;

/** Saved note bucket -> the question that asks it today. */
export const SAVED_BUCKET_QUESTION: Readonly<Record<string, QuestionId>> = {
  opening: "opening", ownership: "opening", address: "address", occupancy: "goal", timing: "goal",
  reason: "reason", price: "price", asis: "asis", condition: "condition", summary: "summary",
};

/** The latest saved conversation of this deal (by embedded timestamp), or null. */
export function latestSavedCall<T extends SavedCall>(calls: Iterable<T>): T | null {
  let best: T | null = null;
  for (const c of calls) if (!best || Date.parse(c.at) > Date.parse(best.at)) best = c;
  return best;
}

export type ResumeBrief = {
  savedAt: string | null;
  said: { question: QuestionId; title: string; text: string; dontKnow: boolean }[];
  confirmed: { title: string; label: string; value: string; source: string }[];
  researchNoted: string[];
  stillOpen: string[];
  callback: { kind: "agreed"; at: string; text: string; reason: string | null } | { kind: "declined" } | { kind: "cleared" } | { kind: "cancelled"; text: string } | null;
  next: { question: QuestionId; title: string; why: string } | null;
};

const SAID_LABEL: Readonly<Record<string, string>> = { owners: "Speaking with", response: "Said", occupancy: "Occupancy", lease: "Occupancy notes", timing: "Timing", reason: "Reason", amount: "Seller price", basis: "Price notes", priorities: "As-is", earlier: "Earlier as-is answer", overall: "Condition", street: "Street", unit: "Unit", city: "City", state: "State", zip: "ZIP" };
const titleOf = (id: QuestionId) => QUESTIONS.find((q) => q.id === id)?.title ?? id;

/**
 * Everything on screen at resume comes from a record already read for THIS deal: the latest saved conversation, the
 * latest outcome note and the on-record facts. `confirmed` lists only GHL record items (sources other than this call's
 * saved notes); `stillOpen` is what is open NOW (the caller's live suggestions), `researchNoted` what was written on the call.
 */
export function buildResumeBrief(args: {
  saved: SavedCall | null;
  outcome: SavedOutcome;
  onRecord: OnRecord;
  statuses: readonly AnswerStatus[];
  stillOpen: readonly string[];
  /** Captain walkthrough 2026-12-01: while the property is not confirmed for this deal, Property verification is the
      next conversational step (the same requirement the deal's guided Next names). Absent: not considered. */
  addressConfirmed?: boolean;
  /** The contact's callback field is known to be EMPTY (cleared on the Dashboard): the deal's Follow-Up is not active. */
  contactCallbackCleared?: boolean;
  /** This property's callback was cancelled on its own (lib/callback-cancel-note.ts). */
  callbackCancelled?: boolean;
}): ResumeBrief | null {
  const { saved, outcome } = args;
  if (!saved && !(outcome && outcome.kind === "follow_up")) return null;
  const said: ResumeBrief["said"] = [];
  let summary: ParsedSummary = { recap: "", research: [], callback: null };
  for (const q of saved?.questions ?? []) {
    const question = SAVED_BUCKET_QUESTION[q.id];
    if (!question) continue;
    if (q.id === "summary") { summary = parseSummaryBlock(q.answers.next ?? ""); if (summary.recap) said.push({ question, title: titleOf(question), text: summary.recap, dontKnow: false }); continue; }
    const parts = Object.entries(q.answers).filter(([, v]) => v.trim() !== "").map(([k, v]) => `${SAID_LABEL[k] ?? k}: ${v.trim()}`);
    if (q.dontKnow) said.push({ question, title: titleOf(question), text: ["Seller doesn't know", ...parts].join(" · "), dontKnow: true });
    else if (parts.length) said.push({ question, title: titleOf(question), text: parts.join(" · "), dontKnow: false });
  }
  /* INV-147: General notes are shown again EXACTLY as saved. They hold the operator's own words and the labelled answers that
     have no field of their own (what the seller needs to net, as-is notes) as one text, so they are never split or read by label:
     ordinary prose can look like a label (Cloud Bones REVISE on 6f317fd). Shown only: no price, net or answer comes from them. */
  const general = saved?.generalNotes ?? (saved?.general?.trim() ? [{ at: saved.at, text: saved.general }] : []);
  for (const g of general) {
    const on = new Date(g.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: CALLBACK_TIME_ZONE });
    said.push({ question: "summary", title: general.length > 1 ? `General notes, ${on}` : "General notes", text: g.text, dontKnow: false });
  }
  const confirmed: ResumeBrief["confirmed"] = [];
  for (const q of QUESTIONS) for (const item of args.onRecord[q.id] ?? []) {
    if (item.source.startsWith(SAVED_CALL_SOURCE)) continue;
    confirmed.push({ title: q.title, label: item.label, value: item.value, source: item.source });
  }
  const followUp = outcome && outcome.kind === "follow_up" && outcome.followUpAt && (!saved || Date.parse(outcome.at) >= Date.parse(saved.at)) ? outcome : null;
  const callback: ResumeBrief["callback"] = followUp && args.callbackCancelled ? { kind: "cancelled", text: formatCallbackCT(followUp.followUpAt!) }
    : followUp && args.contactCallbackCleared ? { kind: "cleared" }
    : followUp ? { kind: "agreed", at: followUp.followUpAt!, text: formatCallbackCT(followUp.followUpAt!), reason: followUp.reason ?? null }
    : summary.callback && summary.callback.kind === "declined" ? { kind: "declined" } : null;
  let next: ResumeBrief["next"] = null;
  /* A bucket the seller did not know on the saved call is still open: it counts as "seller doesn't know" here even when
     this visit's draft has no mark (the draft may be fresh). */
  const savedDontKnow = new Set((saved?.questions ?? []).filter((q) => q.dontKnow).map((q) => SAVED_BUCKET_QUESTION[q.id]));
  const effective = args.statuses.map((s, k) => (s === "unanswered" && savedDontKnow.has(QUESTIONS[k].id) ? "seller_doesnt_know" : s));
  const order: AnswerStatus[] = ["seller_doesnt_know", "unanswered", "skipped"];
  if (args.addressConfirmed === false) next = { question: "address", title: titleOf("address"), why: "The property is not confirmed for this deal yet." };
  for (const want of next ? [] : order) {
    const i = QUESTIONS.findIndex((q, k) => q.id !== "opening" && q.id !== "summary" && effective[k] === want);
    if (i >= 0) {
      const q = QUESTIONS[i];
      next = { question: q.id, title: q.title, why: want === "seller_doesnt_know" ? "The seller didn't know last time." : want === "skipped" ? "Skipped last time." : "Not asked yet." };
      break;
    }
  }
  return { savedAt: saved?.at ?? null, said, confirmed, researchNoted: summary.research, stillOpen: [...args.stillOpen], callback, next };
}

/**
 * Which of a contact's deals the contact's scheduled callback belongs to: the deal whose LATEST outcome is a Follow-Up
 * at exactly that instant. Exactly one match, or null (never a guess: a picker stays).
 */
export function dealForCallback(latestByDeal: ReadonlyMap<string, SavedOutcome>, callbackIso: string | null): string | null {
  if (!callbackIso) return null;
  const t = Date.parse(callbackIso);
  if (!Number.isFinite(t)) return null;
  const hits = [...latestByDeal.entries()].filter(([, o]) => o && o.kind === "follow_up" && o.followUpAt !== null && Date.parse(o.followUpAt) === t).map(([id]) => id);
  return hits.length === 1 ? hits[0] : null;
}
