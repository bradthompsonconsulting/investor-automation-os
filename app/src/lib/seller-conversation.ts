/**
 * B15-03 / INV-103 -- Revision 6 guided seller conversation, slices 1-2
 * (Captain GO 2026-11-02; plan Boards\B15-03\REV6_FINAL_INTEGRATION_PLAN_JEFF_20261102).
 *
 * Seller Workspace Plan v3, Part 1 (Captain GO 2026-11-24, Docs/SELLER_WORKSPACE_PLAN_v3_20261124.md): the
 * question ORDER and wording follow the approved Version 3 design (IAOS-Seller-Workspace-Chrome.html, sha256
 * 39720696...): an opening and the V3 seller topics, with the Captain's D4 rulings applied -- Reason for selling,
 * As-is sale fit and the Summary read-back are KEPT; size, bedrooms and bathrooms are grouped under Property
 * verification; Price expectations is its own activity after the last seller question.
 *
 * Pure: data and lookups only. No React, no I/O, no GHL identifiers, no writes.
 *
 * WORDING IS DATA. Every spoken line, transition and follow-up lives in
 * OPENINGS / QUESTIONS below and nowhere else. The navigator, the answer
 * controls, the drafts and the on-record projection read only the stable
 * ids, `fields` and `onRecord` keys -- never the wording -- so a copy change
 * is an edit to `say` / `then` / `followUps` alone.
 *
 * ANSWERS LIVE IN STABLE BUCKETS. A question is a STEP; each of its fields stores its value in an answer bucket
 * (`field.store`, default the question's own id). Version 3 asks occupancy and timing inside the first topic, so
 * those two fields keep their existing buckets ("occupancy", "timing"): the save plan, the kept browser drafts and
 * the structured call note read exactly the buckets they read before.
 *
 * THE CALL NOTE IS UNCHANGED. `noteFor` projects the buckets onto the FROZEN v1 note schema
 * (seller-conversation-note.ts), in its own order, whatever order the questions are asked in. Fields marked
 * `local` (no verified IAOS mapping: the ideal outcome, who else must agree, sale complications, living area,
 * bedrooms, bathrooms, price flexibility) are NOT in that schema: they stay drafts in this browser only and are
 * never sent anywhere. No new carrier, field or state is introduced.
 *
 * SOURCE IS SHOWN, NOT SILENTLY PROMOTED. Each line carries `source`.
 *
 * NEVER BLOCKING. Nothing here makes an answer a precondition for anything.
 * A question nobody answered is "unanswered": never zero, false, None or
 * an assumed value.
 */
import { SELLER_CONVERSATION_V1_SCHEMA } from "./seller-conversation-note";

export type ScriptSource = "rev6-settled" | "rev6-candidate" | "captain-2026-11-03" | "v3-2026-11-24" | "captain-2026-11-25" | "captain-2026-12-04";
export const SOURCE_LABEL: Record<ScriptSource, string> = {
  "rev6-settled": "Rev 6 wording (settled 2026-10-15)",
  "rev6-candidate": "Rev 6 Test candidate (Captain to review)",
  "captain-2026-11-03": "Captain's wording (hosted Test, 2026-11-03)",
  "v3-2026-11-24": "Seller Workspace Version 3 (settled 2026-11-24)",
  "captain-2026-11-25": "Captain's walkthrough correction (2026-11-25)",
  "captain-2026-12-04": "Captain's wording (approved 2026-12-04)",
};

export type OpeningId = "cold" | "inbound" | "follow_up";
export type Opening = { id: OpeningId; label: string; say: string; source: ScriptSource };

/** `{firstName}` and `{street}` are filled by `fillLine`; an unknown value stays a visible placeholder. */
export const OPENINGS: readonly Opening[] = [
  { id: "cold", label: "Cold Outreach", source: "captain-2026-11-25",
    say: "Hey {firstName}, this is Brad Thompson. I'm a real estate investor calling about your property on {street}. Are you the owner and have you ever considered selling it?" },
  { id: "inbound", label: "Inbound Inquiry", source: "rev6-candidate",
    say: "Hey {firstName}, this is Brad Thompson. I'm following up on your inquiry about selling your property on {street}. What are you hoping to accomplish with the sale?" },
  { id: "follow_up", label: "Follow-up", source: "rev6-candidate",
    say: "Hey {firstName}, this is Brad Thompson. We spoke about your property on {street}, and I'm following up on our conversation. What's changed since we last talked?" },
];
/** The Rev 6 transition after an opening. Version 3 asks it as the first seller topic ("goal"), so the card no longer repeats it. */
export const OPENING_THEN = { say: "If everything worked out exactly the way you’d want, what would that look like for you?", source: "rev6-candidate" as ScriptSource };

