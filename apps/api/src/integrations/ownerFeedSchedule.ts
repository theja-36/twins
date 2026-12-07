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
 *
 * THE SOURCE CHOICE (owner decision, 7 Dec 2026; migration 0116; ./marketDataSource.ts). With `sourceChoice` wired, each tick that would act asks which source the feed owner chose. KITE (the default,
 * and the answer when nothing was ever chosen): everything above runs EXACTLY as before. UPSTOX (the Analytics Token, valid one year): the same window and the same refreshes (same gate, audit,
 * atomic writes) run through the owner's single enabled Upstox Analytics Token connection; NO Kite reminder and NO evening Kite notice is sent; instead the owner is alerted (once a day, durably)
 * when the Upstox connection is missing, switched off, expired or refused, warned 30 and 7 days before the token's recorded expiry, and told once per streak when refreshes keep failing.
 *
 * DHAN (owner request, 7 Dec 2026: "connect ANY ONE of three"). The same window and the same refreshes run through the owner's single enabled Dhan Data API connection; NO Kite reminder and NO
 * evening Kite notice is sent. A Dhan access token lasts 24 hours and Dhan documents a call that renews a still-valid one, so with `renewCredential` wired the schedule ALSO looks at the choice
 * outside the hours above (every few minutes, at any hour of any day) and, when DHAN is chosen, renews the token once less than half its life is left: at most one try per tick, backed off
 * after a failure (10, 20, 40, then 60 minutes). The owner is alerted once per streak when the renewal keeps failing, and once a day (from 08:45 IST) when the token has expired, is refused,
 * is missing, or the Data API plan is refused: only a newly pasted token fixes those. It never signs in to Dhan and holds no password, PIN or TOTP. With KITE or UPSTOX chosen that extra look
 * reads the choice and does nothing else.
 */
