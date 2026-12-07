import { describe, expect, it } from "vitest";
import { IV_SEARCH_MAX, OPTIONS_MODEL_VERSION, impliedVolatility, intrinsicValue, normalCdf, normalPdf, priceBounds, valueOption, yearsBetween, type OptionModelInput } from "../../../packages/shared/src/options/pricing";

/**
 * The model is checked three independent ways: (1) published worked examples (Hull, "Options, Futures, and Other Derivatives"; Haug, "The Complete Guide to Option Pricing Formulas", 2nd ed.),
 * (2) identities the model must satisfy whatever its code looks like (put-call parity, finite differences of its own price), (3) an independent series for the normal distribution.
 */
const ok = (i: OptionModelInput) => { const v = valueOption(i); if (!v.ok) throw new Error(`refused: ${v.reason}`); return v; };

/** Independent oracle: Phi(x) = 1/2 + phi(x) * sum_{n>=0} x^(2n+1) / (1*3*5*...*(2n+1)). Converges for every x; accurate to ~1e-15 for |x| <= 6 with enough terms. */
function cdfSeries(x: number): number {
  let term = x, total = x;
  for (let n = 1; n < 400; n++) { term *= (x * x) / (2 * n + 1); total += term; if (Math.abs(term) < 1e-18) break; }
  return 0.5 + (Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)) * total;
}

describe("normal distribution", () => {
  it("matches tabulated values", () => {
    expect(normalCdf(0)).toBe(0.5);
    expect(normalCdf(1)).toBeCloseTo(0.8413447460685429, 13);
    expect(normalCdf(-1)).toBeCloseTo(0.15865525393145707, 13);
    expect(normalCdf(1.96)).toBeCloseTo(0.9750021048517795, 13);
    expect(normalCdf(3)).toBeCloseTo(0.9986501019683699, 13);
    expect(normalPdf(0)).toBeCloseTo(0.3989422804014327, 15);
  });
  it("agrees with an independent series across the range that matters, and is symmetric", () => {
    for (let x = -6; x <= 6; x += 0.01) {
      expect(Math.abs(normalCdf(x) - cdfSeries(x))).toBeLessThan(2e-13);
      expect(Math.abs(normalCdf(x) + normalCdf(-x) - 1)).toBeLessThan(1e-15);
    }
  });
  it("stays accurate in the far left tail and saturates without NaN", () => {
    // 9.865876450376981e-10 is the value to 16 digits (computed separately with 60-digit integer arithmetic from the continued fraction of the tail)
    expect(Math.abs(normalCdf(-6) - 9.865876450376981e-10)).toBeLessThan(1e-17);
    expect(Math.abs(normalCdf(-6) / 9.865876450376981e-10 - 1)).toBeLessThan(1e-8);
    expect(normalCdf(-40)).toBe(0); expect(normalCdf(40)).toBe(1);
    expect(Number.isNaN(normalCdf(Number.NaN))).toBe(true);
  });
});

