import { describe, expect, it } from "vitest";
import { aggregateGreeks, chainLiquidity, classifyOiBuildup, historicalVolatility, ivRankPercentile, quoteLiquidity, volatilityRatio, type Bar } from "../../../packages/shared/src/options/analytics";

/** Phase 6, plan step 7: options and volatility analytics. Every result is calculated (`calculated: true`), names its method and inputs, and is UNAVAILABLE with a reason when it cannot be computed. */
const bar = (i: number, c: number, h = c * 1.01, l = c * 0.99): Bar => ({ t: new Date(Date.UTC(2031, 0, 6, 4, 0) + i * 900_000).toISOString(), o: c, h, l, c });
const series = (closes: number[]) => closes.map((c, i) => bar(i, c));

describe("historical volatility", () => {
  it("close-to-close: the sample standard deviation of log returns, annualised", () => {
    const closes = [100, 110, 99, 108.9, 98.01]; // returns: ln 1.1, ln 0.9, ln 1.1, ln 0.9
    const r = [Math.log(1.1), Math.log(0.9), Math.log(1.1), Math.log(0.9)], m = r.reduce((a, x) => a + x, 0) / 4, sd = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / 3);
    const hv = historicalVolatility(series(closes), { method: "CLOSE_TO_CLOSE", window: 4, periodsPerYear: 252 });
    expect(hv).toMatchObject({ availability: "AVAILABLE", method: "HV_CLOSE_TO_CLOSE", calculated: true, reason: null }); expect(hv.value).toBeCloseTo(sd * Math.sqrt(252) * 100, 3);
    expect(hv.inputs).toMatchObject({ bars: 5, window: 4, periodsPerYear: 252 });
  });
  it("Parkinson: from each bar's high and low", () => {
    const k = 1.02, bars = Array.from({ length: 10 }, (_, i) => bar(i, 100, 100 * k, 100));
    const hv = historicalVolatility(bars, { method: "PARKINSON", window: 10, periodsPerYear: 252 });
    expect(hv.value).toBeCloseTo((Math.log(k) / Math.sqrt(4 * Math.LN2)) * Math.sqrt(252) * 100, 3);
  });
  it("too few valid bars is UNAVAILABLE with the count; invalid bars are dropped, never repaired", () => {
    const hv = historicalVolatility([...series([100, 101, 102]), { t: "bad", o: 1, h: 1, l: 1, c: 1 }, { ...bar(9, 100), l: 200 }], { method: "CLOSE_TO_CLOSE", window: 5, periodsPerYear: 252 });
    expect(hv).toMatchObject({ availability: "UNAVAILABLE", value: null, reason: "needs 6 valid bars, has 3" });
  });
  it("ratio of short to long volatility; unavailable when either side is", () => {
    const calm = Array.from({ length: 40 }, (_, i) => 100 * (1 + (i % 2 ? 0.001 : -0.001))), wild = Array.from({ length: 10 }, (_, i) => 100 * (1 + (i % 2 ? 0.02 : -0.02)));
    const r = volatilityRatio(series([...calm, ...wild]), { short: 8, long: 40, periodsPerYear: 252 });
    expect(r.availability).toBe("AVAILABLE"); expect(r.value!).toBeGreaterThan(1.5);
    expect(volatilityRatio(series([100, 101]), { short: 8, long: 40, periodsPerYear: 252 })).toMatchObject({ availability: "UNAVAILABLE" });
  });
});

describe("open interest buildup", () => {
  const o = (at: string, price: number | null, openInterest: number | null) => ({ at, price, openInterest });
  const A = "2031-01-06T04:00:00Z", B = "2031-01-06T05:00:00Z";
  it("the four readings, and no clear signal under the thresholds", () => {
    expect(classifyOiBuildup(o(A, 100, 1000), o(B, 105, 1100)).value?.class).toBe("LONG_BUILDUP");
    expect(classifyOiBuildup(o(A, 100, 1000), o(B, 95, 1100)).value?.class).toBe("SHORT_BUILDUP");
    expect(classifyOiBuildup(o(A, 100, 1000), o(B, 105, 900)).value?.class).toBe("SHORT_COVERING");
    expect(classifyOiBuildup(o(A, 100, 1000), o(B, 95, 900)).value).toMatchObject({ class: "LONG_UNWINDING", oiChangePct: -10, priceChangePct: -5 });
    expect(classifyOiBuildup(o(A, 100, 1000), o(B, 100.2, 1010)).value?.class).toBe("NO_CLEAR_SIGNAL");
  });
  it("one observation (the live feed today), reversed times or a missing value is UNAVAILABLE with the reason", () => {
    expect(classifyOiBuildup(null, o(B, 100, 1000))).toMatchObject({ availability: "UNAVAILABLE", reason: "needs two observations of the same contract" });
    expect(classifyOiBuildup(o(B, 100, 1000), o(A, 105, 1100)).reason).toMatch(/time order/);
    expect(classifyOiBuildup(o(A, 100, null), o(B, 105, 1100)).reason).toMatch(/missing/);
  });
});

