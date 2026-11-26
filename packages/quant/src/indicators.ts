/**
 * Causal indicators. Every function reads bars at or before index `i` only. `BarView` enforces it: an access beyond `i` throws, so a rule cannot look ahead even by mistake.
 */
import { QuantError, type Series } from "./types";

export interface BarView { readonly i: number; readonly intervalSeconds: number; readonly instrument: string; open(k: number): number; high(k: number): number; low(k: number): number; close(k: number): number; volume(k: number): number | null; time(k: number): number }
export function viewAt(s: Series, i: number): BarView {
  const g = <T>(a: readonly T[], k: number): T => { if (!Number.isInteger(k) || k < 0 || k > i) throw new QuantError("LOOKAHEAD", `bar ${k} requested at bar ${i}`); return a[k] as T; };
  return { i, intervalSeconds: s.intervalSeconds, instrument: s.instrument, open: (k) => g(s.on, k), high: (k) => g(s.hn, k), low: (k) => g(s.ln, k), close: (k) => g(s.cn, k), volume: (k) => g(s.v, k), time: (k) => g(s.t, k) };
}
/** Simple mean of the last `n` closes ending at `i`; null until there are `n`. */
export function sma(v: BarView, n: number, i = v.i): number | null { if (n < 1 || i - n + 1 < 0) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += v.close(k); return s / n; }
/** Average true range (simple mean of the last `n` true ranges) ending at `i`; null until there are `n + 1` bars. */
export function atr(v: BarView, n: number, i = v.i): number | null {
  if (n < 1 || i - n < 0) return null; let s = 0;
  for (let k = i - n + 1; k <= i; k++) { const pc = v.close(k - 1); s += Math.max(v.high(k) - v.low(k), Math.abs(v.high(k) - pc), Math.abs(v.low(k) - pc)); }
  return s / n;
}
/** Wilder's RSI over `n` periods ending at `i` (simple averages of the last `n` changes); null until there are `n + 1` bars. 100 when there were no losses. */
export function rsi(v: BarView, n: number, i = v.i): number | null {
  if (n < 1 || i - n < 0) return null; let up = 0, dn = 0;
  for (let k = i - n + 1; k <= i; k++) { const d = v.close(k) - v.close(k - 1); if (d > 0) up += d; else dn -= d; }
  return dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
}
export const highest = (v: BarView, n: number, endExclusive: number): number | null => { if (endExclusive - n < 0) return null; let m = -Infinity; for (let k = endExclusive - n; k < endExclusive; k++) m = Math.max(m, v.high(k)); return m; };
export const lowest = (v: BarView, n: number, endExclusive: number): number | null => { if (endExclusive - n < 0) return null; let m = Infinity; for (let k = endExclusive - n; k < endExclusive; k++) m = Math.min(m, v.low(k)); return m; };
