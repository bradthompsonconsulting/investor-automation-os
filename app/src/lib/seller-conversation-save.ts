/**
 * B15-03 / INV-103 slice C -- Seller Call "Save at Summary": the save plan, the
 * per-item result model, and the one-save-at-a-time coordinator.
 *
 * Pure apart from the client it is handed (no React, no GHL identifiers, no
 * fetch). The page supplies the real client (`seller-conversation-save-client.ts`);
 * the tests supply simulated ones.
 *
 * THE PLAN (`buildSavePlan`), in this fixed order, each item listed with what it
 * would write and why:
 *   1. note            one structured conversation note for this call
 *                      (seller-conversation-note.ts), written whenever the call
 *                      has any content and that exact content is not already
 *                      confirmed this visit (a corrected re-save supersedes by
 *                      call id);
 *   2. timing          Transaction assumptions v2: closing/possession from the
 *                      Timing answer, the other two items carried unchanged from
 *                      the latest record (or, with the sections integrated, from
 *                      the Transaction assumptions section as typed);
 *   3. price           Seller price position: a valid positive price only;
 *                      anything else is "not saved: not a valid price";
 *   4. sellerPosition  (sections integrated only) the Seller Position ledger;
 *   5. occupancy       contact.occupancy: one of the three permitted values;
 *   6. address, 7. reason  never written: "not saved: not enabled" (B15-04).
 * A canonical item is written only where the draft differs from what is on
 * record. Two different entries for the same fact (the conversation answer and
 * the section field) are never resolved silently: the item is "not saved" and
 * says why.
 *
 * RESULTS are per item: confirmed / refused (the server's reason) / uncertain
 * (network error, timeout, unreadable or indeterminate response). An UNCERTAIN
 * item keeps the identity of its operation (its request id and exact content)
 * and is never sent again by Save (Bones C1, 2026-11-03). It settles ONLY on
 * definitive evidence about that same operation:
 *   - Check again finds the exact content on the record -> confirmed;
 *   - the original request's own answer, arriving after the page stopped
 *     waiting -> confirmed, or refused when the server says nothing was sent
 *     (only then may Save send it again, as a new operation).
 * An empty read proves nothing -- the original request may still land -- so it
 * leaves the item uncertain and blocked. A confirmed item whose content is
 * unchanged is not re-sent.
 * Nothing is ever erased by Save: a confirmed item simply stops counting as
 * unsaved; a failed or uncertain one keeps its draft exactly as typed.
 */
import { noteFor, OCCUPANCY_CHOICES, type ConversationDraft } from "./seller-conversation";
import { formatSellerConversationNote, SellerConversationNoteTooLong } from "./seller-conversation-note";
import {
  formatTransactionAssumptionsNoteV2, formatSellerPricePositionNote, isReservedTransactionAssumptionText,
  type TransactionAssumptionDraftField,
} from "./seller-call-readiness-carriers";
import { formatSellerPositionNote } from "./seller-call-seller-position-note";
import { parseAcquisitionPriceInput } from "./seller-call-negotiation";
import { formatPropertyIdentityConfirmationNote } from "./seller-call-readiness-carriers";

/* Seller Workspace Plan v3 Part 1: "identity" is the existing property identity confirmation note, sent by Confirm & Next at
   Property verification (never by Save at Summary). It is a result slot of this coordinator, not a new carrier. */
export type SaveItemId = "note" | "timing" | "price" | "sellerPosition" | "occupancy" | "identity" | "address" | "reason";
export const SAVE_ITEM_ORDER: readonly SaveItemId[] = ["note", "timing", "price", "sellerPosition", "occupancy", "identity", "address", "reason"];
export const SAVE_ITEM_LABEL: Record<SaveItemId, string> = {
  note: "Conversation note",
  timing: "Timing → Transaction assumptions",
  price: "Seller price",
  sellerPosition: "Seller Position",
  occupancy: "Occupancy → Contact occupancy",
  identity: "Property identity confirmation",
  address: "Property address",
  reason: "Reason for selling",
};

export type OccupancyValue = typeof OCCUPANCY_CHOICES[number];
export type SaveWrite =
  | { kind: "note"; body: (at: string) => string }
  | { kind: "occupancy"; value: OccupancyValue };

/**
 * write      will be sent by Save;
 * done       this exact content is confirmed this visit (not re-sent);
 * none       nothing to save (blank, or matches what is on record);
 * not_saved  cannot be saved as it stands (not enabled, invalid, conflicting, too long) -- says why;
 * blocked    the last attempt is uncertain (or being checked): never re-sent until checked.
 */
export type SaveAction = "write" | "done" | "none" | "not_saved" | "blocked";
export type PlanItem = {
  id: SaveItemId;
  label: string;
  action: SaveAction;
  /** One plain line: what would be written, or why not. */
  text: string;
  /** The content identity (no timestamp). Equal signatures = the same write. */
  signature: string | null;
  write: SaveWrite | null;
  /** For the note: the exact text that would be written (timestamp as of `previewAt`). */
  preview?: string;
  /** Confirm & Next only: nothing authorized applies (e.g. a corrected address), so it moves on, showing `text`. */
  proceed?: true;
};
export type SavePlan = { items: PlanItem[]; writes: PlanItem[]; unsaved: boolean };

