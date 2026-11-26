/**
 * R5: validation policy, strategy lifecycle, the strict backtest specification, dataset intake and the worker-cycle configuration. PURE: no database, no network. The statistics objects are
 * hand-written inputs to the policy; they are not results of any strategy.
 */
import { describe, expect, it } from "vitest";
import { DATASET_FORMAT, QuantError, STRATEGY_STATES, VALIDATION_POLICY_VERSION, buildStrategyDefinition, families, loadBacktestCycleConfig, parseBacktestSpec, prepareDataset, stateAfterVerdict, transitionProblem, validateRun,
  type Metrics, type RunResult, type StrategyState, type ValidationContext } from "../../../packages/quant/src/index";

const M = (o: Partial<Metrics> = {}): Metrics => ({ trades: 150, wins: 80, losses: 70, breakeven: 0, ambiguous: 3, winRate: 0.533333, winRateCi95: [0.45, 0.61], grossProfit: "900000.00", grossLoss: "-600000.00", grossPnl: "340000.00", totalCosts: "40000.00", netProfit: "300000.00", averageWin: "11250.00", averageLoss: "-8571.42", expectancy: "2000.00", expectancyR: 0.25, tStat: 2.4,
  profitFactor: 1.5, maxDrawdown: "90000.00", maxDrawdownPct: 8.5, averageDrawdown: "20000.00", recoveryFactor: 3.3, returnOnCapitalPct: 30, sharpe: 1.4, sortino: 2.1, tradingDays: 240, averageRisk: "8000.00", maxConsecutiveWins: 6, maxConsecutiveLosses: 5, averageHoldingBars: 12, exposurePct: 30, turnover: 40, worstTrade: "-15000.00", cvar5: "-12000.00", netProfitExcludingAmbiguous: "280000.00", ...o });
const run = (o: { oos?: Partial<Metrics> | null; folds?: Array<Partial<Metrics>>; trainR?: number; split?: string; trials?: number; regimes?: Record<string, string>; basis?: "OUT_OF_SAMPLE" | "ALL" } = {}): Pick<RunResult, "metrics" | "summary"> => {
  const metrics: Record<string, unknown> = { ALL: M() }; if (o.oos !== null) metrics["OUT_OF_SAMPLE"] = M(o.oos ?? {});
  (o.folds ?? [{}, {}, {}, { netProfit: "-1000.00" }]).forEach((f, i) => { metrics[`FOLD:${i + 1}`] = M({ trades: 40, netProfit: "70000.00", ...f }); metrics[`FOLD:${i + 1}:TRAIN`] = M({ expectancyR: o.trainR ?? 0.3 }); });
  for (const [k, v] of Object.entries(o.regimes ?? { SIDEWAYS: "120000.00", STRONG_UPTREND: "150000.00", HIGH_VOLATILITY: "30000.00" })) metrics[`REGIME:${k}`] = M({ netProfit: v });
  return { metrics, summary: { trades: 150, inSampleTrades: 0, outOfSampleTrades: 150, netProfit: "300000.00", outOfSampleNetProfit: "300000.00", ambiguousTrades: 3, signals: 200, skipped: {}, trials: o.trials ?? 1, folds: 4, split: o.split ?? "WALK_FORWARD", breakdownBasis: o.basis ?? "OUT_OF_SAMPLE", chosen: [], bars: 10000, notModelled: [], versions: {} } };
};
const REAL: ValidationContext = { provenance: "REAL", datasetQuality: "OK", feeSources: ["OFFICIAL"] };
const verdict = (r: ReturnType<typeof run>, c: ValidationContext = REAL) => { const v = validateRun(r, c); return { verdict: v.verdict, failed: v.criteria.filter((x) => x.mandatory && x.pass !== true).map((x) => x.id) }; };

