/**
 * R5 QUANTITATIVE CORRECTNESS. Every expected number in this file was calculated INDEPENDENTLY of the engine (by hand, or with Python's Decimal / statistics / NormalDist) and is written here as a
 * literal. The bars are hand-made so that each rule of the execution model is exercised in isolation. These tests prove the arithmetic and the rules; they say nothing about any strategy's merit.
 */
import { describe, expect, it } from "vitest";
import { dec, str, type FeeSchedule } from "../../../packages/planning/src/index";
import { ENGINE_VERSION, QuantError, RULES, adverseFill, buildSegments, canonicalJson, computeMetrics, criticalT, feesAt, normalQuantile, prepareSeries, regimeAt, resolveParams, roundToTick, ruleFor, runBacktest, simulate, viewAt, wilson95,
  type BacktestSpec, type BarInput, type ExecutionModel, type Rule, type RuleSignal, type SimTrade } from "../../../packages/quant/src/index";

const T0 = Date.parse("2026-01-05T09:15:00+05:30"); // a Monday
const bar = (i: number, o: number, h: number, l: number, c: number, interval = 300): BarInput => ({ t: T0 + i * interval * 1000, o: o.toFixed(2), h: h.toFixed(2), l: l.toFixed(2), c: c.toFixed(2), v: "1000" });
const FEES: FeeSchedule = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const EX: ExecutionModel = { slippageBps: 0, spreadBps: 0, targetIndex: 0, maxHoldBars: null, squareOffIntraday: false, allowShort: true, embargoBars: 0 };
const TERMS = { lotSize: 50, tickSize: "0.05", segment: "TEST", source: "test" };
const scripted = (script: Record<number, RuleSignal>): Rule => ({ family: "SCRIPTED", category: "TEST", version: "1", description: "", params: {}, warmup: () => 1, evaluate: (v) => script[v.i] ?? null });
const run1 = (bars: BarInput[], script: Record<number, RuleSignal>, o: { ex?: Partial<ExecutionModel>; sizing?: BacktestSpec["sizing"]; fees?: FeeSchedule[]; capital?: string } = {}) =>
  simulate({ series: prepareSeries("NSE:TEST", 300, bars), rule: scripted(script), params: {}, execution: { ...EX, ...o.ex }, sizing: o.sizing ?? { kind: "FIXED_LOTS", lots: 2 }, capital: dec(o.capital ?? "1000000"), terms: TERMS, fees: o.fees ?? [FEES], from: 0, to: bars.length - 1 });
const m2 = (t: SimTrade) => ({ entry: str(t.entryPrice, 2), exit: str(t.exitPrice, 2), gross: str(t.grossPnl, 2), costs: str(t.totalCosts, 2), net: str(t.netPnl, 2), reason: t.exitReason, ambiguous: t.ambiguous, qty: t.quantity });
const BUY: RuleSignal = { side: "BUY", stop: 95, targets: [110], reasons: ["T"] }, SELL: RuleSignal = { side: "SELL", stop: 105, targets: [90], reasons: ["T"] };