export type SentRecord = { kind: "note"; contactId: string; body: string; at: string } | { kind: "occupancy"; contactId: string; value: OccupancyValue; at: string };
export type ItemResult =
  | { status: "saving"; signature: string; requestId: string }
  | { status: "confirmed"; signature: string; sent: SentRecord; message: string }
  | { status: "refused"; signature: string; message: string }
  /* uncertain / checking keep the operation's identity (request id + exact content) until definitive evidence settles it. */
  | { status: "uncertain"; signature: string; sent: SentRecord; requestId: string; message: string }
  | { status: "checking"; signature: string; sent: SentRecord; requestId: string; message: string };
export type DealResults = Partial<Record<SaveItemId, ItemResult>>;

type TaFields = { transactionStructure: TransactionAssumptionDraftField; closingPossession: TransactionAssumptionDraftField; titleComplications: TransactionAssumptionDraftField };
export type SavePlanInput = {
  opportunityId: string;
  callId: string;
  draft: ConversationDraft;
  /** What is on record for this deal, as the page already read and parsed it. */
  record: {
    transaction: TaFields | null;
    sellerPrice: { kind: "price"; price: number } | { kind: "refused" } | null;
    sellerPosition: number | null;
    /** contact.occupancy as read (a permitted value, an unrecognised raw value, or null when empty). */
    occupancy: string | null;
  };
  /**
   * The page's Board 14-13 sections as typed, ONLY while Save is enabled (they then join this plan and stop
   * autosaving). null with Save disabled: the sections keep autosaving and are not part of the plan.
   */
  sections: null | {
    ta: { fields: TaFields; problem: string | null };
    price: { kind: "blank" } | { kind: "invalid"; reason: string } | { kind: "price"; price: number } | { kind: "refused" };
    sellerPosition: { kind: "empty" } | { kind: "invalid"; reason: string } | { kind: "value"; value: number };
  };
  results: DealResults;
  /** Timestamp used only for the note preview. */
  previewAt: string;
};

const UNANSWERED: TransactionAssumptionDraftField = { kind: "unanswered" };
const sameField = (a: TransactionAssumptionDraftField, b: TransactionAssumptionDraftField) => JSON.stringify(a) === JSON.stringify(b);
const fieldText = (f: TransactionAssumptionDraftField) => (f.kind === "value" ? `"${f.value}"` : f.kind === "none" ? "None (recorded)" : "not yet answered");
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const answer = (d: ConversationDraft, q: string, f: string) => (d.answers[q as keyof ConversationDraft["answers"]]?.fields[f] ?? "");

function item(id: SaveItemId, action: SaveAction, text: string, signature: string | null = null, write: SaveWrite | null = null, preview?: string): PlanItem {
  return { id, label: SAVE_ITEM_LABEL[id], action, text, signature, write, ...(preview !== undefined ? { preview } : {}) };
}

/** Applies this visit's last result for the item: uncertain blocks it; a confirmed identical write is done. */
export function withResult(p: PlanItem, r: ItemResult | undefined): PlanItem {
  if (!r) return p;
  if (r.status === "uncertain" || r.status === "checking" || r.status === "saving") {
    return { ...p, action: "blocked", text: r.status === "saving" ? "Saving…" : `Uncertain: ${r.message} Save will not send it again: only finding it on the record (Check again) or the original request's own answer settles it.` };
  }
  if (p.action !== "write") return p;
  if (r.status === "confirmed" && r.signature === p.signature) return { ...p, action: "done", text: "Saved (confirmed)." };
  if (r.status === "refused") return { ...p, text: `${p.text} (Last attempt refused: ${r.message})` };
  return p;
}