describe("validation policy quant-validation-v1", () => {
  it("PASS needs every mandatory criterion: real clean data, an out-of-sample walk-forward test, sample size, expectancy, profit factor, significance, drawdown, no degradation, no dependence on ambiguous trades, charges applied", () => {
    const v = validateRun(run(), REAL);
    expect(v).toMatchObject({ policyVersion: VALIDATION_POLICY_VERSION, verdict: "PASS" }); expect(v.criteria.filter((c) => c.mandatory).map((c) => [c.id, c.pass])).toEqual([["DATA_REAL", true], ["DATA_QUALITY", true], ["OUT_OF_SAMPLE", true], ["SAMPLE_SIZE", true], ["EXPECTANCY", true], ["PROFIT_FACTOR", true], ["SIGNIFICANCE", true], ["DRAWDOWN", true], ["DEGRADATION", true], ["WALK_FORWARD", true], ["AMBIGUITY", true], ["COSTS", true]]);
    for (const c of v.criteria) { expect(c.observed.length).toBeGreaterThan(0); expect(c.required.length).toBeGreaterThan(0); }
  });
  it("fixture or simulated data, no out-of-sample segment, or too few out-of-sample trades give INSUFFICIENT_EVIDENCE whatever the profit", () => {
    for (const p of ["FIXTURE", "SIMULATED"] as const) expect(verdict(run(), { ...REAL, provenance: p })).toEqual({ verdict: "INSUFFICIENT_EVIDENCE", failed: ["DATA_REAL"] });
    expect(verdict(run({ oos: null, split: "NONE", folds: [] })).verdict).toBe("INSUFFICIENT_EVIDENCE");
    expect(verdict(run({ oos: { trades: 99 } }))).toEqual({ verdict: "INSUFFICIENT_EVIDENCE", failed: ["SAMPLE_SIZE"] });
    expect(verdict(run(), { ...REAL, provenance: "DELAYED" }).verdict).toBe("PASS");
  });
  it("each mandatory criterion fails on its own: a profitable in-sample result or a high win rate cannot rescue it", () => {
    expect(verdict(run({ oos: { expectancy: "-5.00", winRate: 0.9 } }))).toEqual({ verdict: "FAIL", failed: ["EXPECTANCY"] }); // a 90% win rate with a negative expectancy still fails
    expect(verdict(run({ oos: { profitFactor: 1.19 } }))).toEqual({ verdict: "FAIL", failed: ["PROFIT_FACTOR"] });
    expect(verdict(run({ oos: { profitFactor: null } }))).toEqual({ verdict: "FAIL", failed: ["PROFIT_FACTOR"] }); // "not measurable" is not a pass
    expect(verdict(run({ oos: { maxDrawdownPct: 25.1 } }))).toEqual({ verdict: "FAIL", failed: ["DRAWDOWN"] });
    expect(verdict(run({ oos: { tStat: 1.6 } }))).toEqual({ verdict: "FAIL", failed: ["SIGNIFICANCE"] });
    expect(verdict(run({ oos: { tStat: 2.4 }, trials: 20 }))).toEqual({ verdict: "FAIL", failed: ["SIGNIFICANCE"] }); // 2.4 passes one trial (1.645) but not twenty (2.807)
    expect(verdict(run({ oos: { expectancyR: 0.1 }, trainR: 0.3 }))).toEqual({ verdict: "FAIL", failed: ["DEGRADATION"] }); // out-of-sample kept a third of the in-sample edge
    expect(verdict(run({ trainR: -0.1 }))).toEqual({ verdict: "FAIL", failed: ["DEGRADATION"] });
    expect(verdict(run({ folds: [{}, { netProfit: "-1.00" }, { netProfit: "-1.00" }, {}] }))).toEqual({ verdict: "FAIL", failed: ["WALK_FORWARD"] }); // half the folds lose
    expect(verdict(run({ folds: [{}, {}] }))).toEqual({ verdict: "FAIL", failed: ["WALK_FORWARD"] }); // two folds are not enough
    expect(verdict(run({ split: "HOLDOUT", folds: [] }))).toMatchObject({ verdict: "FAIL", failed: expect.arrayContaining(["WALK_FORWARD"]) });
    expect(verdict(run({ oos: { ambiguous: 20 } }))).toEqual({ verdict: "FAIL", failed: ["AMBIGUITY"] });
    expect(verdict(run({ oos: { netProfitExcludingAmbiguous: "-10.00" } }))).toEqual({ verdict: "FAIL", failed: ["AMBIGUITY"] });
    expect(verdict(run({ oos: { totalCosts: "0.00" } }))).toEqual({ verdict: "FAIL", failed: ["COSTS"] });
    expect(verdict(run(), { ...REAL, datasetQuality: "WARNINGS" })).toEqual({ verdict: "FAIL", failed: ["DATA_QUALITY"] });
  });
  it("advisory criteria are reported but never decide: profit concentrated in one regime, a fee schedule that is not official", () => {
    const conc = validateRun(run({ regimes: { STRONG_UPTREND: "290000.00", SIDEWAYS: "10000.00" } }), { ...REAL, feeSources: ["OPERATOR_FILE"] });
    expect(conc.verdict).toBe("PASS"); expect(conc.criteria.filter((c) => !c.mandatory).map((c) => [c.id, c.pass])).toEqual([["REGIME_DEPENDENCE", false], ["SURVIVORSHIP", null], ["COST_SOURCE", false]]); // SURVIVORSHIP (26 Nov 2026): not reported by this caller, so advisory and unknown
    expect(validateRun(run({ basis: "ALL" }), REAL).criteria.find((c) => c.id === "REGIME_DEPENDENCE")?.pass).toBeNull();
  });
  it("survivorship (26 Nov 2026): one instrument passes; a universe of today's members FAILS the run; a point-in-time universe passes; an unstated multi-instrument basis cannot pass (Phase 2)", () => {
    const sv = (u: NonNullable<Parameters<typeof validateRun>[1]["universe"]>) => { const r = validateRun(run({}), { ...REAL, universe: u }); return { verdict: r.verdict, c: r.criteria.find((x) => x.id === "SURVIVORSHIP")! }; };
    expect(sv({ instruments: 1, basis: "UNSTATED" })).toMatchObject({ verdict: "PASS", c: { mandatory: false, pass: true } });
    expect(sv({ instruments: 8, basis: "CURRENT_CONSTITUENTS" })).toMatchObject({ verdict: "FAIL", c: { mandatory: true, pass: false } });
    expect(sv({ instruments: 8, basis: "POINT_IN_TIME" })).toMatchObject({ verdict: "PASS", c: { mandatory: true, pass: true } });
    const un = sv({ instruments: 8, basis: "UNSTATED" }); expect(un).toMatchObject({ verdict: "FAIL", c: { mandatory: true, pass: null } }); expect(un.c.observed).toMatch(/survivor-biased/); // Phase 2 (0089): strengthened: an undeclared multi-instrument universe can never pass
  });
});