/** Stable answer-entry kinds. Changing wording never changes these. */
/** "combo": an editable dropdown -- the listed options, or any typed value (beds 3, baths 2.5). */
export type ControlKind = "text" | "textarea" | "date" | "money" | "choice" | "combo" | "timing" | "yesno";

/** The question steps, in no particular order (QUESTIONS gives the order). */
export type QuestionId =
  | "opening" | "goal" | "reason" | "address"
  | "complications" | "condition" | "asis" | "price" | "summary";
/**
 * Answer buckets: every step's own id, plus existing buckets asked inside another step -- "occupancy" and "timing"
 * (inside "goal") and "ownership" (the owner dropdown, inside Opening/Owner). "authority" is kept only so a draft
 * saved before the 2026-11-25 correction still loads; no step asks it now.
 */
export type AnswerKey = QuestionId | "occupancy" | "timing" | "ownership" | "authority";

/**
 * `ghl`: the GHL record this answer corresponds to, shown on the control (Captain 2026-11-03). `store`: the answer
 * bucket (default: the question's id). `local`: no verified IAOS field mapping -- kept as a browser draft only,
 * never saved and never in the call note.
 */
export type AnswerField = {
  id: string; label: string; kind: ControlKind; options?: readonly string[]; hint?: string; ghl?: string; store?: AnswerKey; local?: boolean;
  /** Fields sharing a row id sit on one line (City, State, ZIP). */
  row?: string;
  /** A choice shown as this default while unanswered. Displayed only: opening the screen records nothing. */
  unconfirmedDefault?: string;
  /** The line to ask for this one answer (shown above its control). */
  ask?: string;
  /**
   * Captain 2026-11-25: an answer with no field of its own in the frozen v1 note, carried as ONE labelled line at the end
   * of the note's General notes ("<noteLine>: <value>") -- the existing call note, saved by the existing path. Entered
   * once; the operator's own General notes text is not changed.
   */
  noteLine?: string;
  /** INV-147: extra detail, never the answer itself. Alone it leaves the question open. */
  optional?: boolean;
  placeholder?: string;
  /** INV-147: where an earlier free-text answer goes when one of `options` replaces it (a field of the same step). */
  keepEarlierIn?: string;
};

/** Which activity a step belongs to: Talk to Seller, or Price Expectations (its own activity, Plan v3 Part 1). */
export type ConversationActivity = "talk" | "price";

export type Question = {
  id: QuestionId;
  title: string;
  activity: ConversationActivity;
  /** The spoken line; for "opening" the selected Opening is spoken instead. */
  say: string;
  /** Other approved ways to ask the same question (shown as "Or:"). */
  alternates?: readonly string[];
  /** "After listening" line, when there is one. */
  then: string | null;
  followUps: readonly string[];
  source: ScriptSource;
  fields: readonly AnswerField[];
};

/** The exact three values `contact.occupancy` permits (INV95); Rev 6's "Other" is not one of them. */
export const OCCUPANCY_CHOICES = ["Owner Occupied", "Tenant Occupied", "Vacant"] as const;
/** As-is Sale Fit (Captain GO 2026-12-04, INV-147). Saved as the existing v1 "As-is answer". */
export const ASIS_CHOICES = ["Prefers selling as-is", "Open to either option, depending on price", "Considering making some repairs",
  "Prefers to complete repairs before selling", "Undecided", "Other"] as const;
/** Version 3's price flexibility answer (a local draft: no IAOS field). "Unknown" is simply not answered. */
export const PRICE_FLEXIBILITY_CHOICES = ["Open to discussing price", "Firm on price"] as const;
/**
 * Preferred timing (Captain 2026-11-26, third walkthrough): two choices, stored as ONE line of text in the existing
 * timing bucket (the Transaction assumptions closing/possession answer):
 *   ASAP     -- "ASAP", or "ASAP; preferred closing date: YYYY-MM-DD" when the optional date is given;
 *   Flexible -- "Flexible", or "Flexible: Within 3 months" / "Flexible: Within 6 months" / "Flexible: 6 months or longer".
 * ASAP is DISPLAYED as the choice for a new answer but records nothing until the operator clicks it or enters a date
 * (the same rule as Opening/Owner). Dates already entered are preserved: an earlier "Specific date: YYYY-MM-DD" shows
 * as the preferred closing date and the stored text is unchanged until edited. Any other earlier text is kept as is.
 */