describe("execution model: fills, P&L and charges to the paisa", () => {
  it("a long that reaches its target: entry at the NEXT bar's open, exit at the target, every charge as calculated by hand", () => {
    const r = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 105, 99, 104), bar(2, 104, 111, 103, 110), bar(3, 110, 111, 109, 110)], { 0: BUY });
    expect(r.trades).toHaveLength(1); const t = r.trades[0] as SimTrade;
    expect([t.signalIdx, t.entryIdx, t.exitIdx]).toEqual([0, 1, 2]); // never filled on the signal bar
    expect(m2(t)).toEqual({ entry: "100.00", exit: "110.00", gross: "1000.00", costs: "66.82", net: "933.18", reason: "TARGET", ambiguous: false, qty: 100 });
    // entry leg (BUY 100 x 100 = 10 000): brokerage 20, exchange 5.00, SEBI 0.01, stamp 0.30, GST 18% of 25.01 = 4.51 -> 29.82. exit leg (SELL 11 000): 20 + 5.50 + 0.02 + STT 6.88 + GST 4.60 -> 37.00
    expect(Object.fromEntries(Object.entries(t.costs).map(([k, v]) => [k, str(v, 2)]))).toEqual({ brokerage: "40.00", exchange: "10.50", sebi: "0.03", stampDuty: "0.30", stt: "6.88", gst: "9.11", other: "0.00" });
    expect(str(t.riskAmount, 2)).toBe("500.00"); expect((Number(t.netPnl) / Number(t.riskAmount)).toFixed(5)).toBe("1.86636");
    expect([r.bars, r.barsInMarket, r.signals]).toEqual([4, 2, 1]);
  });
  it("slippage and half the spread are paid on market-style fills, against the trader, rounded to the tick against the trader; a target fill pays neither", () => {
    const stopped = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 100, 94, 96), bar(3, 96, 97, 95, 96)], { 0: BUY }, { ex: { slippageBps: 5, spreadBps: 10 } });
    // entry: 100 x (1 + 10 bps) = 100.10. stop exit: 95 x (1 - 10 bps) = 94.905 -> DOWN to the 0.05 tick = 94.90. gross = -5.20 x 100. charges 29.85 + 35.16
    expect(m2(stopped.trades[0] as SimTrade)).toEqual({ entry: "100.10", exit: "94.90", gross: "-520.00", costs: "65.01", net: "-585.01", reason: "STOP", ambiguous: false, qty: 100 });
    const target = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 105, 99, 104), bar(2, 104, 111, 103, 110)], { 0: BUY }, { ex: { slippageBps: 5, spreadBps: 10 } });
    expect(m2(target.trades[0] as SimTrade)).toMatchObject({ entry: "100.10", exit: "110.00", reason: "TARGET" });
    expect([str(adverseFill(dec("100"), "BUY", 10, dec("0.05")), 2), str(adverseFill(dec("95"), "SELL", 10, dec("0.05")), 2), str(adverseFill(dec("100.01"), "BUY", 0, dec("0.05")), 2), str(adverseFill(dec("100.04"), "SELL", 0, dec("0.05")), 2)]).toEqual(["100.10", "94.90", "100.05", "100.00"]);
    expect([str(roundToTick(dec("100.02"), dec("0.05")), 2), str(roundToTick(dec("100.03"), dec("0.05")), 2), str(roundToTick(dec("100.025"), dec("0.05")), 2)]).toEqual(["100.00", "100.05", "100.05"]);
  });
  it("gap risk: a bar that OPENS beyond the stop fills at that open, not at the stop; a favourable gap fills a target at the open", () => {
    const gapDown = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 93, 94, 92, 93)], { 0: BUY });
    expect(m2(gapDown.trades[0] as SimTrade)).toMatchObject({ exit: "93.00", gross: "-700.00", reason: "GAP_STOP" }); // 200 worse than the planned 500 loss
    const gapUp = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 112, 113, 111, 112)], { 0: BUY });
    expect(m2(gapUp.trades[0] as SimTrade)).toMatchObject({ exit: "112.00", gross: "1200.00", reason: "GAP_TARGET" });
  });
  it("intrabar ambiguity: when one bar contains BOTH the stop and the target the order is unknowable, so the trade is marked AMBIGUOUS and the stop is taken", () => {
    const r = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 111, 94, 105)], { 0: BUY });
    expect(m2(r.trades[0] as SimTrade)).toMatchObject({ exit: "95.00", reason: "STOP", ambiguous: true });
    const entryBar = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 111, 94, 105)], { 0: BUY }); // even on the entry bar itself
    expect(m2(entryBar.trades[0] as SimTrade)).toMatchObject({ reason: "STOP", ambiguous: true });
  });
  it("a short is the mirror image; shorts are refused when not allowed; levels on the wrong side of the entry are refused, never traded", () => {
    const r = run1([bar(0, 100, 101, 99, 100), bar(1, 100, 101, 95, 96), bar(2, 96, 97, 89, 90)], { 0: SELL });
    expect(m2(r.trades[0] as SimTrade)).toMatchObject({ entry: "100.00", exit: "90.00", gross: "1000.00", reason: "TARGET" });
    expect(run1([bar(0, 100, 101, 99, 100), bar(1, 100, 101, 95, 96), bar(2, 96, 97, 89, 90)], { 0: SELL }, { ex: { allowShort: false } })).toMatchObject({ trades: [], skipped: { SHORT_NOT_ALLOWED: 1 } });
    expect(run1([bar(0, 100, 101, 99, 100), bar(1, 94, 95, 93, 94), bar(2, 94, 95, 93, 94)], { 0: BUY })).toMatchObject({ trades: [], skipped: { LEVELS_INVALID_AT_ENTRY: 1 } }); // opened below the stop
  });
  it("one position at a time; time exit, session square-off and end of data each close at the bar's close", () => {
    const flat = (i: number) => bar(i, 100, 101, 99, 100);
    const busy = run1([flat(0), flat(1), flat(2), flat(3), flat(4)], { 0: BUY, 1: BUY, 2: BUY });
    expect(busy.trades).toHaveLength(1); expect(busy.skipped).toEqual({ POSITION_OPEN: 2 }); expect(busy.trades[0]?.exitReason).toBe("DATA_END");
    expect(run1([flat(0), flat(1), flat(2), flat(3), flat(4)], { 0: BUY }, { ex: { maxHoldBars: 2 } }).trades[0]).toMatchObject({ exitReason: "TIME_EXIT", entryIdx: 1, exitIdx: 2 });
    const twoDays = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100), bar(288, 100, 101, 99, 100), bar(289, 100, 101, 99, 100)]; // bars 288+ are the next day
    expect(run1(twoDays, { 0: BUY }, { ex: { squareOffIntraday: true } }).trades[0]).toMatchObject({ exitReason: "SESSION_END", exitIdx: 2 });
    expect(run1(twoDays, { 2: BUY }, { ex: { squareOffIntraday: true } })).toMatchObject({ trades: [], skipped: { NO_ENTRY_ACROSS_SESSIONS: 1 } }); // a signal on the day's last bar opens nothing overnight
  });
  it("position size: whole lots from the risk budget, capped by notional; a trade that cannot be sized to one lot is skipped", () => {
    const bars = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 111, 99, 110)];
    // risk 1% of 1 000 000 = 10 000; 5 per unit x 50 per lot = 250 per lot -> 40 lots = 2 000 units. notional cap 50% = 500 000 / 5 000 per lot = 100 lots (not binding)
    expect(run1(bars, { 0: BUY }, { sizing: { kind: "RISK_PCT", riskPct: "1", maxNotionalPct: "50" } }).trades[0]?.quantity).toBe(2000);
    expect(run1(bars, { 0: BUY }, { sizing: { kind: "RISK_PCT", riskPct: "1", maxNotionalPct: "10" } }).trades[0]?.quantity).toBe(1000); // cap 100 000 / 5 000 = 20 lots
    expect(run1(bars, { 0: BUY }, { sizing: { kind: "RISK_PCT", riskPct: "0.02", maxNotionalPct: "50" } })).toMatchObject({ trades: [], skipped: { UNSIZED: 1 } }); // 200 budget < 250 per lot
  });
  it("charges use the fee schedule in effect at the ENTRY time; with none in effect the run stops rather than guess", () => {
    const later: FeeSchedule = { ...FEES, feeVersion: "test-fees-2", effectiveFrom: new Date(T0 + 300_000).toISOString(), sttSellPct: "0.1" }, earlier: FeeSchedule = { ...FEES, effectiveTo: later.effectiveFrom };
    const bars = [bar(0, 100, 101, 99, 100), bar(1, 100, 105, 99, 104), bar(2, 104, 111, 103, 110)];
    const t = run1(bars, { 0: BUY }, { fees: [earlier, later] }).trades[0] as SimTrade; // entry at bar 1 = exactly the new schedule's start
    expect([t.feeVersion, str(t.totalCosts, 2)]).toEqual(["test-fees-2", "70.94"]); // 29.82 + exit leg at 0.1% STT 41.12
    expect(feesAt([earlier, later], "TEST", T0)?.feeVersion).toBe("test-fees-1"); expect(feesAt([earlier, later], "OTHER", T0)).toBeNull();
    expect(() => run1(bars, { 0: BUY }, { fees: [{ ...FEES, effectiveFrom: "2030-01-01T00:00:00Z" }] })).toThrow(/FEES_NOT_IN_EFFECT/);
  });
});