describe("strategy lifecycle", () => {
  const F = { hasVersion: true, passReportForCurrentVersion: true }, t = (a: StrategyState, b: StrategyState, who: "USER" | "SYSTEM", f = F) => transitionProblem(a, b, who, f);
  it("VALIDATED is set only by the system from a passing report; APPROVED_FOR_PAPER only by a person holding one; nothing skips a step", () => {
    expect(t("VALIDATION_PENDING", "VALIDATED", "USER")).toBe("SYSTEM_ONLY_TRANSITION"); expect(t("VALIDATION_PENDING", "VALIDATED", "SYSTEM")).toBeNull();
    expect(t("VALIDATION_PENDING", "VALIDATED", "SYSTEM", { ...F, passReportForCurrentVersion: false })).toBe("NO_PASSING_VALIDATION");
    expect(t("VALIDATED", "APPROVED_FOR_PAPER", "SYSTEM")).toBe("HUMAN_ONLY_TRANSITION"); expect(t("VALIDATED", "APPROVED_FOR_PAPER", "USER")).toBeNull();
    expect(t("VALIDATED", "APPROVED_FOR_PAPER", "USER", { ...F, passReportForCurrentVersion: false })).toBe("NO_PASSING_VALIDATION");
    for (const from of ["RESEARCH", "CANDIDATE", "VALIDATION_PENDING", "REJECTED"] as const) expect(t(from, "APPROVED_FOR_PAPER", "USER"), from).toBe("ILLEGAL_TRANSITION");
    expect(t("RESEARCH", "VALIDATED", "SYSTEM")).toBe("ILLEGAL_TRANSITION"); expect(t("RESEARCH", "CANDIDATE", "USER", { ...F, hasVersion: false })).toBe("NO_VERSION");
    expect(t("SUSPENDED", "APPROVED_FOR_PAPER", "USER", { ...F, passReportForCurrentVersion: false })).toBe("NO_PASSING_VALIDATION"); expect(t("APPROVED_FOR_PAPER", "SUSPENDED", "SYSTEM")).toBeNull();
  });
  it("RETIRED is final, and a verdict maps to exactly one next state", () => {
    for (const to of STRATEGY_STATES) expect(t("RETIRED", to, "USER"), to).toBe("ILLEGAL_TRANSITION");
    expect([stateAfterVerdict("PASS"), stateAfterVerdict("FAIL"), stateAfterVerdict("INSUFFICIENT_EVIDENCE")]).toEqual(["VALIDATED", "REJECTED", "CANDIDATE"]);
  });
});