export function buildSavePlan(input: SavePlanInput): SavePlan {
  const d = input.draft;
  const items: PlanItem[] = [];
  const opp = input.opportunityId;

  /* 1. The conversation note. */
  const rows = noteFor(d);
  const hasContent = rows.some((r) => (r.kind === "general" ? r.value.trim() !== "" : r.dontKnow || r.answers.some((a) => a.value.trim() !== "")));
  if (!hasContent) {
    items.push(item("note", "none", "Nothing entered yet: no note is written."));
  } else {
    const signature = JSON.stringify([input.callId, d.opening, rows]);
    const build = (at: string) => formatSellerConversationNote({ opportunityId: opp, callId: input.callId, at, operator: null, opening: d.opening, rows });
    try {
      const preview = build(input.previewAt);
      const answered = rows.filter((r) => r.kind === "question" && (r.dontKnow || r.answers.some((a) => a.value.trim() !== ""))).length;
      items.push(withResult(item("note", "write",
        `One note for this call: every question and its answer (${answered} answered), then General notes.`, signature, { kind: "note", body: build }, preview), input.results.note));
    } catch (e) {
      items.push(item("note", "not_saved", e instanceof SellerConversationNoteTooLong ? `Not saved: ${e.message}` : `Not saved: ${(e as Error).message}`));
    }
  }

  /* 2. Timing -> Transaction assumptions v2. */
  {
    const rec: TaFields = input.record.transaction ?? { transactionStructure: UNANSWERED, closingPossession: UNANSWERED, titleComplications: UNANSWERED };
    const sec = input.sections?.ta ?? null;
    const base: TaFields = sec ? sec.fields : rec;
    const timing = answer(d, "timing", "timing").trim();
    let closing = base.closingPossession;
    let problem: string | null = sec?.problem ?? null;
    if (timing !== "") {
      const fromCall: TransactionAssumptionDraftField = { kind: "value", value: timing };
      if (sec && !sameField(sec.fields.closingPossession, rec.closingPossession) && !sameField(sec.fields.closingPossession, fromCall)) {
        problem = "the Timing answer and the Transaction assumptions closing entry differ. Make them the same, or clear one.";
      } else if (/[\r\n]/.test(timing) || isReservedTransactionAssumptionText(timing)) {
        problem = "the Timing answer must be one line of ordinary text.";
      }
      closing = fromCall;
    }
    const desired: TaFields = { transactionStructure: base.transactionStructure, closingPossession: closing, titleComplications: base.titleComplications };
    const changed = !sameField(desired.transactionStructure, rec.transactionStructure) || !sameField(desired.closingPossession, rec.closingPossession) || !sameField(desired.titleComplications, rec.titleComplications);
    if (problem && (changed || timing !== "")) items.push(item("timing", "not_saved", `Not saved: ${problem}`));
    else if (changed) {
      const keep = (next: TransactionAssumptionDraftField, was: TransactionAssumptionDraftField, name: string) => (sameField(next, was) ? `${name} ${fieldText(next)} (unchanged)` : `${name} → ${fieldText(next)}`);
      items.push(withResult(item("timing", "write",
        `New Transaction assumptions record: ${keep(desired.closingPossession, rec.closingPossession, "closing/possession")}; ${keep(desired.transactionStructure, rec.transactionStructure, "structure")}; ${keep(desired.titleComplications, rec.titleComplications, "title")}.`,
        JSON.stringify(desired), { kind: "note", body: (at) => formatTransactionAssumptionsNoteV2({ opportunityId: opp, at, operator: null, ...desired }) }), input.results.timing));
    } else if (timing !== "") items.push(item("timing", "none", "Matches what is on record: nothing to save."));
  }

  /* 3. Seller's stated price -> Seller price position (a valid positive number only). */
  {
    const raw = answer(d, "price", "amount");
    const rec = input.record.sellerPrice;
    const sec = input.sections?.price ?? { kind: "blank" as const };
    const recSig = rec ? (rec.kind === "price" ? `price:${rec.price}` : "refused") : "none";
    const secSig = sec.kind === "price" ? `price:${sec.price}` : sec.kind === "refused" ? "refused" : null;
    const secChanged = secSig !== null && secSig !== recSig;
    let desired: { kind: "price"; price: number } | { kind: "refused" } | null = null;
    let problem: string | null = null;
    if (raw.trim() !== "") {
      const parsed = parseAcquisitionPriceInput(raw);
      if (parsed.kind !== "value") problem = "not a valid price.";
      else if (secChanged && secSig !== `price:${parsed.value}`) problem = "the seller's stated price and the Seller price position entry differ. Make them the same, or clear one.";
      else desired = { kind: "price", price: parsed.value };
    } else if (sec.kind === "invalid") problem = "not a valid price.";
    else if (secChanged) desired = sec.kind === "price" ? { kind: "price", price: sec.price } : { kind: "refused" };
    if (problem) items.push(item("price", "not_saved", `Not saved: ${problem}`));
    else if (desired) {
      const sig = desired.kind === "price" ? `price:${desired.price}` : "refused";
      if (sig === recSig) items.push(item("price", "none", "Matches what is on record: nothing to save."));
      else {
        const value = desired;
        items.push(withResult(item("price", "write",
          value.kind === "price" ? `New Seller price position: ${usd(value.price)} (what the seller said; not an offer, never the asking price).` : "New Seller price position: the seller declined to give a price.",
          sig, { kind: "note", body: (at) => formatSellerPricePositionNote(value.kind === "price" ? { opportunityId: opp, at, operator: null, kind: "price", price: value.price } : { opportunityId: opp, at, operator: null, kind: "refused" }) }),
          input.results.price));
      }
    }
  }

  /* 4. Seller Position (sections integrated only). */
  if (input.sections) {
    const sp = input.sections.sellerPosition;
    const rec = input.record.sellerPosition;
    if (sp.kind === "invalid") items.push(item("sellerPosition", "not_saved", `Not saved: ${sp.reason}`));
    else {
      const sig = sp.kind === "value" ? String(sp.value) : "cleared";
      const recSig = rec === null ? "cleared" : String(rec);
      if (sig !== recSig) {
        items.push(withResult(item("sellerPosition", "write", sp.kind === "value" ? `New Seller Position: ${usd(sp.value)}.` : "Seller Position cleared.",
          sig, { kind: "note", body: (at) => (sp.kind === "value" ? formatSellerPositionNote({ opportunityId: opp, at, operator: null, kind: "value", value: sp.value }) : formatSellerPositionNote({ opportunityId: opp, at, operator: null, kind: "cleared" })) }),
          input.results.sellerPosition));
      }
    }
  }

  /* 5. Occupancy -> contact.occupancy (the three permitted values). */
  {
    const choice = answer(d, "occupancy", "occupancy");
    if (choice !== "") {
      if (!(OCCUPANCY_CHOICES as readonly string[]).includes(choice)) items.push(item("occupancy", "not_saved", "Not saved: not one of the three permitted values."));
      else if (choice === input.record.occupancy) items.push(item("occupancy", "none", "Matches what is on record: nothing to save."));
      else {
        items.push(withResult(item("occupancy", "write", `Contact occupancy → ${choice}${input.record.occupancy ? ` (was ${input.record.occupancy})` : ""}.`, choice, { kind: "occupancy", value: choice as OccupancyValue }), input.results.occupancy));
      }
    }
  }

  /* 6-7. B15-04 property answers stay restricted: listed, never written. */
  if (["street", "unit", "city", "state", "zip"].some((f) => answer(d, "address", f).trim() !== "")) {
    items.push(item("address", "not_saved", "Not saved: not enabled. This stays in the conversation note only. If the property address is wrong, it still needs updating."));
  }
  if (answer(d, "reason", "reason").trim() !== "") {
    items.push(item("reason", "not_saved", "Not saved: not enabled. The reason stays in the conversation note only."));
  }

  // An item with a result this visit stays listed (so its result stays visible), and a blocked item stays
  // blocked even if its content later reads as unchanged.
  for (const id of SAVE_ITEM_ORDER) {
    const r = input.results[id];
    if (r && !items.some((i) => i.id === id)) items.push(withResult(item(id, "none", "Matches what is on record: nothing to save."), r));
  }
  items.sort((a, b) => SAVE_ITEM_ORDER.indexOf(a.id) - SAVE_ITEM_ORDER.indexOf(b.id));
  const writes = items.filter((i) => i.action === "write");
  const unsaved = items.some((i) => i.action === "write" || i.action === "blocked" || i.action === "not_saved");
  return { items, writes, unsaved };
}

