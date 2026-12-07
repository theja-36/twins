/**
 * Options and volatility analytics `options-analytics-v1` (Phase 6, plan step 7). PURE: no I/O, no clock, no randomness.
 *
 * Every result is a `Derived<T>`. It carries:
 * - its availability (AVAILABLE / PARTIAL / UNAVAILABLE) and, when not available, the reason in words;
 * - the method name;
 * - the inputs that produced it;
 * - `calculated: true`.
 * A calculated value is therefore never mistaken for a provider-supplied one, and a value that cannot be computed is never guessed.
 *
 * What is here:
 * - historical volatility, close-to-close and Parkinson;
 * - a volatility ratio (short window over long window);
 * - OI buildup and unwinding, from two observations of the same contract;
 * - IV rank and IV percentile, only with a minimum history and with the IV's source named;
 * - bid/ask spread and liquidity grades, per contract and per chain;
 * - Greeks aggregation. Greeks are MODEL-derived (the provider supplies none) and wait on a risk-free rate (owner decision D9), so without one the result is UNAVAILABLE with that reason.
 */
export const OPTIONS_ANALYTICS_VERSION = "options-analytics-v1";
export type Availability = "AVAILABLE" | "PARTIAL" | "UNAVAILABLE";
export interface Derived<T> { availability: Availability; value: T | null; method: string; version: typeof OPTIONS_ANALYTICS_VERSION; calculated: true; reason: string | null; inputs: Record<string, number | string | null> }
const out = <T>(method: string, value: T | null, inputs: Derived<T>["inputs"], reason: string | null = null, availability?: Availability): Derived<T> =>
  ({ availability: availability ?? (value === null ? "UNAVAILABLE" : "AVAILABLE"), value, method, version: OPTIONS_ANALYTICS_VERSION, calculated: true, reason: value === null ? (reason ?? "not computable") : reason, inputs });
/** An UNAVAILABLE result; its type comes from the caller's declared return type. */
const fail = <T>(method: string, inputs: Derived<T>["inputs"], reason: string): Derived<T> => out<T>(method, null, inputs, reason);
const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;
const r2 = (x: number): number => Math.round(x * 100) / 100;
const finitePos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

// ── historical volatility ────────────────────────────────────────────────────────────────────────────────────────────
export interface Bar { t: string; o: number; h: number; l: number; c: number }
export interface HvOptions { method: "CLOSE_TO_CLOSE" | "PARKINSON"; /** Returns (close-to-close) or bars (Parkinson) in the window. */ window: number; /** Bars per year used to annualise (e.g. 252 for daily bars; 252 x 25 for 15-minute NSE bars). */ periodsPerYear: number }
/** Valid bars only (finite, positive, high >= low, parseable time), oldest first. */
export function cleanBars(bars: readonly Bar[]): Bar[] {
  return bars.filter((b) => finitePos(b.o) && finitePos(b.h) && finitePos(b.l) && finitePos(b.c) && b.h >= b.l && Number.isFinite(Date.parse(b.t))).slice().sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
}
/**
 * Annualised historical volatility in percent.
 * - CLOSE_TO_CLOSE: the sample standard deviation of the last `window` log returns of the close. On intraday bars it includes the overnight gap between sessions.
 * - PARKINSON: from each bar's high and low (sqrt(mean(ln(h/l)^2) / (4 ln 2))), over the last `window` bars. It ignores gaps between bars.
 */
