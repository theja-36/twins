/**
 * CHART INDICATORS (owner directive Phase 05, 19 November 2026). PURE, deterministic, computed on the SERVER from stored bars (the browser only plots). Every value at bar i uses bars 0..i only
 * (no look-ahead); a value that needs more history than exists is null, never padded. Standard textbook definitions:
 *   SMA(n), EMA(n) with alpha = 2/(n+1) seeded by the first SMA; Bollinger(n, k) = SMA(n) +/- k population standard deviations; RSI(n) and ATR(n) with Wilder's smoothing;
 *   MACD(fast, slow, signal) = EMA(fast) - EMA(slow), its EMA(signal) and the difference; VWAP anchored at each IST trading day (typical price x volume; null without volume).
 * Support and resistance: 5-bar fractal pivots (a high above the two bars on each side; a low below), clustered within a tolerance of the median bar range; a level is reported with its touches.
 * Timeframe aggregation: whole groups of consecutive base bars into one bar (open of the first, high/low over the group, close of the last, summed volume), aligned to the epoch; a partial last group is kept and flagged.
 */
export interface Candle { t: string; o: number; h: number; l: number; c: number; v: number | null }
export type Point = number | null;
export interface Indicators { sma20: Point[]; sma50: Point[]; ema20: Point[]; bbUpper: Point[]; bbMiddle: Point[]; bbLower: Point[]; rsi14: Point[]; macd: Point[]; macdSignal: Point[]; macdHist: Point[]; atr14: Point[]; vwap: Point[] }
export interface Level { price: number; kind: "SUPPORT" | "RESISTANCE"; touches: number; lastAt: string }
export const CHART_INDICATORS_VERSION = "chart-indicators-v1";

