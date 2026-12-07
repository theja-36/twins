import { compareDecimal } from "./decimal";
import type { CanonicalObservation, Issue } from "./observation";

/**
 * R4-E: candle-SERIES validation. Individual candles are validated by `buildObservation` (type CANDLE); this checks what only a series can show, and REPORTS it without repairing it:
 *  - DUPLICATE_CANDLE: the same open time twice with identical values (the repeat is dropped, counted);
 *  - CONFLICTING_DUPLICATE: the same open time with DIFFERENT values (BOTH are excluded: TWINS cannot know which is right);
 *  - OUT_OF_ORDER: the provider did not return ascending times (the series is sorted, and that is reported);
 *  - UNALIGNED_CANDLE: an intraday open time that is not on the session grid (09:15 IST + k * interval);
 *  - MISSING_INTERVAL: expected slots between the first and last candle that are absent. Expected slots come ONLY from the exchange calendar passed in (weekends + configured holidays) and the NSE
 *    regular session (09:15-15:30 IST). With no holidays configured a holiday shows up as a gap and the report says the calendar is incomplete: a gap is never silently excused.
 * Nothing is interpolated, filled or invented.
 */
export interface SeriesPolicy {
  intervalSeconds: number;
  /** IST calendar-day test (YYYY-MM-DD) from the exchange calendar. */
  isTradingDay: (ymd: string) => boolean;
  holidaysConfigured: boolean;
  /** Cap on reported gaps (the count is always exact). */
  maxGapsReported?: number;
}
export interface Gap { from: string; to: string; missing: number }
export interface SeriesReport {
  received: number; kept: number; duplicatesIdentical: number; conflictingTimes: number; outOfOrder: boolean; unaligned: number;
  missingSlots: number; gaps: Gap[]; calendarComplete: boolean; issues: Issue[];
}
const IST_MS = 5.5 * 3600_000, SESSION_OPEN_MIN = 9 * 60 + 15, SESSION_CLOSE_MIN = 15 * 60 + 30, DAY_MS = 86_400_000;
const istYmd = (t: number): string => new Date(t + IST_MS).toISOString().slice(0, 10);
const istMinuteOfDay = (t: number): number => { const d = new Date(t + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const istMidnightUtc = (ymd: string): number => Date.parse(`${ymd}T00:00:00Z`) - IST_MS;
const sameValues = (a: CanonicalObservation, b: CanonicalObservation): boolean => (["open", "high", "low", "close", "volume", "openInterest"] as const).every((k) => { const x = a.values[k], y = b.values[k]; return x === null || y === null ? x === y : compareDecimal(x, y) === 0; });

/** Expected open times of one trading day for an INTRADAY interval (seconds < 1 day). */
function daySlots(ymd: string, intervalSeconds: number): number[] {
  const base = istMidnightUtc(ymd), out: number[] = [], step = intervalSeconds / 60;
  for (let m = SESSION_OPEN_MIN; m < SESSION_CLOSE_MIN; m += step) out.push(base + m * 60_000);
  return out;
}

export function validateCandleSeries(candles: readonly CanonicalObservation[], p: SeriesPolicy): { candles: CanonicalObservation[]; report: SeriesReport } {
  const issues: Issue[] = [], report: SeriesReport = { received: candles.length, kept: 0, duplicatesIdentical: 0, conflictingTimes: 0, outOfOrder: false, unaligned: 0, missingSlots: 0, gaps: [], calendarComplete: p.holidaysConfigured, issues };
  if (!Number.isInteger(p.intervalSeconds) || p.intervalSeconds < 60) throw new RangeError("intervalSeconds must be an integer >= 60");
  const usable = candles.filter((c) => c.type === "CANDLE" && c.quality !== "INVALID" && c.exchangeTimestamp !== null);
  let prev = -Infinity;
  for (const c of usable) { const t = Date.parse(c.exchangeTimestamp as string); if (t < prev) report.outOfOrder = true; prev = Math.max(prev, t); }
  if (report.outOfOrder) issues.push({ code: "OUT_OF_ORDER", detail: "sorted, values unchanged" });
  const byTime = new Map<number, CanonicalObservation[]>();
  for (const c of usable) { const t = Date.parse(c.exchangeTimestamp as string); byTime.set(t, [...(byTime.get(t) ?? []), c]); }
  const kept: CanonicalObservation[] = [];
  for (const [t, group] of [...byTime.entries()].sort((a, b) => a[0] - b[0])) {
    const first = group[0] as CanonicalObservation;
    if (group.every((g) => sameValues(g, first))) { if (group.length > 1) { report.duplicatesIdentical += group.length - 1; issues.push({ code: "DUPLICATE_CANDLE", detail: new Date(t).toISOString() }); } kept.push(first); }
    else { report.conflictingTimes += 1; issues.push({ code: "CONFLICTING_DUPLICATE", detail: new Date(t).toISOString() }); }
  }
  const intraday = p.intervalSeconds < 86_400, step = p.intervalSeconds * 1000;
  if (intraday) for (const c of kept) { const m = istMinuteOfDay(Date.parse(c.exchangeTimestamp as string)); if ((m - SESSION_OPEN_MIN) % (p.intervalSeconds / 60) !== 0 || m < SESSION_OPEN_MIN || m >= SESSION_CLOSE_MIN) report.unaligned += 1; }
  if (report.unaligned) issues.push({ code: "UNALIGNED_CANDLE", detail: `${report.unaligned} candle(s) off the 09:15 IST session grid` });

  // gaps: expected slots strictly between the first and last kept candle (a series is not "missing" what lies outside the range it was asked to cover)
  if (kept.length >= 2) {
    const have = new Set(kept.map((c) => Date.parse(c.exchangeTimestamp as string)));
    const first = Date.parse(kept[0]?.exchangeTimestamp as string), last = Date.parse(kept[kept.length - 1]?.exchangeTimestamp as string), max = p.maxGapsReported ?? 50;
    let run = null as Gap | null;
    const expected: number[] = [];
    if (intraday) { for (let d = istMidnightUtc(istYmd(first)); d <= last; d += DAY_MS) { const ymd = istYmd(d + 1); if (p.isTradingDay(ymd)) for (const s of daySlots(ymd, p.intervalSeconds)) if (s > first && s < last) expected.push(s); } }
    else if (p.intervalSeconds === 86_400) { for (let d = istMidnightUtc(istYmd(first)) + DAY_MS; d < last; d += DAY_MS) { if (p.isTradingDay(istYmd(d + 1))) expected.push(d); } }
    for (const s of expected) {
      const present = intraday ? have.has(s) : [...have].some((h) => istYmd(h) === istYmd(s + 1));
      if (present) { if (run) { if (report.gaps.length < max) report.gaps.push(run); run = null; } continue; }
      report.missingSlots += 1;
      const iso = new Date(s).toISOString();
      run = run !== null ? { from: run.from, to: iso, missing: run.missing + 1 } : { from: iso, to: iso, missing: 1 };
    }
    if (run && report.gaps.length < max) report.gaps.push(run);
    if (report.missingSlots) issues.push({ code: "MISSING_INTERVAL", detail: `${report.missingSlots} expected slot(s) absent${p.holidaysConfigured ? "" : "; no exchange holidays are configured, so a holiday is reported as a gap"}` });
    void step;
  }
  report.kept = kept.length;
  return { candles: kept, report };
}
