/**
 * STRATEGY FAMILIES: the deterministic rule sets a research strategy version can use. A family is a research category, never a claim that it is profitable.
 * The seven SETUP families are the EXISTING opportunity-engine setup detectors (@twins/opportunity `detectSetups`), unchanged: backtesting them is how the opportunity engine's heuristics get
 * historical evidence. The other families are standard, fully specified textbook rules. Every rule sees bars up to the signal bar only (BarView) and returns price LEVELS; the fill is simulated
 * separately on the NEXT bar. Options, open-interest and event-driven strategies are NOT implemented: this repository holds no historical options or event data to test them on.
 */
import { DEFAULT_SETUP_POLICY, SETUP_DETECTOR_VERSION, detectSetups, type SetupClass } from "@twins/opportunity";
import { atr, highest, lowest, rsi, sma, type BarView } from "./indicators";
import { IST_MS } from "./types";

export interface RuleSignal { side: "BUY" | "SELL"; stop: number; targets: number[]; reasons: string[] }
export interface ParamSpec { min: number; max: number; default: number; integer: boolean; help: string }
export interface Rule { family: string; category: string; version: string; description: string; params: Record<string, ParamSpec>; warmup(p: Record<string, number>): number; evaluate(v: BarView, p: Record<string, number>): RuleSignal | null }