describe("published worked examples", () => {
  it("Hull: a European call and put on a non-dividend stock (S 42, K 40, r 10%, vol 20%, 6 months)", () => {
    const base = { underlying: 42, strike: 40, years: 0.5, volatility: 0.2, rate: 0.1, carry: 0.1 };
    expect(ok({ ...base, kind: "CE" }).price).toBeCloseTo(4.76, 2);
    expect(ok({ ...base, kind: "PE" }).price).toBeCloseTo(0.81, 2);
  });
  it("Haug: Black-Scholes call (S 60, K 65, r 8%, vol 30%, 3 months) = 2.1334", () => {
    expect(ok({ kind: "CE", underlying: 60, strike: 65, years: 0.25, volatility: 0.3, rate: 0.08, carry: 0.08 }).price).toBeCloseTo(2.1334, 4);
  });
  it("Haug: Merton put on an index with a 5% yield (S 100, K 95, r 10%, vol 20%, 6 months) = 2.4648", () => {
    expect(ok({ kind: "PE", underlying: 100, strike: 95, years: 0.5, volatility: 0.2, rate: 0.1, carry: 0.05 }).price).toBeCloseTo(2.4648, 4);
  });
  it("Haug: Black-76 at-the-money futures option (F 19, K 19, r 10%, vol 28%, 9 months): call = put = 1.7011", () => {
    const base = { underlying: 19, strike: 19, years: 0.75, volatility: 0.28, rate: 0.1, carry: 0 };
    expect(ok({ ...base, kind: "CE" }).price).toBeCloseTo(1.7011, 4);
    expect(ok({ ...base, kind: "PE" }).price).toBeCloseTo(1.7011, 4);
  });
  it("Haug: delta of a futures option (F 105, K 100, r 10%, vol 36%, 6 months): call 0.5946, put -0.3566", () => {
    const base = { underlying: 105, strike: 100, years: 0.5, volatility: 0.36, rate: 0.1, carry: 0 };
    expect(ok({ ...base, kind: "CE" }).greeks.delta).toBeCloseTo(0.5946, 4);
    expect(ok({ ...base, kind: "PE" }).greeks.delta).toBeCloseTo(-0.3566, 4);
  });
  it("Haug: gamma 0.0278 and vega 18.9358 per unit of volatility (S 55, K 60, r 10%, vol 30%, 9 months)", () => {
    const v = ok({ kind: "CE", underlying: 55, strike: 60, years: 0.75, volatility: 0.3, rate: 0.1, carry: 0.1 });
    expect(v.greeks.gamma).toBeCloseTo(0.0278, 4);
    expect(v.greeks.vega * 100).toBeCloseTo(18.9358, 4); // the module reports vega per volatility POINT
  });
  it("Haug: theta of an index put, -31.1924 a year (S 430, K 405, r 7%, yield 5%, vol 20%, 1 month)", () => {
    const v = ok({ kind: "PE", underlying: 430, strike: 405, years: 1 / 12, volatility: 0.2, rate: 0.07, carry: 0.02 });
    expect(v.greeks.theta * 365).toBeCloseTo(-31.1924, 4); // the module reports theta per calendar DAY
  });
  it("Haug: rho of a stock call, 38.7325 per unit of rate (S 72, K 75, r 9%, vol 19%, 1 year)", () => {
    expect(ok({ kind: "CE", underlying: 72, strike: 75, years: 1, volatility: 0.19, rate: 0.09, carry: 0.09 }).greeks.rho * 100).toBeCloseTo(38.7325, 4);
  });
});

/** A grid of realistic and awkward contracts: three carries, deep in / at / deep out of the money, a day to two years, 5% to 150% volatility. */
function* grid(): Generator<OptionModelInput> {
  for (const [rate, carry] of [[0.07, 0.07], [0.07, 0.055], [0.07, 0]] as const)
    for (const kind of ["CE", "PE"] as const)
      for (const strike of [70, 90, 100, 110, 140])
        for (const years of [1 / 365, 7 / 365, 30 / 365, 0.5, 2])
          for (const volatility of [0.05, 0.15, 0.4, 1.5]) yield { kind, underlying: 100, strike, years, volatility, rate, carry };
}