/**
 * B15-04 / INV-101 -- would leaving the page lose work? `unsaved` with one exception: the Reason for selling and a typed
 * property address are never written on their own ("not enabled ... stays in the conversation note only"), so once the
 * conversation note is confirmed for the CURRENT draft (action "done": its signature carries every answer, both of these
 * included) they are on record and leaving loses nothing. Editing either makes the note a write again; a refused,
 * uncertain or unsaved note, or any other unsaved item, still counts. The plan's items and writes are unchanged. The
 * property address itself is not updated by the note: the plan's address line says so.
 */
export function leaveLosesWork(plan: SavePlan): boolean {
  const noteConfirmed = plan.items.some((i) => i.id === "note" && i.action === "done");
  return plan.items.some((i) => i.action === "write" || i.action === "blocked"
    || (i.action === "not_saved" && !((i.id === "reason" || i.id === "address") && noteConfirmed)));
}

/* ---------------- Confirm & Next (Seller Workspace Plan v3, Part 1; binding C-D2) ----------------

   Where an authorized save applies to a question, its ONE forward action is "Confirm & Next":
     1. it sends the EXISTING save for that answer (no new writer) through this same coordinator;
     2. it advances only on a CONFIRMED result for that exact content;
     3. refused: it stays on the question, the draft kept exactly as typed, the reason shown;
     4. uncertain: it stays, and never re-sends -- the coordinator blocks the item until Check again (a read) or the
        original request's own answer settles it; only then may the operator press Confirm & Next again;
     5. a question with no authorized save keeps plain Next.
   The two writers bound here are the ones Seller Call already uses: the property identity confirmation note (Property
   verification) and the Seller price position note (Price expectations, the plan's own "price" item). */

/** What the address answer and the contact hold, for the identity item. All strings as read; "" when blank. */
export type IdentityInput = {
  opportunityId: string;
  /** The page's displayed contact address (the exact text the existing confirmation records), or null when none. */
  contactAddress: string | null;
  contact: { street: string; city: string; state: string; zip: string };
  /** A current confirmation for THIS deal and address is already on record. */
  confirmed: boolean;
  draft: ConversationDraft;
  results: DealResults;
};

