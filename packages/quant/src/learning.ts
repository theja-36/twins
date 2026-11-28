/**
 * LEARNING FROM PAPER OUTCOMES (`quant-learning-v1`). PURE analysis of the closed paper trades that are attributed to ONE strategy version, against what that version's validation promised.
 *
 * It PROPOSES; it never changes a strategy. No finding is drawn from a single trade or a handful: below `minTrades` attributed outcomes the answer is INSUFFICIENT_DATA and nothing is proposed.
 * A cause is named only when a recorded fact supports it; otherwise the cause is UNCERTAIN. An outcome without a recorded result is UNVERIFIABLE: it is counted and excluded, never assumed.
 *
 *   rolling performance   the last `window` verifiable outcomes: win rate with its Wilson 95% interval, mean R, profit factor, net P&L, drawdown of the cumulative P&L, longest losing run.
 *   degradation tests     (each needs the validated out-of-sample baseline of the same strategy version)
 *     WIN_RATE_BELOW_VALIDATED   the validated win rate lies above the whole Wilson 95% interval of the live win rate.
 *     EXPECTANCY_BELOW_VALIDATED one-sided t-test: live mean R is below the validated mean R (t <= -1.645).
 *     NEGATIVE_EXPECTANCY        one-sided t-test: live mean R is below zero (t <= -1.645).
 *     LOSING_RUN_IMPLAUSIBLE     the longest live losing run would have probability below 1% at any given position if the validated win rate still held ((1 - p)^k < 0.01).
 *     DRIFT                      a one-sided CUSUM on R against the validated mean R (slack 0.5 sd, limit 4 sd) has alarmed: a sustained shift, not one bad trade.
 *   severity              ALERT = NEGATIVE_EXPECTANCY, or two or more independent tests; WATCH = one; INFO = none.
 *   proposals             ALERT on a strategy that can feed paper opportunities -> a SUSPENSION proposal. A test tied to a specific recorded condition -> an IMPROVEMENT proposal to RESEARCH it as
 *                         a NEW version. Both wait for a person; accepting an improvement proposal changes nothing by itself.
 */
import { wilson95 } from "./metrics";
import { REGIME_VERSION } from "./regime";
import { EXCLUDABLE_REGIMES } from "./regimeRules";
import { f6 } from "./types";

export const LEARNING_POLICY_VERSION = "quant-learning-v1";
export const LEARNING_POLICY = { minTrades: 20, window: 20, tCritical: 1.645, runProbability: 0.01, cusumSlackSd: 0.5, cusumLimitSd: 4, minRegimeTrades: 10, entrySlipOfRisk: 0.25, stopGapOfRisk: 0.25 } as const;
export interface AttributedOutcome { id: string; closedAt: string; openedAt: string | null; instrument: string; side: string; pnl: number | null; rMultiple: number | null; exitReason: string | null; entryPrice: number | null; exitPrice: number | null; plannedEntryLow: number | null; plannedEntryHigh: number | null; plannedStop: number | null; regime: string | null; /** step 21: the traded quantity, for the cost effect (absent on older callers) */ quantity?: number | null; /** step 29: the quantity-weighted level the exits were meant to achieve (null: an exit from before 0095, or not every exit fill has one) */ exitIntendedPrice?: number | null }
export interface Baseline { trades: number; winRate: number | null; expectancyR: number | null; profitFactor: number | null; maxDrawdownPct: number | null; reportId: string; runId: string; regimeExpectancyR: Record<string, { trades: number; expectancyR: number | null }> }
export interface Rolling { trades: number; wins: number; losses: number; winRate: number | null; winRateCi95: [number, number] | null; meanR: number | null; sdR: number | null; profitFactor: number | null; netPnl: number; maxDrawdown: number; maxLosingRun: number; from: string | null; to: string | null }
export interface DegradationSignal { code: "WIN_RATE_BELOW_VALIDATED" | "EXPECTANCY_BELOW_VALIDATED" | "NEGATIVE_EXPECTANCY" | "LOSING_RUN_IMPLAUSIBLE" | "DRIFT"; observed: string; expected: string; statistic: number | null }
/**
 * OL-07 (Phase 9 steps 21 and 29): where ONE trade's result came from, in units of its PLANNED risk (|planned entry - planned stop| x quantity), so the parts add up exactly:
 *   netR = planR + entryR + exitR - costsR
 *   planR   the move from the PLANNED entry to the levels the exits were MEANT to achieve (what the plan itself earned: its stop, its targets, its own breakeven or trailing moves)
 *   entryR  the entry fill against the planned entry (positive: filled better than planned)
 *   exitR   the exit fills against the levels they were meant for (positive: exited better than meant; negative: a stop filled through, a target booked short of it, slippage)
 *   costsR  charges (gross P&L minus net P&L)
 * The level an exit was meant for is recorded on the exit order (paper_orders.intended_price, migration 0095): the stop in force, the target reached, or the observed price of a time,
 * expiry or manual exit (which names no level). For a trade whose exits were raised before 0095, exitR is null and the exit stays inside planR (the step 21 split); it is never estimated.
 * null when an input is missing (planned levels, prices, quantity): never estimated.
 */