describe("no look-ahead, by construction", () => {
  it("a rule cannot read a bar after the signal bar: the view refuses it", () => {
    const s = prepareSeries("NSE:TEST", 300, [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 101, 99, 100)]), v = viewAt(s, 1);
    expect(v.close(1)).toBe(100); expect(() => v.close(2)).toThrow(/LOOKAHEAD/); expect(() => v.high(-1)).toThrow(/LOOKAHEAD/);
    const peeking: Rule = { ...scripted({}), evaluate: (x) => (x.close(x.i + 1) > 0 ? null : null) };
    expect(() => simulate({ series: s, rule: peeking, params: {}, execution: EX, sizing: { kind: "FIXED_LOTS", lots: 1 }, capital: dec("100000"), terms: TERMS, fees: [FEES], from: 0, to: 2 })).toThrow(/LOOKAHEAD/);
  });
  it("changing FUTURE bars never changes a trade that was already closed (every real rule family, 400 bars)", () => {
    const base: BarInput[] = [], alt: BarInput[] = []; let p = 1000;
    for (let i = 0; i < 400; i++) { const d = Math.sin(i / 7) * 6 + Math.sin(i / 23) * 9 + (i % 11 === 0 ? 8 : -1), o = p, c = Math.max(50, p + d), h = Math.max(o, c) + 3, l = Math.min(o, c) - 3; base.push(bar(i, o, h, l, c, 86400)); alt.push(i < 300 ? bar(i, o, h, l, c, 86400) : bar(i, o * 2, h * 2, l * 2, c * 2, 86400)); p = c; }
    const daily = (bs: BarInput[]) => bs.filter((b) => { const d = new Date(b.t as number + 19_800_000).getUTCDay(); return d !== 0 && d !== 6; });
    for (const rule of RULES.filter((r) => r.family !== "OPENING_RANGE")) {
      const params = (resolveParams(rule, {}) as { params: Record<string, number> }).params, go = (bs: BarInput[]) => simulate({ series: prepareSeries("NSE:TEST", 86400, daily(bs)), rule, params, execution: { ...EX, maxHoldBars: 10 }, sizing: { kind: "FIXED_LOTS", lots: 1 }, capital: dec("1000000"), terms: { ...TERMS, lotSize: 1 }, fees: [FEES], from: 0, to: daily(bs).length - 1 });
      const cut = daily(base).findIndex((b) => (b.t as number) >= T0 + 300 * 86_400_000), a = go(base).trades.filter((t) => t.exitIdx < cut), b = go(alt).trades.filter((t) => t.exitIdx < cut);
      expect(canonicalJson(b.map(m2)), rule.family).toBe(canonicalJson(a.map(m2)));
    }
  });
});

