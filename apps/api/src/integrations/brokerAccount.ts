import { KiteError, parseHoldings, parsePositions, type KiteHolding, type KitePosition, type Rejected } from "@twins/kite";

/**
 * READ-ONLY BROKER PORTFOLIO (26 Nov 2026, final completion mission, Phase 3): a user's own Kite holdings and positions.
 *
 * Where it lives, and why here: `packages/kite` is the market-data package and its no-order guard (tests/unit/kite/allowlist.test.ts) forbids any portfolio,
 * order, GTT or top-level margin path in it; the Kite login script has the same guard (tests/unit/kite/kiteLogin.test.ts); the only other code that names
 * account paths is the deliberately gated, deferred live-order adapter (packages/execution/src/live). A read of a person's OWN portfolio belongs with the
 * person's own provider connection, which the Integration Hub owns: this file. A repository-wide guard (tests/unit/integrations/brokerAccount.test.ts) allows
 * these two paths in this file and nowhere new.
 *
 * Rules: GET only, through the KiteClient's `getAccountJson` (whose allow-list accepts exactly these account GETs and refuses every write verb); parsing by the
 * tested parsers in packages/kite/src/account.ts (documented fields, exact decimal text, malformed rows reported, never guessed); Kite gives no timestamp
 * for these reads, so `fetchedAt` is TWINS's local clock and is labelled as such. Separate from paper trading: nothing in TWINS's paper ledger reads it.
 * NOT exposed by any route yet: showing broker account data in TWINS is the owner's decision.
 */
export const KITE_PORTFOLIO_PATHS = { holdings: "/portfolio/holdings", positions: "/portfolio/positions" } as const;
export interface AccountReader { getAccountJson<T = unknown>(path: string): Promise<T> }
export type Part<T> = { ok: true; value: T } | { ok: false; code: string };
export interface KitePortfolioSnapshot {
  provenance: "BROKER_ACCOUNT_READ";
  /** TWINS's local clock when the last read answered; NOT a broker timestamp (Kite supplies none for these reads). */
  fetchedAt: string;
  holdings: Part<{ holdings: KiteHolding[]; rejected: Rejected[] }>;
  positions: Part<{ net: KitePosition[]; day: KitePosition[]; rejected: Rejected[] }>;
}
const part = async <T>(f: () => Promise<T>): Promise<Part<T>> => { try { return { ok: true, value: await f() }; } catch (e) { return { ok: false, code: e instanceof KiteError ? e.code : "UNEXPECTED" }; } };

/** Two GETs in sequence (the client's rate limiter spaces them); each part succeeds or fails on its own; a failure is a fixed code, never response text. */
export async function readKitePortfolio(client: AccountReader, now: () => Date = () => new Date()): Promise<KitePortfolioSnapshot> {
  const holdings = await part(async () => parseHoldings(await client.getAccountJson(KITE_PORTFOLIO_PATHS.holdings)));
  const positions = await part(async () => parsePositions(await client.getAccountJson(KITE_PORTFOLIO_PATHS.positions)));
  return { provenance: "BROKER_ACCOUNT_READ", fetchedAt: now().toISOString(), holdings, positions };
}
