/**
 * R3: the exchange calendar the scheduler's missed-run detection respects. It invents nothing: weekends are structural, and HOLIDAYS are the SAME configuration the Kite market-hours module reads
 * (`TWINS_KITE_HOLIDAYS`, comma-separated YYYY-MM-DD from the exchange circular; packages/kite/src/marketHours.ts), parsed with the same rules. With no holidays configured, an exchange holiday is
 * treated as a trading day and its slots as expected: a missed slot that day is then REPORTED (never silently excused). Days are IST calendar days (IST has no daylight saving: +05:30 is exact).
 */
export const EXCHANGE_HOLIDAYS_ENV = "TWINS_KITE_HOLIDAYS";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 5.5 * 3600_000;

export interface ExchangeCalendar { holidays: ReadonlySet<string>; configured: boolean }
export function loadExchangeCalendar(env: Record<string, string | undefined> = process.env): ExchangeCalendar {
  const raw = env[EXCHANGE_HOLIDAYS_ENV];
  const holidays = new Set<string>();
  if (raw !== undefined && raw.trim() !== "") for (const d of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (!DATE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) throw new Error(`${EXCHANGE_HOLIDAYS_ENV} holds an invalid date`);
    holidays.add(d);
  }
  return { holidays, configured: holidays.size > 0 };
}
export function istDate(at: Date): { date: string; weekday: number } { const t = new Date(at.getTime() + IST_OFFSET_MS); return { date: t.toISOString().slice(0, 10), weekday: t.getUTCDay() }; }
/** A weekday that is not a configured exchange holiday (IST calendar day). */
export function isExchangeTradingDay(at: Date, cal: ExchangeCalendar): boolean { const p = istDate(at); return p.weekday !== 0 && p.weekday !== 6 && !cal.holidays.has(p.date); }