describe("performance statistics against independently calculated answers", () => {
  const trade = (net: number, dayIdx: number, o: Partial<SimTrade> = {}): SimTrade => ({ instrument: "NSE:TEST", side: "BUY", signalIdx: 0, entryIdx: 1, exitIdx: 2, signalAt: T0, entryAt: T0 + dayIdx * 86_400_000, exitAt: T0 + dayIdx * 86_400_000 + 600_000, entryPrice: dec("100"), exitPrice: dec("101"), stop: dec("95"), target: null, quantity: 10, exitReason: "TARGET", ambiguous: false,
    grossPnl: dec(String(net + 2)), costs: { brokerage: dec("2"), exchange: 0n, sebi: 0n, stampDuty: 0n, stt: 0n, gst: 0n, other: 0n }, totalCosts: dec("2"), netPnl: dec(String(net)), riskAmount: dec("50"), feeVersion: "f", regime: "SIDEWAYS", reasons: [], ...o });
  it("five trades (+100, -50, +200, -100, +50) on capital 1 000: every statistic", () => {
    const m = computeMetrics([100, -50, 200, -100, 50].map((x, i) => trade(x, i)), { capital: dec("1000"), bars: 100, barsInMarket: 10, tradingDays: [] });
    expect(m).toMatchObject({ trades: 5, wins: 3, losses: 2, breakeven: 0, winRate: 0.6, grossProfit: "350.00", grossLoss: "-150.00", netProfit: "200.00", totalCosts: "10.00", grossPnl: "210.00", averageWin: "116.66", averageLoss: "-75.00", expectancy: "40.00",
      profitFactor: 2.333333, maxDrawdown: "100.00", maxDrawdownPct: 8, averageDrawdown: "75.00", recoveryFactor: 2, returnOnCapitalPct: 20, maxConsecutiveWins: 1, maxConsecutiveLosses: 1, exposurePct: 10, worstTrade: "-100.00", cvar5: "-100.00", tStat: 0.749269, expectancyR: 0.8, averageRisk: "50.00", averageHoldingBars: 2 });
    // equity 1100, 1050, 1250, 1150, 1200: drawdowns of 50 (from 1100) and 100 (from 1250, = 8% of that peak, not yet recovered)
    expect(m.winRateCi95).toEqual([0.230724, 0.882379]); expect(m.turnover).toBe(10.05); // (100 + 101) x 10 x 5 trades / 1000
    expect([m.sharpe, m.sortino]).toEqual([null, null]); // five days: too few to state a ratio
  });
  it("Sharpe and Sortino from daily returns over EVERY trading day (zero on a day with no exit), annualised by sqrt(252)", () => {
    const pnl = [10, -5, 0, 20, -10, 5, 0, 0, 15, -20, 10, 5, -5, 0, 25, -15, 10, 0, 5, -10, 20, -5], days = pnl.map((_, i) => new Date(T0 + i * 86_400_000 + 19_800_000).toISOString().slice(0, 10));
    const m = computeMetrics(pnl.flatMap((x, i) => (x === 0 ? [] : [trade(x, i)])), { capital: dec("1000"), bars: 0, barsInMarket: 0, tradingDays: days });
    expect([m.tradingDays, m.netProfit, m.sharpe, m.sortino]).toEqual([22, "55.00", 3.444629, 6.204837]);
  });
  it("what cannot be measured is null, never zero or infinity: no trades, no losing trade, no variation", () => {
    const none = computeMetrics([], { capital: dec("1000"), bars: 10, barsInMarket: 0, tradingDays: [] });
    expect(none).toMatchObject({ trades: 0, winRate: null, winRateCi95: null, expectancy: null, profitFactor: null, tStat: null, sharpe: null, maxDrawdown: "0.00", maxDrawdownPct: null, recoveryFactor: null, worstTrade: null });
    const onlyWins = computeMetrics([trade(10, 0), trade(10, 1)], { capital: dec("1000"), bars: 10, barsInMarket: 2, tradingDays: [] });
    expect(onlyWins).toMatchObject({ winRate: 1, profitFactor: null, tStat: null, recoveryFactor: null, averageLoss: null }); // a 100% win rate with no measurable profit factor or t-statistic
    expect(computeMetrics([trade(10, 0, { ambiguous: true }), trade(-4, 1)], { capital: dec("1000"), bars: 1, barsInMarket: 1, tradingDays: [] })).toMatchObject({ ambiguous: 1, netProfit: "6.00", netProfitExcludingAmbiguous: "-4.00" });
    expect(wilson95(0, 0)).toBeNull();
  });
  it("normal quantiles and the multiple-testing critical value", () => {
    expect([normalQuantile(0.95), normalQuantile(0.5), normalQuantile(0.001)].map((x) => x.toFixed(6))).toEqual(["1.644854", "0.000000", "-3.090232"]);
    expect([criticalT(1), criticalT(20), criticalT(200)].map((x) => x.toFixed(6))).toEqual(["1.644854", "2.807034", "3.480756"]); // the more parameter sets tried, the stronger the result must be
  });
});

