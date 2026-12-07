/**
 * STEP 15: STRATEGY REGIME RULES (`quant-regime-rule-v1`). One canonical regime definition (`quant-regime-v1`) and one rule decision, shared by the backtest engine and the live strategy gate.
 * The key property proven here: on the same bars, the LIVE reading at decision time and the BACKTEST label at the signal bar are the same label, bar for bar, so a rule refuses exactly the same
 * entries in both places. Synthetic bars only (FIXTURE): nothing here is market data or strategy performance.
 */
import { describe, expect, it } from "vitest";
import { dec, type FeeSchedule } from "../../../packages/planning/src/index";
import { EXCLUDABLE_REGIMES, LIVE_REGIME_MIN_BARS, REGIME_VERSION, analyseStrategy, buildStrategyDefinition, canonicalJson, liveBarsFromCandles, liveRegime, parseRegimeRule, prepareSeries, regimeAt, regimeVerdict, ruleOfDefinition, sha256, simulate, viewAt,
  type AttributedOutcome, type BarInput, type ExecutionModel, type Rule, type RuleSignal } from "../../../packages/quant/src/index";

const T0 = Date.parse("2030-11-04T09:15:00+05:30"), IV = 300;
/** A long synthetic 5-minute series with trends both ways and changing volatility, so every label occurs. */
function bars(n: number): BarInput[] {
  const out: BarInput[] = []; let p = 20000;
  for (let k = 0; k < n; k++) { const drift = Math.sin(k / 400) * 8, d = drift + Math.sin(k / 11) * (6 + 5 * Math.sin(k / 170)) + (k % 17 === 0 ? 9 : -0.4), o = p, c = Math.max(1000, p + d), w = 4 + 3 * Math.abs(Math.sin(k / 90));
    out.push({ t: T0 + k * IV * 1000, o: o.toFixed(2), h: (Math.max(o, c) + w).toFixed(2), l: (Math.min(o, c) - w).toFixed(2), c: c.toFixed(2), v: "1000" }); p = c; }
  return out;
}
const BARS = bars(3000), SERIES = prepareSeries("NSE:SYNTH", IV, BARS), t = (i: number) => SERIES.t[i] as number;

describe("the rule: strict, canonical, and the one decision both places take", () => {
  it("parses a rule into canonical order, so the same rule always hashes the same", () => {
    expect(parseRegimeRule({ regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: ["SIDEWAYS", "STRONG_DOWNTREND"] }, [300])).toEqual({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: ["STRONG_DOWNTREND", "SIDEWAYS"] });
    expect(EXCLUDABLE_REGIMES).not.toContain("INSUFFICIENT_DATA");
  });
  it.each([
    ["an unknown field", { regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: ["SIDEWAYS"], note: "x" }, /unknown field note/],
    ["another regime version", { regimeVersion: "market-regime-v1", timeframeSeconds: 300, exclude: ["SIDEWAYS"] }, /regimeVersion/],
    ["a timeframe the version does not trade", { regimeVersion: REGIME_VERSION, timeframeSeconds: 900, exclude: ["SIDEWAYS"] }, /timeframeSeconds/],
    ["no label", { regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: [] }, /exclude/],
    ["a duplicate", { regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: ["SIDEWAYS", "SIDEWAYS"] }, /exclude/],
    ["INSUFFICIENT_DATA (it always refuses under a rule)", { regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: ["INSUFFICIENT_DATA"] }, /exclude/],
    ["a label of the other vocabulary", { regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: ["TRENDING_DOWN"] }, /exclude/],
  ])("refuses %s", (_w, raw, re) => { expect(() => parseRegimeRule(raw, [300])).toThrow(re); });
  it("allows, excludes, and refuses an unknown regime (fail closed)", () => {
    const r = { exclude: ["STRONG_DOWNTREND"] as const };
    expect([regimeVerdict({ exclude: [...r.exclude] }, "SIDEWAYS"), regimeVerdict({ exclude: [...r.exclude] }, "STRONG_DOWNTREND"), regimeVerdict({ exclude: [...r.exclude] }, "INSUFFICIENT_DATA")]).toEqual(["ALLOWED", "EXCLUDED", "UNKNOWN"]);
  });
  it("a definition without a rule is byte-identical to before step 15 (its hash and its evidence are unchanged); with one, it is stored and read back", () => {
    const plain = buildStrategyDefinition({ family: "SETUP_BREAKOUT_LONG", universe: ["NSE:SYNTH"], timeframeSeconds: [300] });
    expect("regimeRule" in plain).toBe(false); expect(ruleOfDefinition(plain as unknown as Record<string, unknown>)).toBeNull();
    const ruled = buildStrategyDefinition({ family: "SETUP_BREAKOUT_LONG", universe: ["NSE:SYNTH"], timeframeSeconds: [300], regimeRule: { regimeVersion: REGIME_VERSION, timeframeSeconds: 300, exclude: ["STRONG_DOWNTREND"] } });
    expect(ruled.regimeRule).toEqual({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: ["STRONG_DOWNTREND"] }); expect(sha256(canonicalJson(ruled))).not.toBe(sha256(canonicalJson(plain)));
    expect(() => buildStrategyDefinition({ family: "SETUP_BREAKOUT_LONG", universe: ["NSE:SYNTH"], timeframeSeconds: [300], regimeRule: { regimeVersion: REGIME_VERSION, timeframeSeconds: 900, exclude: ["SIDEWAYS"] } })).toThrow(/regimeRule.timeframeSeconds/);
    expect(ruleOfDefinition({ timeframeSeconds: [300], regimeRule: { exclude: "garbage" } })).toBe("UNREADABLE"); // a stored rule that cannot be read refuses (the gate treats it as UNKNOWN)
  });
});

