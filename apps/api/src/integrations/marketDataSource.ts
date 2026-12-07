/**
 * WHICH SOURCE FEEDS TWINS (owner decisions, 7 Dec 2026; migration 0116). The market feed owner chooses ONE read-only market-data source: KITE (the default, today's behaviour: a Zerodha sign-in
 * every trading morning), UPSTOX (the Analytics Token: one token, valid for one year, no daily sign-in) or DHAN (the Data API: a 24-hour token that TWINS renews by itself through Dhan's own
 * RenewToken call while it is still valid). The schedule (ownerFeedSchedule.ts) and the two refresh buttons (ownerFeedRun.ts) follow the choice. Choosing is owner-only (the feed owner's own
 * row, row-level security), audited before it is recorded, and append-only (the history of choices is kept).
 */
import type { IntegrationInstanceRow, MarketDataSource } from "@twins/database";
import { UPSTOX_ANALYTICS_PROVIDER_ID } from "./adapters/upstoxAnalytics.js";
import { DHAN_DATA_PROVIDER_ID } from "./adapters/dhanData.js";

export const MARKET_DATA_SOURCE_VERSION = "market-data-source-v1";
export type { MarketDataSource };
/** The connection provider each token-based choice reads through. KITE has none: it keeps every other connection working exactly as before. */
const SOURCE_PROVIDER: Readonly<Record<Exclude<MarketDataSource, "KITE">, string>> = { UPSTOX: UPSTOX_ANALYTICS_PROVIDER_ID, DHAN: DHAN_DATA_PROVIDER_ID };
/** May a refresh through a connection of `providerId` run while `choice` is the chosen source? KITE (the default) keeps every existing connection working exactly as before and only refuses the
 *  Upstox Analytics Token and Dhan Data API connections; UPSTOX allows ONLY the Upstox Analytics Token connection; DHAN allows ONLY the Dhan Data API connection. */
export const sourceAllows = (choice: MarketDataSource, providerId: string): boolean => (choice === "KITE" ? !Object.values(SOURCE_PROVIDER).includes(providerId) : providerId === SOURCE_PROVIDER[choice]);

export type UpstoxPick =
  | { ok: true; instanceId: string; lastVerifiedAt: string | null; expiresAt: string | null }
  | { ok: false; reason: "NO_UPSTOX_CONNECTION" | "MORE_THAN_ONE_CONNECTION" | "NOT_ENABLED" | "TOKEN_MISSING" | "TOKEN_EXPIRED" | "TOKEN_NOT_YET_PROVEN"; instanceId?: string };
/** The feed owner's ONE usable Upstox Analytics Token connection: connected, ENABLED, authenticated (or freshly stored and not yet proven) and not past its recorded expiry. */
export function pickUpstoxConnection(instances: readonly IntegrationInstanceRow[], now: Date): UpstoxPick {
  const live = instances.filter((i) => i.providerId === UPSTOX_ANALYTICS_PROVIDER_ID && i.disconnectedAt === null), on = live.filter((i) => i.adminState === "ENABLED");
  const expired = (i: IntegrationInstanceRow): boolean => i.authState === "EXPIRED" || (i.credentialExpiresAt !== null && Date.parse(i.credentialExpiresAt) <= now.getTime());
  const noToken = (i: IntegrationInstanceRow): boolean => i.authState === "NONE" || i.authState === "REVOKED" || Object.keys(i.credentialFields).length === 0;
  if (on.length === 0) {
    if (live.length !== 1) return { ok: false, reason: live.length === 0 ? "NO_UPSTOX_CONNECTION" : "NOT_ENABLED" };
    const i = live[0] as IntegrationInstanceRow;
    return { ok: false, reason: expired(i) ? "TOKEN_EXPIRED" : noToken(i) ? "TOKEN_MISSING" : "NOT_ENABLED", instanceId: i.id };
  }
  if (on.length > 1) return { ok: false, reason: "MORE_THAN_ONE_CONNECTION" };
  const u = on[0] as IntegrationInstanceRow;
  if (expired(u)) return { ok: false, reason: "TOKEN_EXPIRED", instanceId: u.id };
  if (noToken(u)) return { ok: false, reason: "TOKEN_MISSING", instanceId: u.id };
  if (u.authState === "PENDING") return { ok: false, reason: "TOKEN_NOT_YET_PROVEN", instanceId: u.id };
  return { ok: true, instanceId: u.id, lastVerifiedAt: u.lastVerifiedAt, expiresAt: u.credentialExpiresAt };
}

