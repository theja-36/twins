/**
 * Option-chain structure analytics `chain-analytics-v1` (master roadmap WS-1). PURE and deterministic.
 *
 * Describes what one expiry's chain shows: where open interest sits, how puts compare with calls, the at-the-money implied volatility, the skew and the move the market prices.
 * EVIDENCE ONLY. None of these is a forecast: "max pain" and open-interest walls are descriptions of positioning that the literature does not agree predict anything, so every
 * figure is reported with the coverage it was computed from, and a figure the chain cannot support is `null` with the reason in `notes`. Nothing is interpolated or assumed.
 */
export const CHAIN_ANALYTICS_VERSION = "chain-analytics-v1";

export interface ChainRow { strike: number; kind: "CE" | "PE"; /** Contracts outstanding. */ openInterest: number | null; volume: number | null; /** Implied volatility in PERCENT (annualised), as providers report it. */ iv: number | null }
export interface ChainInput { underlyingPrice: number | null; /** Years to this expiry (ACT/365); null when unknown. */ years: number | null; rows: readonly ChainRow[] }
export interface ChainPolicy {
  /** Fewest strikes with open interest, per side, for the open-interest figures to be reported at all. */
  minStrikesPerSide: number;
  /** How far out of the money the skew is read, in percent of the underlying. */
  skewMoneynessPct: number;
  /** The widest gap, in percent of the underlying, between a wanted strike (at the money, or a skew wing) and the nearest listed one. */
  maxStrikeGapPct: number;
}
export const DEFAULT_CHAIN_POLICY: ChainPolicy = { minStrikesPerSide: 3, skewMoneynessPct: 3, maxStrikeGapPct: 1.5 };
export type ChainNote =
  | "NO_ROWS" | "MALFORMED_ROWS_DROPPED" | "DUPLICATE_ROWS_DROPPED" | "NO_UNDERLYING_PRICE" | "TOO_FEW_STRIKES_WITH_OPEN_INTEREST" | "NO_CALL_OPEN_INTEREST" | "NO_CALL_VOLUME"
  | "NO_STRIKE_NEAR_THE_MONEY" | "NO_IV_AT_THE_MONEY" | "NO_IV_ON_A_SKEW_WING" | "NO_TIME_TO_EXPIRY";
export interface OiWall { strike: number; openInterest: number; /** This strike's share of that side's open interest, in percent. */ sharePct: number }
export interface ChainAnalytics {
  version: typeof CHAIN_ANALYTICS_VERSION;
  coverage: { rows: number; strikes: number; withOpenInterest: number; withVolume: number; withIv: number };
  totalCallOpenInterest: number | null; totalPutOpenInterest: number | null;
  /** Put open interest divided by call open interest. */
  putCallRatioOpenInterest: number | null;
  putCallRatioVolume: number | null;
  /** The listed strike at which the options outstanding would pay their holders the least if the underlying settled there. */
  maxPain: { strike: number; payout: number; distancePct: number | null } | null;
  /** The call strike at or above the underlying, and the put strike at or below it, holding the most open interest. */
  callWall: OiWall | null; putWall: OiWall | null;
  atmStrike: number | null;
  /** Mean of the call and put implied volatility at the at-the-money strike (whichever are reported), in percent. */
  atmIv: number | null;
  /** Out-of-the-money put volatility minus out-of-the-money call volatility at the policy's moneyness, in volatility points. Positive = puts are dearer. */
  skew: { putStrike: number; callStrike: number; putIv: number; callIv: number; points: number } | null;
  /** One standard deviation of the underlying to expiry implied by the at-the-money volatility, in percent of the underlying. */
  expectedMovePct: number | null;
  notes: ChainNote[];
}

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
/** The row whose strike is nearest to `target`; a tie goes to the LOWER strike (deterministic). */
const nearest = <T extends { strike: number }>(rows: readonly T[], target: number): T | null =>
  rows.reduce<T | null>((best, r) => (best === null || Math.abs(r.strike - target) < Math.abs(best.strike - target) || (Math.abs(r.strike - target) === Math.abs(best.strike - target) && r.strike < best.strike) ? r : best), null);

