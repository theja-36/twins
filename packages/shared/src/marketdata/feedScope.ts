/**
 * Market feed scope `market-feed-scope-v1` (owner decision D3, 2026-11-18: "staged, mine first"). PURE.
 *
 * A broker's market data is licensed to the account holder for their own use (Kite Connect's terms forbid showing it to others and redistributing it). The research engines, however, store what they
 * derive (scanner candidates, research packages) as SHARED rows. So when the engines are fed from one person's broker connection, everything market-derived must be visible to that person ALONE.
 *
 *   UNSCOPED     no owner feed is configured. Behaviour is exactly what it was: the deployment only ever holds fixtures or snapshots its operator placed there.
 *   OWNER_ONLY   `TWINS_MARKET_FEED_OWNER` names one user. Only that user may read market-derived data, and the worker evaluates candidates and creates decisions only for that user's accounts.
 *                Everyone else is refused with the fixed reason below. Risk halts, expiry and revalidation of existing decisions still run for every account.
 *
 * This is a visibility rule, not a licence: it keeps one account holder's data to that account holder. Serving a group needs a feed licensed for that (decision D3, option "vendor feed").
 */
export const MARKET_FEED_SCOPE_VERSION = "market-feed-scope-v1";
export const MARKET_FEED_OWNER_ENV = "TWINS_MARKET_FEED_OWNER";
/** D26: comma-separated user ids of the feed owner's OTHER accounts (same person, same licence). Empty or unset: none. */
export const MARKET_FEED_COHOLDERS_ENV = "TWINS_MARKET_FEED_COHOLDERS";
export const NO_FEED_REASON = "no_licensed_market_feed_for_this_account";
/** `alsoUserIds` (D26): further accounts of the SAME licence holder (e.g. the owner's administrator account). Never another person. */
export type MarketFeedScope = { mode: "UNSCOPED"; ownerUserId: null } | { mode: "OWNER_ONLY"; ownerUserId: string; alsoUserIds?: readonly string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Strict: unset or empty is UNSCOPED; a lower-case UUID is OWNER_ONLY; anything else THROWS, so a mistyped owner stops the process at start-up instead of silently showing data to everyone. */
export function loadMarketFeedScope(env: Record<string, string | undefined> = process.env): MarketFeedScope {
  const v = env[MARKET_FEED_OWNER_ENV];
  if (v === undefined || v === "") return { mode: "UNSCOPED", ownerUserId: null };
  if (!UUID.test(v)) throw new Error(`${MARKET_FEED_OWNER_ENV} must be the feed owner's user id (a lower-case UUID)`);
  const co = (env[MARKET_FEED_COHOLDERS_ENV] ?? "").split(",").map((x) => x.trim()).filter((x) => x !== "");
  for (const c of co) if (!UUID.test(c)) throw new Error(`${MARKET_FEED_COHOLDERS_ENV} must list lower-case user ids separated by commas`);
  return co.length ? { mode: "OWNER_ONLY", ownerUserId: v, alsoUserIds: co.filter((c) => c !== v) } : { mode: "OWNER_ONLY", ownerUserId: v };
}
/** May this user read market-derived data, and may the engines produce it for them? An unknown user (null) never may once a feed owner is set. */
export const mayUseMarketData = (scope: MarketFeedScope, userId: string | null | undefined): boolean => scope.mode === "UNSCOPED" || (typeof userId === "string" && (userId === scope.ownerUserId || (scope.alsoUserIds ?? []).includes(userId)));
