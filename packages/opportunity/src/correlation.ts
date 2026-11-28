import type { OhlcSeries } from "@twins/agents";

/**
 * Phase 7 step 9, GR-03: CORRELATED-CANDIDATE detection. Two candidates on the same side of instruments that move together are one crowded exposure, not two ideas. The correlation is MEASURED from the bars the
 * scan already read (Pearson correlation of one-bar log returns, on bars present in BOTH series at the same time); it is never assumed from a name or a sector list.
 * Too little common history, different intervals or a flat series give NO figure, with the reason, and an unknown correlation never links or holds anything.
 */
export const CORRELATION_METHOD_VERSION = "pearson-log-returns-v1";
export interface Correlation { value: number | null; overlap: number; reason: string | null }
const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;
/** One-bar log returns keyed by the later bar's time; a return needs both bars to be in the series one interval apart (a gap is not a return). */
function returnsByTime(s: OhlcSeries): Map<string, number> {
  const out = new Map<string, number>(), ms = s.intervalSeconds * 1000;
  for (let i = 1; i < s.bars.length; i++) {
    const a = s.bars[i - 1], b = s.bars[i];
    if (!a || !b || !(a.close > 0) || !(b.close > 0) || Date.parse(b.t) - Date.parse(a.t) !== ms) continue;
    out.set(b.t, Math.log(b.close / a.close));
  }
  return out;
}
export function returnsCorrelation(a: OhlcSeries, b: OhlcSeries, minOverlap: number): Correlation {
  if (a.intervalSeconds !== b.intervalSeconds) return { value: null, overlap: 0, reason: "the two series have different bar intervals" };
  const ra = returnsByTime(a), rb = returnsByTime(b), xs: number[] = [], ys: number[] = [];
  for (const [t, x] of ra) { const y = rb.get(t); if (y !== undefined) { xs.push(x); ys.push(y); } }
  const n = xs.length;
  if (n < minOverlap) return { value: null, overlap: n, reason: `only ${n} common returns; at least ${minOverlap} are needed` };
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  xs.forEach((x, i) => { const dx = x - mx, dy = (ys[i] ?? my) - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; });
  if (!(sxx > 0) || !(syy > 0)) return { value: null, overlap: n, reason: "a series is flat over the common bars" };
  return { value: r4(Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))), overlap: n, reason: null };
}

export interface CorrelationPolicy { threshold: number; minOverlap: number }
/** A ranked proposal the scan is about to create. */
export interface ClusterInput { key: string; underlying: string; side: "BUY" | "SELL"; score: number }
/** An ACTIVE candidate already on record (from an earlier scan or an admin idea), on an instrument this scan read. */
export interface ActivePeer { candidateId: string; underlying: string; side: "BUY" | "SELL"; rankScore: number | null; source: string }
export interface PeerLink { underlying: string; key?: string; candidateId?: string; correlation: number; overlap: number }
export interface ClusterDecision { key: string; heldBy: PeerLink | null; held: PeerLink[]; activePeers: PeerLink[]; oppositeSide: PeerLink[] }
/**
 * Decides, deterministically, which proposals are HELD because a stronger one on a correlated instrument (|ρ| at or above the threshold, same side) already carries the exposure:
 *  - proposals are taken best rank first (ties by key); one correlated with an already KEPT proposal of the same side is held by it;
 *  - one correlated with an ACTIVE candidate of the same side on a DIFFERENT instrument is held by that candidate (the same instrument and setup is a supersession, which the store handles);
 *  - a correlated proposal on the OPPOSITE side is linked as contradicting evidence, never held.
 * Same-instrument proposals are not compared here: the setups-agree factor already scores them, and an exact repeat is a duplicate by its key.
 * `threshold` 0 switches the check off (nothing is held or linked).
 */
export function clusterCorrelated(items: readonly ClusterInput[], active: readonly ActivePeer[], corr: (u1: string, u2: string) => Correlation | null, p: CorrelationPolicy): ClusterDecision[] {
  const sorted = [...items].sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const out = new Map<string, ClusterDecision>(), kept: ClusterInput[] = [];
  /** A measured, positive correlation at or above the threshold (only that is the same exposure), else null. */
  const linked = (u1: string, u2: string): { value: number; overlap: number } | null => { if (!(p.threshold > 0) || u1 === u2) return null; const c = corr(u1, u2); return c && c.value !== null && c.value > 0 && c.value >= p.threshold ? { value: c.value, overlap: c.overlap } : null; };
  for (const it of sorted) {
    const d: ClusterDecision = { key: it.key, heldBy: null, held: [], activePeers: [], oppositeSide: [] };
    for (const k of kept) { // the strongest kept proposal of the same side holds it; only a POSITIVE correlation on the same side is the same exposure
      if (k.side !== it.side) continue;
      const c = linked(it.underlying, k.underlying); if (!c) continue;
      d.heldBy = { underlying: k.underlying, key: k.key, correlation: c.value, overlap: c.overlap };
      out.get(k.key)?.held.push({ underlying: it.underlying, key: it.key, correlation: c.value, overlap: c.overlap });
      break;
    }
    for (const a of active) {
      const c = linked(it.underlying, a.underlying); if (!c) continue;
      const link = { underlying: a.underlying, candidateId: a.candidateId, correlation: c.value, overlap: c.overlap };
      if (a.side === it.side) { d.activePeers.push(link); d.heldBy ??= link; } else d.oppositeSide.push(link);
    }
    for (const o of sorted) {
      if (o === it || o.side === it.side) continue;
      const c = linked(it.underlying, o.underlying); if (c) d.oppositeSide.push({ underlying: o.underlying, key: o.key, correlation: c.value, overlap: c.overlap });
    }
    out.set(it.key, d);
    if (!d.heldBy) kept.push(it);
  }
  return items.map((i) => out.get(i.key) ?? { key: i.key, heldBy: null, held: [], activePeers: [], oppositeSide: [] });
}