const P = (min: number, max: number, def: number, integer: boolean, help: string): ParamSpec => ({ min, max, default: def, integer, help });
const EXIT = { stopAtr: P(0.5, 5, 1.5, false, "Protective stop distance in ATR(14)."), targetR: P(0.5, 6, 2, false, "Target distance as a multiple of the stop distance.") };
const levels = (v: BarView, side: "BUY" | "SELL", p: Record<string, number>, reasons: string[]): RuleSignal | null => {
  const a = atr(v, 14); if (a === null || a <= 0) return null;
  const c = v.close(v.i), risk = a * (p["stopAtr"] as number);
  return side === "BUY" ? { side, stop: c - risk, targets: [c + risk * (p["targetR"] as number)], reasons } : { side, stop: c + risk, targets: [c - risk * (p["targetR"] as number)], reasons };
};
const setupRule = (cls: SetupClass, category: string): Rule => ({
  family: `SETUP_${cls}`, category, version: SETUP_DETECTOR_VERSION, description: `The opportunity engine's ${cls.replaceAll("_", " ").toLowerCase()} detector, as it runs live.`,
  params: { lookback: P(60, 400, 120, true, "Bars the detector sees."), stopAtrMultiple: P(0.5, 5, DEFAULT_SETUP_POLICY.stopAtrMultiple, false, "Detector stop distance in ATR.") },
  warmup: (p) => p["lookback"] as number,
  evaluate(v, p) {
    const n = p["lookback"] as number, from = v.i - n + 1; if (from < 0) return null;
    const bars = []; for (let k = from; k <= v.i; k++) bars.push({ t: new Date(v.time(k)).toISOString(), open: v.open(k), high: v.high(k), low: v.low(k), close: v.close(k), volume: v.volume(k) });
    const sig = detectSetups({ symbol: v.instrument, intervalSeconds: v.intervalSeconds, bars }, v.instrument, { ...DEFAULT_SETUP_POLICY, stopAtrMultiple: p["stopAtrMultiple"] as number }).find((s) => s.setup === cls);
    return sig ? { side: sig.side, stop: sig.stop, targets: [...sig.targets], reasons: sig.reasons.slice(0, 8) } : null;
  },
});
export const RULES: readonly Rule[] = [
  setupRule("BREAKOUT_LONG", "BREAKOUT"), setupRule("BREAKDOWN_SHORT", "BREAKOUT"), setupRule("PULLBACK_LONG", "PULLBACK"), setupRule("REVERSAL_LONG", "PRICE_ACTION"), setupRule("REVERSAL_SHORT", "PRICE_ACTION"),
  setupRule("MOMENTUM_LONG", "MOMENTUM"), setupRule("MOMENTUM_SHORT", "MOMENTUM"),
  { family: "SMA_CROSS", category: "TREND_FOLLOWING", version: "1", description: "Fast moving average crossing the slow one, in the direction of the cross.",
    params: { fast: P(3, 100, 20, true, "Fast average length."), slow: P(5, 300, 50, true, "Slow average length."), ...EXIT }, warmup: (p) => Math.max(p["slow"] as number, 15) + 1,
    evaluate(v, p) {
      const f = p["fast"] as number, s = p["slow"] as number; if (f >= s) return null;
      const f1 = sma(v, f), s1 = sma(v, s), f0 = sma(v, f, v.i - 1), s0 = sma(v, s, v.i - 1); if (f1 === null || s1 === null || f0 === null || s0 === null) return null;
      if (f0 <= s0 && f1 > s1) return levels(v, "BUY", p, ["FAST_CROSSED_ABOVE_SLOW"]);
      if (f0 >= s0 && f1 < s1) return levels(v, "SELL", p, ["FAST_CROSSED_BELOW_SLOW"]);
      return null;
    } },
  { family: "DONCHIAN_BREAKOUT", category: "BREAKOUT", version: "1", description: "A close beyond the highest high or lowest low of the previous N bars.",
    params: { channel: P(5, 200, 20, true, "Channel length in bars (excludes the signal bar)."), ...EXIT }, warmup: (p) => Math.max(p["channel"] as number, 15) + 1,
    evaluate(v, p) {
      const n = p["channel"] as number, hi = highest(v, n, v.i), lo = lowest(v, n, v.i); if (hi === null || lo === null) return null; const c = v.close(v.i);
      if (c > hi) return levels(v, "BUY", p, ["CLOSE_ABOVE_CHANNEL_HIGH"]);
      if (c < lo) return levels(v, "SELL", p, ["CLOSE_BELOW_CHANNEL_LOW"]);
      return null;
    } },
  { family: "RSI_REVERSION", category: "MEAN_REVERSION", version: "1", description: "RSI leaving an extreme: buy as it rises back above the lower level, sell as it falls back below the upper level.",
    params: { period: P(2, 50, 14, true, "RSI length."), lower: P(5, 45, 30, false, "Oversold level."), upper: P(55, 95, 70, false, "Overbought level."), ...EXIT }, warmup: (p) => Math.max(p["period"] as number, 14) + 2,
    evaluate(v, p) {
      const n = p["period"] as number, r1 = rsi(v, n), r0 = rsi(v, n, v.i - 1); if (r1 === null || r0 === null) return null;
      if (r0 < (p["lower"] as number) && r1 >= (p["lower"] as number)) return levels(v, "BUY", p, ["RSI_BACK_ABOVE_LOWER"]);
      if (r0 > (p["upper"] as number) && r1 <= (p["upper"] as number)) return levels(v, "SELL", p, ["RSI_BACK_BELOW_UPPER"]);
      return null;
    } },
  { family: "OPENING_RANGE", category: "OPENING_RANGE", version: "1", description: "Intraday only: the first close beyond the range of the session's first N bars, once per session.",
    params: { rangeBars: P(1, 30, 3, true, "Bars that define the opening range."), ...EXIT }, warmup: () => 16,
    evaluate(v, p) {
      if (v.intervalSeconds >= 86400) return null;
      const day = (k: number): number => Math.floor((v.time(k) + IST_MS) / 86_400_000), today = day(v.i); let first = v.i; while (first > 0 && day(first - 1) === today) first--;
      const n = p["rangeBars"] as number, pos = v.i - first; if (pos < n) return null;
      let hi = -Infinity, lo = Infinity; for (let k = first; k < first + n; k++) { hi = Math.max(hi, v.high(k)); lo = Math.min(lo, v.low(k)); }
      for (let k = first + n; k < v.i; k++) if (v.close(k) > hi || v.close(k) < lo) return null; // the range was already broken earlier today
      const c = v.close(v.i);
      if (c > hi) return levels(v, "BUY", p, ["FIRST_CLOSE_ABOVE_OPENING_RANGE"]);
      if (c < lo) return levels(v, "SELL", p, ["FIRST_CLOSE_BELOW_OPENING_RANGE"]);
      return null;
    } },
];
export const ruleFor = (family: string): Rule | undefined => RULES.find((r) => r.family === family);
/** Fills defaults and refuses unknown, non-finite, non-integer or out-of-range parameters. Returns the complete parameter set or a list of problems. */
export function resolveParams(rule: Rule, given: Record<string, number>): { ok: true; params: Record<string, number> } | { ok: false; problems: string[] } {
  const problems: string[] = [], out: Record<string, number> = {};
  for (const k of Object.keys(given)) if (!rule.params[k]) problems.push(`unknown parameter: ${k}`);
  for (const [k, s] of Object.entries(rule.params)) { const v = given[k] ?? s.default; if (typeof v !== "number" || !Number.isFinite(v) || v < s.min || v > s.max || (s.integer && !Number.isInteger(v))) problems.push(`invalid ${k}`); else out[k] = v; }
  return problems.length ? { ok: false, problems } : { ok: true, params: out };
}