export function historicalVolatility(bars: readonly Bar[], o: HvOptions): Derived<number> {
  const method = `HV_${o.method}`, b = cleanBars(bars), need = o.method === "CLOSE_TO_CLOSE" ? o.window + 1 : o.window;
  const inputs = { bars: b.length, window: o.window, periodsPerYear: o.periodsPerYear, firstBar: b[0]?.t ?? null, lastBar: b[b.length - 1]?.t ?? null };
  if (!(Number.isInteger(o.window) && o.window >= 2 && finitePos(o.periodsPerYear))) return fail(method, inputs, "invalid window or annualisation");
  if (b.length < need) return fail(method, inputs, `needs ${need} valid bars, has ${b.length}`);
  const w = b.slice(-need);
  let variance: number;
  if (o.method === "CLOSE_TO_CLOSE") {
    const rets = w.slice(1).map((x, i) => Math.log(x.c / (w[i] as Bar).c)), mean = rets.reduce((a, x) => a + x, 0) / rets.length;
    variance = rets.reduce((a, x) => a + (x - mean) ** 2, 0) / (rets.length - 1);
  } else {
    variance = w.reduce((a, x) => a + Math.log(x.h / x.l) ** 2, 0) / w.length / (4 * Math.LN2);
  }
  return out(method, r4(Math.sqrt(variance * o.periodsPerYear) * 100), { ...inputs, firstBar: w[0]!.t, lastBar: w[w.length - 1]!.t });
}
/** Short-window volatility divided by long-window volatility (close-to-close); above 1 = volatility is rising against its own recent baseline. */
export function volatilityRatio(bars: readonly Bar[], o: { short: number; long: number; periodsPerYear: number }): Derived<number> {
  const s = historicalVolatility(bars, { method: "CLOSE_TO_CLOSE", window: o.short, periodsPerYear: o.periodsPerYear }), l = historicalVolatility(bars, { method: "CLOSE_TO_CLOSE", window: o.long, periodsPerYear: o.periodsPerYear });
  const inputs = { shortWindow: o.short, longWindow: o.long, shortHv: s.value, longHv: l.value, lastBar: s.inputs["lastBar"] ?? null };
  if (s.value === null || l.value === null) return fail("HV_RATIO", inputs, s.reason ?? l.reason ?? "not computable");
  if (l.value === 0) return fail("HV_RATIO", inputs, "the long-window volatility is zero");
  return out("HV_RATIO", r4(s.value / l.value), inputs);
}

// ── open interest buildup ────────────────────────────────────────────────────────────────────────────────────────────
export interface ContractObservation { at: string; price: number | null; openInterest: number | null }
export type BuildupClass = "LONG_BUILDUP" | "SHORT_BUILDUP" | "SHORT_COVERING" | "LONG_UNWINDING" | "NO_CLEAR_SIGNAL";
export interface BuildupPolicy { minOiChangePct: number; minPriceChangePct: number }
export const DEFAULT_BUILDUP_POLICY: BuildupPolicy = { minOiChangePct: 2, minPriceChangePct: 0.5 };
/**
 * The usual price-and-open-interest reading of ONE contract between two observations:
 * - price up and OI up: long buildup;
 * - price down and OI up: short buildup;
 * - price up and OI down: short covering;
 * - price down and OI down: long unwinding.
 * A change smaller than the policy's thresholds is NO_CLEAR_SIGNAL. It needs two observations, in time order, with a price and an OI each.
 */
export function classifyOiBuildup(prev: ContractObservation | null, curr: ContractObservation | null, p: BuildupPolicy = DEFAULT_BUILDUP_POLICY): Derived<{ class: BuildupClass; oiChangePct: number; priceChangePct: number }> {
  const method = "OI_BUILDUP", inputs = { previousAt: prev?.at ?? null, currentAt: curr?.at ?? null, minOiChangePct: p.minOiChangePct, minPriceChangePct: p.minPriceChangePct };
  if (!prev || !curr) return fail(method, inputs, "needs two observations of the same contract");
  if (!(Date.parse(prev.at) < Date.parse(curr.at))) return fail(method, inputs, "the observations are not in time order");
  if (!finitePos(prev.price) || !finitePos(curr.price) || !finitePos(prev.openInterest) || curr.openInterest === null || !(curr.openInterest >= 0)) return fail(method, inputs, "a price or an open interest is missing");
  const oi = ((curr.openInterest - prev.openInterest) / prev.openInterest) * 100, px = ((curr.price - prev.price) / prev.price) * 100;
  const up = px >= p.minPriceChangePct, down = px <= -p.minPriceChangePct, oiUp = oi >= p.minOiChangePct, oiDown = oi <= -p.minOiChangePct;
  const cls: BuildupClass = up && oiUp ? "LONG_BUILDUP" : down && oiUp ? "SHORT_BUILDUP" : up && oiDown ? "SHORT_COVERING" : down && oiDown ? "LONG_UNWINDING" : "NO_CLEAR_SIGNAL";
  return out(method, { class: cls, oiChangePct: r2(oi), priceChangePct: r2(px) }, inputs);
}