export const TIMING_CHOICES = ["ASAP", "Flexible"] as const;
export const FLEXIBLE_WINDOWS = ["Within 3 months", "Within 6 months", "6 months or longer"] as const;
export type TimingValue =
  | { kind: "none" }
  | { kind: "asap"; date: string }
  | { kind: "flexible"; window: string }
  | { kind: "earlier"; text: string };
export function parseTiming(v: string): TimingValue {
  const t = v.trim();
  if (t === "") return { kind: "none" };
  if (t === "ASAP") return { kind: "asap", date: "" };
  let m = /^ASAP; preferred closing date: (\d{4}-\d{2}-\d{2})$/.exec(t);
  if (m) return { kind: "asap", date: m[1] };
  m = /^Specific date: (\d{4}-\d{2}-\d{2})$/.exec(t);   // entered before 2026-11-26: the date is preserved
  if (m) return { kind: "asap", date: m[1] };
  if (t === "Flexible") return { kind: "flexible", window: "" };
  m = /^Flexible: (.+)$/.exec(t);
  if (m && (FLEXIBLE_WINDOWS as readonly string[]).includes(m[1])) return { kind: "flexible", window: m[1] };
  return { kind: "earlier", text: v };
}
export function formatTiming(t: { kind: "asap"; date: string } | { kind: "flexible"; window: string }): string {
  if (t.kind === "asap") return t.date ? `ASAP; preferred closing date: ${t.date}` : "ASAP";
  return t.window ? `Flexible: ${t.window}` : "Flexible";
}
export const YES_NO = ["Yes", "No"] as const;
/** Captain 2026-11-25: who the operator is speaking with. "Owner" is the displayed default, never an assumed answer. */
export const OWNERSHIP_CHOICES = ["Owner", "Multiple owners", "Agent", "Not owner"] as const;
export const BEDROOM_CHOICES = ["1", "2", "3", "4", "5"] as const;
export const BATHROOM_CHOICES = ["1", "1.5", "2", "2.5", "3", "3.5"] as const;

/**
 * Version 3 order: Opening, then the seller topics (with Reason for selling, As-is sale fit and the Summary
 * read-back kept by the Captain's D4 ruling), then Price expectations as its own activity.
 */