describe("identities the model must satisfy", () => {
  it("put-call parity holds across the grid: C - P = S e^((b-r)T) - K e^(-rT)", () => {
    for (const i of grid()) {
      if (i.kind !== "CE") continue;
      const c = ok(i).price, p = ok({ ...i, kind: "PE" }).price;
      expect(Math.abs(c - p - (i.underlying * Math.exp((i.carry - i.rate) * i.years) - i.strike * Math.exp(-i.rate * i.years)))).toBeLessThan(1e-9);
    }
  });
  it("every Greek equals the finite difference of the model's own price", () => {
    const px = (i: OptionModelInput): number => ok(i).price;
    for (const i of grid()) {
      if (i.years < 7 / 365 || i.volatility < 0.15) continue; // finite differences lose meaning where the price is a step function; those corners are covered by parity and bounds
      const g = ok(i).greeks, h = 1e-3;
      const dS = (px({ ...i, underlying: i.underlying + h }) - px({ ...i, underlying: i.underlying - h })) / (2 * h);
      const d2S = (px({ ...i, underlying: i.underlying + h }) - 2 * px(i) + px({ ...i, underlying: i.underlying - h })) / (h * h);
      const dV = (px({ ...i, volatility: i.volatility + 1e-5 }) - px({ ...i, volatility: i.volatility - 1e-5 })) / 2e-5;
      const dT = (px({ ...i, years: i.years - 1e-6 }) - px({ ...i, years: i.years + 1e-6 })) / 2e-6; // value lost as time passes
      const bump = (r: number): OptionModelInput => ({ ...i, rate: i.rate + r, carry: i.carry === 0 ? 0 : i.carry + r });
      const dR = (px(bump(1e-6)) - px(bump(-1e-6))) / 2e-6;
      expect(Math.abs(g.delta - dS)).toBeLessThan(1e-6);
      expect(Math.abs(g.gamma - d2S)).toBeLessThan(1e-4);
      expect(Math.abs(g.vega * 100 - dV)).toBeLessThan(1e-5);
      expect(Math.abs(g.theta * 365 - dT)).toBeLessThan(1e-4);
      expect(Math.abs(g.rho * 100 - dR)).toBeLessThan(1e-5);
    }
  });
  it("prices stay inside the no-arbitrage range, deltas inside their sign and size, gamma and vega non-negative", () => {
    for (const i of grid()) {
      const v = ok(i), b = priceBounds(i) as { lower: number; upper: number };
      expect(v.price).toBeGreaterThanOrEqual(b.lower - 1e-12); expect(v.price).toBeLessThanOrEqual(b.upper + 1e-12);
      if (i.kind === "CE") { expect(v.greeks.delta).toBeGreaterThanOrEqual(0); expect(v.greeks.delta).toBeLessThanOrEqual(1.0001); } else { expect(v.greeks.delta).toBeLessThanOrEqual(0); expect(v.greeks.delta).toBeGreaterThanOrEqual(-1.0001); }
      expect(v.greeks.gamma).toBeGreaterThanOrEqual(0); expect(v.greeks.vega).toBeGreaterThanOrEqual(0);
      expect(v.intrinsic).toBe(intrinsicValue(i.kind, i.underlying, i.strike)); expect(v.model).toBe(OPTIONS_MODEL_VERSION);
    }
  });
});

