import { useState } from "react";
import { RepairEstimator } from "../pages/UnderwritingWorkspace";
import { reserveScenario } from "../lib/repair-reserve";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/**
 * Seller Workspace Part 2 (Captain GO 2026-11-26) -- Property Condition on Seller Call: the EXISTING repair estimator
 * (the same `RepairEstimator` Underwriting renders: same categories, editable amounts, math and approval path), for the
 * deal on screen, plus the ONE private reserve for unresolved repairs (lib/repair-reserve.ts).
 *
 * The reserve is a browser draft for this page visit only. It never reaches the estimator, its approval, readiness or
 * any write: the estimator only REPORTS its total and unresolved count to it. It shows only while unresolved items
 * remain, and is added after the engine total.
 */
export function PropertyConditionPanel({ opportunityId, onPersisted }: { opportunityId: string; onPersisted: () => void }) {
  const [engine, setEngine] = useState<{ total: number; unresolved: number } | null>(null);
  const [reserveRaw, setReserveRaw] = useState("");
  const scenario = engine ? reserveScenario(engine, reserveRaw) : null;
  return (
    <div data-testid="property-condition-panel" data-deal={opportunityId}>
      <div data-testid="seller-call-repair-estimator">
        <RepairEstimator key={opportunityId} opportunityId={opportunityId} onPersisted={onPersisted} onEstimate={setEngine} />
      </div>
      {engine && engine.unresolved > 0 ? (
        <div data-testid="repair-reserve" style={{ marginTop: "12px", padding: "12px 14px", background: "#0F172A", border: "1px dashed rgba(251,191,36,0.5)", borderRadius: "10px" }}>
          <label htmlFor="repair-reserve-input" style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#FCD34D", marginBottom: "4px" }}>
            Reserve for unresolved repairs (private)
          </label>
          <input id="repair-reserve-input" data-testid="repair-reserve-input" inputMode="decimal" value={reserveRaw} placeholder="$0"
            onChange={(e) => setReserveRaw(e.target.value)}
            style={{ width: "160px", background: "#0A1530", color: "#E2E8F0", border: "1px solid rgba(148,163,184,0.35)", borderRadius: "6px", padding: "6px 8px", fontSize: "13px" }} />
          <div data-testid="repair-reserve-scenario" style={{ fontSize: "12px", color: "#E2E8F0", marginTop: "6px" }}>
            {scenario && scenario.applies
              ? `Repair estimate ${money(scenario.engineTotal)} + reserve ${money(scenario.reserve)} = ${money(scenario.scenarioTotal)} for your private scenario.`
              : scenario && !scenario.applies && scenario.reason === "invalid" ? "Enter a dollar amount." : `${engine.unresolved} unresolved item${engine.unresolved === 1 ? "" : "s"}: add a reserve for your private scenario if you want one.`}
          </div>
          <div style={{ fontSize: "11px", color: "#94A3B8", marginTop: "4px" }}>
            Not saved. Never part of the repair approval, readiness or any recorded figure. It disappears once every item is resolved.
          </div>
        </div>
      ) : null}
    </div>
  );
}
