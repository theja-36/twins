/**
 * OL-02 (Phase 9 step 28): what a decision's plan WOULD have done had it been taken (`counterfactual-plan-v1`), from completed bars after the decision. Pure and deterministic.
 * A COUNTERFACTUAL is never an outcome: it is stored apart (counterfactual_reviews, owner-scoped), never in trade_outcomes, and no performance view reads it.
 *   ENTRY   only bars that OPEN at or after the decision's own time and before its entry window closes. A market entry fills at the first such open. A level or zone entry fills when a bar
 *           trades into it: at the open when the bar opens inside it or beyond it in the trader's favour, otherwise at the zone's near edge. No fill in the window: NOT_ENTERED.
 *   EXITS   the stop, or the FIRST target (TWINS's first rung), whichever comes first. A bar that opens beyond a level fills at that open. On the entry bar only the stop counts (the order of a
 *           target and the fill inside one bar is unknowable); a bar that holds both the stop and the target is AMBIGUOUS and is taken at the stop.
 *   HORIZON `horizonBars` bars after the entry: still open then is OPEN_AT_HORIZON, marked at that close.
 *   R       GROSS, before costs, in units of the risk from the fill to the stop. Costs, slippage, sizing and partial bookings are not modelled: a counterfactual is a direction, not a P&L.
 *   PENDING the bars end before an outcome and before the horizon: nothing is concluded yet (the caller writes nothing and tries again later).
 */
export const COUNTERFACTUAL_VERSION = "counterfactual-plan-v1";
export type CounterfactualStatus = "NOT_MEASURABLE" | "NO_MARKET_DATA" | "NOT_ENTERED" | "STOPPED" | "TARGET_1" | "AMBIGUOUS" | "OPEN_AT_HORIZON" | "PENDING";
export interface CounterfactualPlan { side: "BUY" | "SELL"; entryKind: string; entryLow: number | null; entryHigh: number | null; stop: number | null; targets: readonly number[]; from: string; entryUntil: string }
export interface Bar { t: string; open: number; high: number; low: number; close: number }
export interface Counterfactual {
  version: string; status: CounterfactualStatus; reason: string | null;
  entry: { at: string; price: number } | null; exit: { at: string; price: number; reason: "STOP" | "TARGET_1" | "HORIZON" } | null;
  rGross: number | null; barsHeld: number | null; ambiguous: boolean; intervalSeconds: number | null; horizonBars: number;
}
const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;

