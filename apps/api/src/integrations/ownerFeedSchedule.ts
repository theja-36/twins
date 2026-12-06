/**
 * The owner feed, on schedule (owner decision, 3 Dec 2026: "TWINS should use the Kite connection every market day by itself"). OFF by default.
 *
 * Zerodha's Kite Connect access token expires at 06:00 IST every day ("regulatory requirement", kite.trade/docs/connect/v3/user/) and an individual app gets no
 * refresh token, so the owner signs in once each morning on Zerodha's own page. This module does everything else:
 *  - on an exchange trading day (weekends and TWINS_KITE_HOLIDAYS excluded; ../../../packages/shared/src/ops/calendar.ts), from 08:45 IST, when the feed owner has no
 *    usable Kite connection, it sends ONE reminder a day through the alert relay (Telegram) with the sign-in address;
 *  - from 09:10 to 15:35 IST it runs the SAME refreshes as the Hub's two buttons (./ownerFeedRun.ts: same gate, audit, atomic writes, connection history), as the
 *    feed owner, on the owner's single enabled and authenticated Kite connection: price bars every TWINS_OWNER_FEED_SCHEDULE_MINUTES (default 5) and option data
 *    every TWINS_OWNER_FEED_OPTION_MINUTES (default 5);
 *  - right after the owner signs in, the connection holds a token "not yet proven" (PENDING): the schedule runs the connection's own read-only test (at most every
 *    10 minutes), exactly as the Hub's Test button, so no second tap is needed;
 *  - a failed refresh backs off (doubling, at most 60 minutes); an expired credential stops the refreshes until a sign-in verified AFTER that moment.
 * It never logs in, never stores a password or TOTP, never places an order (Kite stays read-only), and never chooses between two connections (two enabled ones = refused).
 */
import type { IntegrationInstanceRow } from "@twins/database";
import { isExchangeTradingDay, istDate, type ExchangeCalendar } from "@twins/shared";
import { errorCodeOf, FailureStreak, type ScheduleAlertSink } from "./scheduleFailures.js";
import { expiryNoticeText, kiteSignInLink, loadExpiryNoticeMinute, nextIstDayIsTradingDay, nextKiteCutoff, signInReminderText } from "./kiteSession.js";

export const OWNER_FEED_SCHEDULE_VERSION = "owner-feed-schedule-v1";
export const REMINDER_FROM_MIN = 8 * 60 + 45, WINDOW_OPEN_MIN = 9 * 60 + 10, WINDOW_CLOSE_MIN = 15 * 60 + 35;
const IST_OFFSET_MS = 330 * 60_000;
const MAX_BACKOFF_MIN = 60;

export interface OwnerFeedScheduleConfig { enabled: boolean; priceMinutes: number; optionMinutes: number; tickMs: number; /** T4 (kite-session-v1): the evening "session ends at 06:00 IST" notice, minutes after IST midnight (TWINS_KITE_EXPIRY_NOTICE_IST); null or absent: off. */ expiryNoticeMinute?: number | null }
export function loadOwnerFeedScheduleConfig(env: Record<string, string | undefined> = process.env): OwnerFeedScheduleConfig {
  const flag = env["TWINS_OWNER_FEED_SCHEDULE"];
  if (flag !== undefined && flag !== "" && flag !== "on" && flag !== "off") throw new Error("TWINS_OWNER_FEED_SCHEDULE must be on or off");
  const minutes = (name: string, dflt: number): number => {
    const raw = env[name]; if (raw === undefined || raw === "") return dflt;
    const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error(`${name} must be a whole number of minutes, 1-60`);
    return n;
  };
  return { enabled: flag === "on", priceMinutes: minutes("TWINS_OWNER_FEED_SCHEDULE_MINUTES", 5), optionMinutes: minutes("TWINS_OWNER_FEED_OPTION_MINUTES", 5), tickMs: 60_000, expiryNoticeMinute: loadExpiryNoticeMinute(env) };
}

export const istMinuteOfDay = (at: Date): number => { const t = new Date(at.getTime() + IST_OFFSET_MS); return t.getUTCHours() * 60 + t.getUTCMinutes(); };