describe("chronological splits", () => {
  it("holdout: train, validation and test are contiguous, in time order and never overlap", () => {
    expect(buildSegments(1000, { kind: "HOLDOUT", trainPct: 60, validationPct: 20, testPct: 20 }).map((s) => [s.role, s.from, s.to])).toEqual([["TRAIN", 0, 599], ["VALIDATION", 600, 799], ["TEST", 800, 999]]);
    expect(buildSegments(1000, { kind: "HOLDOUT", trainPct: 70, validationPct: 0, testPct: 30 }).map((s) => [s.role, s.from, s.to])).toEqual([["TRAIN", 0, 699], ["TEST", 700, 999]]);
    for (const bad of [{ trainPct: 60, validationPct: 20, testPct: 30 }, { trainPct: 0, validationPct: 50, testPct: 50 }, { trainPct: 100, validationPct: 0, testPct: 0 }]) expect(() => buildSegments(1000, { kind: "HOLDOUT", ...bad })).toThrow(QuantError);
  });
  it("walk-forward: every test window lies strictly after its own training window; test windows never overlap; folds that do not fit are not invented", () => {
    const roll = buildSegments(1000, { kind: "WALK_FORWARD", mode: "ROLLING", trainBars: 400, testBars: 200, folds: 5 });
    expect(roll.map((s) => [s.label, s.from, s.to])).toEqual([["FOLD_1_TRAIN", 0, 399], ["FOLD_1_TEST", 400, 599], ["FOLD_2_TRAIN", 200, 599], ["FOLD_2_TEST", 600, 799], ["FOLD_3_TRAIN", 400, 799], ["FOLD_3_TEST", 800, 999]]); // only three folds fit
    const anch = buildSegments(1000, { kind: "WALK_FORWARD", mode: "ANCHORED", trainBars: 400, testBars: 200, folds: 3 });
    expect(anch.filter((s) => s.role === "TRAIN").map((s) => [s.from, s.to])).toEqual([[0, 399], [0, 599], [0, 799]]);
    for (const segs of [roll, anch]) { const tests = segs.filter((s) => s.role === "TEST"); for (const t of tests) { const tr = segs.find((s) => s.role === "TRAIN" && s.fold === t.fold); expect(tr && tr.to < t.from).toBe(true); } for (let i = 1; i < tests.length; i++) expect((tests[i - 1] as { to: number }).to).toBeLessThan((tests[i] as { from: number }).from); }
    expect(() => buildSegments(500, { kind: "WALK_FORWARD", mode: "ROLLING", trainBars: 400, testBars: 200, folds: 3 })).toThrow(/NOT_ENOUGH_BARS/);
    expect(buildSegments(10, { kind: "NONE" })).toEqual([{ label: "ALL", role: "TRAIN", fold: 0, from: 0, to: 9 }]);
  });
});

