/**
 * B15-22 / INV-131 selected property (Captain GO 2026-12-03) -- which property is an ARV for?
 *
 * The SELECTED DEAL decides, from its own address fields in GHL (opportunity.property_*). A contact has one address and may
 * have several deals, so the contact's address never stands in for a deal's. The field ids are found by fieldKey in GHL's own
 * field definitions, as the contact's property facts already are (arv-workspace-model.ts); no configuration is involved.
 *
 * Size, beds, baths and year still come from the contact, so a deal whose address differs from the contact's is STOPPED too:
 * its facts would be another property's. Anything unknown, incomplete, conflicting or unreadable is "stopped": nothing can be
 * confirmed, approved or overridden, and nothing is written. Read-only.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ghl } from "./ghl";
import { readFetch } from "./read-session";
import { getRuntimeConfig } from "../../shared/ghl-config";

export type DealAddress = { street: string; unit: string; city: string; state: string; zip: string };
export type ContactAddress = { address1?: string | null; city?: string | null; state?: string | null; postalCode?: string | null };
export type StopReason = "no_fields" | "missing" | "incomplete" | "conflict" | "unreadable";
export type DealSubject =
  | { kind: "loading" }
  | { kind: "known"; address: DealAddress; display: string }
  | { kind: "stopped"; reason: StopReason; message: string };

const FIELD_KEYS: Record<keyof DealAddress, string> = {
  street: "opportunity.property_street", unit: "opportunity.property_unit", city: "opportunity.property_city",
  state: "opportunity.property_state", zip: "opportunity.property_zip",
};
const PARTS = Object.keys(FIELD_KEYS) as (keyof DealAddress)[];

const OFF = "Comps and ARV approval are off for this deal.";
const stopped = (reason: StopReason, message: string): DealSubject => ({ kind: "stopped", reason, message: `${message} ${OFF}` });
export const SUBJECT_UNREADABLE = stopped("unreadable", "This deal's property address could not be read right now.");

const words = (v: string) => v.toLowerCase().replace(/[.,#]/g, " ").replace(/\b(unit|apt|apartment|ste|suite)\b/g, " ").replace(/\s+/g, " ").trim();
export function formatDealAddress(a: DealAddress): string {
  return `${a.street}${a.unit ? ` Unit ${a.unit.replace(/^(unit|apt|apartment|ste|suite|#)\.?\s*/i, "")}` : ""}, ${a.city}, ${a.state} ${a.zip}`;
}

/** The deal's own address against the contact's. `opportunity` is one deal's single read; `definitions` GHL's deal fields. */
export function resolveDealSubject(opportunity: unknown, definitions: unknown, expected: { opportunityId: string; contactId: string }, contact: ContactAddress): DealSubject {
  const o = opportunity as { id?: unknown; contactId?: unknown; customFields?: unknown } | null;
  if (!o || o.id !== expected.opportunityId || o.contactId !== expected.contactId || !Array.isArray(definitions)) return SUBJECT_UNREADABLE;
  const fields = o.customFields === undefined || o.customFields === null ? [] : o.customFields;
  if (!Array.isArray(fields)) return SUBJECT_UNREADABLE;
  const a: DealAddress = { street: "", unit: "", city: "", state: "", zip: "" };
  let defined = 0;
  for (const part of PARTS) {
    const ids = definitions.filter((d) => d?.fieldKey === FIELD_KEYS[part]).map((d) => d.id);
    if (ids.length > 1) return SUBJECT_UNREADABLE;
    if (ids.length === 0) continue;
    defined += 1;
    const found = fields.filter((f) => f?.id === ids[0]);
    if (found.length > 1) return SUBJECT_UNREADABLE;
    const raw = found[0]?.fieldValue;
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string") return SUBJECT_UNREADABLE;
    a[part] = raw.replace(/\s+/g, " ").trim();
  }
  if (defined < PARTS.length) return stopped("no_fields", "GHL has no property address fields for deals here, so IAOS can't tell which property this deal is for.");
  if (PARTS.every((p) => a[p] === "")) return stopped("missing", "This deal has no property address in GHL, so IAOS can't tell which property it is for. Add the address to the deal, then read it again.");
  if (!a.street || !a.city || !/^[A-Za-z]{2}$/.test(a.state) || !/^\d{5}$/.test(a.zip)) {
    return stopped("incomplete", "This deal's property address in GHL is incomplete: it needs the street, city, two-letter state and five-digit ZIP. Complete it, then read it again.");
  }
  const display = formatDealAddress(a);
  const same = words(`${a.street} ${a.unit}`) === words(contact.address1 ?? "") && words(a.city) === words(contact.city ?? "")
    && words(a.state) === words(contact.state ?? "") && a.zip === (contact.postalCode ?? "").trim().slice(0, 5);
  if (!same) {
    const theirs = [contact.address1, contact.city, [contact.state, contact.postalCode].filter(Boolean).join(" ")].filter((v) => (v ?? "").trim()).join(", ");
    return stopped("conflict", `This deal is for ${display}, but the seller's record ${theirs ? `says ${theirs}` : "has no address"}. The size, beds and baths come from the seller's record, so they may be for another property. Correct the address in GHL, then read it again.`);
  }
  return { kind: "known", address: a, display };
}

async function readDealSubject(contactId: string, opportunityId: string, contact: ContactAddress): Promise<DealSubject> {
  try {
    const path = `/locations/${getRuntimeConfig().locationId}/customFields?model=opportunity`;
    const [body, res] = await Promise.all([
      ghl.opportunities.get(opportunityId),
      readFetch(`/.netlify/functions/ghl-proxy?path=${encodeURIComponent(path)}`, { method: "GET" }),
    ]);
    if (!res.ok) return SUBJECT_UNREADABLE;
    return resolveDealSubject(body?.opportunity ?? body, (await res.json())?.customFields, { opportunityId, contactId }, contact);
  } catch {
    return SUBJECT_UNREADABLE;
  }
}

/** The selected deal's subject. An answer for another deal, or for an earlier attempt, is never shown. */
export function useDealSubject(contactId: string, opportunityId: string, contact: ContactAddress): { subject: DealSubject; reading: boolean; reload: () => Promise<DealSubject> } {
  const key = JSON.stringify([contactId, opportunityId, contact.address1 ?? "", contact.city ?? "", contact.state ?? "", contact.postalCode ?? ""]);
  const [state, setState] = useState<{ key: string; subject: DealSubject }>({ key, subject: { kind: "loading" } });
  const [reading, setReading] = useState(true);
  const attempt = useRef(0);
  const current = useRef({ key, contactId, opportunityId, contact });
  current.current = { key, contactId, opportunityId, contact };
  const reload = useCallback(async () => {
    const c = current.current;
    const mine = ++attempt.current;
    setReading(true);
    const subject = await readDealSubject(c.contactId, c.opportunityId, c.contact);
    if (mine === attempt.current) { setState({ key: c.key, subject }); setReading(false); }
    return subject;
  }, []);
  useEffect(() => { void reload(); }, [key, reload]);
  return { subject: state.key === key ? state.subject : { kind: "loading" }, reading, reload };
}
