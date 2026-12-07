/**
 * Options pricing model `bsm-generalised-v1` (master roadmap WS-1). PURE and deterministic: no I/O, no clock, no randomness.
 *
 * The generalised Black-Scholes-Merton model for EUROPEAN options with a cost of carry `b` (Haug, "The Complete Guide to Option Pricing Formulas", 2nd ed., ch. 1):
 *   b = r        Black-Scholes 1973 (a stock paying no dividend)
 *   b = r - q    Merton 1973 (continuous dividend yield q)
 *   b = 0        Black 1976 (an option priced on a futures / forward price; the usual choice for NSE index options, which are European and cash-settled)
 *
 * WHAT THIS IS FOR: research evidence (a model-derived implied volatility and Greeks, always labelled MODEL_DERIVED with this version) where a provider reports none.
 * WHAT THIS IS NOT: a fill price, a sizing input or a risk limit. Nothing in sizing, risk, approval or execution reads these values. American exercise, discrete dividends and
 * volatility smiles are outside the model, and a result never says otherwise: a price the model cannot reproduce is REFUSED with a reason, never forced to a number.
 */
export const OPTIONS_MODEL_VERSION = "bsm-generalised-v1";
export type OptionKind = "CE" | "PE";

export interface OptionModelInput {
  kind: OptionKind;
  /** The price the option is written on: spot, or the futures / forward price when `carry` is 0. */
  underlying: number;
  strike: number;
  /** Time to expiry in years (calendar time, ACT/365). Must be positive: an expired contract has no model value here. */
  years: number;
  /** Annualised volatility as a decimal (0.15 = 15%). */
  volatility: number;
  /** Continuously compounded risk-free rate as a decimal. */
  rate: number;
  /** Cost of carry `b` as a decimal (see the header). */
  carry: number;
}
export type OptionModelRefusal =
  | "INPUT_NOT_FINITE" | "UNDERLYING_NOT_POSITIVE" | "STRIKE_NOT_POSITIVE" | "EXPIRED_OR_NO_TIME" | "VOLATILITY_NOT_POSITIVE" | "RATE_OUT_OF_RANGE"
  | "PRICE_NOT_POSITIVE" | "PRICE_AT_OR_BELOW_LOWER_BOUND" | "PRICE_AT_OR_ABOVE_UPPER_BOUND" | "VOLATILITY_BELOW_SEARCH_RANGE" | "VOLATILITY_ABOVE_SEARCH_RANGE" | "PRICE_INSENSITIVE_TO_VOLATILITY";
export interface OptionGreeks {
  /** Change in the option price per 1.00 change in the underlying. Calls 0..1, puts -1..0 (scaled by the carry discount). */
  delta: number;
  /** Change in delta per 1.00 change in the underlying. */
  gamma: number;
  /** Change in the option price per ONE VOLATILITY POINT (0.01 of volatility). */
  vega: number;
  /** Change in the option price per ONE CALENDAR DAY of elapsed time (negative for a long option in almost every case). */
  theta: number;
  /** Change in the option price per ONE PERCENTAGE POINT of the rate. With carry 0 (Black-76) the carry is held at 0; otherwise the carry moves with the rate. */
  rho: number;
}
export type OptionValuation = { ok: true; model: typeof OPTIONS_MODEL_VERSION; price: number; intrinsic: number; timeValue: number; greeks: OptionGreeks; d1: number; d2: number } | { ok: false; reason: OptionModelRefusal };
export type ImpliedVolatility = { ok: true; model: typeof OPTIONS_MODEL_VERSION; volatility: number; iterations: number; /** Model price at the solution minus the given price. */ priceError: number; /** Vega at the solution, per volatility point. */ vega: number } | { ok: false; reason: OptionModelRefusal };

const SQRT_2PI = 2.5066282746310002;
/** Standard normal density. */
export const normalPdf = (x: number): number => Math.exp(-0.5 * x * x) / SQRT_2PI;
/**
 * Standard normal distribution function, double precision (Hart 1968, as given by West, "Better approximations to cumulative normal functions", 2005).
 * ABSOLUTE error below 1e-13 across the real line (the unit tests check it against an independent series). Relative accuracy in the far tails is about 1e-9, which is
 * immaterial here: a tail probability multiplies a price, and an absolute error of 1e-15 of the underlying is far below any tick.
 */