export const QUESTIONS: readonly Question[] = [
  { id: "opening", title: "Opening/Owner", activity: "talk", say: "", then: null, source: "rev6-candidate",
    followUps: [
      "Confirm you’re speaking with the right person. If they are not interested or request no further contact, end respectfully and follow the existing contact-preference workflow.",
      "Is anyone else involved in deciding whether to sell? Would it make sense to include them in the next conversation?",
      "Verbal statements do not establish authority to sell.",
    ],
    fields: [
      { id: "owners", label: "Speaking with", kind: "choice", options: OWNERSHIP_CHOICES, store: "ownership", unconfirmedDefault: "Owner" },
      { id: "response", label: "Response / context", kind: "textarea" },
    ] },
  { id: "goal", title: "What the seller wants", activity: "talk", source: "v3-2026-11-24",
    say: "If everything worked out exactly the way you’d want, what would that look like for you?",
    then: "Is there a particular reason for that timing, or do you have some flexibility?",
    followUps: [
      "What is driving that timeline?",
      "What would you most like to avoid during the sale?",
      "Besides price, what matters most to you?",
      "What could get in the way of selling?",
      "If occupied: Is that you living there, or do you have tenants?",
    ],
    fields: [
      { id: "goal", label: "Ideal outcome", kind: "textarea", local: true },
      { id: "occupancy", label: "Occupancy", kind: "choice", options: OCCUPANCY_CHOICES, ghl: "Contact · Occupancy Status", store: "occupancy" },
      { id: "lease", label: "Occupancy notes", kind: "textarea", store: "occupancy" },
      { id: "timing", label: "Preferred timing", kind: "timing", ghl: "Transaction assumptions · Closing / possession", store: "timing",
        ask: "Ideally, when would you like to have the property sold?" },
      { id: "foreclosureRisk", label: "Foreclosure risk", kind: "yesno", ask: "Is there a risk of foreclosure?",
        noteLine: "Foreclosure risk (seller-reported)" },
      { id: "foreclosure", label: "Foreclosure sale date", kind: "date",
        noteLine: "Foreclosure sale date (seller-reported)",
        hint: "Kept separate from the preferred closing date, and saved as its own labelled line in the call note." },
    ] },
  { id: "reason", title: "Reason for selling", activity: "talk", source: "rev6-candidate",
    say: "Can you tell me the reason for wanting to move or sell?",
    then: "Got it. And ideally, what would you like to see happen with the property?",
    followUps: [
      "How long have you been considering selling?",
      "Have you looked at any other options?",
      "What’s most important to you — price, timing, convenience, or something else?",
      "What happens if you decide to keep it for now?",
    ],
    fields: [{ id: "reason", label: "Reason for selling", kind: "textarea", ghl: "Deal · Seller Reason (Test)" }] },
  { id: "address", title: "Property verification", activity: "talk", source: "v3-2026-11-24",
    say: "Just so I'm looking at the right place, can I confirm the property address?",
    then: "About how big is the house, and how many bedrooms and bathrooms does it have?",
    followUps: [
      "Check a unit or apartment when relevant. Formatting alone does not prove property identity.",
      "The address is filled from the contact. Correct anything the seller changes; Confirm & Next confirms the property only when the address still matches the contact.",
    ],
    fields: [
      { id: "street", label: "Street", kind: "text", ghl: "Deal property address (Test)" },
      { id: "unit", label: "Unit", kind: "text", ghl: "Deal property address (Test)" },
      { id: "city", label: "City", kind: "text", ghl: "Deal property address (Test)", row: "csz" },
      { id: "state", label: "State", kind: "text", ghl: "Deal property address (Test)", row: "csz" },
      { id: "zip", label: "ZIP", kind: "text", ghl: "Deal property address (Test)", row: "csz" },
      { id: "sqft", label: "Living area (sq ft)", kind: "text", local: true },
      { id: "beds", label: "Bedrooms", kind: "combo", options: BEDROOM_CHOICES, local: true, row: "rooms" },
      { id: "baths", label: "Bathrooms", kind: "combo", options: BATHROOM_CHOICES, local: true, row: "rooms" },
    ] },
  { id: "complications", title: "Sale complications", activity: "talk", source: "v3-2026-11-24",
    say: "Is there anything with the property or ownership that you think could complicate a sale?", then: null,
    followUps: ["Is probate or another legal process involved?", "Are there liens, unpaid taxes or code issues you know of?"],
    fields: [{ id: "complications", label: "Ownership or sale complications", kind: "textarea", local: true }] },
  { id: "condition", title: "Condition & repairs", activity: "talk", source: "v3-2026-11-24",
    say: "Can you walk me through what you think the property needs?",
    then: "Okay. And if somebody were going to buy it today, what do you think they’d need to fix or update?",
    followUps: [
      "Any plumbing, electrical, foundation, or water issues you’re aware of?",
      "Have you done any major updates recently?",
      "Is there anything else about its condition I should know?",
      "Seller estimates remain unverified for underwriting.",
    ],
    fields: [{ id: "overall", label: "Condition in the seller's words", kind: "textarea" }] },
  { id: "asis", title: "As-is sale fit", activity: "talk", source: "captain-2026-12-04",
    say: "Would selling the property exactly as it sits be something you’d consider?",
    alternates: ["What if you could sell it exactly as it sits, with no repairs or cleanup, leave behind anything you don't want, and close on a timeline that works for you? Would that take some weight off your shoulders?"],
    then: null,
    followUps: [
      "Which part of that would matter most to you?",
      "What would you need to feel comfortable exploring that option?",
      "Continue into condition, clarify their priorities, or go directly to Summary & next step. Your choice; no automatic rejection.",
      "These are possibilities to explore, not approved offer or possession terms.",
    ],
    fields: [
      { id: "priorities", label: "As-is answer", kind: "choice", options: ASIS_CHOICES, keepEarlierIn: "notes" },
      { id: "notes", label: "Additional notes (optional)", kind: "textarea", placeholder: "Anything else the seller mentioned...", noteLine: "As-is additional notes", optional: true },
    ] },
  { id: "price", title: "Price expectations", activity: "price", source: "captain-2026-11-03",
    say: "What price were you hoping to get for the property?",
    alternates: ["What would you need to walk away with from the sale for this to make sense?"],
    then: "And how did you arrive at that number?",
    followUps: [
      "Are you assuming you’d make repairs, or would you prefer to sell it in its current condition?",
      "Have you received other offers or spoken with an agent?",
      "Besides price, are there terms that would make a sale more workable?",
      "An asking price does not authorize an offer.",
    ],
    fields: [
      { id: "amount", label: "Seller price ($)", kind: "money", ghl: "Seller price", hint: "What the seller said. Not an offer, and never saved over the asking price." },
      { id: "net", label: "Seller needs to net (optional)", kind: "text", noteLine: "Seller needs to net", optional: true,
        hint: "In the seller's own words. Kept apart from the price, and never used as a price or an offer." },
      { id: "flex", label: "Price flexibility", kind: "choice", options: PRICE_FLEXIBILITY_CHOICES, local: true },
    ] },
  { id: "summary", title: "Summary & next step", activity: "talk", source: "rev6-candidate",
    say: "Let me make sure I’ve got everything right. Did I understand your situation correctly?",
    then: "Thanks, that gives me a much better picture. I’d like to review the property information and see whether the numbers and terms could make sense. I don’t want to throw out a number without doing that homework.",
    followUps: [
      "If we decided to explore this further, what would be the best way to arrange a time to see the property?",
      "Would you be comfortable with me following up after I’ve had a chance to look everything over?",
      "Would a proposed day and time work for a quick follow-up?",
      "For an offer follow-up without approved terms: I haven’t settled on terms I’m ready to propose yet. Would it be alright if I followed up once I’ve completed my review?",
    ],
    fields: [
      { id: "next", label: "Summary & agreed next step", kind: "textarea" },
      { id: "followup", label: "Follow-up date", kind: "date" },
    ] },
];

