import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadAgentRulesConfig, memoryLastPrice, resolveOhlcProviders, resolveQuoteProviders } from "../../../packages/agents/src/index";
import { declaredSourceOfProvider, LIVE_PRICE_SOURCES, priceLabelForDeclaredSource, snapshotPriceProvider } from "../../../packages/execution/src/index";
import { priceLabelForSource, PROVIDER_REGISTRY } from "../../../apps/api/src/providerRegistry";

/**
 * E2E-02 / TR-26 (5 Dec 2026): the worker's paper prices (automatic execution and the trade-management loop) are labelled by the source the owner-feed snapshot DECLARES, exactly as the API's
 * apiPriceSource labels them: LIVE only for the registered real feed, FIXTURE for anything else. SYNTHETIC files only; the worker's own composition (rules -> snapshot providers) is used.
 */
const dir = mkdtempSync(join(tmpdir(), "twins-worker-prices-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const put = (name: string, doc: unknown): string => { const p = join(dir, name), t = `${p}.${++n}.tmp`; writeFileSync(t, JSON.stringify(doc), { mode: 0o600 }); renameSync(t, p); return p; };
const lastPrice = (source: string, price: number, asOf = "2031-01-06T05:00:00.000Z") => ({ format: "twins-last-price-v1", source, as_of: asOf, prices: { "NSE:NIFTY": { price, as_of: asOf } } });
const optionQuotes = (source: string, bid: number, ask: number, asOf = "2031-01-06T05:00:10.000Z") => ({ format: "twins-option-quotes-v1", source, as_of: asOf,
  quotes: { "NSE:NIFTY:2031-01-30:24500:CE": { premium: (bid + ask) / 2, bid, ask, iv: null, iv_previous: null, delta: null, gamma: null, theta: null, vega: null, open_interest: 1000, volume: 1000, underlying_price: 24480, as_of: asOf } } });
const INDEX = { exchange: "NSE", symbol: "NIFTY" }, OPTION = { exchange: "NSE", symbol: "NIFTY", contract: { expiry: "2031-01-30", strike: 24500, optionType: "CE" as const } };
/** The worker's composition (services/worker/src/index.ts paperPriceProviderFor): the agents' rules -> the last-price and option-quote snapshot providers -> the labelled paper price source. */
const workerPrices = (env: Record<string, string>) => { const rules = loadAgentRulesConfig(env as NodeJS.ProcessEnv); return snapshotPriceProvider(resolveOhlcProviders(rules).lastPriceProvider ?? { name: "none", price: async () => null }, resolveQuoteProviders(rules).optionsQuoteProvider); };

describe("the label follows the snapshot's declared source", () => {
  it("the owner's real feed (Kite) is LIVE; a synthetic, fixture or unregistered snapshot is FIXTURE; the label changes with the file being served", async () => {
    const lp = join(dir, "a.last-price.json"), oq = join(dir, "a.option-quotes.json");
    const p = workerPrices({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${lp}`, TWINS_AGENT_OPTION_QUOTE_PROVIDER: `reload:${oq}` });
    expect(p.dataSource).toBe("FIXTURE"); expect(await p.price(INDEX)).toBeNull(); // no snapshot yet: nothing priced, never LIVE
    put("a.last-price.json", lastPrice("kite-rest", 24_480)); put("a.option-quotes.json", optionQuotes("kite-rest", 119.9, 120.1));
    expect(await p.price(OPTION)).toMatchObject({ price: 120 }); expect(p.dataSource).toBe("LIVE");
    put("a.last-price.json", lastPrice("kite-websocket", 24_490)); expect(p.dataSource).toBe("LIVE");
    put("a.last-price.json", lastPrice("synthetic-owner-feed", 24_480)); expect(await p.price(INDEX)).toMatchObject({ price: 24_480 }); expect(p.dataSource).toBe("FIXTURE");
    put("a.last-price.json", lastPrice("fixture-demo", 24_480)); expect(p.dataSource).toBe("FIXTURE");
    put("a.last-price.json", lastPrice("some-unregistered-source", 24_480)); expect(p.dataSource).toBe("FIXTURE");
  });
  it("a read-once file is labelled by its declared source too", () => {
    const real = put("b.last-price.json", lastPrice("kite-rest", 1)), fake = put("c.last-price.json", lastPrice("test-prices", 1));
    expect(workerPrices({ TWINS_AGENT_LAST_PRICE_PROVIDER: `file:${real}` }).dataSource).toBe("LIVE");
    expect(workerPrices({ TWINS_AGENT_LAST_PRICE_PROVIDER: `file:${fake}` }).dataSource).toBe("FIXTURE");
  });
  it("an in-memory or unnamed provider declares no source: FIXTURE", () => {
    expect(snapshotPriceProvider(memoryLastPrice({ prices: {} })).dataSource).toBe("FIXTURE");
    expect(snapshotPriceProvider({ name: "kite-rest", price: async () => null }).dataSource).toBe("FIXTURE"); // only a snapshot's `file:<source>` name declares a source
    expect(declaredSourceOfProvider("file:kite-rest")).toBe("kite-rest"); expect(declaredSourceOfProvider("reload:none")).toBeNull(); expect(declaredSourceOfProvider("file")).toBeNull();
  });
});

describe("one rule for the API and the worker", () => {
  it("the API registry's real price sources are the list the worker labels by, and both label every source the same way", () => {
    const apiLive = [...new Set(PROVIDER_REGISTRY.filter((d) => d.domain === "PRICES").flatMap((d) => d.liveSources))].sort();
    expect(apiLive).toEqual([...LIVE_PRICE_SOURCES].sort());
    for (const s of [null, "", "kite-rest", "kite-websocket", "synthetic-owner-feed", "fixture", "KITE-REST", "dhan-option-chain", "gdelt-doc", "mock-kite-rest", "unknown"]) expect(priceLabelForDeclaredSource(s)).toBe(priceLabelForSource(s));
  });
  it("the worker no longer hard-codes FIXTURE for its paper prices", () => {
    const src = readFileSync("services/worker/src/index.ts", "utf8");
    expect(src).not.toMatch(/priceProviderFrom\([^)]*"FIXTURE"/);
    expect(src.match(/paperPriceProviderFor\(/g)?.length).toBeGreaterThanOrEqual(3); // the definition, automatic execution and the management loop
  });
});