import type { IntegrationInstanceRow } from "@twins/database";
import { isExchangeTradingDay, istDate, type ExchangeCalendar } from "@twins/shared";
import { errorCodeOf, FailureStreak, type ScheduleAlertSink } from "./scheduleFailures.js";
import { expiryNoticeText, kiteSignInLink, loadExpiryNoticeMinute, nextIstDayIsTradingDay, nextKiteCutoff, signInReminderText } from "./kiteSession.js";
import { dhanProblemText, dhanRenewFailingText, dhanRenewalDue, expiryWarningDue, pickDhanConnection, pickUpstoxConnection, upstoxExpiryText, upstoxProblemText, type DhanPick, type MarketDataSource, type UpstoxPick } from "./marketDataSource.js";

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
  /** 0116: the feed owner's chosen market-data source. Absent: KITE, exactly as before 0116. */
  sourceChoice?(owner: string): Promise<MarketDataSource>;
  /** DHAN (0116): renews the owner's Dhan access token through Dhan's own renewal call and stores the proven new token (service.renewCredential). Says what happened; never a credential. Absent: nothing is renewed and the choice is not read outside the acting hours. */
  renewCredential?(owner: string, instanceId: string): Promise<{ ok: boolean; errorCode: string | null; expiresAt: string | null }>;
  now?: () => Date;
  log?: (event: string, fields: Record<string, unknown>) => void;
}
export const OWNER_FEED_FAILING_TICKS = 5, REFRESH_FAILING = 3;
interface KindState { nextAt: number; failures: number }
/** 0116: the Upstox path keeps its OWN state, so switching sources never carries a block, a backoff or a reminder marker from one to the other. */
export interface UpstoxScheduleState { problemDay: string | null; blockedAt: number | null; verifyAt: number; warned: string[]; prices: KindState; options: KindState }
/** DHAN: its own state too. `blocked` = the day's refreshes are stopped because Dhan refused the token (only a new token helps) or the data request (the Data API plan). */
export interface DhanScheduleState { problemDay: string | null; blocked: { at: number; reason: "TOKEN_REFUSED" | "DATA_PLAN" } | null; verifyAt: number; renewAt: number; renewFailures: number; prices: KindState; options: KindState }
export interface OwnerFeedScheduleState { /** T4: the IST day the evening expiry notice was sent for */ noticeDay?: string | null; reminderDay: string | null; signInBlockedAt: number | null; verifyAt: number; prices: KindState; options: KindState; upstox?: UpstoxScheduleState; dhan?: DhanScheduleState; /** DHAN: when the choice may next be read outside the acting hours */ offHoursChoiceAt?: number }
const newUpstoxState = (): UpstoxScheduleState => ({ problemDay: null, blockedAt: null, verifyAt: 0, warned: [], prices: { nextAt: 0, failures: 0 }, options: { nextAt: 0, failures: 0 } });
const newDhanState = (): DhanScheduleState => ({ problemDay: null, blocked: null, verifyAt: 0, renewAt: 0, renewFailures: 0, prices: { nextAt: 0, failures: 0 }, options: { nextAt: 0, failures: 0 } });
export const newScheduleState = (): OwnerFeedScheduleState => ({ noticeDay: null, reminderDay: null, signInBlockedAt: null, verifyAt: 0, prices: { nextAt: 0, failures: 0 }, options: { nextAt: 0, failures: 0 }, upstox: newUpstoxState(), dhan: newDhanState(), offHoursChoiceAt: 0 });
/** DHAN: outside the acting hours the choice is read at most this often; a renewal is retried no sooner than this, doubling after each failure; the owner is told at this many failures in a row. */
export const OFF_HOURS_CHOICE_EVERY_MS = 5 * 60_000, DHAN_RENEW_RETRY_MIN = 10, DHAN_RENEW_FAILING = 3;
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
  if (d.sourceChoice) { // 0116: ask which source feeds TWINS, only when this tick would act (the evening notice, or the trading-day window)
    const evening = minute > WINDOW_CLOSE_MIN && cfg.expiryNoticeMinute !== null && cfg.expiryNoticeMinute !== undefined && minute >= cfg.expiryNoticeMinute;
    if (evening || (isExchangeTradingDay(now, d.calendar) && minute >= REMINDER_FROM_MIN && minute <= WINDOW_CLOSE_MIN)) {
      let choice: MarketDataSource;
      try { choice = await d.sourceChoice(d.owner); } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e), what: "source_choice" }); return "LIST_FAILED"; }
      if (choice === "UPSTOX") return runUpstoxTick(d, cfg, st, now);
      if (choice === "DHAN") return runDhanTick(d, cfg, st, now);
    } else if (d.renewCredential && now.getTime() >= (st.offHoursChoiceAt ?? 0)) { // DHAN only: its 24-hour token is renewed around the clock, so the choice is also looked at outside the hours above
      st.offHoursChoiceAt = now.getTime() + OFF_HOURS_CHOICE_EVERY_MS;
      let choice: MarketDataSource | null = null;
      try { choice = await d.sourceChoice(d.owner); } catch { choice = null; } // unreadable outside the acting hours: nothing to renew now; an acting tick reports an unreadable choice
      if (choice === "DHAN") return runDhanTick(d, cfg, st, now);
    }
  }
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

/** A refresh that returned without throwing but read nothing because the provider failed (every instrument a provider error, or an option read that failed): a failure for the Upstox path. */
function refreshFailure(r: unknown): string | null {
  const o = r as { status?: unknown; instruments?: unknown; errorCode?: unknown } | null;
  if (o?.status === "PROVIDER_ERROR") return typeof o.errorCode === "string" ? o.errorCode : "PROVIDER_ERROR";
  if (o?.status === "NOTHING_USABLE" && Array.isArray(o.instruments) && o.instruments.length > 0 && o.instruments.every((i) => (i as { status?: unknown } | null)?.status === "PROVIDER_ERROR")) return "PROVIDER_ERROR";
  return null;
}
const UPSTOX_TOKEN_CODES = new Set(["CREDENTIAL_EXPIRED", "AUTH_FAILED", "PERMISSION_DENIED"]);