export const QUESTION_INDEX: Record<QuestionId, number> = Object.fromEntries(QUESTIONS.map((q, i) => [q.id, i])) as Record<QuestionId, number>;
/** Captain 2026-11-25: Price expectations sits immediately before Summary & next step. */
export const PRICE_INDEX: number = QUESTION_INDEX.price;
export const SUMMARY_INDEX: number = QUESTION_INDEX.summary;

/** The bucket a field's value lives in. */
export function bucketOf(q: Question, f: AnswerField): AnswerKey {
  return f.store ?? q.id;
}
/**
 * Every field of every bucket (bucket -> field ids), for the strict draft reader: what QUESTIONS asks, plus every
 * field of the frozen v1 note schema (Price notes is no longer asked but stays a valid, empty note field) and the
 * retired "Who else decides" answer, so a draft kept before the 2026-11-25 correction still loads whole.
 */
export const FIELDS_BY_BUCKET: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const m = new Map<string, Set<string>>();
  const add = (b: string, f: string) => { if (!m.has(b)) m.set(b, new Set()); m.get(b)!.add(f); };
  for (const q of QUESTIONS) for (const f of q.fields) add(bucketOf(q, f), f.id);
  for (const s of SELLER_CONVERSATION_V1_SCHEMA) for (const f of s.fields) add(s.id, f.id);
  add("authority", "who");
  return m;
})();

/** Replaces {firstName}/{street}; a missing value stays visible as [first name] / [street] -- never guessed. */
export function fillLine(text: string, ctx: { firstName: string | null; street: string | null }): string {
  const first = ctx.firstName && ctx.firstName.trim() ? ctx.firstName.trim() : "[first name]";
  const street = ctx.street && ctx.street.trim() ? ctx.street.trim() : "[street]";
  return text.split("{firstName}").join(first).split("{street}").join(street);
}

/* ---------- drafts (in-session only; never sent anywhere) ---------- */

export type Mark = "skipped" | "seller_doesnt_know";
export type QuestionDraft = { fields: Readonly<Record<string, string>>; mark: Mark | null };
export type ConversationDraft = {
  opening: OpeningId;
  current: number;
  answers: Readonly<Partial<Record<AnswerKey, QuestionDraft>>>;
  notes: string;
};
export const EMPTY_CONVERSATION: ConversationDraft = Object.freeze({ opening: "cold", current: 0, answers: Object.freeze({}), notes: "" }) as ConversationDraft;

/** Typing never clears a mark the operator set, and a mark never discards typed text. `q` is the answer bucket. */
export function withField(d: ConversationDraft, q: AnswerKey, field: string, value: string): ConversationDraft {
  const prev = d.answers[q] ?? { fields: {}, mark: null };
  return { ...d, answers: { ...d.answers, [q]: { fields: { ...prev.fields, [field]: value }, mark: prev.mark } } };
}
export function withMark(d: ConversationDraft, q: AnswerKey, mark: Mark | null): ConversationDraft {
  const prev = d.answers[q] ?? { fields: {}, mark: null };
  return { ...d, answers: { ...d.answers, [q]: { fields: prev.fields, mark } } };
}
/** Moves are always allowed: any index in range, answered or not. */
export function moveTo(d: ConversationDraft, index: number): ConversationDraft {
  const i = Math.max(0, Math.min(QUESTIONS.length - 1, Math.trunc(index)));
  return i === d.current ? d : { ...d, current: i };
}

/** Removes one field's draft value, so the field shows what is known again (e.g. after its save is confirmed). */
export function withoutField(d: ConversationDraft, q: AnswerKey, field: string): ConversationDraft {
  const prev = d.answers[q];
  if (!prev || !Object.prototype.hasOwnProperty.call(prev.fields, field)) return d;
  const fields = { ...prev.fields };
  delete fields[field];
  return { ...d, answers: { ...d.answers, [q]: { fields, mark: prev.mark } } };
}