// ── IV rank and percentile ───────────────────────────────────────────────────────────────────────────────────────────
export interface IvObservation { at: string; iv: number }
export interface IvRankOptions { minObservations: number; lookbackDays: number; /** Where the IVs came from: the provider, or TWINS's own model (which needs a risk-free rate, D9). */ ivSource: "PROVIDER" | "MODEL_DERIVED" }
export const DEFAULT_IV_RANK: Omit<IvRankOptions, "ivSource"> = { minObservations: 60, lookbackDays: 365 };
/**
 * IV rank = (current - lowest) / (highest - lowest) and IV percentile = the share of past observations below the current one, both in percent, over the observations in the look-back window before
 * the current one. With fewer than `minObservations` past points the result is UNAVAILABLE: a rank over a handful of points looks precise and is not.
 */
export function ivRankPercentile(history: readonly IvObservation[], current: IvObservation | null, o: IvRankOptions): Derived<{ rank: number; percentile: number; observations: number; low: number; high: number; ivSource: string }> {
  const method = "IV_RANK_PERCENTILE", base = { minObservations: o.minObservations, lookbackDays: o.lookbackDays, ivSource: o.ivSource, currentAt: current?.at ?? null };
  if (!current || !finitePos(current.iv)) return fail(method, { ...base, observations: 0 }, o.ivSource === "PROVIDER" ? "no current implied volatility from the provider" : "no current model implied volatility");
  const end = Date.parse(current.at), start = end - o.lookbackDays * 86_400_000;
  const past = history.filter((h) => finitePos(h.iv) && Date.parse(h.at) < end && Date.parse(h.at) >= start).map((h) => h.iv);
  const inputs = { ...base, observations: past.length };
  if (past.length < o.minObservations) return fail(method, inputs, `needs ${o.minObservations} past observations in ${o.lookbackDays} days, has ${past.length}`);
  const low = Math.min(...past), high = Math.max(...past);
  if (high === low) return fail(method, inputs, "every past observation is the same: no range to rank against");
  return out(method, { rank: r2(((current.iv - low) / (high - low)) * 100), percentile: r2((past.filter((x) => x < current.iv).length / past.length) * 100), observations: past.length, low, high, ivSource: o.ivSource }, inputs);
}

