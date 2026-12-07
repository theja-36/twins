/**
 * STRATEGY REGIME RULES (`quant-regime-rule-v1`, step 15, 27 Nov 2026). PURE. One enforceable rule a strategy version may carry: "do not enter when the canonical market regime is one of
 * these labels". The SAME function decides in both places a strategy acts:
 *   - the BACKTEST engine (`simulate`): at each signal bar, the regime of that bar (`regimeAt`, `quant-regime-v1`) on the run's own bars;
 *   - the LIVE strategy gate (`opportunityGate`): at decision time, the regime of the latest COMPLETED live bar on the rule's timeframe, read by the same `regimeAt` over the same bar layout.
 * In both places "the regime" is the label of the latest completed bar at the moment the entry is decided, from that bar and earlier bars only (causal).
 *
 * Fail closed: under a rule, an entry needs a KNOWN regime. INSUFFICIENT_DATA (too little history for a label) refuses the entry in the backtest and live alike; live, missing, too few or stale bars
 * also refuse it (REGIME_UNKNOWN). The rule names its regime version and timeframe, so evidence about one definition is never applied to another: a backtest run of a version with a rule must
 * use bars of the rule's timeframe.
 *
 * Not to be confused with `market-regime-v1` (packages/agents): that object is research EVIDENCE across 5m/15m/1h for the market-context agent, with its own vocabulary. It never gates a strategy.
 */
import { viewAt } from "./indicators";
import { REGIME_VERSION, REGIMES, regimeAt, type Regime } from "./regime";
import { INTERVALS, prepareSeries, QuantError, type BarInput } from "./types";

export const REGIME_RULE_VERSION = "quant-regime-rule-v1";
/** The fewest bars a live read accepts: `regimeAt` needs 150 for a label and a further 100-bar volatility rank; 260 leaves the label free of start-of-series effects. */
export const LIVE_REGIME_MIN_BARS = 260;
/** Labels a rule may exclude. INSUFFICIENT_DATA is not one: under a rule it always refuses an entry. */
export const EXCLUDABLE_REGIMES = REGIMES.filter((r) => r !== "INSUFFICIENT_DATA");
export interface RegimeRule { regimeVersion: typeof REGIME_VERSION; timeframeSeconds: number; exclude: Regime[] }

/** Strict: the current regime version only, a timeframe the version trades, 1 to 5 distinct excludable labels. The labels are stored in the canonical order of REGIMES, so the same rule always hashes the same. */
export function parseRegimeRule(raw: unknown, versionTimeframes: readonly number[]): RegimeRule {
  const bad = (w: string): never => { throw new QuantError("VALIDATION", `regimeRule.${w}`); };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("shape");
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!["regimeVersion", "timeframeSeconds", "exclude"].includes(k)) bad(`unknown field ${k}`);
  if (r["regimeVersion"] !== REGIME_VERSION) bad(`regimeVersion (only ${REGIME_VERSION})`);
  const tf = r["timeframeSeconds"]; if (typeof tf !== "number" || !(INTERVALS as readonly number[]).includes(tf) || !versionTimeframes.includes(tf)) bad("timeframeSeconds (one of the version's timeframes)");
  const ex = r["exclude"]; if (!Array.isArray(ex) || ex.length < 1 || ex.length > 5 || new Set(ex).size !== ex.length || !ex.every((x) => typeof x === "string" && (EXCLUDABLE_REGIMES as readonly string[]).includes(x))) bad(`exclude (1 to 5 distinct labels of ${EXCLUDABLE_REGIMES.join(", ")})`);
  return { regimeVersion: REGIME_VERSION, timeframeSeconds: tf as number, exclude: REGIMES.filter((x) => (ex as string[]).includes(x)) };
}
export type RegimeVerdict = "ALLOWED" | "EXCLUDED" | "UNKNOWN";
/** The one decision both the backtest and the live gate take. */
export function regimeVerdict(rule: Pick<RegimeRule, "exclude">, regime: Regime): RegimeVerdict {
  if (regime === "INSUFFICIENT_DATA") return "UNKNOWN";
  return rule.exclude.includes(regime) ? "EXCLUDED" : "ALLOWED";
}
/** A stored definition's rule, or null. The definition was validated when the version was written; anything unreadable here is treated as a rule that refuses everything (fail closed). */
export function ruleOfDefinition(def: Record<string, unknown> | null | undefined): RegimeRule | "UNREADABLE" | null {
  const r = def?.["regimeRule"]; if (r === undefined || r === null) return null;
  try { return parseRegimeRule(r, Array.isArray(def?.["timeframeSeconds"]) ? (def?.["timeframeSeconds"] as number[]) : []); } catch { return "UNREADABLE"; }
}