export function normalCdf(x: number): number {
  if (Number.isNaN(x)) return Number.NaN;
  const a = Math.abs(x);
  let c: number;
  if (a > 37) c = 0;
  else {
    const e = Math.exp(-0.5 * a * a);
    if (a < 7.07106781186547) {
      let n = 3.52624965998911e-2 * a + 0.700383064443688;
      n = n * a + 6.37396220353165; n = n * a + 33.912866078383; n = n * a + 112.079291497871; n = n * a + 221.213596169931; n = n * a + 220.206867912376;
      let d = 8.83883476483184e-2 * a + 1.75566716318264;
      d = d * a + 16.064177579207; d = d * a + 86.7807322029461; d = d * a + 296.564248779674; d = d * a + 637.333633378831; d = d * a + 793.826512519948; d = d * a + 440.413735824752;
      c = (e * n) / d;
    } else {
      let b = a + 0.65;
      b = a + 4 / b; b = a + 3 / b; b = a + 2 / b; b = a + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

/** Years between two instants in calendar time (ACT/365). Negative when `to` is before `from`. */
export const yearsBetween = (fromMs: number, toMs: number): number => (toMs - fromMs) / (365 * 86_400_000);
/** What the option is worth if exercised against `underlying` now (never negative). */
export const intrinsicValue = (kind: OptionKind, underlying: number, strike: number): number => Math.max(kind === "CE" ? underlying - strike : strike - underlying, 0);

function inputProblem(i: Omit<OptionModelInput, "volatility">): OptionModelRefusal | null {
  if (![i.underlying, i.strike, i.years, i.rate, i.carry].every(Number.isFinite)) return "INPUT_NOT_FINITE";
  if (!(i.underlying > 0)) return "UNDERLYING_NOT_POSITIVE";
  if (!(i.strike > 0)) return "STRIKE_NOT_POSITIVE";
  if (!(i.years > 0)) return "EXPIRED_OR_NO_TIME";
  // a rate or carry outside +/-100% a year is a unit mistake (a percent passed as a decimal), not a market
  if (Math.abs(i.rate) > 1 || Math.abs(i.carry) > 1) return "RATE_OUT_OF_RANGE";
  return null;
}
/** The raw model price for inputs already known to be valid. */
function rawPrice(i: OptionModelInput): { price: number; d1: number; d2: number; carryDf: number; df: number } {
  const sqrtT = Math.sqrt(i.years), sd = i.volatility * sqrtT;
  const d1 = (Math.log(i.underlying / i.strike) + (i.carry + 0.5 * i.volatility * i.volatility) * i.years) / sd, d2 = d1 - sd;
  const carryDf = Math.exp((i.carry - i.rate) * i.years), df = Math.exp(-i.rate * i.years);
  const price = i.kind === "CE" ? i.underlying * carryDf * normalCdf(d1) - i.strike * df * normalCdf(d2) : i.strike * df * normalCdf(-d2) - i.underlying * carryDf * normalCdf(-d1);
  return { price, d1, d2, carryDf, df };
}

/** Model price and Greeks. Refuses (never repairs) an input the model does not cover. */
export function valueOption(i: OptionModelInput): OptionValuation {
  const p = inputProblem(i);
  if (p) return { ok: false, reason: p };
  if (!Number.isFinite(i.volatility)) return { ok: false, reason: "INPUT_NOT_FINITE" };
  if (!(i.volatility > 0)) return { ok: false, reason: "VOLATILITY_NOT_POSITIVE" };
  const { price, d1, d2, carryDf, df } = rawPrice(i);
  const sqrtT = Math.sqrt(i.years), pdf = normalPdf(d1), call = i.kind === "CE";
  const delta = call ? carryDf * normalCdf(d1) : carryDf * (normalCdf(d1) - 1);
  const gamma = (carryDf * pdf) / (i.underlying * i.volatility * sqrtT);
  const vegaPerUnit = i.underlying * carryDf * pdf * sqrtT;
  const decay = -(i.underlying * carryDf * pdf * i.volatility) / (2 * sqrtT);
  const thetaPerYear = call
    ? decay - (i.carry - i.rate) * i.underlying * carryDf * normalCdf(d1) - i.rate * i.strike * df * normalCdf(d2)
    : decay + (i.carry - i.rate) * i.underlying * carryDf * normalCdf(-d1) + i.rate * i.strike * df * normalCdf(-d2);
  const rhoPerUnit = i.carry === 0 ? -i.years * price : call ? i.years * i.strike * df * normalCdf(d2) : -i.years * i.strike * df * normalCdf(-d2);
  const intrinsic = intrinsicValue(i.kind, i.underlying, i.strike);
  return { ok: true, model: OPTIONS_MODEL_VERSION, price, intrinsic, timeValue: price - intrinsic, d1, d2, greeks: { delta, gamma, vega: vegaPerUnit / 100, theta: thetaPerYear / 365, rho: rhoPerUnit / 100 } };
}

/** The no-arbitrage range of a European option price: at or outside it NO volatility reproduces the price. */
export function priceBounds(i: Omit<OptionModelInput, "volatility">): { lower: number; upper: number } | null {
  if (inputProblem(i)) return null;
  const fwd = i.underlying * Math.exp((i.carry - i.rate) * i.years), k = i.strike * Math.exp(-i.rate * i.years);
  return i.kind === "CE" ? { lower: Math.max(fwd - k, 0), upper: fwd } : { lower: Math.max(k - fwd, 0), upper: k };
}

export const IV_SEARCH_MIN = 0.0001, IV_SEARCH_MAX = 10;
/** The bracket width at which the search stops (volatility as a decimal). */
export const IV_RESOLUTION = 1e-12;
/** Below this vega (price change per 1.00 of volatility, as a fraction of the underlying) a price cannot identify a volatility in double arithmetic. */
export const IV_MIN_VEGA_FRACTION = 1e-9;
/**
 * The volatility at which the model reproduces `price`. Bisection on [0.01%, 1000%] down to a fixed bracket width: slower than Newton and immune to its failures (deep in- or
 * out-of-the-money options have almost no vega). The result carries the vega at the solution (per volatility point), so a caller can see how much one price tick moves the answer.
 * REFUSED, with the reason, when the price is not positive, sits at or outside the no-arbitrage range (commonly: a stale last trade below intrinsic value), needs a volatility
 * outside the search range, or does not move with volatility enough to identify one.
 */
export function impliedVolatility(i: Omit<OptionModelInput, "volatility"> & { price: number }): ImpliedVolatility {
  const p = inputProblem(i);
  if (p) return { ok: false, reason: p };
  if (!Number.isFinite(i.price)) return { ok: false, reason: "INPUT_NOT_FINITE" };
  if (!(i.price > 0)) return { ok: false, reason: "PRICE_NOT_POSITIVE" };
  const bounds = priceBounds(i) as { lower: number; upper: number };
  if (i.price <= bounds.lower) return { ok: false, reason: "PRICE_AT_OR_BELOW_LOWER_BOUND" };
  if (i.price >= bounds.upper) return { ok: false, reason: "PRICE_AT_OR_ABOVE_UPPER_BOUND" };
  const at = (v: number): number => rawPrice({ ...i, volatility: v }).price;
  let lo = IV_SEARCH_MIN, hi = IV_SEARCH_MAX;
  if (at(lo) > i.price) return { ok: false, reason: "VOLATILITY_BELOW_SEARCH_RANGE" };
  if (at(hi) < i.price) return { ok: false, reason: "VOLATILITY_ABOVE_SEARCH_RANGE" };
  let mid = 0.5 * (lo + hi), iterations = 0;
  while (iterations < 100 && hi - lo > IV_RESOLUTION) {
    if (at(mid) > i.price) hi = mid; else lo = mid;
    mid = 0.5 * (lo + hi); iterations++;
  }
  // Where the price barely moves with volatility (far from the strike with little time left) the bracket converges on rounding noise, not on information: say so instead of reporting a number.
  const solved = valueOption({ ...i, volatility: mid });
  if (!solved.ok) return { ok: false, reason: solved.reason };
  if (solved.greeks.vega * 100 < IV_MIN_VEGA_FRACTION * i.underlying) return { ok: false, reason: "PRICE_INSENSITIVE_TO_VOLATILITY" };
  return { ok: true, model: OPTIONS_MODEL_VERSION, volatility: mid, iterations, priceError: solved.price - i.price, vega: solved.greeks.vega };
}