/**
 * Known values shown in place of an UNTOUCHED field (Captain 2026-11-25: the address prefilled from the contact; the
 * Seller price on record). Keys are "bucket.field". A field the operator has typed in -- even emptied -- keeps the
 * operator's value. Display and decisions only: the kept browser draft stays exactly what was typed.
 */
export type KnownValues = Readonly<Record<string, string>>;
export function withKnown(d: ConversationDraft, known: KnownValues): ConversationDraft {
  let out = d;
  for (const [k, v] of Object.entries(known)) {
    const dot = k.indexOf(".");
    const b = k.slice(0, dot) as AnswerKey, f = k.slice(dot + 1);
    const a = out.answers[b];
    if (a && Object.prototype.hasOwnProperty.call(a.fields, f)) continue;
    if (v === "") continue;
    out = { ...out, answers: { ...out.answers, [b]: { fields: { ...(a?.fields ?? {}), [f]: v }, mark: a?.mark ?? null } } };
  }
  return out;
}

/** The draft value of one field of one step ("" when blank). */
export function fieldValue(d: ConversationDraft, q: Question, f: AnswerField): string {
  return d.answers[bucketOf(q, f)]?.fields[f.id] ?? "";
}
export function hasDraftText(a: QuestionDraft | undefined): boolean {
  return !!a && Object.values(a.fields).some((v) => v.trim() !== "");
}
/** True when any of the step's own fields (in whatever bucket) holds text: the seller already answered it. Optional detail
 *  (INV-147) is not an answer: what a seller needs to net leaves their price open. */
export function stepHasText(d: ConversationDraft, q: Question): boolean {
  return q.fields.some((f) => !f.optional && fieldValue(d, q, f).trim() !== "");
}
/** One answer, as entered. A choice that replaces an earlier free-text answer keeps that text in its notes field (INV-147). */
export function withAnswer(d: ConversationDraft, q: Question, f: AnswerField, value: string): ConversationDraft {
  const next = withField(d, bucketOf(q, f), f.id, value);
  const earlier = fieldValue(d, q, f).trim();
  const keep = f.keepEarlierIn ? q.fields.find((x) => x.id === f.keepEarlierIn) : undefined;
  if (!keep || earlier === "" || (f.options ?? []).includes(earlier)) return next;
  return withField(next, bucketOf(q, keep), keep.id, [fieldValue(d, q, keep), earlier].filter((x) => x.trim() !== "").join("\n"));
}

/* ---------- status ---------- */

export type AnswerStatus = "draft" | "seller_doesnt_know" | "skipped" | "on_record" | "unanswered";
export const STATUS_LABEL: Record<AnswerStatus, string> = {
  draft: "Draft",
  seller_doesnt_know: "Seller doesn't know",
  skipped: "Skipped",
  on_record: "On Record",
  unanswered: "Unanswered",
};

/**
 * This call's state first (what Brad typed or marked), then what GHL holds.
 * The opening has no record of its own: it is answered only by this call's text.
 */
export function questionStatus(q: QuestionId, d: ConversationDraft, onRecord: OnRecord): AnswerStatus {
  const step = QUESTIONS[QUESTION_INDEX[q]];
  const a = d.answers[q];
  if (step && stepHasText(d, step)) return "draft";
  if (a?.mark === "seller_doesnt_know") return "seller_doesnt_know";
  if (a?.mark === "skipped") return "skipped";
  if ((onRecord[q] ?? []).length > 0) return "on_record";
  return "unanswered";
}

/** "Return to unanswered": the next Unanswered or Skipped question after `from`, wrapping; null when none is left. */
export function nextOpenQuestion(from: number, statuses: readonly AnswerStatus[]): number | null {
  const n = statuses.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (statuses[i] === "unanswered" || statuses[i] === "skipped") return i;
  }
  return null;
}

/* ---------- The structured call note (Captain C8, 2026-11-03; plan A7) ---------- */

export type NoteRow =
  | { kind: "question"; id: string; heading: string; dontKnow: boolean; answers: { fieldId: string; label: string; value: string }[] }
  | { kind: "general"; id: "general"; heading: string; value: string };

/**
 * THE one projection of this call's note: the FROZEN v1 schema (seller-conversation-note.ts), every bucket it carries
 * in that schema's own order and headings, then General notes. Values are the draft text exactly as typed ("" when
 * blank). "Seller doesn't know" is the mark on that same bucket. Fields marked `local` are not in the schema and are
 * never part of the note. Draft only: nothing here is saved, and no recorded GHL value is mixed in.
 */
