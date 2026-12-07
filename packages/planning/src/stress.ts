/**
 * B-11 (Phase 5 plan, step 6): the stress test of a trader's OWN open paper positions, built on `runStress` (scenario-stress-v1, in @twins/risk). It lives in planning, beside the other per-account risk
 * evaluation, so trader routes reach it without importing the legacy risk package directly (the operator-book boundary, tests/unit/security/legacyBoundary.test.ts).
 *
 * PURE. The caller supplies the open positions with their latest fresh marks, the effective capital profile and risk policy. Nothing here reads a price, places, closes or approves anything.
 *
 * Honesty rules:
 * - A position is stressed only on a FRESH mark (the same rule as the Trading screen). Without one it is listed under `excluded` (NO_FRESH_MARK), never valued at its entry price.
 * - Option positions are excluded (OPTION_NEEDS_RATE) until a risk-free rate is configured (owner decision D9). Their Greeks cannot be computed, and an option is never shown with invented Greeks.
 * - Every equity-like position is assumed to move with the market (beta 1), because no beta source exists; the assumption is returned with the result.
 * - The limit a scenario is compared with is the trader's own maximum daily loss as a percent of available capital. Without a capital profile or a policy the stress is UNAVAILABLE, with the reason.
 */
import { DEFAULT_SCENARIOS, STRESS_VERSION, runStress, type Scenario, type StressPosition, type StressReport } from "@twins/risk";
/** RA-07 (Phase 9 step 31): event scenarios MEASURED from stored history, for the trader routes (which reach the risk package only through planning). */
export { EVENT_SCENARIO_LIMITATIONS, EVENT_SCENARIO_POLICY, EVENT_SCENARIO_VERSION, dayBarsOf, measureEventScenarios, type EventRecord, type EventScenarioReport, type MarketBar } from "@twins/risk";

export const PORTFOLIO_STRESS_VERSION = "portfolio-stress-v1";
export interface OpenPositionForStress {
  instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string; stopLoss: string | null;
  /** From the position's recorded rules; anything else is "unknown". */
  instrumentKind: "equity" | "option" | "unknown";
  mark: { price: string; asOf: string; source: string } | null;
}
export interface PortfolioStressInput { positions: readonly OpenPositionForStress[]; availableCapital: string | null; maxDailyLoss: string | null; scenarios?: readonly Scenario[] }
export type ExclusionReason = "NO_FRESH_MARK" | "OPTION_NEEDS_RATE" | "UNKNOWN_INSTRUMENT_KIND" | "INVALID_POSITION";
export interface StressedPosition { instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: number; price: number; priceAsOf: string; priceSource: string; stop: number | null }
export interface PortfolioStress {
  version: typeof PORTFOLIO_STRESS_VERSION; method: typeof STRESS_VERSION;
  state: "OK" | "NO_OPEN_POSITIONS" | "NOTHING_STRESSABLE" | "UNAVAILABLE";
  reason: string | null;
  capital: number | null; maxLossPct: number | null;
  report: StressReport | null;
  stressed: StressedPosition[];
  excluded: Array<{ instrument: string; exchange: string; reason: ExclusionReason }>;
  assumptions: string[];
}

export const PORTFOLIO_STRESS_ASSUMPTIONS: readonly string[] = [
  "Each position moves with the market (beta 1): no beta source is configured.",
  "A position's stop caps its loss at the stop distance plus the scenario's gap-through; without a stop the full move is taken.",
  "Prices are each position's latest fresh mark, by the same rule as the Trading screen; a position without one is left out and listed.",
  "Option positions are left out until a risk-free rate is configured for their Greeks (decision D9).",
  "The limit is your maximum daily loss as a percent of your available capital.",
];

const num = (s: string | null | undefined): number | null => { if (s === null || s === undefined || s.trim() === "") return null; const n = Number(s); return Number.isFinite(n) ? n : null; };

export function portfolioStress(i: PortfolioStressInput): PortfolioStress {
  const base: Pick<PortfolioStress, "version" | "method" | "assumptions"> = { version: PORTFOLIO_STRESS_VERSION, method: STRESS_VERSION, assumptions: [...PORTFOLIO_STRESS_ASSUMPTIONS] };
  const capital = num(i.availableCapital), maxLoss = num(i.maxDailyLoss);
  const stressed: StressedPosition[] = [], excluded: PortfolioStress["excluded"] = [];
  for (const p of i.positions) {
    const where = { instrument: p.instrument, exchange: p.exchange };
    if (p.instrumentKind === "option") { excluded.push({ ...where, reason: "OPTION_NEEDS_RATE" }); continue; }
    if (p.instrumentKind !== "equity") { excluded.push({ ...where, reason: "UNKNOWN_INSTRUMENT_KIND" }); continue; }
    if (!p.mark) { excluded.push({ ...where, reason: "NO_FRESH_MARK" }); continue; }
    const qty = num(p.quantity), price = num(p.mark.price), stop = num(p.stopLoss);
    if (qty === null || !(qty > 0) || price === null || !(price > 0)) { excluded.push({ ...where, reason: "INVALID_POSITION" }); continue; }
    stressed.push({ ...where, side: p.side, quantity: qty, price, priceAsOf: p.mark.asOf, priceSource: p.mark.source, stop: stop !== null && stop > 0 ? stop : null });
  }
  if (capital === null || !(capital > 0)) return { ...base, state: "UNAVAILABLE", reason: "No capital profile with available capital: set it on Capital & Risk.", capital: null, maxLossPct: null, report: null, stressed, excluded };
  if (maxLoss === null || !(maxLoss > 0)) return { ...base, state: "UNAVAILABLE", reason: "No risk policy with a maximum daily loss: set it on Capital & Risk.", capital, maxLossPct: null, report: null, stressed, excluded };
  const maxLossPct = Math.round((maxLoss / capital) * 100 * 100) / 100;
  if (i.positions.length === 0) return { ...base, state: "NO_OPEN_POSITIONS", reason: null, capital, maxLossPct, report: null, stressed, excluded };
  if (stressed.length === 0) return { ...base, state: "NOTHING_STRESSABLE", reason: "No open position could be stressed; each is listed with the reason.", capital, maxLossPct, report: null, stressed, excluded };
  const sp: StressPosition[] = stressed.map((s) => ({ symbol: s.instrument, side: s.side, quantity: s.quantity, price: s.price, beta: 1, stop: s.stop }));
  return { ...base, state: "OK", reason: null, capital, maxLossPct, report: runStress(sp, capital, maxLossPct, i.scenarios ?? DEFAULT_SCENARIOS), stressed, excluded };
}
