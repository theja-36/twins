import { isExchangeTradingDay, istDate, type ExchangeCalendar } from "@twins/shared";
import type { IntegrationInstanceRow } from "@twins/database";

/**
 * T4 (5 Dec 2026, owner item 1 "Kite sign-in each trading morning", OD-01): make the morning sign-in as easy as possible. `kite-session-v1`.
 *  - Zerodha ends every Kite Connect access token at 06:00 IST (kite.trade/docs/connect/v3/user/); an individual app has no refresh token. So the session ALWAYS ends at the next
 *    06:00 IST after it was issued, and the owner must sign in again after that moment, on Zerodha's own page.
 *  - ONE stable sign-in link, `<TWINS_PUBLIC_ORIGIN>/integrations/kite/sign-in`, goes in every notice. The page behind it (frontend) asks `GET /integrations/kite/sign-in` which
 *    connection to sign in and then calls the existing `POST /integrations/instances/:id/login/start` and forwards the browser to Zerodha: one click from the notice.
 *  - The evening notice ("your session ends at 06:00 IST") is sent once per IST day at TWINS_KITE_EXPIRY_NOTICE_IST (HH:MM IST, default 20:30; "off" disables) when the next day is a
 *    trading day and a valid session exists; the morning reminder (ownerFeedSchedule.ts, from 08:45 IST) is unchanged in timing and now carries the same link.
 * Pure apart from the calendar: no I/O.
 */
export const KITE_SESSION_VERSION = "kite-session-v1";
export const KITE_CUTOFF_IST_MINUTE = 6 * 60;
export const KITE_SIGN_IN_PATH = "/integrations/kite/sign-in";
export const KITE_EXPIRY_NOTICE_ENV = "TWINS_KITE_EXPIRY_NOTICE_IST";
const IST_OFFSET_MS = 330 * 60_000, DAY_MS = 86_400_000;

/** The next 06:00 IST strictly after `at`. */
export function nextKiteCutoff(at: Date): Date {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const cut = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 6, 0, 0) - IST_OFFSET_MS;
  return new Date(cut > at.getTime() ? cut : cut + DAY_MS);
}
/** The one-click sign-in link, or null without an https public origin (a link to an http origin is never sent). */
export function kiteSignInLink(origin: string | null | undefined): string | null {
  if (!origin) return null;
  let u: URL; try { u = new URL(origin); } catch { return null; }
  return u.protocol === "https:" ? `${u.origin}${KITE_SIGN_IN_PATH}` : null;
}
/** TWINS_KITE_EXPIRY_NOTICE_IST: minutes after IST midnight, or null (off). Default 20:30. A malformed value refuses to start (never a silent default). */
export function loadExpiryNoticeMinute(env: Record<string, string | undefined> = process.env): number | null {
  const raw = (env[KITE_EXPIRY_NOTICE_ENV] ?? "").trim();
  if (raw === "") return 20 * 60 + 30;
  if (raw === "off") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!m) throw new Error(`${KITE_EXPIRY_NOTICE_ENV} must be HH:MM (IST, 24-hour) or off`);
  const min = Number(m[1]) * 60 + Number(m[2]);
  if (min < 16 * 60) throw new Error(`${KITE_EXPIRY_NOTICE_ENV} must be 16:00 or later (after the market closes, before the 06:00 IST cutoff)`);
  return min;
}
/** True when the IST calendar day after `at` is an exchange trading day. */
export function nextIstDayIsTradingDay(at: Date, cal: ExchangeCalendar): boolean { return isExchangeTradingDay(new Date(at.getTime() + DAY_MS), cal); }

const istLabel = (d: Date): string => `${istDate(d).date} 06:00 IST`;
export function expiryNoticeText(cutoff: Date, link: string | null): string {
  return `Your Kite session ends at ${istLabel(cutoff)} (Zerodha ends every session then). Sign in again after 06:00 IST, before the market opens at 09:15 IST: ${link ?? "open TWINS, Connections, Zerodha Kite"}. TWINS then refreshes prices by itself until 15:35 IST.`;
}
export function signInReminderText(link: string | null): string {
  return `Kite sign-in needed for today's market data. ${link ? `Sign in with one click: ${link}` : "Open the TWINS Integration Hub, choose Zerodha Kite and sign in"} (Zerodha's own page). TWINS then refreshes prices by itself until 15:35 IST.`;
}

export type KiteSignInState = "SIGNED_IN" | "SIGN_IN_REQUIRED" | "NOT_YET_PROVEN" | "NO_KITE_CONNECTION" | "MORE_THAN_ONE_CONNECTION";
export interface KiteSignInTarget {
  version: typeof KITE_SESSION_VERSION; state: KiteSignInState; instanceId: string | null;
  /** The current session's end (06:00 IST) when one exists, else null. */
  sessionEndsAt: string | null;
  /** The next 06:00 IST cutoff from now: what any session started now will end at. */
  nextCutoffAt: string; cutoffIst: "06:00 IST";
  /** What the page calls to open Zerodha's page (POST, no body), or null when there is nothing to sign in. */
  loginStartPath: string | null;
  /** Where the owner fixes a missing or duplicate connection instead. */
  connectionsPath: string;
}
/** GET /integrations/kite/sign-in: which of the caller's OWN Kite connections the one-click link signs in, and why. Never a credential. */
export function kiteSignInTarget(instances: readonly IntegrationInstanceRow[], now: Date): KiteSignInTarget {
  const base = { version: KITE_SESSION_VERSION as typeof KITE_SESSION_VERSION, nextCutoffAt: nextKiteCutoff(now).toISOString(), cutoffIst: "06:00 IST" as const, connectionsPath: "/integrations" };
  const kite = instances.filter((i) => i.providerId === "kite" && i.disconnectedAt === null);
  if (kite.length === 0) return { ...base, state: "NO_KITE_CONNECTION", instanceId: null, sessionEndsAt: null, loginStartPath: null };
  const enabled = kite.filter((i) => i.adminState === "ENABLED"), pool = enabled.length ? enabled : kite;
  if (pool.length > 1) return { ...base, state: "MORE_THAN_ONE_CONNECTION", instanceId: null, sessionEndsAt: null, loginStartPath: null };
  const k = pool[0] as IntegrationInstanceRow, exp = k.credentialExpiresAt ? Date.parse(k.credentialExpiresAt) : NaN, valid = !Number.isNaN(exp) && exp > now.getTime();
  const state: KiteSignInState = valid && k.authState === "AUTHENTICATED" ? "SIGNED_IN" : valid && k.authState === "PENDING" ? "NOT_YET_PROVEN" : "SIGN_IN_REQUIRED";
  return { ...base, state, instanceId: k.id, sessionEndsAt: valid ? new Date(exp).toISOString() : null, loginStartPath: `/integrations/instances/${k.id}/login/start` };
}
