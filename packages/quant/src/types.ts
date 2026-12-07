import { createHash } from "node:crypto";
import { dec, type Dec, type FeeSchedule } from "@twins/planning";

/**
 * R5 QUANT RESEARCH: shared types. Everything in this package is PURE and DETERMINISTIC (no clock, no randomness, no I/O) except `cycle.ts`, which only moves rows.
 * Prices are exact decimals (scaled integers, 8 places) wherever money is computed; floating point is used only for indicators and for ratio statistics, which are rendered to a fixed number of
 * places so a result is reproducible bit for bit. Nothing here can create an order, a fill or a position: it is research.
 */
export const ENGINE_VERSION = "quant-backtest-v1";
export class QuantError extends Error { constructor(readonly code: string, detail?: string) { super(detail ? `${code}: ${detail}` : code); this.name = "QuantError"; } }

export const INTERVALS = [60, 180, 300, 600, 900, 1800, 3600, 86400] as const;
export interface BarInput { t: string | number; o: string; h: string; l: string; c: string; v?: string | null }
/** One instrument's bars, oldest first, in three forms: time (ms), exact decimals for money, numbers for indicators. Built once; never mutated. */
export interface Series { instrument: string; intervalSeconds: number; t: readonly number[]; o: readonly Dec[]; h: readonly Dec[]; l: readonly Dec[]; c: readonly Dec[]; on: readonly number[]; hn: readonly number[]; ln: readonly number[]; cn: readonly number[]; v: readonly (number | null)[] }
export function prepareSeries(instrument: string, intervalSeconds: number, bars: readonly BarInput[]): Series {
  const t: number[] = [], o: Dec[] = [], h: Dec[] = [], l: Dec[] = [], c: Dec[] = [], v: (number | null)[] = [];
  for (const b of bars) {
    const ms = typeof b.t === "number" ? b.t : Date.parse(b.t); if (!Number.isFinite(ms)) throw new QuantError("BAD_BAR_TIME");
    if (t.length && ms <= (t[t.length - 1] as number)) throw new QuantError("BARS_NOT_ASCENDING");
    const O = dec(b.o), H = dec(b.h), L = dec(b.l), C = dec(b.c);
    if (L <= 0n || H < L || O < L || O > H || C < L || C > H) throw new QuantError("BAD_BAR_VALUES");
    t.push(ms); o.push(O); h.push(H); l.push(L); c.push(C); v.push(b.v === undefined || b.v === null ? null : Number(b.v));
  }
  const n = (x: Dec[]): number[] => x.map((d) => Number(d) / 1e8);
  return { instrument, intervalSeconds, t, o, h, l, c, on: n(o), hn: n(h), ln: n(l), cn: n(c), v };
}

/** How fills are simulated. Every assumption is explicit and is stored with the run. */
export interface ExecutionModel {
  /** Adverse price movement applied to every market-style fill (entry, stop, time exit), in basis points of price. */
  slippageBps: number;
  /** Quoted spread in basis points; HALF of it is paid on each market-style fill. A limit (target) fill pays neither. */
  spreadBps: number;
  /** Which target closes the position (0 = first). Partial exits are NOT modelled in this engine version. */
  targetIndex: number;
  /** Close at the bar's close after this many bars in the trade; null = no time exit. */
  maxHoldBars: number | null;
  /** Intraday intervals only: close at the last bar of each IST session day. */
  squareOffIntraday: boolean;
  allowShort: boolean;
  /** Bars at the start of each evaluated segment in which no new trade may start (information from before the boundary cannot open a trade just after it). */
  embargoBars: number;
}
export type Sizing = { kind: "FIXED_LOTS"; lots: number } | { kind: "RISK_PCT"; riskPct: string; maxNotionalPct: string };
export interface InstrumentTerms { lotSize: number; tickSize: string; segment: string; /** where the lot and tick size come from; shown in the report */ source: string }
export type SplitSpec =
  | { kind: "NONE" }
  | { kind: "HOLDOUT"; trainPct: number; validationPct: number; testPct: number }
  | { kind: "WALK_FORWARD"; mode: "ROLLING" | "ANCHORED"; trainBars: number; testBars: number; folds: number };
export interface BacktestSpec {
  instruments: string[]; intervalSeconds: number; from: string; to: string;
  capital: string; sizing: Sizing; execution: ExecutionModel; terms: Record<string, InstrumentTerms>;
  /** Versioned fee schedules with effective dates. The one in effect at each ENTRY is used; a trade whose entry has none fails the run (a fee is never guessed). */
  fees: FeeSchedule[];
  split: SplitSpec;
  /** Parameter sets to compare. One set = no selection. More than one = selected on TRAIN/VALIDATION data only; the count is the number of trials reported for multiple-testing. */
  parameterGrid: Array<Record<string, number>>;
  /** Recorded for reproducibility. This engine version uses no randomness. */
  seed: number | null;
}
const sortKeys = (v: unknown): unknown => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v);
/** Canonical JSON (sorted keys): the same value always produces the same text, so a hash of it identifies the value. */
export const canonicalJson = (v: unknown): string => JSON.stringify(sortKeys(v));
export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
export const IST_MS = 19_800_000;
export const istDay = (ms: number): string => new Date(ms + IST_MS).toISOString().slice(0, 10);
export const istHour = (ms: number): number => new Date(ms + IST_MS).getUTCHours();
/** A ratio rendered to six places: the unit of reproducibility for every floating-point statistic. */
export const f6 = (x: number | null): number | null => (x === null || !Number.isFinite(x) ? null : Number(x.toFixed(6)));
