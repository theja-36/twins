/**
 * RA-07 (Phase 9 step 31): EVENT scenarios MEASURED from history (`event-scenario-v1`). PURE.
 *
 * The standard scenarios (scenarios.ts) are fixed what-if shocks. An event scenario is different: its shock is a MEASURED fact, the worst move the reference instrument actually made on the
 * reaction day of past events of one kind. Nothing is assumed or invented: no event, no bars, or too few measured occurrences means NO scenario, with the reason.
 *
 *   reaction day   an event before the session close (local time) is reacted to on its own date; an event at or after the close, on the next trading day in the bars. A date with no bar
 *                  within five calendar days is not measured. Two events of one kind on one reaction day count once.
 *   measured move  close-to-close: (reaction-day close - previous trading day's close) / previous close, in percent; the gap is (reaction-day open - previous close) / previous close.
 *   group          events of one kind: `category` when the calendar states one, otherwise the event's name (upper case).
 *   scenario       only for a group with at least `minOccurrences` measured reaction days:
 *                    DOWN  marketMovePct = the worst measured fall; gapThroughPct = the worst measured gap down (as a positive percent; 0 when no reaction day gapped down)
 *                    UP    marketMovePct = the largest measured rise; gapThroughPct = the largest measured gap up
 *                  volShockPoints = 0: implied volatility on event days is not stored, so it is not measured (option positions stay out of the stress, as in portfolio-stress-v1).
 *   baseline       the same moves on every other measured day (no event of any kind), for comparison only.
 * The worst move in a past sample is a fact about that sample, not a bound on the next event; that is stated in `limitations`.
 */
import type { Scenario } from "./scenarios";

export const EVENT_SCENARIO_VERSION = "event-scenario-v1";
export const EVENT_SCENARIO_POLICY = { minOccurrences: 10, offsetMinutes: 330, sessionCloseLocal: "15:30", maxReactionLagDays: 5 } as const;
export interface EventRecord { id: string; name: string; at: string; impact: string; category?: string | null }
export interface MarketBar { t: string; open: number; high: number; low: number; close: number }
export interface DayBar { date: string; open: number; high: number; low: number; close: number }
export interface EventDay { date: string; prevClose: number; movePct: number; gapPct: number; events: string[] }
export interface EventGroup {
  key: string; name: string; impact: string; occurrences: number; measured: number; status: "SCENARIO" | "INSUFFICIENT_HISTORY";
  worstDownPct: number | null; worstUpPct: number | null; worstGapDownPct: number | null; worstGapUpPct: number | null; medianAbsMovePct: number | null; days: EventDay[];
}
export interface EventScenarioReport {
  version: typeof EVENT_SCENARIO_VERSION; instrument: string; state: "OK" | "NO_EVENTS" | "NO_PRICE_HISTORY" | "INSUFFICIENT_HISTORY";
  minOccurrences: number; history: { from: string | null; to: string | null; days: number };
  groups: EventGroup[]; scenarios: Scenario[]; baseline: { days: number; medianAbsMovePct: number | null; p90AbsMovePct: number | null }; limitations: string[];
}
export const EVENT_SCENARIO_LIMITATIONS: readonly string[] = [
  "Each shock is the worst move the reference instrument made on the reaction day of past events of that kind: a fact about that sample, not a bound on the next event.",
  "Implied volatility on event days is not stored, so it is not measured: the volatility shock is 0 and option positions stay out of the stress.",
  "Every position is assumed to move with the reference instrument (beta 1), as in the standard scenarios.",
];
const r2 = (x: number): number => Math.round(x * 100) / 100;
const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;
const DAY = 86_400_000;
const localDate = (t: number, off: number): string => new Date(t + off * 60_000).toISOString().slice(0, 10);
const localMinutes = (t: number, off: number): number => { const d = new Date(t + off * 60_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const median = (xs: readonly number[]): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2; };
const p90 = (xs: readonly number[]): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)] as number; }; // nearest rank

