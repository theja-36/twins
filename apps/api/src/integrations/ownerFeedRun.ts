/**
 * The owner feed refreshes (owner decisions D3, D13, D15), shared by the Hub's two buttons (integrationsApi.ts) and the market-hours schedule (ownerFeedSchedule.ts):
 * one code path, so a scheduled refresh is exactly a button press by the feed owner — the same gate (checked BEFORE the connection or its credential is touched),
 * the same audit before the provider is contacted, the same atomic writes, the same connection history. Kite stays read-only (packages/kite allowlist).
 */
import { NO_FEED_REASON, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { loadAgentRulesConfig } from "@twins/agents";
import { loadKiteWiringConfig } from "@twins/kite";
import { PlatformError } from "@twins/types";
import { atomicSnapshotWriter, refreshOwnerFeed } from "./ownerFeed.js";
import { atomicOptionSnapshotWriter, refreshOwnerOptionFeed } from "./ownerOptionFeed.js";
import { FEED_INSTRUMENTS, type IntegrationService } from "./service.js";
import type { OptionDataQuery } from "./contract.js";
import { sourceAllows, type MarketDataSource } from "./marketDataSource.js";
import { DHAN_DATA_PROVIDER_ID } from "./adapters/dhanData.js";

/** What one refresh reads: 15-minute bars over the last 20 calendar days (about 250 trading bars, what the scanner looks back over), and a newest bar no older than four days (so a weekend refresh still writes Friday's bars; the engines apply their own, stricter staleness rule when they read them). */
export const OWNER_FEED_INTERVAL_SECONDS = 900, OWNER_FEED_LOOKBACK_BARS = 20 * 96, OWNER_FEED_MAX_BAR_AGE_SECONDS = 4 * 86_400;
/**
 * What one option-data refresh reads (owner decision D15): the two indices the scanner covers, their two nearest option expiries, 15 strikes each side of the money (at most 252 instruments,
 * one quote request). The freshness limits are the research agents' own (`quotes.unavailableMinutes`, `quotes.futureToleranceMinutes`), so the feed never writes a quote the agents would refuse as too old.
 * The chain's width and the option-to-index time window are the Kite wiring's values (operator-overridable; their defaults are placeholders, not tuned product decisions).
 */
export const OPTION_FEED_UNDERLYINGS = ["NIFTY", "BANKNIFTY"] as const, OPTION_FEED_EXPIRIES = 2, OPTION_FEED_QUOTE_STRIKES_EACH_SIDE = 15;
export function optionFeedQuery(env: Record<string, string | undefined> = process.env): OptionDataQuery {
  const w = loadKiteWiringConfig(loadAgentRulesConfig(env), env);
  return { underlyings: OPTION_FEED_UNDERLYINGS, optionExpiries: OPTION_FEED_EXPIRIES, quoteStrikesEachSide: Math.max(OPTION_FEED_QUOTE_STRIKES_EACH_SIDE, w.chainStrikesEachSide), chainStrikesEachSide: w.chainStrikesEachSide, underlyingWindowMs: w.underlyingWindowMs, maxQuoteAgeMs: w.quoteMaxAgeMs, futureToleranceMs: w.futureToleranceMs };
}

export interface OwnerFeedConfig { scope: MarketFeedScope; dir: string | null; now?: () => Date; /** What the option-data refresh asks for. Default: built from this process's settings on each run (a malformed setting refuses the run, it does not stop the server). */ optionQuery?: () => OptionDataQuery;
  /** 0116: the feed owner's chosen market-data source (marketDataSource.ts). Absent: every connection may refresh, as before 0116. Present: a refresh through a connection of the source NOT chosen is refused before the provider is contacted. */
  sourceChoice?: (userId: string) => Promise<MarketDataSource> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function gate(f: OwnerFeedConfig | undefined, u: string, id: unknown): { f: OwnerFeedConfig & { dir: string }; id: string } {
  if (typeof id !== "string" || !UUID.test(id)) throw new PlatformError("VALIDATION", "choose one of your own market-data connections", ["invalid: instanceId"]);
  if (!f || f.scope.mode !== "OWNER_ONLY") throw new PlatformError("CONFLICT", "no market feed owner is configured on this server", ["no_feed_owner"]);
  if (!mayUseMarketData(f.scope, u)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
  if (!f.dir) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the feed directory is not configured on this server", ["feed_directory_not_configured"]);
  return { f: f as OwnerFeedConfig & { dir: string }, id };
}

/** 0116: the refresh must go through the CHOSEN source. Checked after the connection is loaded and before the audit row and any provider contact. */
async function followsChoice(f: OwnerFeedConfig, u: string, providerId: string): Promise<void> {
  if (!f.sourceChoice) return;
  let choice: MarketDataSource;
  try { choice = await f.sourceChoice(u); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the chosen market-data source could not be read", ["market_data_source_unreadable"]); }
  if (!sourceAllows(choice, providerId)) throw new PlatformError("CONFLICT", choice === "UPSTOX" ? "Upstox is the chosen market-data source: refresh through the Upstox connection" : choice === "DHAN" ? "Dhan is the chosen market-data source: refresh through the Dhan connection" : providerId === DHAN_DATA_PROVIDER_ID ? "Kite is the chosen market-data source: choose Dhan first to refresh through it" : "Kite is the chosen market-data source: choose Upstox first to refresh through it", ["not_the_chosen_source"]);
}

/** The price-bar refresh (the "market feed" button). Throws PlatformError on a refusal; returns what was read and written. */
export async function runMarketFeedRefresh(service: IntegrationService, cfg: OwnerFeedConfig | undefined, u: string, instanceId: unknown) {
  const { f, id } = gate(cfg, u, instanceId);
  const source = await service.feedSource(u, id);
  await followsChoice(f, u, source.provider);
  await service.feedRefreshStarting(u, id); // audited before the provider is contacted
  const out = await refreshOwnerFeed({ scope: f.scope, userId: u, source, instruments: Object.keys(FEED_INSTRUMENTS), intervalSeconds: OWNER_FEED_INTERVAL_SECONDS, lookbackBars: OWNER_FEED_LOOKBACK_BARS, maxBarAgeSeconds: OWNER_FEED_MAX_BAR_AGE_SECONDS, now: (f.now ?? (() => new Date()))(), write: atomicSnapshotWriter(f.dir) });
  if (out.status === "REFUSED") throw new PlatformError("CONFLICT", "the feed could not be refreshed", [out.reason.toLowerCase()]);
  await service.feedRefreshFinished(u, id, out); // the connection's history says what was read and written; "last data" moves only when something usable arrived
  return out;
}

/** The option-data refresh (the "option data" button; D15: separate from the price bars, neither runs the other). */
export async function runOptionDataRefresh(service: IntegrationService, cfg: OwnerFeedConfig | undefined, u: string, instanceId: unknown) {
  const { f, id } = gate(cfg, u, instanceId);
  let q: OptionDataQuery;
  try { q = (f.optionQuery ?? (() => optionFeedQuery()))(); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the option feed's settings are not valid on this server", ["option_feed_misconfigured"]); }
  const source = await service.optionFeedSource(u, id);
  await followsChoice(f, u, source.provider);
  await service.optionRefreshStarting(u, id); // audited before the provider is contacted
  const out = await refreshOwnerOptionFeed({ scope: f.scope, userId: u, source, query: q, now: (f.now ?? (() => new Date()))(), write: atomicOptionSnapshotWriter(f.dir) });
  if (out.status === "REFUSED") throw new PlatformError("CONFLICT", "the option data could not be refreshed", [out.reason.toLowerCase()]);
  await service.optionRefreshFinished(u, id, out); // the connection's history says what was read and written, or that the provider failed
  return out;
}
