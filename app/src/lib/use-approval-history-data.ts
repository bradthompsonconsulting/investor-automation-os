/**
 * B15-22 / INV-131 r2 (Bones REVISE on a9d2067) -- the approval history's own reads, with an explicit FAILED state.
 *
 * The history needs the deal's approval notes and its saved evidence. Either read can fail; a failed read is reported as
 * "failed", never as an empty list, and "Read again" re-runs both. Reads are keyed by contact + deal and a request
 * counter, so an answer for an earlier deal or an earlier attempt is dropped. Read-only: nothing here writes.
 *
 * This is a SEPARATE read from ArvCompsWorkspace's pinned approval-ledger read (B15-22 S9), which still serves the
 * "ARV on record" line unchanged. While the evidence store is off (hosted), this hook reads nothing.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ghl } from "./ghl";
import type { ArvEvidenceStore } from "./arv-evidence-store";

export type Read<T> = { status: "loading" } | { status: "ok"; value: T } | { status: "failed" };
export type HistoryReads = { notes: Read<{ body: string }[]>; records: Read<unknown[]> };

const LOADING: HistoryReads = { notes: { status: "loading" }, records: { status: "loading" } };

export function useApprovalHistoryData(o: { enabled: boolean; contactId: string; opportunityId: string; store: ArvEvidenceStore; tick: number }) {
  const key = `${o.contactId}|${o.opportunityId}`;
  const [state, setState] = useState<{ key: string; reads: HistoryReads }>({ key, reads: LOADING });
  const attempt = useRef(0);
  const current = useRef(o);
  current.current = o;

  const reload = useCallback(async (): Promise<HistoryReads> => {
    const { enabled, contactId, opportunityId, store } = current.current;
    const k = `${contactId}|${opportunityId}`;
    if (!enabled) return LOADING;
    const mine = ++attempt.current;
    setState({ key: k, reads: LOADING });
    const [notes, records] = await Promise.all([
      ghl.notes.list(contactId)
        .then((body): Read<{ body: string }[]> => (Array.isArray(body?.notes) ? { status: "ok", value: body.notes } : { status: "failed" }))
        .catch((): Read<{ body: string }[]> => ({ status: "failed" })),
      store.list(opportunityId)
        .then((value): Read<unknown[]> => ({ status: "ok", value }))
        .catch((): Read<unknown[]> => ({ status: "failed" })),
    ]);
    const reads = { notes, records };
    if (mine === attempt.current) setState({ key: k, reads });
    return reads;
  }, []);

  useEffect(() => {
    if (o.enabled) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.enabled, key, o.tick]);

  return { reads: state.key === key ? state.reads : LOADING, reload };
}
