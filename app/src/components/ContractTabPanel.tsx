import { Link } from "react-router-dom";
import type { ContractTab, ContractMissing } from "../lib/contract-tab";

/**
 * Seller Workspace Part 4 (Captain GO 2026-11-30; plan v4 Part 4) -- the Contract tab, inline on Seller Call.
 * Before agreement: exactly what is missing (lib/contract-tab.ts), each with ONE click to the Offer Strategy control
 * that resolves it. After agreement: the Contract Workspace for THIS deal. Display and navigation only: nothing here
 * writes, records or sends anything.
 */
const box: React.CSSProperties = { padding: "12px 14px", background: "#0F172A", border: "1px solid #1E293B", borderRadius: "10px" };
const btn: React.CSSProperties = { padding: "6px 10px", borderRadius: "6px", border: "1px solid rgba(30,200,255,0.4)", background: "rgba(30,200,255,0.08)", color: "#1EC8FF", fontSize: "12px", cursor: "pointer", textDecoration: "none", display: "inline-block" };

export function ContractTabPanel({ tab, onGo }: { tab: ContractTab; onGo: (item: ContractMissing) => void }) {
  if (tab.kind === "agreed") {
    return (
      <div data-testid="contract-tab" data-state="agreed" style={{ ...box, borderColor: "rgba(34,197,94,0.35)" }}>
        <div style={{ fontSize: "13px", fontWeight: 700, color: "#6EE7B7" }}>Agreement reached at {tab.priceText}</div>
        <div data-testid="contract-tab-checklist" style={{ fontSize: "12px", color: "#CBD5E1", marginTop: "4px" }}>
          Contract Ready checklist: {tab.checklistDone} of {tab.checklistTotal} done.
        </div>
        <Link data-testid="contract-tab-open-workspace" to={tab.href} style={{ ...btn, marginTop: "10px" }}>Open the Contract Workspace for this deal →</Link>
        <div style={{ fontSize: "11px", color: "#64748B", marginTop: "8px" }}>Nothing is sent from here: the Contract Workspace prepares the contract.</div>
      </div>
    );
  }
  return (
    <div data-testid="contract-tab" data-state="missing" style={{ ...box, borderColor: "rgba(245,158,11,0.35)" }}>
      <div style={{ fontSize: "13px", fontWeight: 700, color: "#FCD34D" }}>Not ready for a contract yet. What is missing:</div>
      <ol data-testid="contract-tab-missing" style={{ margin: "8px 0 0", paddingLeft: "18px", display: "grid", gap: "8px" }}>
        {tab.items.map((item) => (
          <li key={item.id} data-testid={`contract-missing-${item.id}`} style={{ fontSize: "12px", color: "#E2E8F0", lineHeight: 1.5 }}>
            <div>{item.text}</div>
            <button type="button" data-testid={`contract-missing-${item.id}-go`} data-target={item.target} style={{ ...btn, marginTop: "4px" }} onClick={() => onGo(item)}>
              {item.action} (Offer Strategy) →
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