describe("a whole run: reproducible, selected on training data only", () => {
  const bars: BarInput[] = []; { let p = 1000; for (let i = 0, k = 0; k < 900; i++) { const t = T0 + i * 86_400_000, dow = new Date(t + 19_800_000).getUTCDay(); if (dow === 0 || dow === 6) continue; const d = Math.sin(k / 9) * 7 + Math.sin(k / 31) * 12 + (k % 13 === 0 ? 9 : -0.8), o = p, c = Math.max(100, p + d); bars.push({ t, o: o.toFixed(2), h: (Math.max(o, c) + 4).toFixed(2), l: (Math.min(o, c) - 4).toFixed(2), c: c.toFixed(2), v: "1000" }); p = Number(c.toFixed(2)); k++; } }
  const spec = (o: Partial<BacktestSpec> = {}): BacktestSpec => ({ instruments: ["NSE:TEST"], intervalSeconds: 86400, from: "2026-01-05", to: "2029-12-31", capital: "1000000", sizing: { kind: "RISK_PCT", riskPct: "1", maxNotionalPct: "100" }, execution: { ...EX, slippageBps: 2, spreadBps: 4, maxHoldBars: 15, embargoBars: 2 },
    terms: { "NSE:TEST": { ...TERMS, lotSize: 1 } }, fees: [FEES], split: { kind: "WALK_FORWARD", mode: "ROLLING", trainBars: 300, testBars: 150, folds: 4 }, parameterGrid: [{ fast: 5, slow: 20 }, { fast: 10, slow: 30 }, { fast: 20, slow: 50 }], seed: null, ...o });
  const go = (bs: BarInput[], s = spec()) => runBacktest({ family: "SMA_CROSS", baseParameters: {}, spec: s, series: [prepareSeries("NSE:TEST", 86400, bs)] });
  it("the same inputs give the same trades, statistics and checksum; any change to a bar or an assumption changes the checksum", async () => {
    const a = await go(bars), b = await go(bars.map((x) => ({ ...x })));
    expect(a.engineVersion).toBe(ENGINE_VERSION); expect(b.checksum).toBe(a.checksum); expect(canonicalJson(b.trades)).toBe(canonicalJson(a.trades)); expect(canonicalJson(b.metrics)).toBe(canonicalJson(a.metrics));
    expect(a.checksum).toMatch(/^[0-9a-f]{64}$/); expect(a.trades.length).toBeGreaterThan(0);
    const moved = bars.map((x, i) => (i === 500 ? { ...x, h: (Number(x.h) + 1).toFixed(2) } : x));
    expect((await go(moved)).checksum).not.toBe(a.checksum);
    expect((await go(bars, spec({ execution: { ...spec().execution, slippageBps: 3 } }))).checksum).not.toBe(a.checksum);
  });
  it("walk-forward: each fold's parameters are chosen on its own training window; the trades listed are test-window trades; trials = sets x folds", async () => {
    const r = await go(bars);
    expect(r.summary).toMatchObject({ split: "WALK_FORWARD", folds: 4, trials: 12, breakdownBasis: "OUT_OF_SAMPLE", inSampleTrades: 0 }); expect(r.summary.outOfSampleTrades).toBe(r.trades.length);
    expect(r.summary.chosen.map((c) => [c.fold, c.selectedOn])).toEqual([[1, "TRAIN"], [2, "TRAIN"], [3, "TRAIN"], [4, "TRAIN"]]);
    const day = (iso: string) => bars.findIndex((b) => new Date(b.t as number).toISOString() === iso);
    for (const t of r.trades) { const fold = Number(t.segment.slice(5)), from = 300 + (fold - 1) * 150; expect(day(t.entryAt)).toBeGreaterThanOrEqual(from + 2); expect(day(t.exitAt)).toBeLessThanOrEqual(from + 149); expect(t.detail.parameters).toEqual(r.summary.chosen[fold - 1]?.parameters); } // inside the test window, after the 2-bar embargo, closed by its last bar
    expect(Object.keys(r.metrics).filter((k) => /^FOLD:\d+(:TRAIN)?$/.test(k)).sort()).toEqual(["FOLD:1", "FOLD:1:TRAIN", "FOLD:2", "FOLD:2:TRAIN", "FOLD:3", "FOLD:3:TRAIN", "FOLD:4", "FOLD:4:TRAIN"]);
    expect(r.metrics["BENCHMARK:NSE:TEST"]).toMatchObject({ kind: "BUY_AND_HOLD", basis: "OUT_OF_SAMPLE", costs: "not included" }); expect((r.metrics["SENSITIVITY"] as { sets: unknown[] }).sets).toHaveLength(3);
  });
  it("changing ONLY test-window bars cannot change which parameters were chosen (selection never sees test data)", async () => {
    const a = await go(bars, spec({ split: { kind: "HOLDOUT", trainPct: 60, validationPct: 20, testPct: 20 } }));
    const tampered = bars.map((x, i) => (i >= 720 ? { ...x, o: (Number(x.o) * 1.5).toFixed(2), h: (Number(x.h) * 1.5).toFixed(2), l: (Number(x.l) * 1.5).toFixed(2), c: (Number(x.c) * 1.5).toFixed(2) } : x));
    const b = await go(tampered, spec({ split: { kind: "HOLDOUT", trainPct: 60, validationPct: 20, testPct: 20 } }));
    expect(a.summary.chosen[0]?.selectedOn).toBe("VALIDATION"); expect(b.summary.chosen).toEqual(a.summary.chosen);
    expect(canonicalJson(b.trades.filter((t) => t.segment === "IN_SAMPLE"))).toBe(canonicalJson(a.trades.filter((t) => t.segment === "IN_SAMPLE"))); expect(b.checksum).not.toBe(a.checksum);
  });
  it("a run can be cancelled between simulation units, and reports progress up to 100", async () => {
    const seen: number[] = []; await runBacktest({ family: "SMA_CROSS", baseParameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 86400, bars)] }, { progress: (p) => { seen.push(p); } });
    expect(seen.at(-1)).toBe(100); expect([...seen].sort((x, y) => x - y)).toEqual(seen);
    let n = 0; await expect(runBacktest({ family: "SMA_CROSS", baseParameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 86400, bars)] }, { cancelled: () => ++n > 3 })).rejects.toThrow(/CANCELLED/);
  });
  it("refuses an unknown family, bad parameters, missing instrument terms and non-positive capital", async () => {
    const s = [prepareSeries("NSE:TEST", 86400, bars)];
    await expect(runBacktest({ family: "NOPE", baseParameters: {}, spec: spec(), series: s })).rejects.toThrow(/UNKNOWN_FAMILY/);
    await expect(runBacktest({ family: "SMA_CROSS", baseParameters: { fast: 1000 }, spec: spec({ parameterGrid: [] }), series: s })).rejects.toThrow(/BAD_PARAMETERS/);
    await expect(runBacktest({ family: "SMA_CROSS", baseParameters: {}, spec: spec({ terms: {} }), series: s })).rejects.toThrow(/NO_INSTRUMENT_TERMS/);
    await expect(runBacktest({ family: "SMA_CROSS", baseParameters: {}, spec: spec({ capital: "0" }), series: s })).rejects.toThrow(/BAD_CAPITAL/);
  });
});

