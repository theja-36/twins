import type { SetupSignal } from "./setups";

/**
 * Phase 7 completion, V-1 (27 Nov 2026 validation): a setup's levels on the INSTRUMENT'S TICK. The detectors round to 0.01; the risk engine refuses an entry or stop that is not a multiple of the tick
 * (`PRICE_OFF_TICK`, packages/planning/src/stop.ts), so on 19 Nov data 21 of 22 candidates could never have been sized. PURE.
 *
 * Alignment never improves the setup:
 *  - the entry goes to the NEAREST tick;
 *  - the stop goes AWAY from the entry (a long's stop down, a short's up), so the risk can only grow;
 *  - each target goes TOWARD the entry (a long's down, a short's up), so the reward can only shrink;
 *  - the invalidation follows the stop.
 * A target that lands on or behind the entry is dropped. A setup whose stop lands on the entry, or that keeps no target, is not a setup any more (null).
 * The tick comes from the instrument terms the risk engine itself uses; when it is unknown, nothing is moved and the candidate records the tick as missing evidence.
 */
export const TICK_ALIGNMENT_VERSION = "tick-alignment-v1";
const decimalsOf = (tick: number): number => { const s = String(tick); const i = s.indexOf("."); return i < 0 ? 0 : s.length - i - 1; };
const EPS = 1e-9;
/** The tick multiple at or below (`floor`), at or above (`ceil`) or nearest to (`round`) a price, exact to the tick's own decimals. */
export function toTick(price: number, tick: number, mode: "floor" | "ceil" | "round"): number {
  const n = price / tick, k = mode === "floor" ? Math.floor(n + EPS) : mode === "ceil" ? Math.ceil(n - EPS) : Math.round(n);
  return Number((k * tick).toFixed(decimalsOf(tick)));
}
export const isOnTick = (price: number, tick: number): boolean => Math.abs(price / tick - Math.round(price / tick)) < 1e-6;
export interface TickAlignment { kind: "tick_alignment"; version: typeof TICK_ALIGNMENT_VERSION; tick: number | null; source: string | null; moved: Array<{ level: string; from: number; to: number }>; droppedTargets: number[]; note: string }

export function alignToTick(s: SetupSignal, tick: number, source: string): { signal: SetupSignal; evidence: TickAlignment } | null {
  if (!(tick > 0) || !Number.isFinite(tick)) return null;
  const long = s.side === "BUY", moved: TickAlignment["moved"] = [];
  const at = (level: string, from: number, to: number): number => { if (Math.abs(from - to) > EPS) moved.push({ level, from, to }); return to; };
  const entry = at("entry", s.entry, toTick(s.entry, tick, "round"));
  const stop = at("stop", s.stop, toTick(s.stop, tick, long ? "floor" : "ceil"));
  if (long ? !(stop < entry) : !(stop > entry)) return null;
  const kept: number[] = [], droppedTargets: number[] = [];
  s.targets.forEach((t, i) => { const a = at(`target${i + 1}`, t, toTick(t, tick, long ? "floor" : "ceil")); if (long ? a > entry : a < entry) kept.push(a); else droppedTargets.push(t); });
  if (kept.length === 0) return null;
  const risk = Number(Math.abs(entry - stop).toFixed(decimalsOf(tick)));
  return {
    signal: { ...s, entry, stop, targets: kept, riskPerUnit: risk, invalidation: { ...s.invalidation, price: stop } },
    evidence: { kind: "tick_alignment", version: TICK_ALIGNMENT_VERSION, tick, source, moved, droppedTargets, note: "levels on the instrument's tick; the stop moved away from the entry and the targets toward it, never in the setup's favour" },
  };
}
/**
 * V-2 interim: the first target is kept at or above `minR` times the risk, on the levels as they now are (after the tick alignment). When rounding brought it below, it is moved to the NEAREST level
 * that meets the minimum (up for a long, down for a short), so the reward:risk the risk engine reads is true of the stored levels. Later targets that are no longer beyond it are dropped.
 * Returns the signal unchanged when it already meets the minimum.
 */
export function ensureFirstTargetR(s: SetupSignal, minR: number, tick: number): SetupSignal {
  const long = s.side === "BUY", risk = Math.abs(s.entry - s.stop), t1 = s.targets[0];
  if (!(risk > 0) || t1 === undefined || !(minR > 0)) return s;
  if (Math.abs(t1 - s.entry) / risk + 1e-9 >= minR) return s;
  const first = toTick(s.entry + (long ? 1 : -1) * minR * risk, tick, long ? "ceil" : "floor");
  return { ...s, targets: [first, ...s.targets.slice(1).filter((t) => (long ? t > first : t < first))] };
}
export const tickUnknownEvidence = (): TickAlignment => ({ kind: "tick_alignment", version: TICK_ALIGNMENT_VERSION, tick: null, source: null, moved: [], droppedTargets: [], note: "the instrument's tick size is not known (no instrument terms), so the levels are as the setup computed them: the risk engine will refuse any that are off its tick" });