/** 0116: one tick with UPSTOX chosen. The same window and refreshes as the Kite path, through the Upstox Analytics Token connection; no Kite reminder or notice is ever sent from here. */
async function runUpstoxTick(d: OwnerFeedScheduleDeps, cfg: OwnerFeedScheduleConfig, st: OwnerFeedScheduleState, now: Date): Promise<string> {
  const day = istDate(now).date, minute = istMinuteOfDay(now), log = d.log ?? (() => undefined), u = (st.upstox ??= newUpstoxState()), t = now.getTime();
  if (!isExchangeTradingDay(now, d.calendar)) return "NOT_A_TRADING_DAY";
  if (minute < REMINDER_FROM_MIN || minute > WINDOW_CLOSE_MIN) return "OUTSIDE_HOURS";
  const tell = (event: string, code: string, summary: string, details: Record<string, string | number>): void => {
    if (!d.alert) { log("owner_feed.schedule.upstox_alert_unsent", { code }); return; }
    try { void Promise.resolve(d.alert({ event, code, summary, details })).catch(() => undefined); } catch { /* never breaks the schedule */ }
  };
  let pick: UpstoxPick;
  try { pick = pickUpstoxConnection(await d.listInstances(d.owner), now); } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e) }); return "LIST_FAILED"; }
  if (!pick.ok && pick.reason === "TOKEN_NOT_YET_PROVEN" && pick.instanceId && t >= u.verifyAt) { // a freshly pasted token: prove it once, like the Test button
    u.verifyAt = t + VERIFY_EVERY_MS;
    let passed = false; try { passed = await d.verify(d.owner, pick.instanceId); } catch { passed = false; }
    log("owner_feed.schedule.token_verified", { passed, source: "UPSTOX" });
    if (passed) { try { pick = pickUpstoxConnection(await d.listInstances(d.owner), now); } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e) }); return "LIST_FAILED"; } }
  }
  if (u.blockedAt !== null && istDate(new Date(u.blockedAt)).date !== day) u.blockedAt = null; // a new day starts clean
  if (pick.ok && u.blockedAt !== null && pick.lastVerifiedAt !== null && Date.parse(pick.lastVerifiedAt) > u.blockedAt) u.blockedAt = null; // a new token was proven since the block
  if (pick.ok) { // the 30-day and 7-day warnings, once each per token expiry (durably recorded on the connection)
    const due = expiryWarningDue(pick.expiresAt, now), key = due && pick.expiresAt ? `upstox-expiry-${due}:${pick.expiresAt.slice(0, 10)}` : null;
    if (key && !u.warned.includes(key)) {
      u.warned.push(key);
      if (await claimNotice(d, pick.instanceId, key)) { tell("owner_feed.upstox_token_expiring", "UPSTOX_TOKEN_EXPIRES_SOON", upstoxExpiryText(pick.expiresAt as string), { days: due as number, expiresAt: pick.expiresAt as string }); log("owner_feed.schedule.upstox_expiry_warned", { days: due }); }
    }
  }
  if (!pick.ok || u.blockedAt !== null) {
    const reason = pick.ok ? "TOKEN_REFUSED" : pick.reason;
    if (reason !== "TOKEN_NOT_YET_PROVEN" && u.problemDay !== day) {
      u.problemDay = day;
      if (await claimNotice(d, pick.instanceId, `upstox-problem:${day}`)) { tell("owner_feed.upstox_token_problem", "UPSTOX_TOKEN_PROBLEM", upstoxProblemText(reason), { reason }); log("owner_feed.schedule.upstox_problem_sent", { reason }); }
    }
    return reason;
  }
  if (minute < WINDOW_OPEN_MIN) return "BEFORE_OPEN";
  const instanceId = pick.instanceId;
  const run = async (kind: "prices" | "options", every: number, fn: (o: string, id: string) => Promise<unknown>): Promise<void> => {
    const k = u[kind]; if (t < k.nextAt) return;
    let failure: string | null;
    try { failure = refreshFailure(await fn(d.owner, instanceId)); }
    catch (e) { if (isSignInError(e)) { u.blockedAt = t; log("owner_feed.schedule.upstox_token_refused", { kind }); return; } failure = reasonsOf(e)[0] ?? errorCodeOf(e); }
    if (failure === null) { k.failures = 0; k.nextAt = t + every * 60_000; log("owner_feed.schedule.refreshed", { kind, source: "UPSTOX" }); return; }
    if (UPSTOX_TOKEN_CODES.has(failure)) { u.blockedAt = t; log("owner_feed.schedule.upstox_token_refused", { kind }); return; }
    k.failures += 1; k.nextAt = t + Math.min(MAX_BACKOFF_MIN, every * 2 ** k.failures) * 60_000;
    log("owner_feed.schedule.refresh_failed", { kind, failures: k.failures, reason: failure, source: "UPSTOX" });
    if (k.failures === REFRESH_FAILING) tell("owner_feed.refresh_failing", "OWNER_FEED_REFRESH_FAILING", `The TWINS ${kind === "prices" ? "price" : "option-data"} refresh from the owner's Upstox connection has failed ${REFRESH_FAILING} times in a row.`, { kind, last_error: failure, source: "UPSTOX" });
  };
  await run("prices", cfg.priceMinutes, d.refreshPrices);
  if (u.blockedAt === null) await run("options", cfg.optionMinutes, d.refreshOptions);
  if (u.blockedAt !== null && u.problemDay !== day) {
    u.problemDay = day;
    if (await claimNotice(d, instanceId, `upstox-problem:${day}`)) { tell("owner_feed.upstox_token_problem", "UPSTOX_TOKEN_PROBLEM", upstoxProblemText("TOKEN_REFUSED"), { reason: "TOKEN_REFUSED" }); log("owner_feed.schedule.upstox_problem_sent", { reason: "TOKEN_REFUSED" }); }
  }
  return "RAN";
}