export interface LiveRegimeReading { regimeVersion: typeof REGIME_VERSION; timeframeSeconds: number; status: "OK" | "NO_BARS" | "BAD_BARS" | "TOO_FEW_BARS" | "STALE" | "INSUFFICIENT_DATA"; regime: Regime | null; barAt: string | null; barsUsed: number; evidence: ReturnType<typeof regimeAt>["evidence"] | null; detail: string }
/**
 * The canonical regime at decision time from LIVE bars (each stamped at its OPEN, as the backtest's bars are). Only COMPLETED bars count (open + interval <= now). The latest completed bar must not
 * open before `notBefore` (the gate passes the candidate's signal bar minus one interval of this timeframe, so a decision is never taken on a regime older than its signal). Too few bars, none, or a stale series: a reading with no label.
 */
export function liveRegime(bars: readonly BarInput[] | null, o: { instrument: string; timeframeSeconds: number; now: Date; notBefore: Date | null }): LiveRegimeReading {
  const base = { regimeVersion: REGIME_VERSION, timeframeSeconds: o.timeframeSeconds, regime: null, barAt: null, evidence: null } as const, ms = o.timeframeSeconds * 1000, now = o.now.getTime();
  const done = (bars ?? []).map((b) => ({ b, t: typeof b.t === "number" ? b.t : Date.parse(b.t) })).filter((x) => Number.isFinite(x.t) && x.t + ms <= now).sort((a, b) => a.t - b.t);
  if (done.length === 0) return { ...base, status: "NO_BARS", barsUsed: 0, detail: `no completed ${o.timeframeSeconds}s bar for ${o.instrument} at ${o.now.toISOString()}` };
  const last = done[done.length - 1] as { t: number }, barAt = new Date(last.t).toISOString();
  if (o.notBefore && last.t < o.notBefore.getTime()) return { ...base, status: "STALE", barAt, barsUsed: done.length, detail: `the latest completed ${o.timeframeSeconds}s bar (${barAt}) opens before the candidate's signal bar allows` };
  if (done.length < LIVE_REGIME_MIN_BARS) return { ...base, status: "TOO_FEW_BARS", barAt, barsUsed: done.length, detail: `${done.length} completed bars: at least ${LIVE_REGIME_MIN_BARS} are needed for a canonical regime label` };
  let s; try { s = prepareSeries(o.instrument, o.timeframeSeconds, done.map((x) => ({ ...x.b, t: x.t }))); } catch (e) { return { ...base, status: "BAD_BARS", barAt, barsUsed: done.length, detail: `the live bars are not usable: ${e instanceof QuantError ? e.code : "unreadable"}` }; }
  const r = regimeAt(viewAt(s, s.t.length - 1));
  if (r.regime === "INSUFFICIENT_DATA") return { ...base, status: "INSUFFICIENT_DATA", barAt, barsUsed: done.length, evidence: r.evidence, detail: "the bars do not support a regime label" };
  return { ...base, status: "OK", regime: r.regime, barAt, barsUsed: done.length, evidence: r.evidence, detail: `${r.regime} at ${barAt}` };
}

/** LIVE bars for the canonical regime: each bar stamped at its OPEN, in any order; null when the source has none for the instrument at that timeframe. */
export type LiveBarSource = (q: { exchange: string; underlying: string; intervalSeconds: number; to: Date; limit: number }) => Promise<readonly BarInput[] | null>;
/** Structural view of the platform's OHLC snapshot provider (packages/agents `OhlcProvider`), so this package needs no dependency on it. */
export interface CandleSource { readonly name: string; candles(q: { market: string; symbol: string; limit: number; to: string }): Promise<{ intervalSeconds: number; bars: ReadonlyArray<{ t: string; open: number; high: number; low: number; close: number; volume: number | null }> } | null> }
/**
 * The live bar source over the same OHLC snapshot the opportunity scanner reads. Only a series AT the requested timeframe is returned: no resampling, so the live label is computed on exactly
 * the bar layout the backtest used. Another interval, or no series, is null (the gate then records NO_BARS and a rule refuses: fail closed).
 */
export function liveBarsFromCandles(p: CandleSource): LiveBarSource {
  return async (q) => {
    const s = await p.candles({ market: q.exchange, symbol: q.underlying, limit: q.limit, to: q.to.toISOString() });
    if (!s || s.intervalSeconds !== q.intervalSeconds) return null;
    return s.bars.map((c) => ({ t: c.t, o: String(c.open), h: String(c.high), l: String(c.low), c: String(c.close), v: c.volume === null || c.volume === undefined ? null : String(c.volume) }));
  };
}