const UPSTOX_STEPS = "Open Upstox Developer Apps, Analytics tab, generate the token, and paste it on TWINS Connections";
/** The owner's alert for an Upstox problem the schedule cannot fix by itself. Plain words; never a credential. */
export function upstoxProblemText(reason: string): string {
  switch (reason) {
    case "NO_UPSTOX_CONNECTION": return `Upstox is chosen as the TWINS market-data source, but there is no Upstox connection, so no market data is being refreshed. ${UPSTOX_STEPS}, or choose Kite.`;
    case "MORE_THAN_ONE_CONNECTION": return "Upstox is chosen as the TWINS market-data source, but more than one Upstox connection is switched on, so TWINS cannot tell which to use. Keep one on Connections.";
    case "NOT_ENABLED": return "The Upstox connection that feeds TWINS is switched off, so no market data is being refreshed. Turn it on on Connections.";
    case "TOKEN_MISSING": return `The Upstox connection that feeds TWINS has no Analytics Token. ${UPSTOX_STEPS}.`;
    case "TOKEN_EXPIRED": return `The Upstox Analytics Token that feeds TWINS has expired or was refused, so no market data is being refreshed. ${UPSTOX_STEPS}.`;
    default: return `Upstox refused the Analytics Token that feeds TWINS, so no market data is being refreshed. ${UPSTOX_STEPS}.`;
  }
}
/** The 30-day and 7-day warnings before the token's recorded expiry. */
export function upstoxExpiryText(expiresAt: string): string {
  return `The Upstox Analytics Token that feeds TWINS expires on ${expiresAt.slice(0, 10)} (UTC date). ${UPSTOX_STEPS} before then.`;
}
/** Which warning, if any, is due: 7 when at most 7 days are left, 30 when at most 30, else null. */
export function expiryWarningDue(expiresAt: string | null, now: Date): 7 | 30 | null {
  if (!expiresAt) return null;
  const left = (Date.parse(expiresAt) - now.getTime()) / 86_400_000;
  return !Number.isFinite(left) || left <= 0 ? null : left <= 7 ? 7 : left <= 30 ? 30 : null;
}

/* ── Dhan (the Data API; a 24-hour token renewed by TWINS) ───────────────── */
export type DhanPick =
  | { ok: true; instanceId: string; lastVerifiedAt: string | null; expiresAt: string | null }
  | { ok: false; reason: "NO_DHAN_CONNECTION" | "MORE_THAN_ONE_CONNECTION" | "NOT_ENABLED" | "TOKEN_MISSING" | "TOKEN_EXPIRED" | "TOKEN_NOT_YET_PROVEN"; instanceId?: string };
