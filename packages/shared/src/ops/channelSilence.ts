import { isExchangeTradingDay, istDate, specialSessionOn, type ExchangeCalendar } from "./calendar";

/**
 * T4 (5 Dec 2026, gap T-1 / owner item "check that the Telegram signal channel is still posting"): SIGNAL-CHANNEL SILENCE, measured in TRADING time.
 * A followed (ACTIVE) SIGNAL channel that has posted nothing for N trading hours raises `ops.telegram.channel_silent`. Weekends, exchange holidays and the hours outside the
 * regular session (09:15-15:30 IST; a configured special session counts with its own hours) do not count, so a quiet Sunday never alerts and a channel silent through one
 * full session does. The clock starts at the newer of the channel's last stored message (its own time, any capture method) and the moment it last became ACTIVE (a channel
 * paused for a week is not "silent" the minute it is resumed). Pure: facts in, verdicts out; the scheduler reads the facts (packages/database signalChannelActivity).
 * Configuration: TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS (default 6, about one session; "off" or 0 turns the rule off; 1-200 otherwise).
 */
export const CHANNEL_SILENCE_VERSION = "signal-channel-silence-v1";
export const CHANNEL_SILENCE_ENV = "TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS";
export const REGULAR_SESSION = { openMinute: 9 * 60 + 15, closeMinute: 15 * 60 + 30 } as const;
const IST_OFFSET_MS = 330 * 60_000, DAY_MS = 86_400_000;
/** At most this many calendar days are walked (a channel silent for longer is reported at this bound, never mis-measured). */
export const SILENCE_MAX_DAYS = 120;

export interface ChannelSilenceConfig { thresholdTradingHours: number | null }
export function loadChannelSilenceConfig(env: Record<string, string | undefined> = process.env): ChannelSilenceConfig {
  const raw = (env[CHANNEL_SILENCE_ENV] ?? "").trim();
  if (raw === "") return { thresholdTradingHours: 6 };
  if (raw === "off" || raw === "0") return { thresholdTradingHours: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1 || n > 200) throw new Error(`${CHANNEL_SILENCE_ENV} must be off, 0, or a number of trading hours between 1 and 200`);
  return { thresholdTradingHours: n };
}

/** Seconds of exchange session time (regular hours on trading days, special sessions on their own hours) between two instants. Never negative. */
export function tradingSecondsBetween(from: Date, to: Date, cal: ExchangeCalendar): number {
  const a = from.getTime(), b = to.getTime();
  if (!(b > a)) return 0;
  let total = 0;
  const firstDay = Date.UTC(...ymd(from)), lastDay = Date.UTC(...ymd(to));
  for (let d = Math.max(firstDay, lastDay - SILENCE_MAX_DAYS * DAY_MS), n = 0; d <= lastDay && n <= SILENCE_MAX_DAYS + 1; d += DAY_MS, n++) {
    const noonIst = new Date(d + 12 * 3600_000 - IST_OFFSET_MS); // any instant of that IST calendar day
    const special = specialSessionOn(noonIst, cal);
    const session = special ? { openMinute: special.openMinute, closeMinute: special.closeMinute } : isExchangeTradingDay(noonIst, cal) ? REGULAR_SESSION : null;
    if (!session) continue;
    const open = d - IST_OFFSET_MS + session.openMinute * 60_000, close = d - IST_OFFSET_MS + session.closeMinute * 60_000;
    const lo = Math.max(open, a), hi = Math.min(close, b);
    if (hi > lo) total += hi - lo;
  }
  return Math.floor(total / 1000);
}
/** The IST calendar date of an instant as [year, monthIndex, day] (for Date.UTC). */
function ymd(at: Date): [number, number, number] { const p = istDate(at).date.split("-").map(Number); return [p[0] ?? 1970, (p[1] ?? 1) - 1, p[2] ?? 1]; }

export interface SignalChannelFacts { channelId: string; label: string; lastMessageAt: string | null; activeSince: string | null }
export interface ChannelSilenceVerdict { channelId: string; label: string; basis: "LAST_MESSAGE" | "ACTIVE_SINCE"; since: string; silentTradingSeconds: number; thresholdSeconds: number; silent: boolean }

/** One verdict per channel with a usable starting point (a channel with neither a message nor an ACTIVE time is skipped: nothing to measure from). */
export function assessChannelSilence(facts: readonly SignalChannelFacts[], now: Date, cal: ExchangeCalendar, thresholdTradingHours: number): ChannelSilenceVerdict[] {
  const thresholdSeconds = Math.round(thresholdTradingHours * 3600), out: ChannelSilenceVerdict[] = [];
  for (const f of facts) {
    const last = f.lastMessageAt ? Date.parse(f.lastMessageAt) : NaN, active = f.activeSince ? Date.parse(f.activeSince) : NaN;
    if (Number.isNaN(last) && Number.isNaN(active)) continue;
    const useLast = !Number.isNaN(last) && (Number.isNaN(active) || last >= active), since = useLast ? last : active;
    const silentTradingSeconds = tradingSecondsBetween(new Date(since), now, cal);
    out.push({ channelId: f.channelId, label: safeLabel(f.label), basis: useLast ? "LAST_MESSAGE" : "ACTIVE_SINCE", since: new Date(since).toISOString(), silentTradingSeconds, thresholdSeconds, silent: silentTradingSeconds >= thresholdSeconds });
  }
  return out;
}
/** A channel's title is administrator-entered metadata: only plain letters, digits and a few separators reach an alert. */
export const safeLabel = (s: string): string => (s.replace(/[^A-Za-z0-9 _.@-]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "unnamed channel");