export function noteFor(d: ConversationDraft): NoteRow[] {
  const rows: NoteRow[] = SELLER_CONVERSATION_V1_SCHEMA.map((s) => {
    const a = d.answers[s.id as AnswerKey];
    return {
      kind: "question" as const,
      id: s.id,
      heading: s.heading,
      dontKnow: a?.mark === "seller_doesnt_know",
      answers: s.fields.map((f) => ({ fieldId: f.id, label: f.label, value: a?.fields[f.id] ?? "" })),
    };
  });
  const lines = QUESTIONS.flatMap((q) => q.fields.filter((f) => f.noteLine).map((f) => ({ label: f.noteLine as string, value: fieldValue(d, q, f).trim() })))
    .filter((l) => l.value !== "").map((l) => `${l.label}: ${l.value}`);
  rows.push({ kind: "general", id: "general", heading: "General notes", value: lines.length ? [d.notes, ...lines].filter((x) => x !== "").join("\n") : d.notes });
  return rows;
}

/** The Summary read-back: every step in the order asked, each field as labelled on screen, local drafts flagged. */
export type ReadBackRow = { id: QuestionId; heading: string; dontKnow: boolean; answers: { fieldId: string; label: string; value: string; local: boolean }[] };
export function readBackFor(d: ConversationDraft): ReadBackRow[] {
  return QUESTIONS.map((q, i) => ({
    id: q.id,
    heading: i === 0 ? q.title : `${i}. ${q.title}`,
    dontKnow: d.answers[q.id]?.mark === "seller_doesnt_know",
    answers: q.fields.map((f) => ({ fieldId: f.id, label: f.label, value: fieldValue(d, q, f), local: !!f.local })),
  }));
}

/* ---------- guidance: the existing engine's pick, mapped (never re-derived) ---------- */

/** Engine category -> the seller question that gathers it. ARV and deal economics are Brad's research, not seller questions. */
export const QUESTION_FOR_CATEGORY: Readonly<Record<string, QuestionId | null>> = {
  property_identity: "address",
  repairs_condition: "condition",
  transaction_assumptions: "goal",
  seller_price_position: "price",
  arv: null,
  deal_economics: null,
};
export function recommendedQuestion(nbq: { kind: string; source?: { kind: string; category?: string } } | null): QuestionId | null {
  if (!nbq || nbq.kind !== "question" || !nbq.source || nbq.source.kind !== "category" || !nbq.source.category) return null;
  return QUESTION_FOR_CATEGORY[nbq.source.category] ?? null;
}

/* ---------- on-record projection (read-only; the existing parsers' results) ---------- */

export type OnRecordItem = { label: string; value: string; source: string };
export type OnRecord = Partial<Record<QuestionId, OnRecordItem[]>>;

type TaField = { kind: "value"; value: string } | { kind: "none" } | { kind: "unanswered" };
export type OnRecordInput = {
  /** The page's displayed address, or null when the contact has none. */
  address: string | null;
  /** The current property-identity confirmation for this deal (already stale-checked by the page). */
  identityConfirmedAt: string | null;
  /** contact.occupancy_status as read: a recognised value, empty, or an unrecognised raw value. */
  occupancy: { kind: "value"; value: string } | { kind: "empty" } | { kind: "unrecognised"; raw: string };
  /** Latest Transaction assumptions record for this deal (either version), or null. */
  transaction: { at: string; transactionStructure: TaField; closingPossession: TaField; titleComplications: TaField } | null;
  /** The latest Seller price for this deal (lib/seller-price.ts: the latest entry across its existing records), or null. */
  sellerPrice: { at: string; kind: "price"; price: number; source: string } | { at: string; kind: "refused"; source: string } | null;
  /** Earlier Seller price figures, newest first (history; never the current one). */
  sellerPriceEarlier?: readonly { at: string; price: number; source: string }[];
  /** Opportunity asking price (the resolved known fact), or null. */
  askingPrice: number | null;
  /** Resolved repairs figure and where it came from, or null. */
  repairs: { amount: number; provenance: string } | null;
  /** Latest bounded call outcome for this deal, or null. */
  outcome: { kind: "accept" | "follow_up" | "pass"; at: string; followUpAt: string | null } | null;
  /**
   * B15-30 / INV-140 (resume): this deal's latest SAVED conversation note (lib/seller-conversation-note.ts), or absent.
   * Its non-blank answers are on record (source "Call notes saved <date>"), so a resumed call does not ask them again.
   * A bucket the seller did not know stays open. Absent: nothing here changes.
   */
  savedCall?: { at: string; questions: readonly { id: string; dontKnow: boolean; answers: Readonly<Record<string, string>> }[] } | null;
};