describe("rules and regime", () => {
  it("every family resolves its defaults; unknown, out-of-range and non-integer parameters are refused", () => {
    expect(RULES.map((r) => r.family)).toEqual(["SETUP_BREAKOUT_LONG", "SETUP_BREAKDOWN_SHORT", "SETUP_PULLBACK_LONG", "SETUP_REVERSAL_LONG", "SETUP_REVERSAL_SHORT", "SETUP_MOMENTUM_LONG", "SETUP_MOMENTUM_SHORT", "SMA_CROSS", "DONCHIAN_BREAKOUT", "RSI_REVERSION", "OPENING_RANGE"]);
    for (const r of RULES) expect(resolveParams(r, {}), r.family).toMatchObject({ ok: true });
    const sma = ruleFor("SMA_CROSS") as Rule;
    expect(resolveParams(sma, { fast: 5.5 })).toMatchObject({ ok: false }); expect(resolveParams(sma, { nope: 1 })).toMatchObject({ ok: false }); expect(resolveParams(sma, { slow: 100000 })).toMatchObject({ ok: false });
    expect(ruleFor("SIGNAL")).toBeUndefined();
  });
  it("SMA cross signals on the crossing bar only, with a stop and target on the right sides; a breakout needs a close beyond the previous channel", () => {
    const bs: BarInput[] = []; for (let i = 0; i < 80; i++) { const c = i < 60 ? 100 - i * 0.2 : 88 + (i - 60) * 2; bs.push(bar(i, c, c + 1, c - 1, c, 86400)); }
    const s = prepareSeries("NSE:TEST", 86400, bs.filter((b) => { const d = new Date(b.t as number + 19_800_000).getUTCDay(); return d !== 0 && d !== 6; })), sma = ruleFor("SMA_CROSS") as Rule, p = (resolveParams(sma, { fast: 5, slow: 20 }) as { params: Record<string, number> }).params;
    const hits = s.t.map((_, i) => (i >= sma.warmup(p) - 1 ? sma.evaluate(viewAt(s, i), p) : null)).map((x, i) => (x ? [i, x.side] : null)).filter(Boolean);
    expect(hits).toHaveLength(1); expect((hits[0] as [number, string])[1]).toBe("BUY");
    const sig = sma.evaluate(viewAt(s, (hits[0] as [number, string])[0]), p) as RuleSignal, close = s.cn[(hits[0] as [number, string])[0]] as number; expect(sig.stop).toBeLessThan(close); expect(sig.targets[0]).toBeGreaterThan(close);
  });
  it("the opportunity engine's setup detectors run inside the engine: on a synthetic series they produce signals and next-bar trades with stops on the right side (wiring check, not performance)", () => {
    const bs: BarInput[] = []; let p = 20000, k = 0;
    for (let d = 0, done = 0; done < 60; d++) { const dayT = Date.parse("2025-01-06T09:15:00+05:30") + d * 86_400_000, dow = new Date(dayT + 19_800_000).getUTCDay(); if (dow === 0 || dow === 6) continue; done++;
      for (let i = 0; i < 75; i++, k++) { const dl = Math.sin(k / 11) * 9 + Math.sin(k / 37) * 14 + Math.sin(k / 211) * 40 + (k % 17 === 0 ? 11 : -0.6), o = p, c = Math.max(1000, p + dl); bs.push({ t: dayT + i * 300_000, o: o.toFixed(2), h: (Math.max(o, c) + 6).toFixed(2), l: (Math.min(o, c) - 6).toFixed(2), c: c.toFixed(2), v: String(1000 + (k % 9) * 300) }); p = Number(c.toFixed(2)); } }
    const s = prepareSeries("NSE:SYNTH", 300, bs), counts: Record<string, number> = {};
    for (const rule of RULES.filter((r) => r.family.startsWith("SETUP_"))) {
      const out = simulate({ series: s, rule, params: (resolveParams(rule, {}) as { params: Record<string, number> }).params, execution: { ...EX, maxHoldBars: 30 }, sizing: { kind: "FIXED_LOTS", lots: 1 }, capital: dec("1000000"), terms: { ...TERMS, lotSize: 1 }, fees: [FEES], from: 0, to: bs.length - 1 });
      counts[rule.family] = out.trades.length;
      for (const t of out.trades) { expect(t.entryIdx).toBe(t.signalIdx + 1); expect(t.side === "BUY" ? t.stop < t.entryPrice : t.stop > t.entryPrice, rule.family).toBe(true); expect(t.side).toBe(rule.family.endsWith("_SHORT") ? "SELL" : "BUY"); }
    }
    expect(counts["SETUP_BREAKOUT_LONG"]).toBeGreaterThan(50); expect(counts["SETUP_BREAKDOWN_SHORT"]).toBeGreaterThan(50); expect(Object.keys(counts)).toHaveLength(7);
  });
  it("regime: says INSUFFICIENT_DATA without enough history, labels a clean trend, and reports its evidence", () => {
    const up: BarInput[] = []; for (let i = 0, k = 0; k < 220; i++) { const t = T0 + i * 86_400_000, dow = new Date(t + 19_800_000).getUTCDay(); if (dow === 0 || dow === 6) continue; const c = 1000 + k * 6; up.push({ t, o: String(c - 2), h: String(c + 3), l: String(c - 4), c: String(c), v: "1" }); k++; }
    const s = prepareSeries("NSE:TEST", 86400, up);
    expect(regimeAt(viewAt(s, 100)).regime).toBe("INSUFFICIENT_DATA");
    const r = regimeAt(viewAt(s, 219)); expect(["STRONG_UPTREND", "LOW_VOLATILITY"]).toContain(r.regime); expect(r.evidence.trendAtr).toBeGreaterThan(2); expect(r.evidence.volPercentile).not.toBeNull();
  });
});
