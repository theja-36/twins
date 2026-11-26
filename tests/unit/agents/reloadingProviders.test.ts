import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SNAPSHOT_FILES, atomicSnapshotWriter, refreshOwnerFeed, type FeedBar } from "../../../apps/api/src/integrations/ownerFeed";
import { loadAgentRulesConfig, reloadingLastPriceProvider, reloadingOhlcProvider, resolveOhlcProviders } from "../../../packages/agents/src/index";

/**
 * `reload:` snapshot providers: what lets a RUNNING worker see a snapshot that was replaced (the owner feed, owner decision D3). The rules under test: no file means nothing to offer; a replaced file is
 * read again; a file that does not parse is an error on every call and the previous good snapshot is never served in its place.
 */
const T0 = Date.parse("2026-11-02T04:00:00Z");
const bars = (n: number, base: number): Array<Record<string, unknown>> => Array.from({ length: n }, (_, i) => ({ t: new Date(T0 + i * 900_000).toISOString(), o: base + i, h: base + i + 5, l: base + i - 5, c: base + i + 1 }));
const ohlcDoc = (base: number, asOf: string) => ({ format: "twins-ohlc-v1", source: "test-feed", as_of: asOf, series: { "NSE:NIFTY": { interval_seconds: 900, bars: bars(4, base) } } });
const priceDoc = (price: number) => ({ format: "twins-last-price-v1", source: "test-feed", as_of: "2026-11-02T05:00:00Z", prices: { "NSE:NIFTY": { price, as_of: "2026-11-02T05:00:00Z" } } });
/** Replaces a file the way a careful writer does: a temporary file, then a rename. */
const put = (path: string, doc: unknown | string): void => { const tmp = `${path}.${Math.random().toString(36).slice(2)}.tmp`; writeFileSync(tmp, typeof doc === "string" ? doc : JSON.stringify(doc)); renameSync(tmp, path); };
const Q = { market: "NSE", symbol: "NIFTY", limit: 10, to: "2026-11-02T06:00:00Z" };
const dir = (): string => mkdtempSync(join(tmpdir(), "twins-reload-"));

describe("re-reading OHLC provider", () => {
  it("no file yet: nothing to offer, and nothing throws", async () => {
    const p = reloadingOhlcProvider(join(dir(), "feed.ohlc.json"));
    expect(await p.candles(Q)).toBeNull(); expect([p.name, p.asOf]).toEqual(["reload:none", null]);
  });
  it("a file that appears is read; a file that is REPLACED is read again by the same provider object", async () => {
    const path = join(dir(), "feed.ohlc.json"), p = reloadingOhlcProvider(path);
    put(path, ohlcDoc(100, "2026-11-02T05:00:00Z"));
    expect((await p.candles(Q))?.bars[0]?.open).toBe(100); expect([p.name, p.asOf]).toEqual(["file:test-feed", "2026-11-02T05:00:00.000Z"]);
    put(path, ohlcDoc(200, "2026-11-02T05:15:00Z"));
    expect((await p.candles(Q))?.bars[0]?.open).toBe(200); expect(p.asOf).toBe("2026-11-02T05:15:00.000Z");
  });
  it("a replaced file that does not parse is an ERROR on every call; the previous good snapshot is never served in its place; a good replacement recovers", async () => {
    const path = join(dir(), "feed.ohlc.json"), p = reloadingOhlcProvider(path);
    put(path, ohlcDoc(100, "2026-11-02T05:00:00Z")); expect((await p.candles(Q))?.bars).toHaveLength(4);
    for (const broken of ["{ not json", JSON.stringify({ format: "something-else" }), JSON.stringify({ ...ohlcDoc(100, "2026-11-02T05:00:00Z"), series: { "NSE:NIFTY": { interval_seconds: 900, bars: [{ t: "2026-11-02T04:00:00Z", o: 1, h: 0.5, l: 2, c: 1 }] } } })]) {
      put(path, broken);
      await expect(p.candles(Q)).rejects.toThrow(); await expect(p.candles(Q)).rejects.toThrow(); // and again: it does not fall back on the second call either
      expect([p.name, p.asOf]).toEqual(["reload:none", null]); // describing the provider never throws
    }
    put(path, ohlcDoc(300, "2026-11-02T05:30:00Z")); expect((await p.candles(Q))?.bars[0]?.open).toBe(300);
  });
  it("a removed file is nothing to offer again, not the last copy", async () => {
    const path = join(dir(), "feed.ohlc.json"), p = reloadingOhlcProvider(path);
    put(path, ohlcDoc(100, "2026-11-02T05:00:00Z")); expect(await p.candles(Q)).not.toBeNull();
    rmSync(path); expect(await p.candles(Q)).toBeNull(); expect(p.asOf).toBeNull();
  });
});