describe("CANONICAL: the live reading at decision time equals the backtest label at the signal bar, on the same bars", () => {
  it("bar for bar, from the first bar the live read accepts to the end of the series", () => {
    const seen = new Set<string>(); let compared = 0;
    for (let i = LIVE_REGIME_MIN_BARS - 1; i < BARS.length; i += 7) {
      const backtest = regimeAt(viewAt(SERIES, i)).regime;
      // live: the bars up to i and some LATER bars that are not yet complete at the decision moment (t_i + interval) must not change the label
      const live = liveRegime([...BARS.slice(0, i + 1), ...BARS.slice(i + 1, i + 3)], { instrument: "NSE:SYNTH", timeframeSeconds: IV, now: new Date(t(i) + IV * 1000), notBefore: new Date(t(i)) });
      if (backtest === "INSUFFICIENT_DATA") expect(live.status).toBe("INSUFFICIENT_DATA"); else expect([live.status, live.regime, live.barAt]).toEqual(["OK", backtest, new Date(t(i)).toISOString()]);
      // the live source returns the latest 400 bars only (the gate's limit): the label does not depend on that window, because every input of the label lies within 114 bars of the decision bar
      const windowed = liveRegime(BARS.slice(Math.max(0, i - 399), i + 1), { instrument: "NSE:SYNTH", timeframeSeconds: IV, now: new Date(t(i) + IV * 1000), notBefore: null });
      if (i >= 399) expect([windowed.status, windowed.regime]).toEqual([live.status, live.regime]);
      seen.add(backtest); compared++;
    }
    expect(compared).toBeGreaterThan(300); expect(seen.size).toBeGreaterThanOrEqual(4); // several labels occur: the equality is not a constant
  });
  it("live refuses to label what it cannot read: no bar, an incomplete bar only, a stale series, too few bars, unusable bars", () => {
    const at = (i: number) => new Date(t(i) + IV * 1000);
    expect(liveRegime(null, { instrument: "X", timeframeSeconds: IV, now: at(500), notBefore: null }).status).toBe("NO_BARS");
    expect(liveRegime(BARS.slice(500, 501), { instrument: "X", timeframeSeconds: IV, now: new Date(t(500) + 1000), notBefore: null }).status).toBe("NO_BARS"); // the only bar is still open
    expect(liveRegime(BARS.slice(0, 600), { instrument: "X", timeframeSeconds: IV, now: at(700), notBefore: new Date(t(700)) })).toMatchObject({ status: "STALE", regime: null }); // older than the signal bar
    expect(liveRegime(BARS.slice(0, LIVE_REGIME_MIN_BARS - 1), { instrument: "X", timeframeSeconds: IV, now: at(LIVE_REGIME_MIN_BARS), notBefore: null })).toMatchObject({ status: "TOO_FEW_BARS", regime: null });
    const broken = BARS.slice(0, 400).map((b, i) => (i === 300 ? { ...b, l: "0" } : b));
    expect(liveRegime(broken, { instrument: "X", timeframeSeconds: IV, now: at(399), notBefore: null })).toMatchObject({ status: "BAD_BARS", regime: null });
  });
  it("the live source is the OHLC snapshot at the rule's timeframe only: another interval is no source (never resampled)", async () => {
    const candles = { name: "memory", candles: async () => ({ intervalSeconds: 900, bars: [{ t: new Date(T0).toISOString(), open: 1, high: 2, low: 1, close: 2, volume: null }] }) };
    expect(await liveBarsFromCandles(candles)({ exchange: "NSE", underlying: "SYNTH", intervalSeconds: 300, to: new Date(), limit: 10 })).toBeNull();
    const five = { name: "memory", candles: async () => ({ intervalSeconds: 300, bars: [{ t: new Date(T0).toISOString(), open: 100.5, high: 101.25, low: 99.75, close: 101, volume: 1200 }] }) };
    expect(await liveBarsFromCandles(five)({ exchange: "NSE", underlying: "SYNTH", intervalSeconds: 300, to: new Date(), limit: 10 })).toEqual([{ t: new Date(T0).toISOString(), o: "100.5", h: "101.25", l: "99.75", c: "101", v: "1200" }]);
  });
});

