/**
 * Per-source FRESHNESS policy `freshness-policy-v1` (Phase 6, plan step 8; gap GR-15). PURE: the clock and the exchange calendar are inputs.
 *
 * A market-data source that follows the NSE session (09:15–15:30 IST on a trading day) is judged in two ways:
 * - in session: by its age against the in-session threshold;
 * - out of session: by whether it was taken near or after the last session's close. Saturday's data from Friday 15:30 is fresh; data from three sessions ago is stale, whatever the hour.
 * A source that does not follow the session (instrument reference data, Telegram capture, news) is judged by its age alone.
 *
 * Holidays come from the configured exchange calendar (`TWINS_KITE_HOLIDAYS`, via loadExchangeCalendar). Without one, only weekends are closed, and the verdict says the calendar is not configured.
 * Special sessions (MD-27, Phase C): a configured special session (Muhurat, special Saturday) is a session with its own hours, and its close is a session close. FAIL-CLOSED for unknown ones: out of
 * session, a session-aware source is FRESH across a weekend or holiday only when the special-session list is declared complete for that day's year (calendar.ts); otherwise the verdict is UNKNOWN.
 * The verdict is a judgement about time only. It never says the data is correct: that is the quality check's job.
 */
import { isExchangeTradingDay, istDate, specialSessionOn, specialSessionsKnownFor, type ExchangeCalendar, type SpecialSession } from "./calendar";

