/**
 * Seller Workspace Part 2 (Captain GO 2026-11-26; plan v3/v4 D5) -- the ONE private "Reserve for unresolved repairs".
 *
 * Pure. A browser draft only: never saved, never sent, never part of an approval, readiness or any recorded figure.
 * It applies only while the estimate still has unresolved items, and it is added AFTER the repair engine's total, so
 * the engine's 10% FMTM (BOOK amounts only) can never apply to it.
 */
export type ReserveScenario =
  | { applies: false; reason: "resolved" | "no_reserve" | "invalid"; engineTotal: number }
  | { applies: true; engineTotal: number; reserve: number; scenarioTotal: number };

/** A typed reserve: a plain non-negative dollar amount ("" = none). */
export function parseReserve(raw: string): number | null | "invalid" {
  const t = raw.replace(/[$,\s]/g, "");
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return "invalid";
  return Number(t);
}

export function reserveScenario(engine: { total: number; unresolved: number }, raw: string): ReserveScenario {
  if (engine.unresolved <= 0) return { applies: false, reason: "resolved", engineTotal: engine.total };
  const r = parseReserve(raw);
  if (r === "invalid") return { applies: false, reason: "invalid", engineTotal: engine.total };
  if (r === null || r === 0) return { applies: false, reason: "no_reserve", engineTotal: engine.total };
  return { applies: true, engineTotal: engine.total, reserve: r, scenarioTotal: engine.total + r };
}
