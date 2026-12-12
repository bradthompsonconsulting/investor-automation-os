/**
 * B15-30 / INV-140 (Bones REVISE on f83e5c1, 2026-12-01) -- the conversation save's UNRESOLVED operations, kept in this
 * browser so they survive leaving the page and reopening the deal.
 *
 * What is kept, per deal: each Save item whose request may have reached GHL without a confirmed answer -- its request
 * id, its content signature and the exact content sent (for a note, the full body). Nothing else. An entry is removed
 * when the item is settled (confirmed, or refused: provably not sent). Restored entries come back as UNCERTAIN, so the
 * read-only Check again stays available and Save/Finish never sends that item again until it is settled.
 *
 * Storage may be unavailable (private mode, denied): then this is a no-op and recovery is limited to the open page,
 * exactly as before. Malformed entries are dropped whole, never half-trusted.
 */
import type { SaveItemId, SentRecord, UnresolvedOp, UnresolvedStore } from "./seller-conversation-save";

const PREFIX = "iaos:conversation-unresolved:v1:";
const IDS: ReadonlySet<string> = new Set(["note", "timing", "price", "sellerPosition", "occupancy", "identity", "address", "reason"]);

function storage(): Storage | null {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    if (!s) return null;
    const probe = `${PREFIX}probe`;
    s.setItem(probe, "1"); s.removeItem(probe);
    return s;
  } catch { return null; }
}

function validSent(v: unknown): v is SentRecord {
  const s = v as Record<string, unknown> | null;
  if (!s || typeof s !== "object" || typeof s.contactId !== "string" || typeof s.at !== "string") return false;
  if (s.kind === "note") return typeof s.body === "string";
  if (s.kind === "occupancy") return typeof s.value === "string";
  return false;
}

/** Parses a stored list; anything not exactly the expected shape is dropped. */
export function parseUnresolved(raw: string | null): UnresolvedOp[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(v)) return [];
  return v.filter((o): o is UnresolvedOp => !!o && typeof o === "object"
    && IDS.has((o as UnresolvedOp).id) && typeof (o as UnresolvedOp).signature === "string"
    && typeof (o as UnresolvedOp).requestId === "string" && validSent((o as UnresolvedOp).sent))
    .map((o) => ({ id: o.id as SaveItemId, signature: o.signature, requestId: o.requestId, sent: o.sent }));
}

/** The browser store for one GHL location. Keyed by the deal key (contact|opportunity). */
export function createLocalUnresolvedStore(env: string): UnresolvedStore {
  const key = (dealKey: string) => `${PREFIX}${env}:${dealKey}`;
  return {
    load(dealKey) {
      const s = storage();
      if (!s) return [];
      return parseUnresolved(s.getItem(key(dealKey)));
    },
    save(dealKey, ops) {
      const s = storage();
      if (!s) return;
      try {
        if (ops.length === 0) s.removeItem(key(dealKey));
        else s.setItem(key(dealKey), JSON.stringify(ops));
      } catch { /* storage full or denied: recovery is limited to this page */ }
    },
  };
}