export const FRESHNESS_POLICY_VERSION = "freshness-policy-v1";
export type SourceKind = "OPTION_QUOTES" | "OPTION_CHAIN" | "PRICE_BARS_15M" | "LAST_PRICE" | "INSTRUMENT_REFERENCE" | "TELEGRAM_CAPTURE" | "NEWS_FEED";
export interface FreshnessRule { sessionAware: boolean; /** In session (session-aware kinds) or always (the others). */ maxAgeSeconds: number; label: string }
export const DEFAULT_FRESHNESS_RULES: Readonly<Record<SourceKind, FreshnessRule>> = {
  OPTION_QUOTES: { sessionAware: true, maxAgeSeconds: 120, label: "option quotes: 2 minutes in session" },
  OPTION_CHAIN: { sessionAware: true, maxAgeSeconds: 300, label: "option chain: 5 minutes in session" },
  PRICE_BARS_15M: { sessionAware: true, maxAgeSeconds: 1800, label: "15-minute price bars: 30 minutes in session" },
  LAST_PRICE: { sessionAware: true, maxAgeSeconds: 120, label: "last price: 2 minutes in session" },
  INSTRUMENT_REFERENCE: { sessionAware: false, maxAgeSeconds: 36 * 3600, label: "instrument reference: 36 hours" },
  TELEGRAM_CAPTURE: { sessionAware: false, maxAgeSeconds: 300, label: "Telegram capture: last contact within 5 minutes" },
  NEWS_FEED: { sessionAware: false, maxAgeSeconds: 6 * 3600, label: "news feed: 6 hours" },
};
/** The owner feed's files and the freshness rule each is judged by (the API's data-quality view and the scheduler's feed alert use the same map). */
export const FEED_FILE_KINDS: ReadonlyArray<readonly [string, SourceKind]> = [["owner-feed.ohlc.json", "PRICE_BARS_15M"], ["owner-feed.last-price.json", "LAST_PRICE"], ["owner-feed.quotes.json", "LAST_PRICE"], ["owner-feed.option-quotes.json", "OPTION_QUOTES"], ["owner-feed.option-chain.json", "OPTION_CHAIN"], ["owner-feed.instrument-reference.json", "INSTRUMENT_REFERENCE"]];
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30, IST_MS = 330 * 60_000;
export type FreshnessState = "FRESH" | "STALE" | "UNKNOWN" | "INVALID";
export interface FreshnessVerdict {
  kind: SourceKind; state: FreshnessState; ageSeconds: number | null; thresholdSeconds: number; session: "OPEN" | "CLOSED"; lastSessionClose: string | null;
  reason: string; rule: string; calendarConfigured: boolean; version: typeof FRESHNESS_POLICY_VERSION;
}
const closeLabel = (close: Date): string => { const t = new Date(close.getTime() + IST_MS); return `${t.toISOString().slice(0, 10)} ${t.toISOString().slice(11, 16)}`; };
const istMinute = (at: Date): number => { const t = new Date(at.getTime() + IST_MS); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
/** The NSE session state at `at`, and the most recent session close at or before it (searching up to 15 days back). A configured special session replaces that day's hours (MD-27). */
export function nseSession(at: Date, cal: ExchangeCalendar): { open: boolean; lastClose: Date | null; special: SpecialSession | null } {
  const special = specialSessionOn(at, cal), m = istMinute(at);
  const open = special ? m >= special.openMinute && m < special.closeMinute : isExchangeTradingDay(at, cal) && m >= OPEN_MIN && m < CLOSE_MIN;
  for (let d = 0; d <= 15; d++) {
    const day = new Date(at.getTime() - d * 86_400_000), sp = specialSessionOn(day, cal);
    if (!sp && !isExchangeTradingDay(day, cal)) continue;
    const close = new Date(Date.parse(`${istDate(day).date}T00:00:00.000Z`) - IST_MS + (sp ? sp.closeMinute : CLOSE_MIN) * 60_000); // 15:30 IST, or the special session's close
    if (close.getTime() <= at.getTime()) return { open, lastClose: close, special };
  }
  return { open, lastClose: null, special };
}
/** MD-27: the first weekend/holiday IST day after `lastClose` up to `now` on which an UNKNOWN special session cannot be ruled out (no configured session, year not declared complete), or null. */
export function unknownSpecialSessionDay(lastClose: Date, now: Date, cal: ExchangeCalendar): string | null {
  const last = istDate(lastClose).date;
  for (let d = 0; d <= 16; d++) {
    const day = new Date(now.getTime() - d * 86_400_000), date = istDate(day).date;
    if (date <= last) break;
    if (isExchangeTradingDay(day, cal) || specialSessionOn(day, cal)) continue;
    if (!specialSessionsKnownFor(date, cal)) return date;
  }
  return null;
}
export function assessFreshness(i: { kind: SourceKind; asOf: string | null | undefined; now: Date; calendar: ExchangeCalendar; rules?: Readonly<Record<SourceKind, FreshnessRule>> }): FreshnessVerdict {
  const rule = (i.rules ?? DEFAULT_FRESHNESS_RULES)[i.kind], s = nseSession(i.now, i.calendar);
  const base = { kind: i.kind, thresholdSeconds: rule.maxAgeSeconds, session: s.open ? ("OPEN" as const) : ("CLOSED" as const), lastSessionClose: s.lastClose?.toISOString() ?? null, rule: rule.label, calendarConfigured: i.calendar.configured, version: FRESHNESS_POLICY_VERSION } as const;
  const t = i.asOf ? Date.parse(i.asOf) : NaN;
  if (!Number.isFinite(t)) return { ...base, state: "UNKNOWN", ageSeconds: null, reason: "no readable time on the data" };
  const age = Math.round((i.now.getTime() - t) / 1000);
  if (age < -300) return { ...base, state: "INVALID", ageSeconds: age, reason: "the data's time is more than 5 minutes in the future (a clock problem)" };
  const ageSeconds = Math.max(0, age);
  if (!rule.sessionAware || s.open) {
    return ageSeconds <= rule.maxAgeSeconds ? { ...base, state: "FRESH", ageSeconds, reason: "within the threshold" } : { ...base, state: "STALE", ageSeconds, reason: `older than ${rule.maxAgeSeconds} seconds` };
  }
  // out of session: fresh when taken near or after the last session close
  if (!s.lastClose) return { ...base, state: "UNKNOWN", ageSeconds, reason: "no session close found in the last 15 days" };
  if (t < s.lastClose.getTime() - rule.maxAgeSeconds * 1000) return { ...base, state: "STALE", ageSeconds, reason: `market closed; taken before the last session's close (${closeLabel(s.lastClose)} IST)` };
  const unknown = unknownSpecialSessionDay(s.lastClose, i.now, i.calendar);
  if (unknown) return { ...base, state: "UNKNOWN", ageSeconds, reason: `market closed; a special session on ${unknown} cannot be ruled out (the special-session list for ${unknown.slice(0, 4)} is not declared complete), so data from before it is not judged fresh` };
  return { ...base, state: "FRESH", ageSeconds, reason: "market closed; taken at or after the last session's close" };
}

/**
 * MD-29 (Phase C): a DAILY-BAR freshness rule. The repository had two numbers that disagree (ingestion tags a daily bar stale after 24 hours, `services/worker/src/index.ts`; the data-quality
 * freshness dimension defaults to 7 days, `packages/dataquality/src/rules/market.ts`), so neither is adopted. This is the CONSERVATIVE proposal, NOT APPROVED (owner decision MD-29): a daily bar is
 * FRESH only when it is the bar of the last COMPLETED session (by the exchange calendar, special sessions included, fail-closed like the rule above); an older bar is STALE; the current session's
 * own bar is not complete and is UNKNOWN. Nothing calls it yet: the 24-hour and 7-day settings are unchanged until the owner chooses.
 */
export const DAILY_BAR_FRESHNESS_VERSION = "daily-bar-freshness-v0-proposed";
export const DAILY_BAR_FRESHNESS_RULE = { label: "daily bars: only the bar of the last completed session", approved: false, ownerDecision: "MD-29" } as const;
export interface DailyBarFreshnessVerdict { state: FreshnessState; reason: string; barDate: string; expectedSessionDate: string | null; version: typeof DAILY_BAR_FRESHNESS_VERSION }
export function assessDailyBarFreshness(i: { barDate: string; now: Date; calendar: ExchangeCalendar }): DailyBarFreshnessVerdict {
  const base = { barDate: i.barDate, version: DAILY_BAR_FRESHNESS_VERSION } as const;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.barDate)) return { ...base, state: "UNKNOWN", expectedSessionDate: null, reason: "the bar has no readable session date" };
  const s = nseSession(i.now, i.calendar);
  if (!s.lastClose) return { ...base, state: "UNKNOWN", expectedSessionDate: null, reason: "no session close found in the last 15 days" };
  const expected = istDate(s.lastClose).date;
  if (i.barDate > expected) return { ...base, state: i.barDate > istDate(i.now).date ? "INVALID" : "UNKNOWN", expectedSessionDate: expected, reason: i.barDate > istDate(i.now).date ? "the bar is dated after today" : "the current session's bar is not complete" };
  if (i.barDate < expected) return { ...base, state: "STALE", expectedSessionDate: expected, reason: `not the bar of the last completed session (${expected})` };
  const unknown = unknownSpecialSessionDay(s.lastClose, i.now, i.calendar);
  if (unknown) return { ...base, state: "UNKNOWN", expectedSessionDate: expected, reason: `a special session on ${unknown} cannot be ruled out (the special-session list for ${unknown.slice(0, 4)} is not declared complete)` };
  return { ...base, state: "FRESH", expectedSessionDate: expected, reason: "the bar of the last completed session" };
}
