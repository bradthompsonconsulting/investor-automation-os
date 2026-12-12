/**
 * B15-06 / INV-149 (Captain GO 2026-12-04) -- this deal's saved comparable sales, opened during a call from Price
 * Expectations or Offer Strategy. It shows the EXISTING approval-history viewer (ArvApprovalHistory) over the page, so the
 * question, its draft and the scroll position stay where they are; closing puts focus and scroll back.
 *
 * Read-only: the same two reads the viewer already makes for this deal, and nothing else. No import, calculation or
 * approval. Rendered INSIDE the page (never in <body>), so it is hidden with the page when the read session ends.
 */
import { useEffect, useRef, useState } from "react";
import { ArvApprovalHistory } from "./ArvApprovalHistory";
import { arvEvidenceAvailable, buildApprovalHistory, standinEvidenceStore } from "../lib/arv-evidence-store";
import { useApprovalHistoryData } from "../lib/use-approval-history-data";
import { markGuidedNavigation } from "../lib/lifecycle-blur";

/** Looking at the sales is navigation, never "done with this field": the field the rep was in does not save on this press. */
export function SeeSalesButton({ testid, onOpen }: { testid: string; onOpen: (from: HTMLElement) => void }) {
  const from = useRef<HTMLElement | null>(null);
  return (
    <button type="button" className="sc-link" data-testid={testid} aria-haspopup="dialog"
      onPointerDown={() => { from.current = document.activeElement as HTMLElement | null; markGuidedNavigation(); }}
      onClick={(e) => {
        const f = from.current;
        from.current = null;
        onOpen(f && f !== document.body && f.isConnected ? f : e.currentTarget);
      }}
      style={{ background: "none", border: "none", padding: 0, color: "#1EC8FF", fontSize: "12px", cursor: "pointer" }}>
      See comparable sales
    </button>
  );
}

export function SavedSalesDialog({ contactId, opportunityId, title, returnTo, onClose }: {
  contactId: string; opportunityId: string; title: string; returnTo: HTMLElement | null; onClose: () => void;
}) {
  const evidenceOn = arvEvidenceAvailable();
  const store = useRef(standinEvidenceStore());
  const { reads, reload } = useApprovalHistoryData({ enabled: evidenceOn, contactId, opportunityId, store: store.current, tick: 0 });
  const [openVersion, setOpenVersion] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const back = useRef(returnTo);

  useEffect(() => {
    const el = back.current;
    const spots: [Element, number][] = [];
    for (let p: Element | null = el; p; p = p.parentElement) if (p.scrollTop > 0) spots.push([p, p.scrollTop]);
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (el?.isConnected) el.focus({ preventScroll: true });
      for (const [p, top] of spots) p.scrollTop = top;
    };
  }, []);

  const loading = reads.notes.status === "loading" || reads.records.status === "loading";
  const history = buildApprovalHistory(
    reads.notes.status === "ok" ? reads.notes.value : reads.notes.status === "failed" ? null : [], opportunityId,
    reads.records.status === "ok" ? reads.records.value : reads.records.status === "failed" ? null : []);

  return (
    /* tabIndex: a click on plain text keeps focus in here, so Escape still works. */
    <div ref={dialog} className="sc-sched-backdrop" data-testid="saved-sales" data-deal={opportunityId} tabIndex={-1} style={{ outline: "none" }} role="dialog" aria-modal="true" aria-labelledby="saved-sales-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
        if (e.key !== "Tab") return;
        const stops = [...(panel.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]") ?? [])];
        const first = stops[0], last = stops[stops.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }}>
      <div ref={panel} className="sc-sched" style={{ width: "min(900px, 92vw)", overscrollBehavior: "contain" }}>
        <div style={{ position: "sticky", top: "-14px", zIndex: 1, background: "#0F172A", padding: "6px 0", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
          <strong id="saved-sales-title" style={{ fontSize: "14px" }}>Comparable sales · {title}</strong>
          <button type="button" className="sc-save-button" data-testid="saved-sales-close" ref={closeButton} onClick={onClose}>Back to the call</button>
        </div>
        {evidenceOn ? (
          <ArvApprovalHistory history={history} loading={loading} onRetry={() => {
            /* The viewer removes Read again while it reads, so focus moves to the dialog itself: Escape still works, and a held
               Enter presses nothing. */
            dialog.current?.focus({ preventScroll: true });
            void reload();
          }}
            openVersion={openVersion} onToggle={(v) => setOpenVersion((cur) => (cur === v ? null : v))} />
        ) : <div data-testid="saved-sales-off">Saved sales are not available here yet. Nothing was read.</div>}
      </div>
    </div>
  );
}
