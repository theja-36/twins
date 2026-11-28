/**
 * Step 15: strategy REGIME RULES as the browser shows them. The rule itself is decided on the server (`quant-regime-rule-v1`); this file only names it in words.
 * The labels are those of the canonical regime `quant-regime-v1`, which both the backtest and the live strategy gate read. INSUFFICIENT_DATA is not excludable: under a rule it always refuses.
 */
export const REGIME_VERSION = "quant-regime-v1";
export const EXCLUDABLE_REGIMES = ["STRONG_UPTREND", "STRONG_DOWNTREND", "SIDEWAYS", "HIGH_VOLATILITY", "LOW_VOLATILITY", "UNCERTAIN"] as const;
export type ExcludableRegime = (typeof EXCLUDABLE_REGIMES)[number];
export const REGIME_TEXT: Readonly<Record<string, string>> = {
  STRONG_UPTREND: "strong uptrend", STRONG_DOWNTREND: "strong downtrend", SIDEWAYS: "sideways", HIGH_VOLATILITY: "high volatility", LOW_VOLATILITY: "low volatility", UNCERTAIN: "uncertain (the trend evidence disagrees)", INSUFFICIENT_DATA: "not enough history for a label",
};
export interface RegimeRuleView { regimeVersion: string; timeframeSeconds: number; exclude: string[] }
const minutes = (s: number): string => (s >= 86400 ? "daily" : s >= 3600 ? `${s / 3600}-hour` : `${s / 60}-minute`);
/** "Not entered when the regime on 5-minute bars is strong uptrend or high volatility." */
export function regimeRuleText(r: RegimeRuleView): string {
  const names = r.exclude.map((x) => REGIME_TEXT[x] ?? x);
  const list = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
  return `Not entered when the regime on ${minutes(r.timeframeSeconds)} bars is ${list}, or cannot be read.`;
}
export interface RegimeReadingView { status: string; regime: string | null; barAt: string | null; timeframeSeconds: number; verdict: "ALLOWED" | "EXCLUDED" | "UNKNOWN" | null; detail?: string }
/** One line for what the live gate read and decided at decision time. */
export function regimeReadingText(x: RegimeReadingView): string {
  const read = x.status === "OK" && x.regime ? `regime ${REGIME_TEXT[x.regime] ?? x.regime} on ${minutes(x.timeframeSeconds)} bars` : `regime not read (${x.status === "NO_SOURCE" ? "no live bar source" : x.status === "NO_BARS" ? "no live bars" : x.status === "STALE" ? "live bars older than the signal" : x.status === "TOO_FEW_BARS" ? "too few live bars" : x.status.toLowerCase().replaceAll("_", " ")})`;
  return x.verdict === "EXCLUDED" ? `${read}: excluded by the strategy's rule` : x.verdict === "UNKNOWN" ? `${read}: the strategy's rule refuses without a reading` : x.verdict === "ALLOWED" ? `${read}: allowed by the strategy's rule` : `${read} (the version has no regime rule)`;
}