/** B15-30 / INV-140: source prefix of on-record items that come from this deal's saved call notes. */
export const SAVED_CALL_SOURCE = "Call notes saved";
/** Saved note bucket -> today's question, and each saved control's label (the frozen v1 schema's ids). */
const SAVED_TO_QUESTION: Readonly<Record<string, QuestionId>> = {
  opening: "opening", ownership: "opening", address: "address", occupancy: "goal", timing: "goal",
  reason: "reason", price: "price", asis: "asis", condition: "condition", summary: "summary",
};
const SAVED_FIELD_LABEL: Readonly<Record<string, string>> = {
  response: "Response / context", owners: "Speaking with", street: "Street", unit: "Unit", city: "City", state: "State", zip: "ZIP",
  occupancy: "Occupancy", lease: "Occupancy notes", reason: "Reason for selling", timing: "Timing", amount: "Seller's stated price ($)",
  basis: "Price notes", priorities: "As-is answer", earlier: "Earlier as-is answer", overall: "Condition (seller's words)", next: "Summary & agreed next step", followup: "Follow-up date",
};

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
};
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const taText = (f: TaField): string | null => (f.kind === "value" ? f.value : f.kind === "none" ? "None (recorded)" : null);
const OUTCOME_TEXT = { accept: "Accept recorded", follow_up: "Follow-Up recorded", pass: "Pass recorded" } as const;

/** Every item names where it came from. Nothing is inferred, defaulted or merged across sources. */
export function onRecordFor(r: OnRecordInput): OnRecord {
  const out: OnRecord = {};
  const add = (q: QuestionId, item: OnRecordItem) => { (out[q] ??= []).push(item); };

  if (r.address) add("address", { label: "Address on the contact", value: r.address, source: "GHL contact address" });
  if (r.identityConfirmedAt) add("address", { label: "Property identity", value: "Confirmed for this deal", source: `Property identity note, ${day(r.identityConfirmedAt)}` });

  if (r.occupancy.kind === "value") add("goal", { label: "Occupancy", value: r.occupancy.value, source: "GHL contact Occupancy Status" });
  else if (r.occupancy.kind === "unrecognised") add("goal", { label: "Occupancy", value: `Unrecognised value "${r.occupancy.raw}"`, source: "GHL contact Occupancy Status" });

  if (r.transaction) {
    const src = `Transaction assumptions note, ${day(r.transaction.at)}`;
    const closing = taText(r.transaction.closingPossession);
    if (closing !== null) add("goal", { label: "Closing / possession", value: closing, source: src });
    const title = taText(r.transaction.titleComplications);
    if (title !== null) add("complications", { label: "Title complications", value: title, source: src });
    const structure = taText(r.transaction.transactionStructure);
    if (structure !== null) add("summary", { label: "Transaction structure", value: structure, source: src });
  }

  if (r.sellerPrice) {
    add("price", r.sellerPrice.kind === "price"
      ? { label: "Seller price", value: usd(r.sellerPrice.price), source: `${r.sellerPrice.source}, ${day(r.sellerPrice.at)}` }
      : { label: "Seller price", value: "Seller declined to state a price", source: `${r.sellerPrice.source}, ${day(r.sellerPrice.at)}` });
  }
  for (const e of r.sellerPriceEarlier ?? []) add("price", { label: "Earlier seller price", value: usd(e.price), source: `${e.source}, ${day(e.at)}` });
  if (r.askingPrice !== null) add("price", { label: "Asking price", value: usd(r.askingPrice), source: "Opportunity asking price" });

  if (r.repairs) add("condition", { label: "Repairs figure", value: usd(r.repairs.amount), source: r.repairs.provenance });

  if (r.outcome) {
    const when = r.outcome.kind === "follow_up" && r.outcome.followUpAt ? `; follow-up ${day(r.outcome.followUpAt)}` : "";
    add("summary", { label: "Last call outcome", value: `${OUTCOME_TEXT[r.outcome.kind]}${when}`, source: `Call outcome note, ${day(r.outcome.at)}` });
  }

  if (r.savedCall) {
    const src = `${SAVED_CALL_SOURCE} ${day(r.savedCall.at)}`;
    for (const q of r.savedCall.questions) {
      const to = SAVED_TO_QUESTION[q.id];
      if (!to || q.dontKnow) continue;
      for (const [field, value] of Object.entries(q.answers)) {
        if (value.trim() === "") continue;
        add(to, { label: SAVED_FIELD_LABEL[field] ?? field, value: value.trim(), source: src });
      }
    }
  }
  return out;
}