/** Bars (daily or intraday) grouped into one bar per LOCAL trading date: the first open, the highest high, the lowest low, the last close. Invalid bars are dropped. */
export function dayBarsOf(bars: readonly MarketBar[], offsetMinutes: number = EVENT_SCENARIO_POLICY.offsetMinutes): DayBar[] {
  const ok = bars.filter((b) => Number.isFinite(Date.parse(b.t)) && [b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0)).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const out: DayBar[] = [];
  for (const b of ok) {
    const date = localDate(Date.parse(b.t), offsetMinutes), last = out[out.length - 1];
    if (last && last.date === date) { last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; } else out.push({ date, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
}

export function measureEventScenarios(i: { instrument: string; events: readonly EventRecord[]; bars: readonly MarketBar[]; minOccurrences?: number; offsetMinutes?: number; sessionCloseLocal?: string }): EventScenarioReport {
  const P = EVENT_SCENARIO_POLICY, min = i.minOccurrences ?? P.minOccurrences, off = i.offsetMinutes ?? P.offsetMinutes, close = (i.sessionCloseLocal ?? P.sessionCloseLocal).split(":").map(Number) as [number, number];
  const closeMin = close[0] * 60 + close[1], days = dayBarsOf(i.bars, off), index = new Map(days.map((d, k) => [d.date, k]));
  const base = { version: EVENT_SCENARIO_VERSION as typeof EVENT_SCENARIO_VERSION, instrument: i.instrument, minOccurrences: min, history: { from: days[0]?.date ?? null, to: days[days.length - 1]?.date ?? null, days: days.length }, scenarios: [] as Scenario[], limitations: [...EVENT_SCENARIO_LIMITATIONS] };
  const events = i.events.filter((e) => typeof e.at === "string" && Number.isFinite(Date.parse(e.at)) && typeof e.name === "string" && e.name.trim() !== "");
  if (!events.length) return { ...base, state: "NO_EVENTS", groups: [], baseline: { days: 0, medianAbsMovePct: null, p90AbsMovePct: null } };
  if (days.length < 2) return { ...base, state: "NO_PRICE_HISTORY", groups: [], baseline: { days: 0, medianAbsMovePct: null, p90AbsMovePct: null } };
  const dayOf = (k: number): EventDay | null => { if (k < 1) return null; const d = days[k] as DayBar, prev = (days[k - 1] as DayBar).close; return { date: d.date, prevClose: prev, movePct: r4(((d.close - prev) / prev) * 100), gapPct: r4(((d.open - prev) / prev) * 100), events: [] }; };
  /** the index of the reaction day in `days`, or null */
  const reactionOf = (e: EventRecord): number | null => {
    const t = Date.parse(e.at), date = localDate(t, off), after = localMinutes(t, off) >= closeMin;
    for (let lag = after ? 1 : 0; lag <= P.maxReactionLagDays; lag++) { const k = index.get(localDate(Date.parse(`${date}T00:00:00Z`) + lag * DAY, 0)); if (k !== undefined) return k; }
    return null;
  };
  const groups = new Map<string, { name: string; impact: string; occurrences: number; byDay: Map<number, EventDay> }>(), anyEventDay = new Set<number>();
  const RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
  for (const e of events) {
    const key = (e.category && e.category.trim() ? e.category : e.name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "EVENT";
    const g = groups.get(key) ?? { name: e.category && e.category.trim() ? e.category.trim() : e.name.trim(), impact: e.impact, occurrences: 0, byDay: new Map<number, EventDay>() };
    g.occurrences++; if ((RANK[e.impact] ?? 0) > (RANK[g.impact] ?? 0)) g.impact = e.impact;
    const k = reactionOf(e);
    if (k !== null) { anyEventDay.add(k); const d = g.byDay.get(k) ?? dayOf(k); if (d) { d.events.push(e.id); g.byDay.set(k, d); } }
    groups.set(key, g);
  }
  const out: EventGroup[] = [], scenarios: Scenario[] = [];
  for (const [key, g] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ds = [...g.byDay.entries()].sort((a, b) => a[0] - b[0]).map(([, d]) => d), moves = ds.map((d) => d.movePct), gaps = ds.map((d) => d.gapPct), enough = ds.length >= min;
    const worstDown = moves.length ? Math.min(...moves) : null, worstUp = moves.length ? Math.max(...moves) : null, gapDown = gaps.length ? Math.min(...gaps) : null, gapUp = gaps.length ? Math.max(...gaps) : null;
    out.push({ key, name: g.name, impact: g.impact, occurrences: g.occurrences, measured: ds.length, status: enough ? "SCENARIO" : "INSUFFICIENT_HISTORY", worstDownPct: worstDown, worstUpPct: worstUp, worstGapDownPct: gapDown, worstGapUpPct: gapUp,
      medianAbsMovePct: moves.length ? r4(median(moves.map(Math.abs)) as number) : null, days: ds });
    if (!enough) continue;
    if (worstDown !== null && worstDown < 0) scenarios.push({ id: `EVENT_${key}_DOWN`, label: `${g.name}: worst measured fall (${ds.length} events)`, marketMovePct: r2(worstDown), volShockPoints: 0, gapThroughPct: r2(Math.max(0, -(gapDown as number))) });
    if (worstUp !== null && worstUp > 0) scenarios.push({ id: `EVENT_${key}_UP`, label: `${g.name}: largest measured rise (${ds.length} events)`, marketMovePct: r2(worstUp), volShockPoints: 0, gapThroughPct: r2(Math.max(0, gapUp as number)) });
  }
  const other: number[] = []; for (let k = 1; k < days.length; k++) if (!anyEventDay.has(k)) other.push(Math.abs((dayOf(k) as EventDay).movePct));
  return { ...base, state: scenarios.length ? "OK" : "INSUFFICIENT_HISTORY", groups: out, scenarios, baseline: { days: other.length, medianAbsMovePct: other.length ? r4(median(other) as number) : null, p90AbsMovePct: other.length ? r4(p90(other) as number) : null } };
}