export function counterfactualOfPlan(plan: CounterfactualPlan, series: { intervalSeconds: number; bars: readonly Bar[] } | null, horizonBars: number): Counterfactual {
  const base = { version: COUNTERFACTUAL_VERSION, entry: null, exit: null, rGross: null, barsHeld: null, ambiguous: false, intervalSeconds: series?.intervalSeconds ?? null, horizonBars };
  const long = plan.side === "BUY", t1 = plan.targets[0] ?? null, lo = plan.entryLow ?? plan.entryHigh, hi = plan.entryHigh ?? plan.entryLow, market = plan.entryKind === "market";
  if (plan.stop === null || t1 === null || (!market && (lo === null || hi === null))) return { ...base, status: "NOT_MEASURABLE", reason: plan.stop === null ? "NO_STOP" : t1 === null ? "NO_TARGET" : "NO_ENTRY_LEVEL" };
  if (!series || series.bars.length === 0) return { ...base, status: "NO_MARKET_DATA", reason: "NO_BARS" };
  const from = Date.parse(plan.from), until = Date.parse(plan.entryUntil), stop = plan.stop;
  const bars = [...series.bars].filter((b) => Number.isFinite(Date.parse(b.t)) && Date.parse(b.t) >= from).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  let i = 0, fill: number | null = null, at = "";
  for (; i < bars.length; i++) {
    const b = bars[i] as Bar; if (Date.parse(b.t) >= until) return { ...base, status: "NOT_ENTERED", reason: "ENTRY_WINDOW_CLOSED" };
    if (market) { fill = b.open; at = b.t; break; }
    if (long ? b.low <= (hi as number) : b.high >= (lo as number)) { fill = long ? (b.open <= (hi as number) ? b.open : (hi as number)) : (b.open >= (lo as number) ? b.open : (lo as number)); at = b.t; break; }
  }
  if (fill === null) return { ...base, status: "PENDING", reason: "BARS_END_IN_ENTRY_WINDOW" };
  const risk = long ? fill - stop : stop - fill;
  if (!(risk > 0)) return { ...base, status: "NOT_MEASURABLE", reason: "FILL_BEYOND_STOP", entry: { at, price: r4(fill) } };
  const rOf = (px: number): number => r4((long ? px - fill : fill - px) / risk), entry = { at, price: r4(fill) };
  const done = (status: CounterfactualStatus, px: number, j: number, reason: "STOP" | "TARGET_1" | "HORIZON", ambiguous = false): Counterfactual => ({ ...base, status, reason: null, entry, exit: { at: (bars[j] as Bar).t, price: r4(px), reason }, rGross: rOf(px), barsHeld: j - i + 1, ambiguous });
  const e = bars[i] as Bar; // the entry bar: only the stop counts
  if (long ? e.low <= stop : e.high >= stop) return done((long ? e.high >= t1 : e.low <= t1) ? "AMBIGUOUS" : "STOPPED", stop, i, "STOP", long ? e.high >= t1 : e.low <= t1);
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j] as Bar;
    if (long ? b.open <= stop : b.open >= stop) return done("STOPPED", b.open, j, "STOP");
    if (long ? b.open >= t1 : b.open <= t1) return done("TARGET_1", b.open, j, "TARGET_1");
    const s = long ? b.low <= stop : b.high >= stop, t = long ? b.high >= t1 : b.low <= t1;
    if (s && t) return done("AMBIGUOUS", stop, j, "STOP", true);
    if (s) return done("STOPPED", stop, j, "STOP");
    if (t) return done("TARGET_1", t1, j, "TARGET_1");
    if (j - i >= horizonBars) return done("OPEN_AT_HORIZON", b.close, j, "HORIZON");
  }
  return { ...base, status: "PENDING", reason: "BARS_END_BEFORE_OUTCOME", entry };
}

/**
 * Phase 9 step 30 (OL-02, the trader's screen): a summary of a trader's counterfactuals. HYPOTHETICAL: it is never added to, averaged with or compared as a result against actual performance.
 *   concluded      the plans that reached an outcome: TARGET_1, STOPPED, AMBIGUOUS (taken at the stop) and OPEN_AT_HORIZON (marked at the horizon's close)
 *   meanRGross     the mean gross R over the concluded ones (before costs, slippage and sizing); null with none
 *   targetShare    TARGET_1 / concluded; null with none
 *   enoughToRead   concluded >= 20 (the same minimum the learning policy requires before any conclusion); below it the figures are shown, never read as evidence
 * NOT_ENTERED, NOT_MEASURABLE and NO_MARKET_DATA are counted apart and add nothing to the means.
 */
export const COUNTERFACTUAL_MIN_SAMPLE = 20;
export interface CounterfactualSummary { total: number; byStatus: Partial<Record<CounterfactualStatus, number>>; concluded: number; notEntered: number; notMeasurable: number; meanRGross: number | null; targetShare: number | null; enoughToRead: boolean }
const CONCLUDED: ReadonlySet<string> = new Set(["TARGET_1", "STOPPED", "AMBIGUOUS", "OPEN_AT_HORIZON"]);
export function summariseCounterfactuals(xs: ReadonlyArray<{ status: string; rGross: number | null }>): CounterfactualSummary {
  const byStatus: Partial<Record<CounterfactualStatus, number>> = {}; for (const x of xs) byStatus[x.status as CounterfactualStatus] = (byStatus[x.status as CounterfactualStatus] ?? 0) + 1;
  const done = xs.filter((x) => CONCLUDED.has(x.status) && typeof x.rGross === "number" && Number.isFinite(x.rGross)), n = done.length;
  return { total: xs.length, byStatus, concluded: n, notEntered: byStatus.NOT_ENTERED ?? 0, notMeasurable: (byStatus.NOT_MEASURABLE ?? 0) + (byStatus.NO_MARKET_DATA ?? 0),
    meanRGross: n ? r4(done.reduce((a, x) => a + (x.rGross as number), 0) / n) : null, targetShare: n ? r4((byStatus.TARGET_1 ?? 0) / n) : null, enoughToRead: n >= COUNTERFACTUAL_MIN_SAMPLE };
}