export type ConnectionPick = { ok: true; instanceId: string; lastVerifiedAt: string | null } | { ok: false; reason: "NO_KITE_CONNECTION" | "SIGN_IN_REQUIRED" | "MORE_THAN_ONE_CONNECTION" | "TOKEN_NOT_YET_PROVEN"; instanceId?: string };
/** The feed owner's ONE usable Kite connection: connected, ENABLED, AUTHENTICATED and not past its credential expiry. */
export function pickKiteConnection(instances: readonly IntegrationInstanceRow[], now: Date): ConnectionPick {
  const kite = instances.filter((i) => i.providerId === "kite" && i.disconnectedAt === null && i.adminState === "ENABLED");
  if (kite.length === 0) return { ok: false, reason: "NO_KITE_CONNECTION" };
  if (kite.length > 1) return { ok: false, reason: "MORE_THAN_ONE_CONNECTION" };
  const k = kite[0]!;
  const expired = k.credentialExpiresAt !== null && Date.parse(k.credentialExpiresAt) <= now.getTime();
  if (expired || (k.authState !== "AUTHENTICATED" && k.authState !== "PENDING")) return { ok: false, reason: "SIGN_IN_REQUIRED" };
  if (k.authState === "PENDING") return { ok: false, reason: "TOKEN_NOT_YET_PROVEN", instanceId: k.id };
  return { ok: true, instanceId: k.id, lastVerifiedAt: k.lastVerifiedAt };
}

export interface OwnerFeedScheduleDeps {
  owner: string;
  calendar: ExchangeCalendar;
  publicOrigin: string | null;
  listInstances(owner: string): Promise<IntegrationInstanceRow[]>;
  refreshPrices(owner: string, instanceId: string): Promise<unknown>;
  refreshOptions(owner: string, instanceId: string): Promise<unknown>;
  /** The connection's own read-only test (the Hub's Test button): proves a freshly issued token. True when it passed. */
  verify(owner: string, instanceId: string): Promise<boolean>;
  remind(summary: string, reason: string): void;
  /** T4 (kite-session-v1): the evening notice that the session ends at 06:00 IST. Absent: sent through `remind` with reason SESSION_ENDS_0600_IST. */
  notice?(summary: string, reason: string): void;
  /**
   * T4 (gap I-4): DURABLE once-a-day notices. `noticeSent` says whether the notice `key` (e.g. "reminder:2026-12-07") was already recorded on the connection; `recordNotice` records it
   * (an integration event on the owner's Kite connection, so a restart never sends it twice). Absent, or when there is no connection to record on: the in-memory day marker only.
   */
  noticeSent?(owner: string, instanceId: string, key: string): Promise<boolean>;
  recordNotice?(owner: string, instanceId: string, key: string): Promise<void>;
  /** Final-audit completion (B-18, AI-12): told ONCE per failure streak: OWNER_FEED_FAILING_TICKS ticks in a row could not list the owner's connections, or a refresh kind failed REFRESH_FAILING times in a row. */
  alert?: ScheduleAlertSink;
  now?: () => Date;
  log?: (event: string, fields: Record<string, unknown>) => void;
}
export const OWNER_FEED_FAILING_TICKS = 5, REFRESH_FAILING = 3;
interface KindState { nextAt: number; failures: number }
export interface OwnerFeedScheduleState { /** T4: the IST day the evening expiry notice was sent for */ noticeDay?: string | null; reminderDay: string | null; signInBlockedAt: number | null; verifyAt: number; prices: KindState; options: KindState }
export const newScheduleState = (): OwnerFeedScheduleState => ({ noticeDay: null, reminderDay: null, signInBlockedAt: null, verifyAt: 0, prices: { nextAt: 0, failures: 0 }, options: { nextAt: 0, failures: 0 } });
const VERIFY_EVERY_MS = 10 * 60_000;

const reasonsOf = (e: unknown): string[] => { const d = (e as { details?: unknown; reasons?: unknown }); const r = Array.isArray(d?.details) ? d.details : Array.isArray(d?.reasons) ? d.reasons : []; return r.map(String); };
const isSignInError = (e: unknown): boolean => reasonsOf(e).some((r) => /^credential_(expired|revoked)$/i.test(r));

/** The morning reminder, with the one-click sign-in link (kite-session-v1) when an https public origin is configured. */
export function reminderText(origin: string | null): string { return signInReminderText(kiteSignInLink(origin)); }