describe("implied volatility", () => {
  it("recovers the volatility a price was generated with, wherever the price carries information", () => {
    let solved = 0, refused = 0;
    for (const i of grid()) {
      const v = ok(i), vegaPerUnit = v.greeks.vega * 100;
      const { volatility: _v, ...rest } = i; void _v;
      const r = impliedVolatility({ ...rest, price: v.price });
      if (!r.ok) {
        // the only acceptable refusals: the price is zero or sits on its no-arbitrage bound to machine precision, or it does not move with volatility. All happen far from the strike with little time left.
        expect(["PRICE_NOT_POSITIVE", "PRICE_AT_OR_BELOW_LOWER_BOUND", "PRICE_AT_OR_ABOVE_UPPER_BOUND", "PRICE_INSENSITIVE_TO_VOLATILITY", "VOLATILITY_BELOW_SEARCH_RANGE"]).toContain(r.reason);
        expect(vegaPerUnit).toBeLessThan(1e-6 * i.underlying); // never a refusal where the price carries real information
        refused++; continue;
      }
      // a double-precision price pins the volatility to about (rounding error of the price) / vega
      expect(Math.abs(r.volatility - i.volatility)).toBeLessThan(1e-9 + 1e-12 / vegaPerUnit);
      expect(Math.abs(r.priceError)).toBeLessThan(1e-9);
      expect(r.vega).toBeCloseTo(v.greeks.vega, 6);
      solved++;
    }
    // 600 contracts: the 160 refused are all corners where vega is under a millionth of the underlying (checked above); the other 440 are solved
    expect(solved + refused).toBe(600); expect(solved).toBe(440);
  });
  it("an at-the-money contract is solved to the bracket resolution", () => {
    const i = { kind: "PE" as const, underlying: 100, strike: 100, years: 30 / 365, rate: 0.07, carry: 0.07 };
    const r = impliedVolatility({ ...i, price: ok({ ...i, volatility: 0.2137 }).price });
    expect(r.ok && Math.abs(r.volatility - 0.2137) < 1e-11).toBe(true);
  });
  it("solves a NIFTY-sized contract on the futures price (Black-76)", () => {
    const i = { kind: "CE" as const, underlying: 24_850, strike: 25_000, years: 6 / 365, rate: 0.065, carry: 0 };
    const price = ok({ ...i, volatility: 0.132 }).price;
    const r = impliedVolatility({ ...i, price });
    expect(r.ok && Math.abs(r.volatility - 0.132) < 1e-9).toBe(true);
  });
  it("refuses a price no volatility can reproduce, with the reason", () => {
    const i = { kind: "CE" as const, underlying: 100, strike: 90, years: 0.25, rate: 0.07, carry: 0.07 };
    const b = priceBounds(i) as { lower: number; upper: number };
    expect(impliedVolatility({ ...i, price: b.lower })).toEqual({ ok: false, reason: "PRICE_AT_OR_BELOW_LOWER_BOUND" }); // for example a stale last trade under intrinsic value
    expect(impliedVolatility({ ...i, price: b.lower - 1 })).toEqual({ ok: false, reason: "PRICE_AT_OR_BELOW_LOWER_BOUND" });
    expect(impliedVolatility({ ...i, price: b.upper })).toEqual({ ok: false, reason: "PRICE_AT_OR_ABOVE_UPPER_BOUND" });
    expect(impliedVolatility({ ...i, price: 0 })).toEqual({ ok: false, reason: "PRICE_NOT_POSITIVE" });
    expect(impliedVolatility({ ...i, price: Number.NaN })).toEqual({ ok: false, reason: "INPUT_NOT_FINITE" });
    // inside the range but needing more than the search ceiling
    const high = ok({ ...i, volatility: IV_SEARCH_MAX * 1.5, years: 0.01 }).price;
    expect(impliedVolatility({ ...i, years: 0.01, price: high })).toEqual({ ok: false, reason: "VOLATILITY_ABOVE_SEARCH_RANGE" });
  });
});

describe("refusals: an input the model does not cover is never repaired", () => {
  const good: OptionModelInput = { kind: "CE", underlying: 100, strike: 100, years: 0.1, volatility: 0.2, rate: 0.07, carry: 0 };
  it.each([
    [{ underlying: 0 }, "UNDERLYING_NOT_POSITIVE"], [{ underlying: -5 }, "UNDERLYING_NOT_POSITIVE"], [{ strike: 0 }, "STRIKE_NOT_POSITIVE"],
    [{ years: 0 }, "EXPIRED_OR_NO_TIME"], [{ years: -0.01 }, "EXPIRED_OR_NO_TIME"], [{ volatility: 0 }, "VOLATILITY_NOT_POSITIVE"], [{ volatility: -0.2 }, "VOLATILITY_NOT_POSITIVE"],
    [{ volatility: Number.NaN }, "INPUT_NOT_FINITE"], [{ underlying: Number.POSITIVE_INFINITY }, "INPUT_NOT_FINITE"], [{ rate: 7 }, "RATE_OUT_OF_RANGE"], [{ carry: 6.5 }, "RATE_OUT_OF_RANGE"],
  ] as const)("%j -> %s", (patch, reason) => {
    expect(valueOption({ ...good, ...patch })).toEqual({ ok: false, reason });
  });
  it("gives no bounds for an invalid contract and measures time in calendar years", () => {
    expect(priceBounds({ ...good, years: 0 })).toBeNull();
    expect(yearsBetween(Date.parse("2026-11-18T10:00:00Z"), Date.parse("2027-11-18T10:00:00Z"))).toBe(1);
    expect(yearsBetween(Date.parse("2026-11-18T10:00:00Z"), Date.parse("2026-11-17T10:00:00Z"))).toBeLessThan(0);
  });
});
