import { analyseChain, DEFAULT_CHAIN_POLICY, type ChainInput, type ChainPolicy } from "./chain";

/**
 * IMPLIED-VOLATILITY TERM STRUCTURE (26 Nov 2026, owner directive section 3 "IV skew and term structure"). Reads the at-the-money implied volatility of SEVERAL expiries of one underlying, each
 * through `analyseChain` (so the same row hygiene, strike-gap and coverage rules apply), and describes how volatility changes with time to expiry.
 *  - CONTANGO: later expiries are dearer (the usual calm-market shape). BACKWARDATION: the nearest expiry is dearer than the later ones (stress, or an event before the near expiry).
 *  - Each slope is in volatility points per 30 days between consecutive usable expiries.
 *  - Nothing is interpolated or invented: an expiry without a usable at-the-money volatility is listed as unusable with its reason, and fewer than two usable expiries gives no shape.
 *  - Two snapshots of different times are never mixed: every expiry must carry the same snapshot time, or the result says MIXED_SNAPSHOTS and gives no shape.
 */
export const TERM_STRUCTURE_VERSION = "iv-term-structure-v1";
export interface ExpiryChain { expiry: string; /** ISO time the chain was observed */ observedAt: string; chain: ChainInput }
export interface TermPoint { expiry: string; days: number; atmStrike: number; atmIv: number }
export type TermNote = "MIXED_SNAPSHOTS" | "FEWER_THAN_TWO_EXPIRIES" | "DUPLICATE_EXPIRY_DROPPED" | "EXPIRY_PAST_OR_UNKNOWN" | "NO_ATM_IV";
export interface TermStructure {
  version: typeof TERM_STRUCTURE_VERSION;
  points: TermPoint[];
  unusable: Array<{ expiry: string; reason: "EXPIRY_PAST_OR_UNKNOWN" | "NO_ATM_IV" }>;
  shape: "CONTANGO" | "BACKWARDATION" | "FLAT" | "HUMPED" | null;
  /** front (nearest) minus back (farthest) at-the-money volatility, in points; positive = inverted */
  frontMinusBackPoints: number | null;
  slopesPer30Days: number[];
  notes: TermNote[];
}
const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;
/** Volatility points within which two expiries count as level (providers report IV to about 0.1 point). */
export const FLAT_TOLERANCE_POINTS = 0.5;

export function analyseTermStructure(input: readonly ExpiryChain[], policy: ChainPolicy = DEFAULT_CHAIN_POLICY): TermStructure {
  const notes = new Set<TermNote>(), out: TermStructure = { version: TERM_STRUCTURE_VERSION, points: [], unusable: [], shape: null, frontMinusBackPoints: null, slopesPer30Days: [], notes: [] };
  const times = new Set(input.map((e) => e.observedAt));
  if (times.size > 1) { out.notes = ["MIXED_SNAPSHOTS"]; return out; }
  const seen = new Set<string>();
  for (const e of input) {
    if (seen.has(e.expiry)) { notes.add("DUPLICATE_EXPIRY_DROPPED"); continue; }
    seen.add(e.expiry);
    const years = e.chain.years;
    if (years === null || !Number.isFinite(years) || years <= 0) { out.unusable.push({ expiry: e.expiry, reason: "EXPIRY_PAST_OR_UNKNOWN" }); notes.add("EXPIRY_PAST_OR_UNKNOWN"); continue; }
    const a = analyseChain(e.chain, policy);
    if (a.atmIv === null || a.atmStrike === null) { out.unusable.push({ expiry: e.expiry, reason: "NO_ATM_IV" }); notes.add("NO_ATM_IV"); continue; }
    out.points.push({ expiry: e.expiry, days: r6(years * 365), atmStrike: a.atmStrike, atmIv: a.atmIv });
  }
  out.points.sort((a, b) => a.days - b.days);
  if (out.points.length < 2) { notes.add("FEWER_THAN_TWO_EXPIRIES"); out.notes = [...notes]; return out; }
  for (let i = 1; i < out.points.length; i++) { const p = out.points[i - 1]!, q = out.points[i]!; out.slopesPer30Days.push(r6(((q.atmIv - p.atmIv) / (q.days - p.days)) * 30)); }
  const front = out.points[0]!, back = out.points[out.points.length - 1]!, diff = r6(front.atmIv - back.atmIv);
  out.frontMinusBackPoints = diff;
  const steps = out.points.slice(1).map((q, i) => q.atmIv - out.points[i]!.atmIv), up = steps.filter((s) => s > FLAT_TOLERANCE_POINTS).length, down = steps.filter((s) => s < -FLAT_TOLERANCE_POINTS).length;
  out.shape = Math.abs(diff) <= FLAT_TOLERANCE_POINTS && up === 0 && down === 0 ? "FLAT" : up > 0 && down > 0 ? "HUMPED" : diff > 0 ? "BACKWARDATION" : "CONTANGO";
  out.notes = [...notes];
  return out;
}