describe("the backtest specification is strict", () => {
  const FEE = { feeVersion: "f1", sourceKind: "OPERATOR_FILE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
  const good = (o: Record<string, unknown> = {}) => ({ instruments: ["NSE:NIFTY 50"], intervalSeconds: 300, from: "2026-01-01", to: "2026-06-30", capital: "500000", sizing: { kind: "FIXED_LOTS", lots: 1 }, execution: { slippageBps: 1, spreadBps: 2, targetIndex: 0, maxHoldBars: null, squareOffIntraday: true, allowShort: false, embargoBars: 5 }, terms: { "NSE:NIFTY 50": { lotSize: 75, tickSize: "0.05", segment: "TEST", source: "operator" } }, fees: [FEE], split: { kind: "HOLDOUT", trainPct: 60, validationPct: 20, testPct: 20 }, parameterGrid: [], seed: null, ...o });
  const bad = (o: Record<string, unknown>) => { try { parseBacktestSpec(good(o)); return "(accepted)"; } catch (e) { return e instanceof QuantError ? e.code : "?"; } };
  it("accepts a complete specification unchanged", () => { expect(parseBacktestSpec(good())).toEqual(good()); });
  it("refuses unknown keys, shuffled splits, missing or malformed assumptions, a fee schedule that does not cover the instrument's segment, and anything about live trading", () => {
    for (const o of [{ liveTrading: true }, { broker: "kite" }, { split: { kind: "SHUFFLE" } }, { split: { kind: "HOLDOUT", trainPct: 60, validationPct: 30, testPct: 30 } }, { capital: 500000 }, { capital: "0" }, { from: "2026-07-01" }, { instruments: [] }, { instruments: ["NSE:NIFTY 50", "NSE:NIFTY 50"] }, { intervalSeconds: 7 }, { fees: [] },
      { fees: [{ ...FEE, segment: "OTHER" }] }, { fees: [{ ...FEE, sourceKind: "OFFICIAL" }] }, { fees: [{ ...FEE, sttSellPct: "-1" }] }, { execution: { ...good().execution, slippageBps: -1 } }, { execution: { ...good().execution, extra: 1 } }, { terms: {} }, { terms: { ...good().terms, "NSE:OTHER": good().terms["NSE:NIFTY 50"] } },
      { sizing: { kind: "MARTINGALE" } }, { sizing: { kind: "RISK_PCT", riskPct: "50", maxNotionalPct: "100" } }, { parameterGrid: [{ fast: "5" }] }, { parameterGrid: Array.from({ length: 31 }, () => ({})) }]) expect(bad(o), JSON.stringify(o).slice(0, 80)).toBe("BAD_SPEC");
  });
});

describe("strategy definitions and dataset intake", () => {
  it("a definition is built from a known family with resolved parameters; anything else is refused", () => {
    const d = buildStrategyDefinition({ family: "DONCHIAN_BREAKOUT", parameters: { channel: 30 }, universe: ["NSE:NIFTY 50"], timeframeSeconds: [900] });
    expect(d).toMatchObject({ family: "DONCHIAN_BREAKOUT", category: "BREAKOUT", parameters: { channel: 30, stopAtr: 1.5, targetR: 2 }, universe: ["NSE:NIFTY 50"], timeframeSeconds: [900], requiredData: ["OHLCV bars at the stated timeframe"] }); expect(d.entry).toContain("filled at the open of the bar after the signal bar");
    for (const raw of [{ family: "NOPE", universe: ["NSE:X"], timeframeSeconds: [300] }, { family: "SMA_CROSS", parameters: { fast: 0 }, universe: ["NSE:X"], timeframeSeconds: [300] }, { family: "SMA_CROSS", universe: [], timeframeSeconds: [300] }, { family: "SMA_CROSS", universe: ["NSE:X"], timeframeSeconds: [7] }, { family: "SMA_CROSS", universe: ["NSE:X"], timeframeSeconds: [300], guaranteedReturn: 1 }]) expect(() => buildStrategyDefinition(raw)).toThrow(QuantError);
    expect(families().filter((f) => f.family.startsWith("SETUP_"))).toHaveLength(7); // the opportunity engine's seven setup detectors, each backtestable
  });
  it("dataset intake keeps exact decimals, hashes content deterministically, and reports gaps and jumps without touching the data", () => {
    const b = (t: string, c: string) => ({ t, o: c, h: c, l: c, c }), ds = (bars: unknown[]) => ({ format: DATASET_FORMAT, datasetKey: "k1", version: "v1", provider: "p1", provenance: "FIXTURE", licenceNote: "test", series: [{ instrument: "NSE:X", intervalSeconds: 300, bars }] });
    const a = prepareDataset(ds([b("2026-01-05T09:15:00+05:30", "100.05"), b("2026-01-05T09:20:00+05:30", "100.10")])), same = prepareDataset(ds([b("2026-01-05T03:45:00Z", "100.050"), b("2026-01-05T03:50:00Z", "100.1")]));
    expect(a.series[0]?.bars.map((x) => [x.ts, x.close])).toEqual([["2026-01-05T03:45:00.000Z", "100.05"], ["2026-01-05T03:50:00.000Z", "100.1"]]); expect(a.quality).toBe("OK");
    expect(same.contentSha256).toBe(a.contentSha256); // the same moments and values hash the same, however they were written
    expect(prepareDataset(ds([b("2026-01-05T09:15:00+05:30", "100.05"), b("2026-01-05T09:20:00+05:30", "100.11")])).contentSha256).not.toBe(a.contentSha256);
    const warn = prepareDataset(ds([b("2026-01-05T09:15:00+05:30", "100"), b("2026-01-05T09:30:00+05:30", "130"), b("2026-01-07T09:15:00+05:30", "131")]));
    expect(warn.quality).toBe("WARNINGS"); expect(warn.series[0]?.descriptor.warnings.map((w) => [w.code, w.count])).toEqual([["MISSING_INTRADAY_BARS", 2], ["WEEKDAY_WITHOUT_BARS", 1], ["LARGE_PRICE_JUMP", 1]]); expect(warn.series[0]?.bars).toHaveLength(3); // reported, never filled or removed
    expect(() => prepareDataset(ds([b("2026-01-05T09:15:00+05:30", "100.123456789")]))).toThrow(/BAD_PRICE/); // more precision than can be kept exactly is refused, not rounded
  });
  it("the worker cycle is off unless switched on, and refuses a malformed setting", () => {
    expect(loadBacktestCycleConfig({})).toMatchObject({ enabled: false, leaseMs: 120000, maxAttempts: 3, maxRunsPerCycle: 2, intervalMs: 5000 });
    expect(loadBacktestCycleConfig({ TWINS_QUANT_BACKTESTS_ENABLED: "true", TWINS_QUANT_RUNS_PER_CYCLE: "5" })).toMatchObject({ enabled: true, maxRunsPerCycle: 5 });
    expect(loadBacktestCycleConfig({ TWINS_QUANT_BACKTESTS_ENABLED: "TRUE" }).enabled).toBe(false); expect(() => loadBacktestCycleConfig({ TWINS_QUANT_LEASE_MS: "5" })).toThrow(/TWINS_QUANT_LEASE_MS/);
  });
});
