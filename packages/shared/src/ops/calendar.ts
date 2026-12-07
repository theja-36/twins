/**
 * R3: the exchange calendar the scheduler's missed-run detection respects. It invents nothing: weekends are structural, and HOLIDAYS are the SAME configuration the Kite market-hours module reads
 * (`TWINS_KITE_HOLIDAYS`, comma-separated YYYY-MM-DD from the exchange circular; packages/kite/src/marketHours.ts), parsed with the same rules. With no holidays configured, an exchange holiday is
 * treated as a trading day and its slots as expected: a missed slot that day is then REPORTED (never silently excused). Days are IST calendar days (IST has no daylight saving: +05:30 is exact).
 *
 * Phase C (MD-27): SPECIAL SESSIONS (the Diwali Muhurat session, a special Saturday session) are configuration too, never invented:
 *   `TWINS_EXCHANGE_SPECIAL_SESSIONS`                 comma-separated `YYYY-MM-DD@HH:MM-HH:MM` (IST open and close of that day's special session, from the exchange circular)
 *   `TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS`  comma-separated `YYYY`: the years for which the list above is COMPLETE (a year with no special session is declared here with no entry above)
 * The freshness policy uses them FAIL-CLOSED (`freshness.ts`): out of session, data is judged fresh across a weekend or holiday only when every such day in between lies in a year declared complete;
 * otherwise an unknown special session cannot be ruled out and the verdict is UNKNOWN, never FRESH. A special session does NOT make a day a trading day for the scheduler's missed-run detection
 * (`isExchangeTradingDay` is unchanged): scheduled jobs are not expected in a one-hour Muhurat session.
 */
export const EXCHANGE_HOLIDAYS_ENV = "TWINS_KITE_HOLIDAYS";
export const SPECIAL_SESSIONS_ENV = "TWINS_EXCHANGE_SPECIAL_SESSIONS";
export const SPECIAL_SESSION_YEARS_ENV = "TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SPECIAL = /^(\d{4}-\d{2}-\d{2})@([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
const YEAR = /^(19|20)\d{2}$/;
const IST_OFFSET_MS = 5.5 * 3600_000;

/** A special session on one IST calendar day: minutes after IST midnight. */
export interface SpecialSession { date: string; openMinute: number; closeMinute: number }
export interface ExchangeCalendar {
  holidays: ReadonlySet<string>; configured: boolean;
  /** MD-27: configured special sessions by IST date. Absent or empty: none is known. */
  specialSessions?: ReadonlyMap<string, SpecialSession>;
  /** MD-27: the years (YYYY) for which the special-session list is declared complete. Absent or empty: no year is, so the freshness policy cannot rule out an unknown special session. */
  specialSessionYears?: ReadonlySet<string>;
}
const validDate = (d: string): boolean => DATE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/** Parses the special-session list (strict: a malformed entry throws, a typo never silently drops a session). */
export function parseSpecialSessions(raw: string | undefined): Map<string, SpecialSession> {
  const out = new Map<string, SpecialSession>();
  if (raw === undefined || raw.trim() === "") return out;
  for (const item of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = SPECIAL.exec(item);
    if (!m || !validDate(m[1] as string)) throw new Error(`${SPECIAL_SESSIONS_ENV} holds an invalid entry (expected YYYY-MM-DD@HH:MM-HH:MM)`);
    const open = Number(m[2]) * 60 + Number(m[3]), close = Number(m[4]) * 60 + Number(m[5]);
    if (close <= open || out.has(m[1] as string)) throw new Error(`${SPECIAL_SESSIONS_ENV} holds an invalid entry (close must follow open; one session per day)`);
    out.set(m[1] as string, { date: m[1] as string, openMinute: open, closeMinute: close });
  }
  return out;
}
export function parseSpecialSessionYears(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  if (raw === undefined || raw.trim() === "") return out;
  for (const y of raw.split(",").map((x) => x.trim()).filter(Boolean)) { if (!YEAR.test(y)) throw new Error(`${SPECIAL_SESSION_YEARS_ENV} holds an invalid year`); out.add(y); }
  return out;
}

export function loadExchangeCalendar(env: Record<string, string | undefined> = process.env): ExchangeCalendar {
  const raw = env[EXCHANGE_HOLIDAYS_ENV];
  const holidays = new Set<string>();
  if (raw !== undefined && raw.trim() !== "") for (const d of raw.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (!DATE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) throw new Error(`${EXCHANGE_HOLIDAYS_ENV} holds an invalid date`);
    holidays.add(d);
  }
  return { holidays, configured: holidays.size > 0, specialSessions: parseSpecialSessions(env[SPECIAL_SESSIONS_ENV]), specialSessionYears: parseSpecialSessionYears(env[SPECIAL_SESSION_YEARS_ENV]) };
}
export function istDate(at: Date): { date: string; weekday: number } { const t = new Date(at.getTime() + IST_OFFSET_MS); return { date: t.toISOString().slice(0, 10), weekday: t.getUTCDay() }; }
/** A weekday that is not a configured exchange holiday (IST calendar day). Special sessions do not change this (see the header). */
export function isExchangeTradingDay(at: Date, cal: ExchangeCalendar): boolean { const p = istDate(at); return p.weekday !== 0 && p.weekday !== 6 && !cal.holidays.has(p.date); }
/** The configured special session on the IST day of `at`, or null. */
export function specialSessionOn(at: Date, cal: ExchangeCalendar): SpecialSession | null { return cal.specialSessions?.get(istDate(at).date) ?? null; }
/** True when the special-session list is declared complete for the year of this IST date (YYYY-MM-DD). */
export function specialSessionsKnownFor(date: string, cal: ExchangeCalendar): boolean { return cal.specialSessionYears?.has(date.slice(0, 4)) ?? false; }
