/**
 * The explicit price-provider interface for everything price-dependent (fills, stop / target / trailing / time monitoring). Nothing here assumes a fixture is a live price: every observation carries the provider's declared data source,
 * and a missing, malformed, future-dated or stale observation is returned as a FAILURE with a reason, never as a price. No live provider exists yet (G-20).
 */
export interface PriceObservation { price: number; asOf: string }
/** The option contract a price is asked for. When present, the price wanted is the PREMIUM of exactly this contract: a provider that cannot price the contract answers null, NEVER the underlying's price. */
export interface PriceContract { expiry: string; strike: number; optionType: "CE" | "PE" }
export interface PriceQuery { exchange: string; symbol: string; contract?: PriceContract }
export interface PriceProvider { readonly name: string; readonly dataSource: "FIXTURE" | "LIVE" | "HISTORICAL"; price(q: PriceQuery): Promise<PriceObservation | null> }
export type FreshPrice = { ok: true; price: number; asOf: Date; source: PriceProvider["dataSource"]; provider: string; ageSeconds: number } | { ok: false; reason: "NO_PROVIDER" | "NO_PRICE" | "PROVIDER_ERROR" | "MALFORMED" | "FUTURE" | "STALE" | "CONTRACT_UNKNOWN"; provider: string | null; ageSeconds: number | null };
/**
 * What to ask a price provider for an order or position. An equity is asked by its symbol. An OPTION (its stop and targets are premiums) is asked by its full contract, so the answer can only be that contract's
 * premium. An option whose contract is not fully known (no expiry, strike or type on record) has NO price query: `null`, which `freshPrice` reports as CONTRACT_UNKNOWN. The underlying's price is never a substitute.
 */
export function priceQueryFor(exchange: string, symbol: string, c: { instrumentKind: "equity" | "option"; expiry?: string | null; strike?: number | null; optionType?: string | null }): PriceQuery | null {
  if (c.instrumentKind !== "option") return { exchange, symbol };
  if (typeof c.expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(c.expiry) || typeof c.strike !== "number" || !Number.isFinite(c.strike) || c.strike <= 0 || (c.optionType !== "CE" && c.optionType !== "PE")) return null;
  return { exchange, symbol, contract: { expiry: c.expiry, strike: c.strike, optionType: c.optionType } };
}
export async function freshPrice(p: PriceProvider | null, q: PriceQuery | null, now: Date, maxAgeSeconds: number): Promise<FreshPrice> {
  if (q === null) return { ok: false, reason: "CONTRACT_UNKNOWN", provider: p?.name ?? null, ageSeconds: null };
  if (!p) return { ok: false, reason: "NO_PROVIDER", provider: null, ageSeconds: null };
  let o: PriceObservation | null;
  try { o = await p.price(q); } catch { return { ok: false, reason: "PROVIDER_ERROR", provider: p.name, ageSeconds: null }; } // the provider's message is never kept
  if (!o) return { ok: false, reason: "NO_PRICE", provider: p.name, ageSeconds: null };
  const at = Date.parse(o.asOf);
  if (typeof o.price !== "number" || !Number.isFinite(o.price) || o.price <= 0 || Number.isNaN(at)) return { ok: false, reason: "MALFORMED", provider: p.name, ageSeconds: null };
  const age = (now.getTime() - at) / 1000;
  if (age < -5) return { ok: false, reason: "FUTURE", provider: p.name, ageSeconds: age };
  if (age > maxAgeSeconds) return { ok: false, reason: "STALE", provider: p.name, ageSeconds: age };
  return { ok: true, price: o.price, asOf: new Date(at), source: p.dataSource, provider: p.name, ageSeconds: Math.max(0, age) };
}
/** The part of an option-quote source this adapter needs (the research agents' `OptionsQuoteProvider` satisfies it; this package does not import it). */
export interface OptionPremiumSource { readonly name: string; quote(q: { market: string; symbol: string; instrumentType: "option"; expiry: string; strike: number; optionType: "CE" | "PE" }): Promise<{ premium: number | null; bid: number | null; ask: number | null; asOf: string } | null> }
/**
 * Adapts any `{ price({market, symbol}) }` last-price provider (for example the file snapshot the agents already read) and declares what it is. A last price by symbol is the UNDERLYING's price, so a query for an
 * option contract is answered only from `optionQuotes` (the mid of a two-sided quote, otherwise the last premium) and is `null` when that source is absent or has no quote for the contract.
 */
