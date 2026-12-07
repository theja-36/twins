import { loadSizingConfig } from "@twins/risk";
import { DEFAULT_RISK_EXTRAS } from "./risk";

/**
 * A TRADER'S OWN CAPITAL PROFILE AND RISK POLICY, set from the screen (decision D5, built on 19 November 2026 under the owner's master directive: "per-user capital", "Capital and Risk"
 * workflow connected to a real backend). Pure rules; the route stores what passes as a NEW VERSION (append-only, audited, effective from the moment it is saved; never back-dated).
 *
 *   CAPITAL: the trader states their own capital (it is a fact about their account). Total and available, available never above total, both bounded.
 *   RISK POLICY, FIRST VERSION: every limit within the PLATFORM's ceilings, which come from the operator's own settings and the platform defaults, never from the trader:
 *     risk per trade at most the sizing ceiling (`TWINS_SIZING_MAX_RISK_PCT`, itself at most 5%); a per-trade amount at most `TWINS_SIZING_MAX_RISK_AMOUNT` when the operator set one;
 *     portfolio exposure and correlated-group risk at most the platform's limits (a user value REPLACES the platform's in the risk engine, so it must not exceed it).
 *   RISK POLICY, LATER VERSIONS: may only TIGHTEN. Any change that would loosen a limit of the version in force is refused, field by field: loosening stays an operator's act.
 * Nothing here is automatic: a version exists only because its owner submitted it, and the record names them.
 */
export interface PlatformRiskCeilings { maxRiskPct: number; maxRiskAmount: number | null; maxExposurePct: number; maxGroupRiskPct: number }
export const platformRiskCeilings = (sizing: { maxRiskPct: number; maxRiskAmount: number | null }): PlatformRiskCeilings => ({
  maxRiskPct: Math.min(sizing.maxRiskPct, 5), maxRiskAmount: sizing.maxRiskAmount, maxExposurePct: Number(DEFAULT_RISK_EXTRAS.maxExposurePct), maxGroupRiskPct: Number(DEFAULT_RISK_EXTRAS.maxGroupRiskPct),
});
/** The ceilings from this process's settings (`TWINS_SIZING_MAX_RISK_PCT`, `TWINS_SIZING_MAX_RISK_AMOUNT`; strict: a bad value throws at start-up, as for the worker). */
export const platformRiskCeilingsFromEnv = (env: Record<string, string | undefined> = process.env): PlatformRiskCeilings => platformRiskCeilings(loadSizingConfig(env));
export interface CapitalChange { totalCapital: string; availableCapital: string; maxPositionNotionalPct: string | null }
export interface PolicyChange {
  riskPercent: string; maxRiskPerTrade: string | null; maxDailyLoss: string; maxConcurrentPositions: number; maxLots: number; minRewardToRisk: string;
  allowedUnderlyings: string[]; maxDrawdownPct: string | null; maxPortfolioExposurePct: string | null; maxCorrelatedRiskPct: string | null;
}
export type CurrentPolicy = PolicyChange;
export interface SettingProblem { field: string; code: "INVALID" | "ABOVE_PLATFORM_CEILING" | "ABOVE_TRADER_CEILING" | "LOOSENS_LIMIT"; limit?: string }
/** The ceilings an ADMINISTRATOR set for this trader (trader_policies, D27); null fields set none. */
export interface TraderCeilings { maxRiskPct: number | null; maxDailyLoss: number | null; maxLots: number | null }

/**
 * Phase C (RK-14, D27, 2 Dec 2026): the risk policy an EVALUATION uses = the trader's own policy, each limit clamped to the administrator's ceiling for that trader. `checkPolicyChange` already
 * refuses a trader's policy above a ceiling when the TRADER saves it; this applies a ceiling the administrator sets or tightens LATER at once, at the next evaluation, approval revalidation and
 * execution revalidation, without waiting for the trader to save again. It can only tighten (min of the two); a null ceiling changes nothing. `applied` lists the clamped fields.
 */
export function applyTraderCeilings<P extends { riskPercent: string; maxDailyLoss: string; maxLots: number }>(pol: P, trader: TraderCeilings | null): { policy: P; applied: string[] } {
  if (!trader) return { policy: pol, applied: [] };
  const applied: string[] = [], out = { ...pol };
  const fin = (v: number | null): v is number => v !== null && Number.isFinite(v) && v >= 0;
  if (fin(trader.maxRiskPct) && trader.maxRiskPct < Number(pol.riskPercent)) { out.riskPercent = String(trader.maxRiskPct); applied.push("riskPercent"); }
  if (fin(trader.maxDailyLoss) && trader.maxDailyLoss < Number(pol.maxDailyLoss)) { out.maxDailyLoss = String(trader.maxDailyLoss); applied.push("maxDailyLoss"); }
  if (fin(trader.maxLots) && trader.maxLots < pol.maxLots) { out.maxLots = Math.floor(trader.maxLots); applied.push("maxLots"); }
  return { policy: out, applied };
}

const DEC = /^(0|[1-9][0-9]{0,12})(\.[0-9]{1,4})?$/, SYM = /^[A-Z][A-Z0-9&_-]{0,29}$/;
const d = (s: string | null): number | null => (s === null ? null : DEC.test(s) ? Number(s) : NaN);
const pos = (s: string | null): boolean => s !== null && DEC.test(s) && Number(s) > 0;

