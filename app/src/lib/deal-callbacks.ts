/**
 * B15-30 / INV-140 -- one callback per PROPERTY (Jess ruling 2026-12-02, Captain build GO 2026-12-02).
 *
 * Pure. No I/O, no React, no GHL identifiers. Nothing new is stored: each IAOS deal's callback is its LATEST outcome
 * when that outcome is a Follow-Up with a time (the existing strict parser, lib/seller-call-outcome.ts, scoped to the
 * opportunity); a later outcome (another Follow-Up, a Pass, an Accept) supersedes it. GHL's single contact callback
 * field is kept for compatibility:
 *   - a contact callback that matches no deal row of that contact is listed as a contact-only callback (legacy);
 *   - a contact callback at the same instant as one of its deal rows is the SAME callback (listed once);
 *   - a CLEARED contact callback field (the existing Dashboard Clear) hides every callback of that contact, so an
 *     intentional cancellation never silently reappears from an older Follow-Up note. The existing records cannot
 *     cancel ONE property only (see RESULTS: flagged to the Captain).
 * The existing do-not-call suppression and the existing Central-date due rules apply unchanged.
 */
import { latestOutcomeNoteForOpportunity } from "./seller-call-outcome";
import { isCallbackCancelled } from "./callback-cancel-note";

export type DealCallbackRow = {
  contactId: string;
  /** null for a contact-only (legacy) callback. */
  opportunityId: string | null;
  property: string | null;
  at: string;
  reason: string | null;
  source: "deal" | "contact";
};

export function dealCallbackRows(input: {
  contacts: readonly { id: string; callbackIso: string | null }[];
  opportunities: readonly { id: string; contactId: string; name: string }[];
  /** Notes of the contacts that were read; a contact missing here falls back to its contact callback only. */
  notesByContact: ReadonlyMap<string, readonly { body: string }[]>;
  doNotCall: ReadonlySet<string>;
}): DealCallbackRow[] {
  const rows: DealCallbackRow[] = [];
  for (const c of input.contacts) {
    if (input.doNotCall.has(c.id)) continue;
    const cbMs = c.callbackIso ? Date.parse(c.callbackIso) : NaN;
    if (!Number.isFinite(cbMs)) continue;                       // cleared (or never set): nothing for this contact
    const notes = input.notesByContact.get(c.id);
    const deals: DealCallbackRow[] = [];
    const cancelled: number[] = [];
    if (notes) for (const o of input.opportunities) {
      if (o.contactId !== c.id) continue;
      const latest = latestOutcomeNoteForOpportunity(notes as { body: string }[], o.id);
      if (latest && latest.kind === "follow_up" && latest.followUpAt) {
        /* B15-30 / INV-140 (Captain GO 2026-12-02): this property's callback was cancelled on its own. */
        if (isCallbackCancelled(notes, o.id, { at: latest.at, followUpAt: latest.followUpAt })) { cancelled.push(Date.parse(latest.followUpAt)); continue; }
        deals.push({ contactId: c.id, opportunityId: o.id, property: o.name, at: latest.followUpAt, reason: latest.reason, source: "deal" });
      }
    }
    rows.push(...deals);
    /* The contact field still at a cancelled property's instant is that cancelled callback, not a contact-only one. */
    if (!deals.some((d) => Date.parse(d.at) === cbMs) && !cancelled.includes(cbMs)) {
      rows.push({ contactId: c.id, opportunityId: null, property: null, at: new Date(cbMs).toISOString(), reason: null, source: "contact" });
    }
  }
  return rows;
}

/**
 * Cancelling one property's callback (Captain GO 2026-12-02): what the contact's single callback field should then hold
 * for compatibility. Unchanged (no write) unless it is the cancelled instant; then the soonest of the contact's other
 * active property callbacks, or empty when none is left.
 */
export function contactFieldAfterCancel(rows: readonly DealCallbackRow[], contactId: string, contactCallbackIso: string | null, cancelled: DealCallbackRow): { change: false } | { change: true; value: string | null } {
  if (!contactCallbackIso || Date.parse(contactCallbackIso) !== Date.parse(cancelled.at)) return { change: false };
  const others = rows.filter((r) => r.contactId === contactId && r.source === "deal" && r.opportunityId !== cancelled.opportunityId)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { change: true, value: others.length ? others[0].at : null };
}

/** Contacts whose notes the Dashboard reads: a callback set and not suppressed (one notes read each). */
export function contactsToRead(contacts: readonly { id: string; callbackIso: string | null }[], doNotCall: ReadonlySet<string>): string[] {
  return contacts.filter((c) => c.callbackIso && !doNotCall.has(c.id)).map((c) => c.id);
}