const DHAN_TOKEN_CODES = new Set(["CREDENTIAL_EXPIRED", "AUTH_FAILED"]);

/**
 * 0116: one tick with DHAN chosen. First the token (at any hour of any day): prove a freshly pasted one, renew one that is past half its life, say once a day (from 08:45 IST) when only a
 * newly pasted token can help. Then, inside the trading-day window, the same refreshes as the Kite path through the Dhan connection. No Kite reminder or notice is ever sent from here.
 */
async function runDhanTick(d: OwnerFeedScheduleDeps, cfg: OwnerFeedScheduleConfig, st: OwnerFeedScheduleState, now: Date): Promise<string> {
  const day = istDate(now).date, minute = istMinuteOfDay(now), log = d.log ?? (() => undefined), x = (st.dhan ??= newDhanState()), t = now.getTime();
  const tell = (event: string, code: string, summary: string, details: Record<string, string | number>): void => {
    if (!d.alert) { log("owner_feed.schedule.dhan_alert_unsent", { code }); return; }
    try { void Promise.resolve(d.alert({ event, code, summary, details })).catch(() => undefined); } catch { /* never breaks the schedule */ }
  };
  const list = async (): Promise<DhanPick | null> => { try { return pickDhanConnection(await d.listInstances(d.owner), now); } catch (e) { log("owner_feed.schedule.list_failed", { code: errorCodeOf(e) }); return null; } };
  let pick = await list(); if (pick === null) return "LIST_FAILED";
  if (!pick.ok && pick.reason === "TOKEN_NOT_YET_PROVEN" && pick.instanceId && t >= x.verifyAt) { // a freshly pasted token: prove it once, like the Test button
    x.verifyAt = t + VERIFY_EVERY_MS;
    let passed = false; try { passed = await d.verify(d.owner, pick.instanceId); } catch { passed = false; }
    log("owner_feed.schedule.token_verified", { passed, source: "DHAN" });
    if (passed) { pick = await list(); if (pick === null) return "LIST_FAILED"; }
  }
  if (x.blocked !== null && istDate(new Date(x.blocked.at)).date !== day) x.blocked = null; // a new day starts clean
  if (pick.ok && x.blocked !== null && pick.lastVerifiedAt !== null && Date.parse(pick.lastVerifiedAt) > x.blocked.at) x.blocked = null; // a new token was proven since the block
  // THE RENEWAL: at most one try per tick, only while the token is still valid and not refused, backed off after a failure
  if (pick.ok && x.blocked?.reason !== "TOKEN_REFUSED" && d.renewCredential && dhanRenewalDue(pick.expiresAt, now) && t >= x.renewAt) {
    const expiresAt = pick.expiresAt;
    let r: { ok: boolean; errorCode: string | null; expiresAt: string | null };
    try { r = await d.renewCredential(d.owner, pick.instanceId); } catch (e) { r = { ok: false, errorCode: reasonsOf(e)[0] ?? errorCodeOf(e), expiresAt: null }; }
    if (r.ok) {
      x.renewFailures = 0; x.renewAt = t + DHAN_RENEW_RETRY_MIN * 60_000;
      log("owner_feed.schedule.dhan_token_renewed", { expiresAt: r.expiresAt });
      pick = await list(); if (pick === null) return "LIST_FAILED";
    } else {
      const code = (r.errorCode ?? "UNKNOWN").toUpperCase();
      x.renewFailures += 1; x.renewAt = t + Math.min(MAX_BACKOFF_MIN, DHAN_RENEW_RETRY_MIN * 2 ** (x.renewFailures - 1)) * 60_000;
      log("owner_feed.schedule.dhan_renew_failed", { failures: x.renewFailures, reason: code });
      if (DHAN_TOKEN_CODES.has(code)) x.blocked = { at: t, reason: "TOKEN_REFUSED" }; // Dhan no longer accepts the token itself: only a newly pasted one helps
      else if (x.renewFailures === DHAN_RENEW_FAILING) tell("owner_feed.dhan_renew_failing", "DHAN_TOKEN_RENEW_FAILING", dhanRenewFailingText(expiresAt, DHAN_RENEW_FAILING), { failures: x.renewFailures, last_error: code }); // once per streak
    }
  }
  if (!pick.ok || x.blocked !== null) {
    const reason = pick.ok ? (x.blocked?.reason ?? "TOKEN_REFUSED") : pick.reason;
    if (reason !== "TOKEN_NOT_YET_PROVEN" && x.problemDay !== day && minute >= REMINDER_FROM_MIN) { // once a day, never in the small hours
      x.problemDay = day;
      if (await claimNotice(d, pick.instanceId, `dhan-problem:${day}`)) { tell("owner_feed.dhan_token_problem", "DHAN_TOKEN_PROBLEM", dhanProblemText(reason), { reason }); log("owner_feed.schedule.dhan_problem_sent", { reason }); }
    }
    return reason;
  }
  if (!isExchangeTradingDay(now, d.calendar)) return "NOT_A_TRADING_DAY";
  if (minute < REMINDER_FROM_MIN || minute > WINDOW_CLOSE_MIN) return "OUTSIDE_HOURS";
  if (minute < WINDOW_OPEN_MIN) return "BEFORE_OPEN";
  const instanceId = pick.instanceId;
  const block = (kind: "prices" | "options", code: string): void => { x.blocked = { at: t, reason: code === "PERMISSION_DENIED" ? "DATA_PLAN" : "TOKEN_REFUSED" }; log("owner_feed.schedule.dhan_refused", { kind, reason: x.blocked.reason }); };
  const run = async (kind: "prices" | "options", every: number, fn: (o: string, id: string) => Promise<unknown>): Promise<void> => {
    const k = x[kind]; if (t < k.nextAt) return;
    let failure: string | null;
    try { failure = refreshFailure(await fn(d.owner, instanceId)); }
    catch (e) { if (isSignInError(e)) { block(kind, "CREDENTIAL_EXPIRED"); return; } failure = reasonsOf(e)[0] ?? errorCodeOf(e); }
    if (failure === null) { k.failures = 0; k.nextAt = t + every * 60_000; log("owner_feed.schedule.refreshed", { kind, source: "DHAN" }); return; }
    if (DHAN_TOKEN_CODES.has(failure) || failure === "PERMISSION_DENIED") { block(kind, failure); return; }
    k.failures += 1; k.nextAt = t + Math.min(MAX_BACKOFF_MIN, every * 2 ** k.failures) * 60_000;
    log("owner_feed.schedule.refresh_failed", { kind, failures: k.failures, reason: failure, source: "DHAN" });
    if (k.failures === REFRESH_FAILING) tell("owner_feed.refresh_failing", "OWNER_FEED_REFRESH_FAILING", `The TWINS ${kind === "prices" ? "price" : "option-data"} refresh from the owner's Dhan connection has failed ${REFRESH_FAILING} times in a row.`, { kind, last_error: failure, source: "DHAN" });
  };
  const blockedNow = (): DhanScheduleState["blocked"] => x.blocked; // a refresh above may have set it
  await run("prices", cfg.priceMinutes, d.refreshPrices);
  if (blockedNow() === null) await run("options", cfg.optionMinutes, d.refreshOptions);
  const stopped = blockedNow();
  if (stopped !== null && x.problemDay !== day) {
    const reason = stopped.reason;
    x.problemDay = day;
    if (await claimNotice(d, instanceId, `dhan-problem:${day}`)) { tell("owner_feed.dhan_token_problem", "DHAN_TOKEN_PROBLEM", dhanProblemText(reason), { reason }); log("owner_feed.schedule.dhan_problem_sent", { reason }); }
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