describe("IV rank and percentile", () => {
  const hist = Array.from({ length: 60 }, (_, i) => ({ at: new Date(Date.UTC(2030, 10, 1) + i * 86_400_000).toISOString(), iv: 10 + (i % 11) }));
  it("rank and percentile over the look-back window, with the IV's source named", () => {
    const r = ivRankPercentile(hist, { at: "2031-01-15T00:00:00Z", iv: 15 }, { minObservations: 60, lookbackDays: 365, ivSource: "PROVIDER" });
    expect(r.availability).toBe("AVAILABLE"); expect(r.value).toMatchObject({ rank: 50, low: 10, high: 20, observations: 60, ivSource: "PROVIDER" });
    expect(r.value!.percentile).toBeCloseTo((hist.filter((h) => h.iv < 15).length / 60) * 100, 2);
  });
  it("too short a history, a flat history or no current IV is UNAVAILABLE: no rank over a handful of points", () => {
    expect(ivRankPercentile(hist.slice(0, 20), { at: "2031-01-15T00:00:00Z", iv: 15 }, { minObservations: 60, lookbackDays: 365, ivSource: "PROVIDER" }).reason).toBe("needs 60 past observations in 365 days, has 20");
    expect(ivRankPercentile(hist.map((h) => ({ ...h, iv: 12 })), { at: "2031-01-15T00:00:00Z", iv: 15 }, { minObservations: 60, lookbackDays: 365, ivSource: "PROVIDER" }).reason).toMatch(/no range/);
    expect(ivRankPercentile(hist, null, { minObservations: 60, lookbackDays: 365, ivSource: "PROVIDER" }).reason).toBe("no current implied volatility from the provider");
  });
});

describe("spread and liquidity", () => {
  it("spread as a percent of mid, graded A to D; a crossed or one-sided quote is UNAVAILABLE", () => {
    expect(quoteLiquidity({ bid: 99.5, ask: 100.5, openInterest: 1000, volume: 10 }).value).toMatchObject({ mid: 100, spreadPct: 1, grade: "A", traded: true });
    expect(quoteLiquidity({ bid: 10, ask: 10.5, openInterest: 1000, volume: 0 }).value).toMatchObject({ spreadPct: 4.88, grade: "C", traded: false });
    expect(quoteLiquidity({ bid: 10, ask: 11, openInterest: 1000, volume: 0 }).value).toMatchObject({ spreadPct: 9.52, grade: "D" });
    expect(quoteLiquidity({ bid: 0, ask: 11, openInterest: 1, volume: 0 }).reason).toBe("no two-sided quote");
    expect(quoteLiquidity({ bid: 12, ask: 11, openInterest: 1, volume: 0 }).reason).toMatch(/crossed/);
  });
  it("a chain's median spread and grade counts; PARTIAL when some contracts have no two-sided quote", () => {
    const c = chainLiquidity([{ bid: 99.5, ask: 100.5, openInterest: 1, volume: 1 }, { bid: 9.9, ask: 10.1, openInterest: 1, volume: 0 }, { bid: null, ask: 5, openInterest: 1, volume: 0 }]);
    expect(c).toMatchObject({ availability: "PARTIAL", value: { contracts: 3, twoSided: 2, medianSpreadPct: 1.5, byGrade: { A: 1, B: 1, C: 0, D: 0 }, untraded: 1 } });
  });
});

describe("Greeks aggregation", () => {
  it("without a risk-free rate and without provider Greeks: UNAVAILABLE, saying why (D9)", () => {
    expect(aggregateGreeks([{ quantity: 50, delta: null, gamma: null, theta: null, vega: null }], { rateConfigured: false })).toMatchObject({ availability: "UNAVAILABLE", reason: expect.stringMatching(/D9/) });
  });
  it("sums signed exposure over rows with all four Greeks; PARTIAL when some lack them", () => {
    const r = aggregateGreeks([{ quantity: 50, delta: 0.5, gamma: 0.01, theta: -2, vega: 3 }, { quantity: -25, delta: 0.4, gamma: 0.02, theta: -1, vega: 2 }, { quantity: 10, delta: null, gamma: 0.1, theta: 1, vega: 1 }], { rateConfigured: true });
    expect(r).toMatchObject({ availability: "PARTIAL", value: { delta: 15, gamma: 0, theta: -75, vega: 100, rows: 3, withGreeks: 2 } });
  });
});