describe("re-reading last-price provider", () => {
  it("follows the same rules: nothing, then the price, then the replaced price; a broken file throws; removal is nothing", async () => {
    const path = join(dir(), "feed.last-price.json"), p = reloadingLastPriceProvider(path), q = { market: "NSE", symbol: "NIFTY" };
    expect(await p.price(q)).toBeNull(); expect(p.name).toBe("reload:none");
    put(path, priceDoc(24_500)); expect(await p.price(q)).toMatchObject({ price: 24_500 }); expect(p.name).toBe("file:test-feed");
    put(path, priceDoc(24_612.5)); expect(await p.price(q)).toMatchObject({ price: 24_612.5 });
    put(path, "nope"); await expect(p.price(q)).rejects.toThrow(); expect(p.name).toBe("reload:none");
    rmSync(path); expect(await p.price(q)).toBeNull();
  });
});

describe("choosing it, and the owner feed end to end", () => {
  it("`reload:` is accepted for the OHLC and last-price sources (and, since WS-11, the option-data sources: see reloadingOptionProviders.test.ts), and resolving it does not need the file to exist", () => {
    const d = dir(), rules = loadAgentRulesConfig({ TWINS_AGENT_OHLC_PROVIDER: `reload:${join(d, "a.json")}`, TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${join(d, "b.json")}` });
    const r = resolveOhlcProviders(rules); expect(r.ohlcProvider?.name).toBe("reload:none"); expect(r.lastPriceProvider?.name).toBe("reload:none");
    expect(() => loadAgentRulesConfig({ TWINS_AGENT_QUOTE_PROVIDER: "watch:/x.json" })).toThrow(); expect(() => loadAgentRulesConfig({ TWINS_AGENT_OHLC_PROVIDER: "watch:/x.json" })).toThrow(); expect(() => loadAgentRulesConfig({ TWINS_AGENT_HISTORICAL_PATTERN_PROVIDER: "reload:/x.json" })).toThrow(); // sources no refresh writes stay file-only
    expect(() => resolveOhlcProviders(loadAgentRulesConfig({ TWINS_AGENT_OHLC_PROVIDER: `file:${join(d, "missing.json")}` }))).toThrow(); // `file:` keeps its start-up behaviour: a missing file stops the process
  });
  it("a provider created BEFORE the first refresh sees each refresh the owner feed writes, with no restart", async () => {
    const d = join(dir(), "feed"), ohlc = reloadingOhlcProvider(join(d, SNAPSHOT_FILES.ohlc)), price = reloadingLastPriceProvider(join(d, SNAPSHOT_FILES["last-price"]));
    expect(await ohlc.candles({ ...Q, to: "2026-11-02T09:00:00Z" })).toBeNull();
    const OWNER = "0b6f2d4e-1c3a-4f5b-8d7e-9a1b2c3d4e5f", feed = (base: number, now: Date) => refreshOwnerFeed({ scope: { mode: "OWNER_ONLY", ownerUserId: OWNER }, userId: OWNER, instruments: ["NSE:NIFTY"], intervalSeconds: 900, lookbackBars: 100, maxBarAgeSeconds: 86_400, now, write: atomicSnapshotWriter(d),
      source: { provider: "fake-broker", bars: async () => bars(4, base) as unknown as FeedBar[] } });
    expect((await feed(24_000, new Date(T0 + 4 * 900_000))).status).toBe("WRITTEN");
    expect((await ohlc.candles({ ...Q, to: "2026-11-02T09:00:00Z" }))?.bars.at(-1)?.close).toBe(24_004); expect(await price.price({ market: "NSE", symbol: "NIFTY" })).toMatchObject({ price: 24_004 });
    expect((await feed(24_100, new Date(T0 + 5 * 900_000))).status).toBe("WRITTEN");
    expect((await ohlc.candles({ ...Q, to: "2026-11-02T09:00:00Z" }))?.bars.at(-1)?.close).toBe(24_104); expect(await price.price({ market: "NSE", symbol: "NIFTY" })).toMatchObject({ price: 24_104 });
    expect(ohlc.name).toBe("file:fake-broker-owner-feed");
  });
});