const norm = (v: string) => v.toLowerCase().replace(/[.,#]/g, " ").replace(/\s+/g, " ").trim();
const zip5 = (v: string) => v.replace(/[^0-9]/g, "").slice(0, 5);
const unitOf = (v: string) => norm(v).replace(/^(unit|apt|apartment|ste|suite) /, "");

/**
 * The property identity item for Confirm & Next at Property verification. The existing confirmation records the
 * address ON THE CONTACT, so it is sent only when every part the seller gave matches that address (a part left blank
 * is not compared). A different address is never confirmed: the item says why, and the answer stays a draft.
 */
export function buildIdentityItem(i: IdentityInput): PlanItem {
  const typed = (f: string) => answer(i.draft, "address", f).trim();
  const display = i.contactAddress && i.contactAddress.trim() !== "" && i.contactAddress !== "—" ? i.contactAddress : null;
  if (!display) {
    return { ...withResult(item("identity", "not_saved", "Property NOT confirmed: this contact has no address to confirm. Your answer stays a draft; add the address in GHL to confirm it."), i.results.identity), proceed: true };
  }
  const mismatch: string[] = [];
  if (typed("street") && norm(typed("street")) !== norm(i.contact.street)) mismatch.push("street");
  if (typed("unit") && !norm(i.contact.street).split(" ").includes(unitOf(typed("unit")))) mismatch.push("unit");
  if (typed("city") && norm(typed("city")) !== norm(i.contact.city)) mismatch.push("city");
  if (typed("state") && norm(typed("state")) !== norm(i.contact.state)) mismatch.push("state");
  if (typed("zip") && zip5(typed("zip")) !== zip5(i.contact.zip)) mismatch.push("ZIP");
  if (mismatch.length > 0) {
    /* Captain 2026-11-25: the investor may correct the address; the correction is kept, and the OLD address is never
       confirmed. With no authorized address writer, Confirm & Next moves on and says the property is NOT confirmed. */
    return { ...withResult(item("identity", "not_saved",
      `Property NOT confirmed: the corrected ${mismatch.join(", ")} differs from this contact's address (${display}), and only the contact's address can be confirmed. Your correction is kept as a draft; update the contact in GHL to confirm it.`), i.results.identity), proceed: true };
  }
  if (i.confirmed) return withResult(item("identity", "none", `Already confirmed for this deal: ${display}.`), i.results.identity);
  const opp = i.opportunityId;
  return withResult(item("identity", "write", `Confirm the property for this deal: ${display}.`, `identity:${display}`,
    { kind: "note", body: (at) => formatPropertyIdentityConfirmationNote({ opportunityId: opp, at, operator: null, status: "confirmed", address: display }) }), i.results.identity);
}

export type ConfirmNextDecision =
  | { kind: "advance"; notice?: string }
  | { kind: "send"; item: PlanItem }
  | { kind: "refused"; message: string }
  | { kind: "uncertain"; message: string };

/** Before sending: what Confirm & Next does with the question's save item (null: no authorized save -> plain Next). */
export function confirmNextDecision(p: PlanItem | null): ConfirmNextDecision {
  if (!p) return { kind: "advance" };
  if (p.action === "write" && p.write && p.signature !== null) return { kind: "send", item: p };
  if (p.action === "none" || p.action === "done") return { kind: "advance" };
  if (p.action === "blocked") return { kind: "uncertain", message: p.text };
  if (p.proceed) return { kind: "advance", notice: p.text };
  return { kind: "refused", message: p.text };
}

/** After sending: advance ONLY when this exact content is confirmed; anything else stays, with the result's reason. */
export function confirmNextOutcome(sent: PlanItem, r: ItemResult | undefined): ConfirmNextDecision {
  if (r && r.status === "confirmed" && r.signature === sent.signature) return { kind: "advance" };
  if (!r || r.status === "saving") return { kind: "uncertain", message: "The save did not finish; it may have been saved. Use Check again before trying again." };
  if (r.status === "refused") return { kind: "refused", message: `Not saved: ${r.message} Your answer is kept; fix it or try again.` };
  if (r.status === "confirmed") return { kind: "refused", message: "A different value was confirmed; review the answer and try again." };
  return { kind: "uncertain", message: `Uncertain: ${r.message} It will not be sent again until Check again settles it.` };
}

/** A one-item plan for the coordinator: exactly this item, nothing else. */
export function singleItemPlan(p: PlanItem): SavePlan {
  return { items: [p], writes: p.action === "write" ? [p] : [], unsaved: p.action !== "none" && p.action !== "done" };
}

/* ---------------- responses ---------------- */

export type SendOutcome = { kind: "confirmed" } | { kind: "refused"; message: string } | { kind: "uncertain"; message: string };

/**
 * One ghl-write response, classified. Only an explicit, definitive refusal is "refused" (outcome not_sent, or a
 * 4xx other than the server's generic 409 -- which may follow a send). A 200 is confirmed unless it says
 * `confirmed: false`. Everything else -- indeterminate, the generic 409, 5xx, 202, an unreadable body -- is uncertain.
 */
export function classifyWriteResponse(status: number, text: string): SendOutcome {
  let body: any;
  try { body = JSON.parse(text); } catch { return { kind: "uncertain", message: `The answer could not be read (status ${status}); it may have been saved.` }; }
  if (!body || typeof body !== "object") return { kind: "uncertain", message: `The answer could not be read (status ${status}); it may have been saved.` };
  const reason = typeof body.error === "string" && body.error ? body.error : `status ${status}`;
  if (body.outcome === "indeterminate") return { kind: "uncertain", message: `${reason}.` };
  if (body.outcome === "not_sent") return { kind: "refused", message: reason };
  if (status === 200) return body.confirmed === false ? { kind: "uncertain", message: "Sent, but the saved value could not be confirmed." } : { kind: "confirmed" };
  if (status >= 400 && status < 500 && status !== 409 && status !== 408) return { kind: "refused", message: reason };
  return { kind: "uncertain", message: `${reason} (status ${status}); it may have been saved.` };
}

export class SaveTimeout extends Error {}
/** Resolves or rejects like `p`, or rejects with SaveTimeout after `ms` (the request itself may still complete). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new SaveTimeout(`No answer within ${Math.round(ms / 1000)} seconds`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/* ---------------- the coordinator ---------------- */

export interface SaveClient {
  /**
   * One named write under `requestId`, classified. Never throws. When the page stops waiting (timeout) while the
   * request is still open, the answer is "uncertain" and, if that same request answers later, `onLate` receives
   * its classification (the only late evidence the coordinator accepts for it).
   */
  send(operation: "note.create" | "contact.occupancy", targetId: string, args: { body: string } | { value: string }, requestId: string, onLate?: (late: SendOutcome) => void): Promise<SendOutcome>;
  /** A fresh request id for a NEW operation (falls back to crypto.randomUUID). */
  requestId?(): string;
  /** Fresh reads for Check again (reads only, never writes). */
  readNotes(contactId: string): Promise<{ body: string }[]>;
  readOccupancy(contactId: string): Promise<string | null>;
  now(): string;
  /**
   * B15-29 D2 r6, Bones I1: capture the protected session before a Save; the check turns false once that session ended
   * or was replaced. Absent (tests, One sign-in off): always live.
   */
  captureSession?(): () => boolean;
}
export type SaveHooks = { onConfirmed?: (item: { id: SaveItemId; signature: string }, sent: SentRecord) => void };

/**
 * B15-30 / INV-140 (Bones REVISE on f83e5c1): an operation whose request may have reached GHL without a confirmed
 * answer, as kept across leaving the page (lib/conversation-unresolved-store.ts). Optional: without a store the
 * coordinator behaves exactly as before (recovery within the open page only).
 */
export type UnresolvedOp = { id: SaveItemId; signature: string; sent: SentRecord; requestId: string };
export type UnresolvedStore = { load(dealKey: string): UnresolvedOp[]; save(dealKey: string, ops: UnresolvedOp[]): void };
export const RESTORED_UNRESOLVED_MESSAGE =
  "An earlier save of this from a previous visit was never confirmed, so it may still reach GHL. Nothing will be sent again for it until Check again finds it on the record.";

/**
 * ONE save in flight for the whole page. Results are kept per deal key for this visit. A late answer only
 * updates the deal it was started for. Defense in depth: even a stale plan cannot re-send an uncertain item
 * or a confirmed identical one.
 */
function newRequestId(client: SaveClient): string {
  if (typeof client.requestId === "function") return client.requestId();
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  throw new Error("no request id is available");
}

export class SellerConversationSaveCoordinator {
  private deals = new Map<string, DealResults>();
  /** The hooks of the Save that started each item's current operation: a later confirmation (Check again, or the
   *  original request's late answer) reports through THEM, so the page compares against what that Save submitted. */
  private itemHooks = new Map<string, SaveHooks>();
  /** A late answer that arrived before the item was marked uncertain (same tick), applied right after. */
  private early = new Map<string, SendOutcome>();
  private inflight: string | null = null;
  /** B15-30 / INV-140: requests sent and not yet answered (kept so leaving mid-request is recoverable too). */
  private pending = new Map<string, UnresolvedOp>();
  private hydrated = new Set<string>();
  constructor(private readonly onChange: () => void = () => {}, private readonly store: UnresolvedStore | null = null) {}

  results(dealKey: string): DealResults { this.hydrate(dealKey); return this.deals.get(dealKey) ?? {}; }

  /** B15-30 / INV-140: an earlier visit's unresolved operations come back as UNCERTAIN (never as anything settled). */
  private hydrate(dealKey: string): void {
    if (!this.store || this.hydrated.has(dealKey)) return;
    this.hydrated.add(dealKey);
    let ops: UnresolvedOp[] = [];
    try { ops = this.store.load(dealKey); } catch { ops = []; }
    if (ops.length === 0) return;
    const cur = { ...(this.deals.get(dealKey) ?? {}) } as Record<string, ItemResult>;
    for (const o of ops) if (!cur[o.id]) cur[o.id] = { status: "uncertain", signature: o.signature, sent: o.sent, requestId: o.requestId, message: RESTORED_UNRESOLVED_MESSAGE };
    this.deals.set(dealKey, cur as DealResults);
  }
  /** Keeps exactly this deal's unresolved operations: uncertain or being checked, and sent but unanswered. */
  private persist(dealKey: string): void {
    if (!this.store) return;
    const ops: UnresolvedOp[] = [];
    for (const [id, r] of Object.entries(this.deals.get(dealKey) ?? {}) as [SaveItemId, ItemResult][]) {
      if (r && (r.status === "uncertain" || r.status === "checking")) ops.push({ id, signature: r.signature, sent: r.sent, requestId: r.requestId });
    }
    for (const [k, o] of this.pending) if (k.startsWith(`${dealKey}\u0000`) && !ops.some((x) => x.id === o.id)) ops.push(o);
    try { this.store.save(dealKey, ops); } catch { /* recovery limited to this page */ }
  }
  /** B15-30 / INV-140: the call id of this deal's restored unresolved call note, so a reopened call keeps its identity. */
  restoredCallId(dealKey: string): string | null {
    const r = this.results(dealKey).note;
    if (!r || !("sent" in r) || r.sent.kind !== "note") return null;
    const m = /^Call: ([A-Za-z0-9_-]{1,64})$/m.exec(r.sent.body);
    return m ? m[1] : null;
  }
  busy(): boolean { return this.inflight !== null; }

  private set(dealKey: string, id: SaveItemId, r: ItemResult) {
    this.deals.set(dealKey, { ...this.results(dealKey), [id]: r });
    this.persist(dealKey);
    this.onChange();
  }
  /** B15-29 D2 r6, Bones I1: put an item back exactly as it was before a Save whose session then ended or was replaced. */
  private restore(dealKey: string, id: SaveItemId, prev: ItemResult | undefined) {
    const next = { ...this.results(dealKey) } as Record<string, ItemResult>;
    if (prev === undefined) delete next[id]; else next[id] = prev;
    this.deals.set(dealKey, next as DealResults);
    this.itemHooks.delete(slot(dealKey, id));
    this.pending.delete(slot(dealKey, id));
    this.persist(dealKey);
    this.onChange();
  }

  /** Sends the plan's writes in order. Returns "busy" (nothing sent) while another save runs. */
  async save(dealKey: string, contactId: string, plan: SavePlan, client: SaveClient, hooks: SaveHooks = {}): Promise<"busy" | "done"> {
    if (this.inflight !== null) return "busy";
    this.inflight = dealKey;
    this.onChange();
    // B15-29 D2 r6, Bones I1: a Save whose session ends or is replaced while a write is out stops there. That item is put
    // back as it was, no hook runs, no later item is sent, and the old request's late answer is ignored.
    const live = client.captureSession?.() ?? (() => true);
    try {
      for (const p of plan.writes) {
        const prev = this.results(dealKey)[p.id];
        if (!p.write || p.signature === null) continue;
        if (prev && (prev.status === "uncertain" || prev.status === "checking" || prev.status === "saving")) continue;
        if (prev && prev.status === "confirmed" && prev.signature === p.signature) continue;
        const signature = p.signature;
        const id = p.id;
        const at = client.now();
        let sent: SentRecord;
        let outcome: SendOutcome;
        let requestId: string;
        try { requestId = newRequestId(client); } catch (e) {
          this.set(dealKey, id, { status: "refused", signature, message: `Not sent: ${(e as Error)?.message ?? "the save could not start"}` });
          continue;
        }
        this.itemHooks.set(slot(dealKey, id), hooks);
        const onLate = (late: SendOutcome) => { if (live()) this.settle(dealKey, id, requestId, late); };
        this.set(dealKey, id, { status: "saving", signature, requestId });
        try {
          if (p.write.kind === "note") {
            const body = p.write.body(at);
            sent = { kind: "note", contactId, body, at };
            this.pending.set(slot(dealKey, id), { id, signature, sent, requestId }); this.persist(dealKey);
            outcome = await client.send("note.create", contactId, { body }, requestId, onLate);
          } else {
            sent = { kind: "occupancy", contactId, value: p.write.value, at };
            this.pending.set(slot(dealKey, id), { id, signature, sent, requestId }); this.persist(dealKey);
            outcome = await client.send("contact.occupancy", contactId, { value: p.write.value }, requestId, onLate);
          }
        } catch (e) {
          this.pending.delete(slot(dealKey, id));
          if (!live()) { this.restore(dealKey, id, prev); break; }
          // The body could not be built, or the client broke its contract: nothing is known to have been sent.
          this.set(dealKey, p.id, { status: "refused", signature, message: `Not sent: ${(e as Error)?.message ?? "the save could not start"}` });
          continue;
        }
        this.pending.delete(slot(dealKey, id));
        if (!live()) { this.restore(dealKey, id, prev); break; }
        if (outcome.kind === "confirmed") {
          this.set(dealKey, p.id, { status: "confirmed", signature, sent, message: "Saved (confirmed)." });
          hooks.onConfirmed?.({ id: p.id, signature }, sent);
        } else if (outcome.kind === "refused") {
          this.set(dealKey, p.id, { status: "refused", signature, message: outcome.message });
        } else {
          this.set(dealKey, p.id, { status: "uncertain", signature, sent, requestId, message: outcome.message });
          const early = this.early.get(slot(dealKey, id, requestId));
          if (early) { this.early.delete(slot(dealKey, id, requestId)); this.settle(dealKey, id, requestId, early); }
        }
      }
    } finally {
      this.inflight = null;
      this.onChange();
    }
    return "done";
  }

  /**
   * Definitive evidence about ONE operation, identified by its request id: the original request's own answer,
   * after the page stopped waiting. Confirmed -> confirmed; refused (the server says nothing was sent) -> refused,
   * which Save may send again as a new operation; still indeterminate -> stays uncertain. Never sends anything.
   * Ignored when the item now belongs to another operation.
   */
  private settle(dealKey: string, id: SaveItemId, requestId: string, late: SendOutcome): void {
    const r = this.results(dealKey)[id];
    if (!r || !("requestId" in r) || r.requestId !== requestId) return;
    if (r.status === "saving") { this.early.set(slot(dealKey, id, requestId), late); return; }
    const { signature, sent } = r;
    if (late.kind === "confirmed") {
      this.set(dealKey, id, { status: "confirmed", signature, sent, message: "Saved (confirmed by the original request's own answer)." });
      (this.itemHooks.get(slot(dealKey, id)) ?? {}).onConfirmed?.({ id, signature }, sent);
    } else if (late.kind === "refused") {
      this.set(dealKey, id, { status: "refused", signature, message: `The original request answered that nothing was saved (${late.message}). Save may send it again.` });
    } else if (r.status === "uncertain") {
      this.set(dealKey, id, { ...r, message: `${r.message} The original request then answered without settling it: ${late.message}` });
    }
  }

  /**
   * Check again: reads the record (never writes). Found exactly -> confirmed. NOT found proves nothing -- the
   * original request may still land -- so the item stays uncertain with the same operation identity and Save
   * still does not send it (Bones C1). A failed read leaves it uncertain too. If the original request's own
   * answer settles the item while the read is out, that answer stands.
   */
  async check(dealKey: string, id: SaveItemId, client: SaveClient, hooks: SaveHooks = {}): Promise<void> {
    const r = this.results(dealKey)[id];
    if (!r || r.status !== "uncertain" || this.inflight !== null) return;
    const { sent, signature, requestId } = r;
    this.inflight = dealKey;
    this.set(dealKey, id, { status: "checking", signature, sent, requestId, message: "Checking the record…" });
    const stillChecking = () => { const n = this.results(dealKey)[id]; return !!n && n.status === "checking" && n.requestId === requestId; };
    try {
      let found: boolean;
      try {
        if (sent.kind === "note") found = (await client.readNotes(sent.contactId)).some((n) => n.body === sent.body);
        else found = (await client.readOccupancy(sent.contactId)) === sent.value;
      } catch (e) {
        if (stillChecking()) this.set(dealKey, id, { status: "uncertain", signature, sent, requestId, message: `${r.message} The check could not read the record (${(e as Error)?.message ?? "read failed"}).` });
        return;
      }
      if (!stillChecking()) return;
      if (found) {
        this.set(dealKey, id, { status: "confirmed", signature, sent, message: "Found on the record (confirmed by Check again)." });
        const started = this.itemHooks.get(slot(dealKey, id));
        (started && started.onConfirmed ? started : hooks).onConfirmed?.({ id, signature }, sent);
      } else {
        this.set(dealKey, id, { status: "uncertain", signature, sent, requestId, message: "Not found on the record yet. That does not show it was not saved: the original request may still land. Save will not send it again; check again later, or look in GHL before entering it again." });
      }
    } finally {
      this.inflight = null;
      this.onChange();
    }
  }
}

function slot(dealKey: string, id: SaveItemId, requestId?: string): string {
  return requestId === undefined ? `${dealKey}\u0000${id}` : `${dealKey}\u0000${id}\u0000${requestId}`;
}

/** The browser capability (runtime config): true only when the server projected exactly { enabled: true }. */
export function sellerConversationSaveAvailable(runtime: unknown): boolean {
  const v = (runtime as { sellerConversationSave?: unknown } | null)?.sellerConversationSave;
  return !!v && typeof v === "object" && (v as { enabled?: unknown }).enabled === true;
}
