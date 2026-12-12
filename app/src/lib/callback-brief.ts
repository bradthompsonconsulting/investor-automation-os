/**
 * B15-06 / INV-151 (Captain GO 2026-12-04) -- the SHORT callback brief: what the rep reads before speaking.
 *
 * Pure and read-only. Every value comes from the resume brief and saved call notes already read for this deal
 * (seller-call-research-callback.ts); nothing is derived that those records do not say. The full record stays in
 * "Previous conversation" on the same card.
 */
import type { ResumeBrief, SavedCall } from "./seller-call-research-callback";
import { SUMMARY_INDEX, QUESTIONS, type QuestionId } from "./seller-conversation";

export type ShortBrief = {
  /** Why the seller is selling, as saved. */
  reason: string | null;
  /** The Seller price on record; else the figure in the saved call notes, marked as such. */
  price: { text: string; onRecord: boolean } | null;
  /** What is still open, by topic, without the one the next action already names. */
  open: string[];
  /** Where Continue conversation goes. Summary when every question is answered. */
  destination: { question: QuestionId; title: string; why: string };
};

const ASK = "Ask next call: ";

/** "Repairs: no approved estimate yet." -> "Repairs"; "Ask next call: As-is sale fit." -> "As-is sale fit". */
export function openTopic(line: string): string {
  const t = line.startsWith(ASK) ? line.slice(ASK.length) : line.split(":")[0];
  return t.trim().replace(/\.$/, "");
}

export function shortBrief(brief: ResumeBrief, saved: SavedCall | null): ShortBrief {
  const answer = (bucket: string, field: string) => saved?.questions.find((q) => q.id === bucket)?.answers[field]?.trim() || null;
  const recorded = brief.confirmed.find((c) => c.label === "Seller price")?.value ?? null;
  const noted = answer("price", "amount");
  const figure = noted === null ? NaN : Number(noted.replace(/[$,\s]/g, ""));
  const summary = QUESTIONS[SUMMARY_INDEX];
  const destination = brief.next ?? { question: summary.id, title: summary.title, why: "Every question has an answer on record." };
  return {
    reason: answer("reason", "reason"),
    price: recorded !== null ? { text: recorded, onRecord: true }
      : noted !== null ? { text: Number.isFinite(figure) ? `$${figure.toLocaleString("en-US")}` : noted, onRecord: false } : null,
    open: [...new Set(brief.stillOpen.map(openTopic))].filter((t) => t !== "" && t !== destination.title),
    destination,
  };
}