export interface TradeEffects { netR: number; planR: number; entryR: number; exitR: number | null; costsR: number }
export interface TradeAnalysis { effects?: TradeEffects | null; id: string; result: "WIN" | "LOSS" | "FLAT" | "UNVERIFIABLE"; rMultiple: number | null; regime: string; entryQuality: { status: "AS_PLANNED" | "WORSE_THAN_PLANNED" | "BETTER_THAN_PLANNED" | "NOT_MEASURABLE"; slipOfRisk: number | null }; exitQuality: { status: "AT_STOP" | "BEYOND_STOP" | "NOT_MEASURABLE" | "NOT_A_STOP"; gapOfRisk: number | null }; causes: string[] }
/**
 * OL-07: the strategy's mean effects over the trades they can be measured for, and SELECTION: the mean planR against the validated mean R (what the chosen trades' plans earned, versus what
 * validation promised). meanExitR is the mean over the SAME trades, where a trade whose exit effect is not measurable (exitR null) adds 0 because its exit is still inside its planR; so the means add
 * up exactly as one trade's parts do. exitMeasured says how many trades it was measured on; with none, meanExitR is null.
 */
export interface EffectsSummary { trades: number; meanNetR: number | null; meanPlanR: number | null; meanEntryR: number | null; meanExitR: number | null; exitMeasured: number; meanCostsR: number | null; selectionVsValidatedR: number | null }
export interface LearningReport { effects?: EffectsSummary; policyVersion: string; status: "INSUFFICIENT_DATA" | "ASSESSED"; attributed: number; verifiable: number; unverifiable: number; rolling: Rolling; overall: Rolling; byRegime: Record<string, Rolling>; signals: DegradationSignal[]; severity: "INFO" | "WATCH" | "ALERT"; baseline: Baseline | null; trades: TradeAnalysis[]; setups: { successful: Record<string, number>; failed: Record<string, number> }; proposals: Array<{ kind: "SUSPENSION_PROPOSAL" | "IMPROVEMENT_PROPOSAL"; summary: string; evidence: Record<string, unknown> }>; notes: string[] }

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: readonly number[]): number => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
export function rollingOf(xs: readonly AttributedOutcome[]): Rolling {
  const v = xs.filter((o) => o.pnl !== null), pnl = v.map((o) => o.pnl as number), wins = pnl.filter((x) => x > 0), losses = pnl.filter((x) => x < 0), rs = v.map((o) => o.rMultiple).filter((x): x is number => x !== null);
  let peak = 0, eq = 0, dd = 0, run = 0, maxRun = 0; for (const x of pnl) { eq += x; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq; if (x < 0) { run++; if (run > maxRun) maxRun = run; } else run = 0; }
  const gl = Math.abs(losses.reduce((a, b) => a + b, 0));
  return { trades: v.length, wins: wins.length, losses: losses.length, winRate: v.length ? f6(wins.length / v.length) : null, winRateCi95: wilson95(wins.length, v.length), meanR: rs.length ? f6(mean(rs)) : null, sdR: rs.length >= 2 ? f6(sd(rs)) : null, profitFactor: gl > 0 ? f6(wins.reduce((a, b) => a + b, 0) / gl) : null,
    netPnl: Number(pnl.reduce((a, b) => a + b, 0).toFixed(2)), maxDrawdown: Number(dd.toFixed(2)), maxLosingRun: maxRun, from: v.length ? (v[0] as AttributedOutcome).closedAt : null, to: v.length ? (v[v.length - 1] as AttributedOutcome).closedAt : null };
}
/** What the records support about ONE closed trade. A cause is listed only with its evidence; with none, the cause is UNCERTAIN. */
export function analyseTrade(o: AttributedOutcome, baseline: Baseline | null): TradeAnalysis {
  const P = LEARNING_POLICY, regime = o.regime ?? "NOT_AVAILABLE";
  if (o.pnl === null) return { id: o.id, result: "UNVERIFIABLE", rMultiple: null, regime, entryQuality: { status: "NOT_MEASURABLE", slipOfRisk: null }, exitQuality: { status: "NOT_MEASURABLE", gapOfRisk: null }, causes: ["RESULT_NOT_RECORDED"] };
  const long = o.side === "BUY", result = o.pnl > 0 ? "WIN" as const : o.pnl < 0 ? "LOSS" as const : "FLAT" as const, causes: string[] = [];
  const ref = long ? o.plannedEntryHigh ?? o.plannedEntryLow : o.plannedEntryLow ?? o.plannedEntryHigh, risk = ref !== null && o.plannedStop !== null ? Math.abs(ref - o.plannedStop) : null;
  let entryQuality: TradeAnalysis["entryQuality"] = { status: "NOT_MEASURABLE", slipOfRisk: null };
  if (o.entryPrice !== null && ref !== null && risk !== null && risk > 0) { const worse = long ? o.entryPrice - ref : ref - o.entryPrice, slip = f6(worse / risk) as number; entryQuality = { status: slip > P.entrySlipOfRisk ? "WORSE_THAN_PLANNED" : slip < -P.entrySlipOfRisk ? "BETTER_THAN_PLANNED" : "AS_PLANNED", slipOfRisk: slip }; }
  let exitQuality: TradeAnalysis["exitQuality"] = { status: "NOT_MEASURABLE", gapOfRisk: null };
  const stopped = typeof o.exitReason === "string" && /STOP/.test(o.exitReason);
  if (!stopped) exitQuality = { status: o.exitReason ? "NOT_A_STOP" : "NOT_MEASURABLE", gapOfRisk: null };
  else if (o.exitPrice !== null && o.plannedStop !== null && risk !== null && risk > 0) { const gap = f6((long ? o.plannedStop - o.exitPrice : o.exitPrice - o.plannedStop) / risk) as number; exitQuality = { status: gap > P.stopGapOfRisk ? "BEYOND_STOP" : "AT_STOP", gapOfRisk: gap }; }
  if (result === "LOSS") {
    if (entryQuality.status === "WORSE_THAN_PLANNED") causes.push("ENTRY_WORSE_THAN_PLANNED");
    if (exitQuality.status === "BEYOND_STOP") causes.push("EXIT_BEYOND_STOP");
    const br = baseline?.regimeExpectancyR[regime]; if (br && br.trades >= P.minRegimeTrades && br.expectancyR !== null && br.expectancyR < 0) causes.push("REGIME_NEGATIVE_IN_VALIDATION");
    if (causes.length === 0) causes.push("UNCERTAIN");
  }
  return { id: o.id, result, rMultiple: o.rMultiple, regime, entryQuality, exitQuality, causes, effects: effectsOf(o, ref) };
}
/** OL-07: the exact split of one trade's net result (see TradeEffects). */
export function effectsOf(o: AttributedOutcome, ref: number | null): TradeEffects | null {
  const q = o.quantity ?? null;
  if (o.pnl === null || o.entryPrice === null || o.exitPrice === null || ref === null || o.plannedStop === null || q === null || !(q > 0)) return null;
  const dir = o.side === "BUY" ? 1 : -1, unit = Math.abs(ref - o.plannedStop), riskP = unit * q;
  if (!(unit > 0)) return null;
  const gross = dir * (o.exitPrice - o.entryPrice) * q, costs = gross - o.pnl, meant = o.exitIntendedPrice ?? null, split = meant !== null && meant > 0;
  const planR = (dir * ((split ? meant : o.exitPrice) - ref)) / unit, entryR = (dir * (ref - o.entryPrice)) / unit, exitR = split ? (dir * (o.exitPrice - meant)) / unit : null, costsR = costs / riskP;
  return { netR: f6(o.pnl / riskP) as number, planR: f6(planR) as number, entryR: f6(entryR) as number, exitR: exitR === null ? null : (f6(exitR) as number), costsR: f6(costsR) as number };
}
export function analyseStrategy(i: { outcomes: readonly AttributedOutcome[]; baseline: Baseline | null; strategyState: string; /** step 15: the timeframe the regimes were read on, for the rule an improvement proposal suggests */ regimeTimeframeSeconds?: number | null }): LearningReport {
  const P = LEARNING_POLICY, all = [...i.outcomes].sort((a, b) => a.closedAt.localeCompare(b.closedAt) || a.id.localeCompare(b.id)), v = all.filter((o) => o.pnl !== null), b = i.baseline, notes: string[] = [];
  const overall = rollingOf(v), rolling = rollingOf(v.slice(-P.window)), byRegime: Record<string, Rolling> = {};
  for (const reg of [...new Set(v.map((o) => o.regime ?? "NOT_AVAILABLE"))].sort()) byRegime[reg] = rollingOf(v.filter((o) => (o.regime ?? "NOT_AVAILABLE") === reg));
  const trades = all.map((o) => analyseTrade(o, b)), tally = (res: string): Record<string, number> => { const m: Record<string, number> = {}; for (const t of trades.filter((x) => x.result === res)) { const k = `${t.regime}|entry ${t.entryQuality.status}`; m[k] = (m[k] ?? 0) + 1; } return m; };
  const base: Omit<LearningReport, "status" | "signals" | "severity" | "proposals"> = { effects: summariseEffects(trades, b), policyVersion: LEARNING_POLICY_VERSION, attributed: all.length, verifiable: v.length, unverifiable: all.length - v.length, rolling, overall, byRegime, baseline: b, trades: trades.slice(-200), setups: { successful: tally("WIN"), failed: tally("LOSS") }, notes };
  if (v.length < P.minTrades) { notes.push(`${v.length} verifiable outcome(s): at least ${P.minTrades} are needed before any conclusion is drawn. Individual wins and losses change nothing.`); return { ...base, status: "INSUFFICIENT_DATA", signals: [], severity: "INFO", proposals: [] }; }
  const signals: DegradationSignal[] = [], rs = v.map((o) => o.rMultiple).filter((x): x is number => x !== null), n = rs.length, s = n >= 2 ? sd(rs) : 0, m = n ? mean(rs) : 0;
  if (!b) notes.push("No validated baseline is recorded for this strategy version: only the test against zero can be made.");
  if (b && b.winRate !== null && overall.winRateCi95 && b.winRate > overall.winRateCi95[1]) signals.push({ code: "WIN_RATE_BELOW_VALIDATED", observed: `live win rate ${overall.winRate} (95% interval ${overall.winRateCi95[0]} to ${overall.winRateCi95[1]}) over ${overall.trades} trades`, expected: `validated win rate ${b.winRate}`, statistic: overall.winRate });
  if (n >= P.minTrades && s > 0) {
    if (b && b.expectancyR !== null) { const t = f6((m - b.expectancyR) / (s / Math.sqrt(n))) as number; if (t <= -P.tCritical) signals.push({ code: "EXPECTANCY_BELOW_VALIDATED", observed: `live mean R ${f6(m)} over ${n} trades`, expected: `validated mean R ${b.expectancyR}`, statistic: t }); }
    const t0 = f6(m / (s / Math.sqrt(n))) as number; if (t0 <= -P.tCritical) signals.push({ code: "NEGATIVE_EXPECTANCY", observed: `live mean R ${f6(m)} over ${n} trades`, expected: "a mean R that is not below zero", statistic: t0 });
    if (b && b.expectancyR !== null) { let c = 0, at = -1; const k = P.cusumSlackSd * s, h = P.cusumLimitSd * s; for (let j = 0; j < n; j++) { c = Math.max(0, c + (b.expectancyR - (rs[j] as number)) - k); if (c > h && at < 0) at = j; } if (at >= 0) signals.push({ code: "DRIFT", observed: `the cumulative shortfall against the validated mean R passed ${P.cusumLimitSd} standard deviations at trade ${at + 1} of ${n}`, expected: "no sustained shift from the validated mean R", statistic: at + 1 }); }
  } else if (n < P.minTrades) notes.push(`${n} outcome(s) record an R multiple: the tests on R need ${P.minTrades}.`);
  if (b && b.winRate !== null && b.winRate > 0 && b.winRate < 1 && overall.maxLosingRun >= 2) { const p = Math.pow(1 - b.winRate, overall.maxLosingRun); if (p < P.runProbability) signals.push({ code: "LOSING_RUN_IMPLAUSIBLE", observed: `${overall.maxLosingRun} losses in a row`, expected: `a run that long has probability ${f6(p)} at the validated win rate ${b.winRate}`, statistic: f6(p) }); }
  const severity = signals.some((x) => x.code === "NEGATIVE_EXPECTANCY") || signals.length >= 2 ? "ALERT" as const : signals.length === 1 ? "WATCH" as const : "INFO" as const, proposals: LearningReport["proposals"] = [];
  if (severity === "ALERT" && (i.strategyState === "APPROVED_FOR_PAPER" || i.strategyState === "VALIDATED")) proposals.push({ kind: "SUSPENSION_PROPOSAL", summary: `Suspend: ${signals.map((x) => x.code).join(", ")} over ${overall.trades} attributed paper trades. A person decides.`, evidence: { signals, overall, rolling, baselineReportId: b?.reportId ?? null } });
  const weak = Object.entries(byRegime).filter(([reg, r]) => reg !== "NOT_AVAILABLE" && r.trades >= P.minRegimeTrades && r.meanR !== null && r.meanR < 0 && r.sdR !== null && r.sdR > 0 && r.meanR / (r.sdR / Math.sqrt(r.trades)) <= -P.tCritical);
  for (const [reg, r] of weak) { const tf = i.regimeTimeframeSeconds ?? null, rule = tf && (EXCLUDABLE_REGIMES as readonly string[]).includes(reg) ? { regimeVersion: REGIME_VERSION, timeframeSeconds: tf, exclude: [reg] } : null;
    proposals.push({ kind: "IMPROVEMENT_PROPOSAL", summary: `Research a new version that does not trade in ${reg}${rule ? ` (regime rule: exclude ${reg} on ${tf}s bars)` : ""}: ${r.trades} attributed trades there have mean R ${r.meanR}. It would be a new version in RESEARCH and would need its own validation.`, evidence: { regime: reg, live: r, validated: b?.regimeExpectancyR[reg] ?? null, suggestedRegimeRule: rule } }); }
  return { ...base, status: "ASSESSED", signals, severity, proposals };
}
/** Side-by-side of two versions of one strategy: what each was validated at, and what each has done on paper. No winner is declared: the figures are shown with their sample sizes. */
export function compareVersions(a: { version: number; baseline: Baseline | null; live: Rolling }, b: { version: number; baseline: Baseline | null; live: Rolling }): { rows: Array<{ metric: string; a: number | null; b: number | null }>; caution: string[] } {
  const rows = [{ metric: "validated trades", a: a.baseline?.trades ?? null, b: b.baseline?.trades ?? null }, { metric: "validated win rate", a: a.baseline?.winRate ?? null, b: b.baseline?.winRate ?? null }, { metric: "validated mean R", a: a.baseline?.expectancyR ?? null, b: b.baseline?.expectancyR ?? null }, { metric: "validated profit factor", a: a.baseline?.profitFactor ?? null, b: b.baseline?.profitFactor ?? null }, { metric: "validated max drawdown %", a: a.baseline?.maxDrawdownPct ?? null, b: b.baseline?.maxDrawdownPct ?? null },
    { metric: "paper trades", a: a.live.trades, b: b.live.trades }, { metric: "paper win rate", a: a.live.winRate, b: b.live.winRate }, { metric: "paper mean R", a: a.live.meanR, b: b.live.meanR }, { metric: "paper profit factor", a: a.live.profitFactor, b: b.live.profitFactor }, { metric: "paper net P&L", a: a.live.netPnl, b: b.live.netPnl }];
  const caution: string[] = []; for (const x of [a, b]) { if (!x.baseline) caution.push(`version ${x.version} has no validated baseline`); if (x.live.trades < LEARNING_POLICY.minTrades) caution.push(`version ${x.version} has ${x.live.trades} paper trade(s): fewer than ${LEARNING_POLICY.minTrades}, so its paper figures are not evidence`); }
  return { rows, caution };
}

/** OL-07: means over the trades whose effects are measurable. Selection is reported only against a validated baseline. */
export function summariseEffects(trades: readonly TradeAnalysis[], baseline: Baseline | null): EffectsSummary {
  const e = trades.map((t) => t.effects).filter((x): x is TradeEffects => !!x), m = (xs: number[]): number | null => (xs.length ? (f6(xs.reduce((a, b) => a + b, 0) / xs.length) as number) : null);
  const planMean = m(e.map((x) => x.planR)), exitMeasured = e.filter((x) => x.exitR !== null).length;
  return { trades: e.length, meanNetR: m(e.map((x) => x.netR)), meanPlanR: planMean, meanEntryR: m(e.map((x) => x.entryR)), meanExitR: exitMeasured ? m(e.map((x) => x.exitR ?? 0)) : null, exitMeasured, meanCostsR: m(e.map((x) => x.costsR)),
    selectionVsValidatedR: planMean !== null && baseline?.expectancyR !== null && baseline?.expectancyR !== undefined ? (f6(planMean - baseline.expectancyR) as number) : null };
}