describe("the backtest enforces the rule with the same decision", () => {
  const FEES: FeeSchedule = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
  const EX: ExecutionModel = { slippageBps: 0, spreadBps: 0, targetIndex: 0, maxHoldBars: 6, squareOffIntraday: false, allowShort: false, embargoBars: 0 };
  // a signal on every 9th bar: the rule decides, not the signal logic
  const every9: Rule = { family: "SCRIPTED", category: "TEST", version: "1", description: "", params: {}, warmup: () => 1, evaluate: (v) => (v.i % 9 === 0 ? ({ side: "BUY", stop: v.close(v.i) - 40, targets: [v.close(v.i) + 60], reasons: ["T"] } as RuleSignal) : null) };
  const sim = (regimeRule: { exclude: Array<(typeof EXCLUDABLE_REGIMES)[number]> } | null) => simulate({ series: SERIES, rule: every9, params: {}, execution: EX, sizing: { kind: "FIXED_LOTS", lots: 1 }, capital: dec("10000000"), terms: { lotSize: 1, tickSize: "0.05", segment: "TEST", source: "test" }, fees: [FEES], from: 0, to: BARS.length - 1, regimeRule });
  it("no trade is entered in an excluded regime or without a known regime; the refused signals are counted; without a rule nothing changes", () => {
    const free = sim(null), ruled = sim({ exclude: ["STRONG_DOWNTREND", "HIGH_VOLATILITY"] });
    expect(free.trades.some((x) => x.regime === "STRONG_DOWNTREND" || x.regime === "HIGH_VOLATILITY")).toBe(true); // the rule has something to refuse
    expect(ruled.trades.every((x) => !["STRONG_DOWNTREND", "HIGH_VOLATILITY", "INSUFFICIENT_DATA"].includes(x.regime))).toBe(true);
    expect(ruled.skipped["REGIME_EXCLUDED"]).toBeGreaterThan(0); expect(ruled.skipped["REGIME_UNKNOWN"]).toBeGreaterThan(0); // the first 150 bars have no label
    expect(free.skipped["REGIME_EXCLUDED"]).toBeUndefined();
    // the same decision: every refused signal bar is one whose backtest label the live verdict would also refuse
    for (const x of ruled.trades) expect(regimeVerdict({ exclude: ["STRONG_DOWNTREND", "HIGH_VOLATILITY"] }, regimeAt(viewAt(SERIES, x.signalIdx)).regime)).toBe("ALLOWED");
    expect(sim({ exclude: ["STRONG_DOWNTREND", "HIGH_VOLATILITY"] })).toEqual(ruled); // deterministic
  });
});

describe("the learning engine proposes a concrete, enforceable rule", () => {
  it("an IMPROVEMENT proposal for a losing regime carries the rule a new version would need", () => {
    const o = (i: number, r: number, regime: string): AttributedOutcome => ({ id: `o${i}`, closedAt: new Date(T0 + i * 60_000).toISOString(), openedAt: null, instrument: "SYNTH", side: "BUY", pnl: r * 1000, rMultiple: r, exitReason: r < 0 ? "STOP" : "TARGET", entryPrice: 100, exitPrice: 100 + r * 2, plannedEntryLow: 100, plannedEntryHigh: 100, plannedStop: 98, regime });
    const outcomes = Array.from({ length: 24 }, (_, i) => o(i, i % 6 === 5 ? 0.4 : -1 - (i % 3) * 0.05, "STRONG_DOWNTREND"));
    const rep = analyseStrategy({ outcomes, baseline: null, strategyState: "APPROVED_FOR_PAPER", regimeTimeframeSeconds: 300 });
    const imp = rep.proposals.find((p) => p.kind === "IMPROVEMENT_PROPOSAL");
    expect(imp?.evidence["suggestedRegimeRule"]).toEqual({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: ["STRONG_DOWNTREND"] });
    expect(() => parseRegimeRule(imp?.evidence["suggestedRegimeRule"], [300])).not.toThrow(); // the suggestion is a valid rule as it stands
    expect(analyseStrategy({ outcomes, baseline: null, strategyState: "APPROVED_FOR_PAPER" }).proposals.find((p) => p.kind === "IMPROVEMENT_PROPOSAL")?.evidence["suggestedRegimeRule"]).toBeNull(); // no timeframe known: no rule is invented
  });
});