export function checkCapitalChange(c: CapitalChange): SettingProblem[] {
  const p: SettingProblem[] = [];
  if (!DEC.test(c.totalCapital) || Number(c.totalCapital) <= 0) p.push({ field: "totalCapital", code: "INVALID" });
  if (!DEC.test(c.availableCapital) || Number(c.availableCapital) < 0) p.push({ field: "availableCapital", code: "INVALID" });
  else if (DEC.test(c.totalCapital) && Number(c.availableCapital) > Number(c.totalCapital)) p.push({ field: "availableCapital", code: "INVALID", limit: c.totalCapital });
  if (c.maxPositionNotionalPct !== null && (!pos(c.maxPositionNotionalPct) || Number(c.maxPositionNotionalPct) > 100)) p.push({ field: "maxPositionNotionalPct", code: "INVALID", limit: "100" });
  return p;
}

/** Problems with a proposed policy: its form, the platform's ceilings, and (when a version is in force) any loosening. An empty list = it may be stored. */
export function checkPolicyChange(n: PolicyChange, current: CurrentPolicy | null, ceil: PlatformRiskCeilings, trader: TraderCeilings | null = null): SettingProblem[] {
  const p: SettingProblem[] = [], bad = (field: string): void => { p.push({ field, code: "INVALID" }); };
  const int = (v: number, max: number): boolean => Number.isInteger(v) && v >= 1 && v <= max;
  if (!pos(n.riskPercent)) bad("riskPercent");
  if (n.maxRiskPerTrade !== null && !pos(n.maxRiskPerTrade)) bad("maxRiskPerTrade");
  if (!pos(n.maxDailyLoss)) bad("maxDailyLoss");
  if (!int(n.maxConcurrentPositions, 1000)) bad("maxConcurrentPositions");
  if (!int(n.maxLots, 100_000)) bad("maxLots");
  if (!pos(n.minRewardToRisk) || Number(n.minRewardToRisk) > 100) bad("minRewardToRisk");
  if (!Array.isArray(n.allowedUnderlyings) || n.allowedUnderlyings.length > 50 || !n.allowedUnderlyings.every((s) => SYM.test(s)) || new Set(n.allowedUnderlyings).size !== n.allowedUnderlyings.length) bad("allowedUnderlyings");
  for (const f of ["maxDrawdownPct", "maxPortfolioExposurePct", "maxCorrelatedRiskPct"] as const) { const v = n[f]; if (v !== null && (!pos(v) || Number(v) > 100)) bad(f); }
  if (p.length) return p;
  const above = (field: string, v: number | null, max: number | null): void => { if (v !== null && max !== null && v > max) p.push({ field, code: "ABOVE_PLATFORM_CEILING", limit: String(max) }); };
  above("riskPercent", d(n.riskPercent), ceil.maxRiskPct); above("maxRiskPerTrade", d(n.maxRiskPerTrade), ceil.maxRiskAmount);
  above("maxPortfolioExposurePct", d(n.maxPortfolioExposurePct), ceil.maxExposurePct); above("maxCorrelatedRiskPct", d(n.maxCorrelatedRiskPct), ceil.maxGroupRiskPct);
  if (trader) { // D27: the administrator's ceilings for this trader; a trader can never set a looser policy than them
    const overT = (field: string, v: number | null, max: number | null): void => { if (v !== null && max !== null && v > max) p.push({ field, code: "ABOVE_TRADER_CEILING", limit: String(max) }); };
    overT("riskPercent", d(n.riskPercent), trader.maxRiskPct); overT("maxDailyLoss", d(n.maxDailyLoss), trader.maxDailyLoss); overT("maxLots", n.maxLots, trader.maxLots);
  }
  if (!current) return p;
  const looser = (field: string, limit: string): void => { p.push({ field, code: "LOOSENS_LIMIT", limit }); };
  const atMost = (field: keyof PolicyChange): void => { const a = Number(n[field]), b = Number(current[field]); if (a > b) looser(field, String(current[field])); };
  /** a nullable "at most": null means no limit, so null -> value tightens, value -> null loosens */
  const atMostOrNone = (field: "maxRiskPerTrade" | "maxDrawdownPct" | "maxPortfolioExposurePct" | "maxCorrelatedRiskPct"): void => {
    const was = current[field], now = n[field]; if (was === null) return; if (now === null || Number(now) > Number(was)) looser(field, was);
  };
  atMost("riskPercent"); atMost("maxDailyLoss"); atMost("maxConcurrentPositions"); atMost("maxLots");
  if (Number(n.minRewardToRisk) < Number(current.minRewardToRisk)) looser("minRewardToRisk", current.minRewardToRisk);
  for (const f of ["maxRiskPerTrade", "maxDrawdownPct", "maxPortfolioExposurePct", "maxCorrelatedRiskPct"] as const) atMostOrNone(f);
  // an empty list allows every underlying; a non-empty one may only shrink
  if (current.allowedUnderlyings.length > 0 && (n.allowedUnderlyings.length === 0 || n.allowedUnderlyings.some((s) => !current.allowedUnderlyings.includes(s)))) looser("allowedUnderlyings", current.allowedUnderlyings.join(","));
  return p;
}
