import { ApiError } from "@/state/dataState";

/**
 * Owner decision D3: when the platform's market data comes from one account holder's broker connection, what is derived from it (scanner opportunities, research packages) is shown to that
 * account holder alone. Everyone else is refused by the backend with this fixed reason, and the screen says why instead of a bare "no access".
 */
export const NO_FEED_REASON = "no_licensed_market_feed_for_this_account";
export const NO_FEED_NOTE = "The market data on this platform is licensed to another account, so opportunities and research built from it are not shown to you.";
/** The note for a refused read: the feed explanation when that is the reason, otherwise the screen's own wording (or the default when it has none). */
export const feedDeniedNote = (e: unknown, fallback?: string): string | undefined => (e instanceof ApiError && e.status === 403 && e.reasons.includes(NO_FEED_REASON) ? NO_FEED_NOTE : fallback);
