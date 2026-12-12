/**
 * B15-04 (Captain GO 2026-11-19) -- the Seller Call conversation draft as ONE string for the per-deal draft store
 * (lib/contact-drafts, scope "conversation"), and the strict reader that turns a stored string back into a draft.
 *
 * Pure, no I/O. A stored value is only ever used whole: anything unexpected -- malformed JSON, an extra or missing key,
 * an unknown question, an unknown field of a known question, a non-string value, an unknown mark or opening, a
 * question index out of range -- refuses the whole record (null), never a partial apply. An untouched conversation
 * (the empty draft, also after text was typed and erased) serializes to "", which the store treats as "nothing kept".
 */
import { EMPTY_CONVERSATION, FIELDS_BY_BUCKET, OPENINGS, QUESTIONS, type AnswerKey, type ConversationDraft, type Mark, type QuestionDraft } from "./seller-conversation";

const MARKS: readonly Mark[] = ["skipped", "seller_doesnt_know"];
/* Seller Workspace Plan v3 Part 1: answers are keyed by their bucket (a step id, or "occupancy" / "timing", which Version 3
   asks inside the first topic). The accepted keys are exactly the buckets and fields QUESTIONS defines. */
const FIELDS_BY_QUESTION: ReadonlyMap<string, ReadonlySet<string>> = FIELDS_BY_BUCKET;
const BUCKETS: readonly AnswerKey[] = [...FIELDS_BY_BUCKET.keys()] as AnswerKey[];
const OPENING_IDS: ReadonlySet<string> = new Set(OPENINGS.map((o) => o.id));

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const sameKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o);

/** The draft without answers that hold nothing (every field "" and no mark), in question order. */
function compact(d: ConversationDraft): ConversationDraft {
  const answers: Partial<Record<AnswerKey, QuestionDraft>> = {};
  for (const b of BUCKETS) {
    const a = d.answers[b];
    if (!a) continue;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(a.fields)) if (v !== "") fields[k] = v;
    if (Object.keys(fields).length > 0 || a.mark !== null) answers[b] = { fields, mark: a.mark };
  }
  return { opening: d.opening, current: d.current, answers, notes: d.notes };
}

/** The stored form of a conversation draft; "" for an untouched one (nothing to keep). */
export function serializeConversationDraft(d: ConversationDraft): string {
  const c = compact(d);
  const untouched = c.opening === EMPTY_CONVERSATION.opening && c.current === EMPTY_CONVERSATION.current
    && Object.keys(c.answers).length === 0 && c.notes === EMPTY_CONVERSATION.notes;
  return untouched ? "" : JSON.stringify(c);
}

/** A stored value back as a draft, or null when it is not exactly a valid draft (refused whole). */
export function parseConversationDraft(raw: string): ConversationDraft | null {
  if (typeof raw !== "string" || raw === "") return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!isPlainObject(v) || !sameKeys(v, ["opening", "current", "answers", "notes"])) return null;
  if (typeof v.opening !== "string" || !OPENING_IDS.has(v.opening)) return null;
  if (typeof v.current !== "number" || !Number.isInteger(v.current) || v.current < 0 || v.current >= QUESTIONS.length) return null;
  if (typeof v.notes !== "string" || !isPlainObject(v.answers)) return null;
  const answers: Partial<Record<AnswerKey, QuestionDraft>> = {};
  for (const [qid, a] of Object.entries(v.answers)) {
    const allowed = FIELDS_BY_QUESTION.get(qid);
    if (!allowed || !isPlainObject(a) || !sameKeys(a, ["fields", "mark"]) || !isPlainObject(a.fields)) return null;
    if (a.mark !== null && !(typeof a.mark === "string" && (MARKS as readonly string[]).includes(a.mark))) return null;
    const fields: Record<string, string> = {};
    for (const [fid, fv] of Object.entries(a.fields)) {
      if (!allowed.has(fid) || typeof fv !== "string") return null;
      fields[fid] = fv;
    }
    answers[qid as AnswerKey] = { fields, mark: a.mark as Mark | null };
  }
  return { opening: v.opening as ConversationDraft["opening"], current: v.current, answers, notes: v.notes };
}