export function analyseChain(input: ChainInput, policy: ChainPolicy = DEFAULT_CHAIN_POLICY): ChainAnalytics {
  const notes = new Set<ChainNote>();
  // structural hygiene first: a malformed row is dropped and SAID to be dropped; the first of two rows for one contract is kept
  const seen = new Set<string>(), rows: ChainRow[] = [];
  for (const r of input.rows) {
    const ok = fin(r.strike) && r.strike > 0 && (r.kind === "CE" || r.kind === "PE") && (r.openInterest === null || (fin(r.openInterest) && r.openInterest >= 0)) && (r.volume === null || (fin(r.volume) && r.volume >= 0)) && (r.iv === null || (fin(r.iv) && r.iv > 0));
    if (!ok) { notes.add("MALFORMED_ROWS_DROPPED"); continue; }
    const key = `${r.strike}:${r.kind}`;
    if (seen.has(key)) { notes.add("DUPLICATE_ROWS_DROPPED"); continue; }
    seen.add(key); rows.push(r);
  }
  rows.sort((a, b) => a.strike - b.strike || a.kind.localeCompare(b.kind));
  const spot = fin(input.underlyingPrice) && input.underlyingPrice > 0 ? input.underlyingPrice : null;
  const calls = rows.filter((r) => r.kind === "CE"), puts = rows.filter((r) => r.kind === "PE");
  const coverage = { rows: rows.length, strikes: new Set(rows.map((r) => r.strike)).size, withOpenInterest: rows.filter((r) => r.openInterest !== null).length, withVolume: rows.filter((r) => r.volume !== null).length, withIv: rows.filter((r) => r.iv !== null).length };
  const out: ChainAnalytics = { version: CHAIN_ANALYTICS_VERSION, coverage, totalCallOpenInterest: null, totalPutOpenInterest: null, putCallRatioOpenInterest: null, putCallRatioVolume: null, maxPain: null, callWall: null, putWall: null, atmStrike: null, atmIv: null, skew: null, expectedMovePct: null, notes: [] };
  if (rows.length === 0) { out.notes = ["NO_ROWS", ...notes]; return out; }
  if (spot === null) notes.add("NO_UNDERLYING_PRICE");

  // open interest: totals, ratio, max pain, walls
  const callOi = calls.filter((r): r is ChainRow & { openInterest: number } => r.openInterest !== null), putOi = puts.filter((r): r is ChainRow & { openInterest: number } => r.openInterest !== null);
  if (callOi.length >= policy.minStrikesPerSide && putOi.length >= policy.minStrikesPerSide) {
    const tc = sum(callOi.map((r) => r.openInterest)), tp = sum(putOi.map((r) => r.openInterest));
    out.totalCallOpenInterest = tc; out.totalPutOpenInterest = tp;
    if (tc > 0) out.putCallRatioOpenInterest = tp / tc; else notes.add("NO_CALL_OPEN_INTEREST");
    if (tc + tp > 0) {
      const settle = [...new Set([...callOi, ...putOi].map((r) => r.strike))].sort((a, b) => a - b);
      let best: { strike: number; payout: number } | null = null;
      for (const s of settle) {
        const payout = sum(callOi.map((r) => r.openInterest * Math.max(s - r.strike, 0))) + sum(putOi.map((r) => r.openInterest * Math.max(r.strike - s, 0)));
        // ties: nearest the underlying when it is known, otherwise the lower strike (the loop runs low to high)
        if (best === null || payout < best.payout || (payout === best.payout && spot !== null && Math.abs(s - spot) < Math.abs(best.strike - spot))) best = { strike: s, payout };
      }
      if (best) out.maxPain = { ...best, distancePct: spot !== null ? ((best.strike - spot) / spot) * 100 : null };
    }
    if (spot !== null) {
      const wall = (side: Array<ChainRow & { openInterest: number }>, total: number, keep: (k: number) => boolean): OiWall | null => {
        const top = side.filter((r) => keep(r.strike) && r.openInterest > 0).reduce<(ChainRow & { openInterest: number }) | null>((b, r) => (b === null || r.openInterest > b.openInterest || (r.openInterest === b.openInterest && Math.abs(r.strike - spot) < Math.abs(b.strike - spot)) ? r : b), null);
        return top && total > 0 ? { strike: top.strike, openInterest: top.openInterest, sharePct: (top.openInterest / total) * 100 } : null;
      };
      out.callWall = wall(callOi, tc, (k) => k >= spot); out.putWall = wall(putOi, tp, (k) => k <= spot);
    }
  } else notes.add("TOO_FEW_STRIKES_WITH_OPEN_INTEREST");

  // traded volume ratio (independent of the open-interest floor: it is a ratio of two totals)
  const cv = sum(calls.map((r) => r.volume ?? 0)), pv = sum(puts.map((r) => r.volume ?? 0));
  if (calls.some((r) => r.volume !== null) && puts.some((r) => r.volume !== null)) { if (cv > 0) out.putCallRatioVolume = pv / cv; else notes.add("NO_CALL_VOLUME"); }

  // implied volatility: at the money, skew, expected move
  if (spot !== null) {
    const gap = (k: number, target: number): number => (Math.abs(k - target) / spot) * 100;
    const atm = nearest(rows, spot);
    if (atm && gap(atm.strike, spot) <= policy.maxStrikeGapPct) {
      out.atmStrike = atm.strike;
      const ivs = rows.filter((r) => r.strike === atm.strike && r.iv !== null).map((r) => r.iv as number);
      if (ivs.length) out.atmIv = sum(ivs) / ivs.length; else notes.add("NO_IV_AT_THE_MONEY");
    } else notes.add("NO_STRIKE_NEAR_THE_MONEY");
    const m = policy.skewMoneynessPct / 100, putTarget = spot * (1 - m), callTarget = spot * (1 + m);
    const p = nearest(puts.filter((r) => r.iv !== null && r.strike < spot), putTarget), c = nearest(calls.filter((r) => r.iv !== null && r.strike > spot), callTarget);
    if (p && c && gap(p.strike, putTarget) <= policy.maxStrikeGapPct && gap(c.strike, callTarget) <= policy.maxStrikeGapPct) out.skew = { putStrike: p.strike, callStrike: c.strike, putIv: p.iv as number, callIv: c.iv as number, points: (p.iv as number) - (c.iv as number) };
    else notes.add("NO_IV_ON_A_SKEW_WING");
    if (out.atmIv !== null) { if (fin(input.years) && input.years > 0) out.expectedMovePct = out.atmIv * Math.sqrt(input.years); else notes.add("NO_TIME_TO_EXPIRY"); }
  }
  out.notes = [...notes];
  return out;
}