/** Once a day, durably when the connection can carry the record (I-4): true when this call is the one that should send. */
async function claimNotice(d: OwnerFeedScheduleDeps, instanceId: string | undefined, key: string): Promise<boolean> {
  if (!instanceId || !d.noticeSent || !d.recordNotice) return true;
  try { if (await d.noticeSent(d.owner, instanceId, key)) return false; } catch { return true; } // an unreadable record must not silence the owner's reminder
  try { await d.recordNotice(d.owner, instanceId, key); } catch { /* sent anyway; the in-memory marker still holds for this process */ }
  return true;
}

/** T4: the evening notice, outside market hours. Returns a result code when it handled the tick, else null. */
async function eveningNotice(d: OwnerFeedScheduleDeps, cfg: OwnerFeedScheduleConfig, st: OwnerFeedScheduleState, now: Date): Promise<string | null> {
  const minute = istMinuteOfDay(now), day = istDate(now).date, log = d.log ?? (() => undefined);
  if (cfg.expiryNoticeMinute === null || cfg.expiryNoticeMinute === undefined || minute < cfg.expiryNoticeMinute) return null;
  if (st.noticeDay === day) return "NOTICE_ALREADY_SENT";
  if (!nextIstDayIsTradingDay(now, d.calendar)) { st.noticeDay = day; return "NO_TRADING_TOMORROW"; }
  let pick: ConnectionPick;
  try { pick = pickKiteConnection(await d.listInstances(d.owner), now); } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e) }); return "LIST_FAILED"; }
  st.noticeDay = day;
  if (!pick.ok) return "NO_SESSION_TO_END"; // nothing valid to end: the morning reminder covers it
  const cutoff = nextKiteCutoff(now);
  if (!(await claimNotice(d, pick.instanceId, `expiry-notice:${day}`))) return "NOTICE_ALREADY_SENT";
  (d.notice ?? d.remind)(expiryNoticeText(cutoff, kiteSignInLink(d.publicOrigin)), "SESSION_ENDS_0600_IST");
  log("owner_feed.schedule.expiry_notice_sent", { endsAt: cutoff.toISOString() });
  return "EXPIRY_NOTICE_SENT";
}