// ── spread and liquidity ─────────────────────────────────────────────────────────────────────────────────────────────
export interface QuoteForLiquidity { bid: number | null; ask: number | null; openInterest: number | null; volume: number | null }
export interface LiquidityPolicy { gradeA: number; gradeB: number; gradeC: number }
/** Spread as a percent of the mid: A at or under 1%, B at or under 3%, C at or under 8%, D above. */
export const DEFAULT_LIQUIDITY_POLICY: LiquidityPolicy = { gradeA: 1, gradeB: 3, gradeC: 8 };
export type LiquidityGrade = "A" | "B" | "C" | "D";
export function quoteLiquidity(q: QuoteForLiquidity, p: LiquidityPolicy = DEFAULT_LIQUIDITY_POLICY): Derived<{ mid: number; spreadPct: number; grade: LiquidityGrade; traded: boolean }> {
  const method = "BID_ASK_SPREAD", inputs = { bid: q.bid, ask: q.ask, openInterest: q.openInterest, volume: q.volume };
  if (!finitePos(q.bid) || !finitePos(q.ask)) return fail(method, inputs, "no two-sided quote");
  if (q.ask < q.bid) return fail(method, inputs, "the ask is below the bid (a crossed quote)");
  const mid = (q.bid + q.ask) / 2, spreadPct = ((q.ask - q.bid) / mid) * 100;
  const grade: LiquidityGrade = spreadPct <= p.gradeA ? "A" : spreadPct <= p.gradeB ? "B" : spreadPct <= p.gradeC ? "C" : "D";
  return out(method, { mid: r4(mid), spreadPct: r2(spreadPct), grade, traded: (q.volume ?? 0) > 0 }, inputs);
}
export function chainLiquidity(quotes: readonly QuoteForLiquidity[], p: LiquidityPolicy = DEFAULT_LIQUIDITY_POLICY): Derived<{ contracts: number; twoSided: number; medianSpreadPct: number; byGrade: Record<LiquidityGrade, number>; untraded: number }> {
  const each = quotes.map((q) => quoteLiquidity(q, p)), ok = each.filter((e) => e.value !== null).map((e) => e.value!);
  const inputs = { contracts: quotes.length, twoSided: ok.length };
  if (ok.length === 0) return fail("CHAIN_LIQUIDITY", inputs, quotes.length ? "no contract has a two-sided quote" : "no contracts");
  const s = ok.map((x) => x.spreadPct).sort((a, b) => a - b), m = s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
  const byGrade: Record<LiquidityGrade, number> = { A: 0, B: 0, C: 0, D: 0 }; for (const x of ok) byGrade[x.grade] += 1;
  return out("CHAIN_LIQUIDITY", { contracts: quotes.length, twoSided: ok.length, medianSpreadPct: r2(m), byGrade, untraded: ok.filter((x) => !x.traded).length }, inputs, ok.length < quotes.length ? `${quotes.length - ok.length} contract(s) without a two-sided quote` : null, ok.length < quotes.length ? "PARTIAL" : "AVAILABLE");
}

// ── Greeks aggregation ───────────────────────────────────────────────────────────────────────────────────────────────
export interface GreekRow { quantity: number; delta: number | null; gamma: number | null; theta: number | null; vega: number | null }
/**
 * Net Greeks of a set of positions (quantity signed in units: positive long, negative short). Only rows with all four Greeks count. When no row has them, the answer is UNAVAILABLE.
 * The reason depends on the rate: without one (D9) TWINS's model cannot produce Greeks, and the provider supplies none. When only some rows have them, the answer is PARTIAL, with the count.
 */
export function aggregateGreeks(rows: readonly GreekRow[], o: { rateConfigured: boolean }): Derived<{ delta: number; gamma: number; theta: number; vega: number; rows: number; withGreeks: number }> {
  const full = rows.filter((r) => [r.delta, r.gamma, r.theta, r.vega].every((x) => typeof x === "number" && Number.isFinite(x)) && Number.isFinite(r.quantity));
  const inputs = { rows: rows.length, withGreeks: full.length, rateConfigured: o.rateConfigured ? "yes" : "no" };
  if (rows.length === 0) return fail("NET_GREEKS", inputs, "no positions");
  if (full.length === 0) return fail("NET_GREEKS", inputs, o.rateConfigured ? "no position has Greeks" : "Greeks are model-derived and wait on a risk-free rate (decision D9); the provider supplies none");
  const sum = (k: "delta" | "gamma" | "theta" | "vega") => r4(full.reduce((a, r) => a + (r[k] as number) * r.quantity, 0));
  return out("NET_GREEKS", { delta: sum("delta"), gamma: sum("gamma"), theta: sum("theta"), vega: sum("vega"), rows: rows.length, withGreeks: full.length }, inputs, full.length < rows.length ? `${rows.length - full.length} position(s) without Greeks are not counted` : null, full.length < rows.length ? "PARTIAL" : "AVAILABLE");
}
