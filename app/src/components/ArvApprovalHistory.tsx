import type { ApprovalHistory, EvidenceRecord } from "../lib/arv-evidence-store";

/**
 * B15-22 / INV-131 -- this deal's ARV approvals, newest first, each with the sales and decisions behind it where its
 * evidence was saved. Older approvals that have only their summary note are labelled as such; evidence saved for an
 * approval that never completed is shown apart from the approvals. Read-only.
 */
const money = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }));
const when = (s: string) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? `${new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })} CT` : s;
};
const pill = (text: string, color: string) => <span style={{ fontSize: "11px", borderRadius: "999px", padding: "2px 8px", border: `1px solid ${color}`, color }}>{text}</span>;

function EvidenceDetail({ record }: { record: EvidenceRecord }) {
  const s = record.snapshot;
  const cls = new Map((s.search?.classifications ?? []).map((c) => [c.evidenceId, c]));
  const r = s.reconciliation;
  const d = record.decision;
  return (
    <div data-testid={`arv-history-detail-${record.version}`} style={{ marginTop: "10px", fontSize: "12px", color: "#E2E8F0" }}>
      <div style={{ color: "#22C55E" }} data-testid="arv-history-verified">✔ Saved evidence version {record.version} matches its fingerprint ({s.fingerprint})</div>
      <div style={{ color: "#94A3B8", marginTop: "4px" }}>
        Source <strong data-testid="arv-history-source">{s.source.fileName}</strong> · {s.source.rowCount} rows · subject {s.subject.propertyType}, {s.subject.squareFeet} sqft, {s.subject.subdivision || "no subdivision"} · search level {s.search?.level ?? "—"} · {s.search?.acceptedCount ?? 0} accepted · {r ? `${r.outcome}, evidence ${r.evidenceState}` : "not reconciled"}
      </div>
      <div data-testid="arv-history-decision" style={{ marginTop: "4px" }}>
        {d.kind} <strong>{money(d.amount)}</strong> by {d.decidedBy}, {when(d.decidedAt)} — IAOS recommended {money(d.recommendedArv)}
      </div>
      <table data-testid={`arv-history-sales-${record.version}`} style={{ width: "100%", borderCollapse: "collapse", marginTop: "8px" }}>
        <thead><tr>{["Sale", "Date", "Price", "Sqft", "Subdivision", "Disposition", "Why"].map((h) => <th key={h} style={{ textAlign: "left", color: "#64748B", fontSize: "10px", padding: "4px 6px", borderBottom: "1px solid #1E293B" }}>{h}</th>)}</tr></thead>
        <tbody>
          {s.comps.map((c) => {
            const k = cls.get(c.evidenceId);
            const color = k?.disposition === "ACCEPTED" ? "#22C55E" : k?.disposition === "SUPPORTING" ? "#F59E0B" : "#F87171";
            return (
              <tr key={c.evidenceId} data-disposition={k?.disposition ?? "NOT CLASSIFIED"} style={{ borderBottom: "1px solid #1E293B" }}>
                <td style={{ padding: "4px 6px" }}>{c.address.formatted || `Row ${c.rowNumber}`}</td>
                <td style={{ padding: "4px 6px" }}>{c.saleDate ?? "—"}</td>
                <td style={{ padding: "4px 6px" }} data-testid="arv-history-price">{money(c.salePrice)}</td>
                <td style={{ padding: "4px 6px" }}>{c.squareFeet ?? "—"}</td>
                <td style={{ padding: "4px 6px" }}>{c.subdivision}</td>
                <td style={{ padding: "4px 6px", color, fontWeight: 700 }}>{k?.disposition ?? "NOT CLASSIFIED"}</td>
                <td style={{ padding: "4px 6px", color: "#94A3B8" }}>{k?.reasons.join(" ") ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ArvApprovalHistory({ history, loading, onRetry, openVersion, onToggle }: {
  history: ApprovalHistory; loading: boolean; onRetry: () => void; openVersion: number | null; onToggle: (version: number) => void;
}) {
  const retry = (
    <button type="button" data-testid="arv-history-retry" onClick={onRetry} disabled={loading}
      style={{ marginLeft: "8px", background: "none", border: "1px solid rgba(30,200,255,.45)", borderRadius: "6px", padding: "2px 8px", color: "#1EC8FF", cursor: loading ? "not-allowed" : "pointer", font: "inherit" }}>
      Read again
    </button>
  );
  const unknown = !loading && (history.notesUnavailable || history.evidenceUnavailable);
  return (
    <section data-testid="arv-history" aria-label="ARV approval history" style={{ marginTop: "12px", padding: "12px 14px", borderRadius: "8px", border: "1px solid #334155", background: "#0A0E1A", fontSize: "12px", color: "#94A3B8" }}>
      <div style={{ color: "#E2E8F0", fontWeight: 600 }}>Approval history for this deal</div>
      {loading ? <div data-testid="arv-history-loading">Reading the approval history…</div> : null}
      {!loading && history.notesUnavailable ? (
        <div data-testid="arv-history-notes-unavailable" role="alert" style={{ color: "#F59E0B", marginTop: "4px" }}>
          The approval notes for this deal could not be read, so IAOS cannot tell which saved evidence was approved. Nothing below is marked approved or incomplete.{retry}
        </div>
      ) : null}
      {!loading && history.evidenceUnavailable ? (
        <div data-testid="arv-history-evidence-unavailable" role="alert" style={{ color: "#F59E0B", marginTop: "4px" }}>
          The saved evidence for this deal could not be read right now. Approvals below show what their notes say; their sales are not shown until it can be read.{history.notesUnavailable ? null : retry}
        </div>
      ) : null}
      {history.refused ? <div data-testid="arv-history-refused" style={{ color: "#F87171" }}>{history.refused} saved evidence record{history.refused === 1 ? "" : "s"} could not be verified and {history.refused === 1 ? "is" : "are"} not shown as evidence.</div> : null}
      {!loading && !unknown && history.entries.length === 0 ? <div data-testid="arv-history-empty">No ARV approvals for this deal yet.</div> : null}
      {history.entries.map((e, i) => (
        <div key={`${e.kind}-${e.at}-${i}`} data-testid={`arv-history-entry-${i}`} data-kind={e.kind} data-amount={e.amount} style={{ marginTop: "8px", paddingTop: "8px", borderTop: i ? "1px solid #1E293B" : "none" }}>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div><strong style={{ color: "#1EC8FF", fontSize: "14px" }}>{money(e.amount)}</strong> <span>{e.kind === "evidence-without-approval" || e.kind === "evidence-status-unknown" ? `evidence saved for an ${e.record.decision.kind === "APPROVED" ? "Approve" : "Override"}` : e.decision} · {when(e.at)}</span></div>
            {e.kind === "evidence" ? pill("Sales and decisions saved", "#22C55E")
              : e.kind === "summary-only" ? pill("Summary only", "#F59E0B")
              : e.kind === "evidence-status-unknown" ? pill("Approval status unknown", "#94A3B8")
              : e.kind === "evidence-unavailable" ? pill("Evidence not readable right now", "#94A3B8")
              : pill("Approval not completed", "#F87171")}
          </div>
          {e.kind === "evidence-status-unknown" ? (
            <>
              <div data-testid={`arv-history-status-unknown-${i}`} style={{ marginTop: "4px" }}>Saved evidence. Whether it was approved cannot be told until the approval notes are read.</div>
              <button type="button" data-testid={`arv-history-view-${e.record.version}`} aria-expanded={openVersion === e.record.version} onClick={() => onToggle(e.record.version)}
                style={{ marginTop: "6px", background: "none", border: 0, padding: 0, color: "#1EC8FF", cursor: "pointer", textDecoration: "underline", font: "inherit" }}>
                {openVersion === e.record.version ? "Hide the sales" : `See the saved sales (${money(e.amount)})`}
              </button>
              {openVersion === e.record.version ? <EvidenceDetail record={e.record} /> : null}
            </>
          ) : e.kind === "evidence-unavailable" ? (
            <div data-testid={`arv-history-evidence-unavailable-${i}`} style={{ marginTop: "4px" }}>
              The evidence for this approval could not be read right now (this is not the same as an approval made before evidence was saved).
              <div style={{ color: "#64748B", marginTop: "3px" }}>{e.summary.filter(([k]) => /Accepted comp count|Search level|Evidence state|PropStream CSV|Operator/.test(k)).map(([k, v]) => `${k}: ${v}`).join(" · ")}</div>
            </div>
          ) : e.kind === "evidence" ? (
            <>
              <button type="button" data-testid={`arv-history-view-${e.record.version}`} aria-expanded={openVersion === e.record.version} onClick={() => onToggle(e.record.version)}
                style={{ marginTop: "6px", background: "none", border: 0, padding: 0, color: "#1EC8FF", cursor: "pointer", textDecoration: "underline", font: "inherit" }}>
                {openVersion === e.record.version ? "Hide the sales" : `See the sales behind ${money(e.amount)}`}
              </button>
              {openVersion === e.record.version ? <EvidenceDetail record={e.record} /> : null}
            </>
          ) : e.kind === "summary-only" ? (
            <div data-testid={`arv-history-summary-${i}`} style={{ marginTop: "4px" }}>
              {history.refused
                ? "Summary only — no verified sales match this approval, and a saved record on this deal could not be verified."
                : "Summary only — no saved sales were found for this approval. It may have been made before sales were saved, or the record is missing."}
              <div style={{ color: "#64748B", marginTop: "3px" }}>{e.summary.filter(([k]) => /Accepted comp count|Search level|Evidence state|PropStream CSV|Operator/.test(k)).map(([k, v]) => `${k}: ${v}`).join(" · ")}</div>
            </div>
          ) : (
            <div data-testid={`arv-history-incomplete-${i}`} style={{ marginTop: "4px" }}>
              Evidence was saved for {money(e.amount)}, but the ARV approval did not complete. Approve again to finish it: this evidence is reused, never duplicated.
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