/** The feed owner's ONE usable Dhan Data API connection: connected, ENABLED, authenticated (or freshly stored and not yet proven) and not past its recorded expiry. The same rule as Upstox. */
export function pickDhanConnection(instances: readonly IntegrationInstanceRow[], now: Date): DhanPick {
  const live = instances.filter((i) => i.providerId === DHAN_DATA_PROVIDER_ID && i.disconnectedAt === null), on = live.filter((i) => i.adminState === "ENABLED");
  const expired = (i: IntegrationInstanceRow): boolean => i.authState === "EXPIRED" || (i.credentialExpiresAt !== null && Date.parse(i.credentialExpiresAt) <= now.getTime());
  const noToken = (i: IntegrationInstanceRow): boolean => i.authState === "NONE" || i.authState === "REVOKED" || Object.keys(i.credentialFields).length === 0;
  if (on.length === 0) {
    if (live.length !== 1) return { ok: false, reason: live.length === 0 ? "NO_DHAN_CONNECTION" : "NOT_ENABLED" };
    const i = live[0] as IntegrationInstanceRow;
    return { ok: false, reason: expired(i) ? "TOKEN_EXPIRED" : noToken(i) ? "TOKEN_MISSING" : "NOT_ENABLED", instanceId: i.id };
  }
  if (on.length > 1) return { ok: false, reason: "MORE_THAN_ONE_CONNECTION" };
  const d = on[0] as IntegrationInstanceRow;
  if (expired(d)) return { ok: false, reason: "TOKEN_EXPIRED", instanceId: d.id };
  if (noToken(d)) return { ok: false, reason: "TOKEN_MISSING", instanceId: d.id };
  if (d.authState === "PENDING") return { ok: false, reason: "TOKEN_NOT_YET_PROVEN", instanceId: d.id };
  return { ok: true, instanceId: d.id, lastVerifiedAt: d.lastVerifiedAt, expiresAt: d.credentialExpiresAt };
}
/** A Dhan token lasts 24 hours; TWINS renews it once less than half of that is left (or when no expiry is recorded at all), so a failed try leaves hours to try again. */
export const DHAN_RENEW_WHEN_LEFT_MS = 12 * 3_600_000;
/** Is the renewal due? Never for a token already past its recorded expiry (Dhan documents that an expired token cannot be renewed). */
export function dhanRenewalDue(expiresAt: string | null, now: Date): boolean {
  if (expiresAt === null) return true;
  const left = Date.parse(expiresAt) - now.getTime();
  return Number.isFinite(left) && left > 0 && left < DHAN_RENEW_WHEN_LEFT_MS;
}
const DHAN_STEPS = "Open web.dhan.co, Profile, Trading & Data APIs, generate an access token, and paste it on TWINS Connections (Paste a new token)";
/** The owner's alert for a Dhan problem the schedule cannot fix by itself. Plain words; never a credential. */
export function dhanProblemText(reason: string): string {
  switch (reason) {
    case "NO_DHAN_CONNECTION": return `Dhan is chosen as the TWINS market-data source, but there is no Dhan connection, so no market data is being refreshed. ${DHAN_STEPS}, or choose another source.`;
    case "MORE_THAN_ONE_CONNECTION": return "Dhan is chosen as the TWINS market-data source, but more than one Dhan connection is switched on, so TWINS cannot tell which to use. Keep one on Connections.";
    case "NOT_ENABLED": return "The Dhan connection that feeds TWINS is switched off, so no market data is being refreshed. Turn it on on Connections.";
    case "TOKEN_MISSING": return `The Dhan connection that feeds TWINS has no access token. ${DHAN_STEPS}.`;
    case "TOKEN_EXPIRED": return `The Dhan access token that feeds TWINS has expired, and an expired token cannot be renewed, so no market data is being refreshed. ${DHAN_STEPS}.`;
    case "DATA_PLAN": return "Dhan refused the market-data request for this account, so no market data is being refreshed. Check on web.dhan.co that the Data API plan is active.";
    default: return `Dhan refused the access token that feeds TWINS, so no market data is being refreshed. ${DHAN_STEPS}.`;
  }
}
/** Told once per streak when TWINS could not renew the token several times in a row while it is still valid. */
export function dhanRenewFailingText(expiresAt: string | null, times: number): string {
  return `TWINS could not renew the Dhan access token ${times} times in a row.${expiresAt ? ` It stops working at ${expiresAt.slice(0, 16).replace("T", " ")} UTC.` : ""} TWINS keeps trying; to be safe, ${DHAN_STEPS.charAt(0).toLowerCase()}${DHAN_STEPS.slice(1)} before then.`;
}