const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;
export function sma(xs: readonly number[], n: number): Point[] {
  const out: Point[] = new Array(xs.length).fill(null); let s = 0;
  for (let i = 0; i < xs.length; i++) { s += xs[i] as number; if (i >= n) s -= xs[i - n] as number; if (i >= n - 1) out[i] = r6(s / n); }
  return out;
}
export function ema(xs: readonly number[], n: number): Point[] {
  const out: Point[] = new Array(xs.length).fill(null), a = 2 / (n + 1); let prev: number | null = null;
  for (let i = 0; i < xs.length; i++) {
    if (i < n - 1) continue;
    if (prev === null) { let s = 0; for (let k = i - n + 1; k <= i; k++) s += xs[k] as number; prev = s / n; }
    else prev = (xs[i] as number) * a + prev * (1 - a);
    out[i] = r6(prev);
  }
  return out;
}
/** EMA over a series that starts with nulls (MACD's signal line). */
function emaOf(xs: readonly Point[], n: number): Point[] {
  const first = xs.findIndex((x) => x !== null), out: Point[] = new Array(xs.length).fill(null);
  if (first < 0) return out;
  const tail = ema(xs.slice(first) as number[], n); for (let i = 0; i < tail.length; i++) out[first + i] = tail[i] ?? null;
  return out;
}
export function bollinger(xs: readonly number[], n = 20, k = 2): { upper: Point[]; middle: Point[]; lower: Point[] } {
  const mid = sma(xs, n), up: Point[] = new Array(xs.length).fill(null), lo: Point[] = new Array(xs.length).fill(null);
  for (let i = n - 1; i < xs.length; i++) { const m = mid[i] as number; let v = 0; for (let j = i - n + 1; j <= i; j++) v += ((xs[j] as number) - m) ** 2; const sd = Math.sqrt(v / n); up[i] = r6(m + k * sd); lo[i] = r6(m - k * sd); }
  return { upper: up, middle: mid, lower: lo };
}
export function rsi(xs: readonly number[], n = 14): Point[] {
  const out: Point[] = new Array(xs.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < xs.length; i++) {
    const d = (xs[i] as number) - (xs[i - 1] as number), up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = r6(l === 0 ? 100 : 100 - 100 / (1 + g / l)); } continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = r6(l === 0 ? 100 : 100 - 100 / (1 + g / l));
  }
  return out;
}
export function atr(cs: readonly Candle[], n = 14): Point[] {
  const out: Point[] = new Array(cs.length).fill(null); let a: number | null = null, s = 0;
  for (let i = 1; i < cs.length; i++) {
    const c = cs[i] as Candle, p = cs[i - 1] as Candle, tr = Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c));
    if (i <= n) { s += tr; if (i === n) { a = s / n; out[i] = r6(a); } continue; }
    a = ((a as number) * (n - 1) + tr) / n; out[i] = r6(a);
  }
  return out;
}
const IST_MS = 19_800_000, istDay = (t: string): string => new Date(Date.parse(t) + IST_MS).toISOString().slice(0, 10);
export function vwap(cs: readonly Candle[]): Point[] {
  const out: Point[] = []; let day = "", pv = 0, vol = 0;
  for (const c of cs) {
    const d = istDay(c.t); if (d !== day) { day = d; pv = 0; vol = 0; }
    if (c.v === null || c.v <= 0) { out.push(vol > 0 ? r6(pv / vol) : null); continue; }
    pv += ((c.h + c.l + c.c) / 3) * c.v; vol += c.v; out.push(r6(pv / vol));
  }
  return out;
}
export function indicators(cs: readonly Candle[]): Indicators {
  const close = cs.map((c) => c.c), bb = bollinger(close), e12 = ema(close, 12), e26 = ema(close, 26);
  const macd = close.map((_, i) => (e12[i] !== null && e26[i] !== null ? r6((e12[i] as number) - (e26[i] as number)) : null)), sig = emaOf(macd, 9);
  return { sma20: sma(close, 20), sma50: sma(close, 50), ema20: ema(close, 20), bbUpper: bb.upper, bbMiddle: bb.middle, bbLower: bb.lower, rsi14: rsi(close), macd, macdSignal: sig,
    macdHist: macd.map((m, i) => (m !== null && sig[i] !== null ? r6(m - (sig[i] as number)) : null)), atr14: atr(cs), vwap: vwap(cs) };
}
export function levels(cs: readonly Candle[], maxLevels = 6): Level[] {
  if (cs.length < 5) return [];
  const ranges = cs.map((c) => c.h - c.l).sort((a, b) => a - b), tol = Math.max(ranges[Math.floor(ranges.length / 2)] ?? 0, 1e-9);
  const pivots: Array<{ price: number; kind: Level["kind"]; at: string }> = [];
  for (let i = 2; i < cs.length - 2; i++) {
    const w = [cs[i - 2], cs[i - 1], cs[i + 1], cs[i + 2]] as Candle[], c = cs[i] as Candle;
    if (w.every((x) => c.h > x.h)) pivots.push({ price: c.h, kind: "RESISTANCE", at: c.t });
    if (w.every((x) => c.l < x.l)) pivots.push({ price: c.l, kind: "SUPPORT", at: c.t });
  }
  const out: Level[] = [];
  for (const p of pivots) {
    const hit = out.find((l) => l.kind === p.kind && Math.abs(l.price - p.price) <= tol);
    if (hit) { hit.price = r6((hit.price * hit.touches + p.price) / (hit.touches + 1)); hit.touches++; hit.lastAt = p.at; } else out.push({ price: r6(p.price), kind: p.kind, touches: 1, lastAt: p.at });
  }
  return out.sort((a, b) => b.touches - a.touches || (a.lastAt < b.lastAt ? 1 : -1)).slice(0, maxLevels);
}
/** Groups `factor` consecutive base bars into one, aligned to the epoch at `factor x baseSeconds`. Returns the bars and whether the last group is partial. */
export function aggregate(cs: readonly Candle[], baseSeconds: number, factor: number): { bars: Candle[]; partialLast: boolean } {
  if (factor <= 1) return { bars: [...cs], partialLast: false };
  const span = baseSeconds * factor * 1000, out: Candle[] = [], counts: number[] = []; let key = NaN;
  for (const c of cs) {
    const k = Math.floor(Date.parse(c.t) / span);
    if (k !== key) { key = k; out.push({ t: new Date(k * span).toISOString(), o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }); counts.push(1); continue; }
    const b = out[out.length - 1] as Candle; b.h = Math.max(b.h, c.h); b.l = Math.min(b.l, c.l); b.c = c.c; b.v = b.v === null || c.v === null ? null : b.v + c.v; counts[counts.length - 1]! += 1;
  }
  return { bars: out, partialLast: counts.length > 0 && (counts[counts.length - 1] as number) < factor };
}