/** One tick: reminder and/or due refreshes. Pure apart from its dependencies; the state is kept by the caller between ticks. */
export async function runOwnerFeedTick(d: OwnerFeedScheduleDeps, cfg: OwnerFeedScheduleConfig, st: OwnerFeedScheduleState): Promise<string> {
  const now = (d.now ?? (() => new Date()))(), day = istDate(now).date, minute = istMinuteOfDay(now), log = d.log ?? (() => undefined);
  if (minute > WINDOW_CLOSE_MIN) { const n = await eveningNotice(d, cfg, st, now); if (n) return n; } // T4: "your session ends at 06:00 IST", any evening before a trading day
  if (!isExchangeTradingDay(now, d.calendar)) return "NOT_A_TRADING_DAY";
  if (minute < REMINDER_FROM_MIN || minute > WINDOW_CLOSE_MIN) return "OUTSIDE_HOURS";
  let pick: ConnectionPick;
  let soleKiteId: string | undefined;
  try { const all = await d.listInstances(d.owner); pick = pickKiteConnection(all, now); const ks = all.filter((i) => i.providerId === "kite" && i.disconnectedAt === null); soleKiteId = ks.length === 1 ? ks[0]?.id : undefined; } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e) }); return "LIST_FAILED"; }
  const t = now.getTime();
  if (!pick.ok && pick.reason === "TOKEN_NOT_YET_PROVEN" && pick.instanceId && t >= st.verifyAt) { // a fresh sign-in: prove it once, like the Test button
    st.verifyAt = t + VERIFY_EVERY_MS;
    let passed = false; try { passed = await d.verify(d.owner, pick.instanceId); } catch { passed = false; }
    log("owner_feed.schedule.token_verified", { passed });
    if (passed) { try { pick = pickKiteConnection(await d.listInstances(d.owner), now); } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e) }); return "LIST_FAILED"; } }
  }
  if (st.signInBlockedAt !== null && istDate(new Date(st.signInBlockedAt)).date !== day) st.signInBlockedAt = null; // a new day starts clean
  if (pick.ok && st.signInBlockedAt !== null && pick.lastVerifiedAt !== null && Date.parse(pick.lastVerifiedAt) > st.signInBlockedAt) st.signInBlockedAt = null; // signed in again since the block
  if (!pick.ok || st.signInBlockedAt !== null) {
    const reason = pick.ok ? "SIGN_IN_REQUIRED" : pick.reason;
    if (reason !== "TOKEN_NOT_YET_PROVEN" && st.reminderDay !== day) {
      st.reminderDay = day;
      if (await claimNotice(d, pick.ok ? pick.instanceId : pick.instanceId ?? soleKiteId, `reminder:${day}`)) { d.remind(reminderText(d.publicOrigin), reason); log("owner_feed.schedule.reminder_sent", { reason }); }
    }
    return reason;
  }
  if (minute < WINDOW_OPEN_MIN) return "BEFORE_OPEN";
  const instanceId = pick.instanceId;
  const run = async (kind: "prices" | "options", every: number, fn: (o: string, id: string) => Promise<unknown>): Promise<void> => {
    const k = st[kind]; if (t < k.nextAt) return;
    try {
      await fn(d.owner, instanceId);
      k.failures = 0; k.nextAt = t + every * 60_000;
      log("owner_feed.schedule.refreshed", { kind });
    } catch (e) {
      if (isSignInError(e)) { st.signInBlockedAt = t; log("owner_feed.schedule.sign_in_required", { kind }); return; }
      k.failures += 1; k.nextAt = t + Math.min(MAX_BACKOFF_MIN, every * 2 ** k.failures) * 60_000;
      const reason = reasonsOf(e)[0] ?? errorCodeOf(e);
      log("owner_feed.schedule.refresh_failed", { kind, failures: k.failures, reason });
      if (k.failures === REFRESH_FAILING && d.alert) { // once per streak (the counter resets on the next success)
        try { void Promise.resolve(d.alert({ event: "owner_feed.refresh_failing", code: "OWNER_FEED_REFRESH_FAILING", summary: `The TWINS ${kind === "prices" ? "price" : "option-data"} refresh from the owner's Kite connection has failed ${REFRESH_FAILING} times in a row.`, details: { kind, last_error: reason } })).catch(() => undefined); } catch { /* never breaks the schedule */ }
      }
    }
  };
  await run("prices", cfg.priceMinutes, d.refreshPrices);
  if (st.signInBlockedAt === null) await run("options", cfg.optionMinutes, d.refreshOptions);
  if (st.signInBlockedAt !== null && st.reminderDay !== day) {
    st.reminderDay = day;
    if (await claimNotice(d, instanceId, `reminder:${day}`)) { d.remind(reminderText(d.publicOrigin), "SIGN_IN_REQUIRED"); log("owner_feed.schedule.reminder_sent", { reason: "SIGN_IN_REQUIRED" }); }
  }
  return "RAN";
}

/** Starts the loop when the switch is on; returns a stop function. Ticks never overlap. Off: nothing is scheduled at all. */
export function startOwnerFeedSchedule(cfg: OwnerFeedScheduleConfig, d: OwnerFeedScheduleDeps): () => void {
  if (!cfg.enabled) { d.log?.("owner_feed.schedule.disabled", { version: OWNER_FEED_SCHEDULE_VERSION }); return () => undefined; }
  const st = newScheduleState();
  let busy = false;
  const streak = new FailureStreak({ threshold: OWNER_FEED_FAILING_TICKS, event: "owner_feed.schedule_failing", code: "OWNER_FEED_SCHEDULE_FAILING", summary: "The TWINS owner market-feed schedule cannot read the feed owner's connections: no market data is being refreshed and no Kite sign-in reminder can be sent.", ...(d.alert ? { alert: d.alert } : {}), ...(d.log ? { log: d.log as (event: string, fields: Record<string, string | number | boolean | null>) => void } : {}) });
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    runOwnerFeedTick(d, cfg, st)
      .then((r) => { if (r === "LIST_FAILED") streak.fail("LIST_FAILED"); else if (r !== "NOT_A_TRADING_DAY" && r !== "OUTSIDE_HOURS") streak.ok(); })
      .catch((e: unknown) => { const code = errorCodeOf(e); d.log?.("owner_feed.schedule.tick_failed", { code }); streak.fail(code); })
      .finally(() => { busy = false; });
  }, cfg.tickMs);
  timer.unref?.();
  d.log?.("owner_feed.schedule.enabled", { version: OWNER_FEED_SCHEDULE_VERSION, priceMinutes: cfg.priceMinutes, optionMinutes: cfg.optionMinutes });
  return () => clearInterval(timer);
}