export function priceProviderFrom(lp: { readonly name: string; price(q: { market: string; symbol: string }): Promise<PriceObservation | null> }, dataSource: PriceProvider["dataSource"], optionQuotes: OptionPremiumSource | null = null): PriceProvider {
  return {
    get name() { return lp.name; }, // read when asked: a re-reading source (`reload:`) is named after the snapshot it is serving NOW, so a fill never records the name the source had before its first file arrived
    dataSource,
    async price(q) {
      if (!q.contract) return lp.price({ market: q.exchange, symbol: q.symbol });
      if (!optionQuotes) return null;
      const o = await optionQuotes.quote({ market: q.exchange, symbol: q.symbol, instrumentType: "option", expiry: q.contract.expiry, strike: q.contract.strike, optionType: q.contract.optionType });
      if (!o) return null;
      const price = o.bid !== null && o.ask !== null ? (o.bid + o.ask) / 2 : o.premium;
      return price === null ? null : { price, asOf: o.asOf };
    },
  };
}

/**
 * E2E-02 / TR-26 (5 Dec 2026): the DATA LABEL of a snapshot price, from the source the snapshot itself declares, exactly as the API's paper price source labels it (apps/api/src/userOps.ts apiPriceSource
 * with providerRegistry.priceLabelForSource): LIVE only for a registered real price source (the Kite feed: `LIVE_PRICE_SOURCES`, which the API's provider registry lists for its PRICES provider),
 * FIXTURE for anything else (an unrecognised name, anything that looks like a fixture, no declared source, no snapshot). It never guesses LIVE.
 */
export const LIVE_PRICE_SOURCES: readonly string[] = ["kite-rest", "kite-websocket"];
const FIXTURE_SOURCE_MARK = /fixture|demo|synthetic|test|memory|sample|mock/i;
export function priceLabelForDeclaredSource(source: string | null | undefined, liveSources: readonly string[] = LIVE_PRICE_SOURCES): "LIVE" | "FIXTURE" {
  if (!source || FIXTURE_SOURCE_MARK.test(source)) return "FIXTURE";
  return liveSources.includes(source) ? "LIVE" : "FIXTURE";
}
/** The source a snapshot declares, read from its provider's name: the snapshot providers name themselves `file:<declared source>` (agents/ohlcProviders.ts); anything else declares none. */
export function declaredSourceOfProvider(name: string): string | null {
  const m = /^file:(.{1,60})$/.exec(name);
  return m ? (m[1] as string) : null;
}
/**
 * The worker's paper price source (automatic execution and the trade-management loop): `priceProviderFrom` over the research agents' last-price snapshot and option-quote source, labelled by the
 * snapshot's declared source EACH time it is asked (a `reload:` snapshot is replaced while the worker runs, and its provider's name follows the file it is serving now). Before 5 Dec 2026 the worker
 * labelled every price FIXTURE, so trades filled or exited on the owner's real feed were counted as test data (no real daily P&L, excluded from calibration).
 */
export function snapshotPriceProvider(lp: { readonly name: string; price(q: { market: string; symbol: string }): Promise<PriceObservation | null> }, optionQuotes: OptionPremiumSource | null = null, liveSources: readonly string[] = LIVE_PRICE_SOURCES): PriceProvider {
  const inner = priceProviderFrom(lp, "FIXTURE", optionQuotes);
  return { get name() { return inner.name; }, get dataSource() { return priceLabelForDeclaredSource(declaredSourceOfProvider(lp.name), liveSources); }, price: (q) => inner.price(q) };
}
