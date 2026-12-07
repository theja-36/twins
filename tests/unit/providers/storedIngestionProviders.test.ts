import { describe, expect, it } from "vitest";
import { OwnerFeedBarsProvider, parseOwnerFeedOhlc } from "../../../packages/providers/src/index";
import { UpstoxMarketDataProvider, upstoxCandlesToBars } from "../../../adapters/market/src/upstox";
import { ProviderDataError, ProviderRateLimitError, ProviderUnavailableError } from "../../../packages/types/src/index";
import { loadMarketIngestionConfig, marketIngestionTargets, MarketIngestionConfigError, readPrivateToken, verifiedUpstoxKeys } from "../../../services/worker/src/marketIngestion";
import { CANONICAL_INDICES } from "../../../packages/shared/src/index";

/** Phase C (MD-06, MD-08): the stored-ingestion providers and the worker's OFF-by-default configuration. Fixtures only; the HTTP layer is a stub. */
const NIFTY = { symbol: "NIFTY", exchange: "NSE" };
const TOKEN = "fixture_token_0123456789abcdef";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const candle = (t: string, o = 100, h = 110, l = 95, c = 105, v = 10, oi = 0) => [t, o, h, l, c, v, oi];

describe("Upstox candles -> normalized bars (strict)", () => {
  it("maps documented candles, sorted, with source upstox", () => {
    const bars = upstoxCandlesToBars([candle("2031-01-06T10:00:00+05:30"), candle("2031-01-06T09:45:00+05:30")], NIFTY, "NSE_INDEX|Nifty 50", "15m");
    expect(bars.map((b) => [b.source, b.observedAt.toISOString(), b.close])).toEqual([["upstox", "2031-01-06T04:15:00.000Z", 105], ["upstox", "2031-01-06T04:30:00.000Z", 105]]);
  });
  it("one malformed candle refuses the whole response: no offset, epoch number, non-positive price, high below close, duplicate time, short array", () => {
    for (const bad of [[candle("2031-01-06T10:00:00")], [[1_900_000_000_000, 1, 2, 1, 1, 1]], [candle("2031-01-06T10:00:00+05:30", 0)], [candle("2031-01-06T10:00:00+05:30", 100, 101, 95, 105)],
      [candle("2031-01-06T10:00:00+05:30"), candle("2031-01-06T10:00:00+05:30")], [["2031-01-06T10:00:00+05:30", 1, 2]], [candle("2031-01-06T10:00:00+05:30", 100, 110, 95, 105, -1)]]) {
      expect(() => upstoxCandlesToBars(bad, NIFTY, "NSE_INDEX|Nifty 50", "15m"), JSON.stringify(bad)).toThrow(ProviderDataError);
    }
  });
});

describe("UpstoxMarketDataProvider", () => {
  const req = { instrument: NIFTY, timeframe: "15m", from: new Date("2031-01-06T03:45:00Z"), to: new Date("2031-01-06T05:00:00Z") };
  const make = (f: typeof fetch, token: string | null = TOKEN) => new UpstoxMarketDataProvider({ keys: { "NSE:NIFTY": "NSE_INDEX|Nifty 50" }, accessToken: async () => token, fetch: f });
  it("requests the documented v3 path once, GET with a bearer token and redirects refused", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const p = make((async (url: string, init: RequestInit) => { seen.push({ url, init }); return json({ status: "success", data: { candles: [candle("2031-01-06T09:45:00+05:30")] } }); }) as unknown as typeof fetch);
    expect(await p.getHistoricalBars(req)).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://api.upstox.com/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/15/2031-01-06/2031-01-06");
    expect(seen[0]?.init).toMatchObject({ method: "GET", redirect: "error", headers: { authorization: `Bearer ${TOKEN}` } });
    expect((await p.getHealth()).status).toBe("healthy");
  });
  it("refuses before any request: an unmapped instrument, an unsupported timeframe, no token", async () => {
    let n = 0; const f = (async () => { n += 1; return json({}); }) as unknown as typeof fetch;
    await expect(make(f).getHistoricalBars({ ...req, instrument: { symbol: "ONLY", exchange: "NSE" } })).rejects.toThrow(ProviderDataError);
    await expect(make(f).getHistoricalBars({ ...req, timeframe: "1m" })).rejects.toThrow(ProviderDataError);
    await expect(make(f, null).getHistoricalBars(req)).rejects.toThrow(ProviderUnavailableError);
    expect(n).toBe(0);
  });
  it("maps HTTP failures to the pipeline's error classes, never echoing the provider's text", async () => {
    await expect(make((async () => json({}, 429)) as unknown as typeof fetch).getHistoricalBars(req)).rejects.toThrow(ProviderRateLimitError);
    await expect(make((async () => json({ errors: [{ message: "secret detail" }] }, 401)) as unknown as typeof fetch).getHistoricalBars(req)).rejects.toThrow(/credential refused \(HTTP 401\)/);
    await expect(make((async () => { throw new Error("socket secret"); }) as unknown as typeof fetch).getHistoricalBars(req)).rejects.toThrow(/network error$/);
    await expect(make((async () => json({ status: "error" })) as unknown as typeof fetch).getHistoricalBars(req)).rejects.toThrow(ProviderDataError);
  });
  it("an invalid key map is refused at construction", () => {
    expect(() => new UpstoxMarketDataProvider({ keys: { "NSE:NIFTY": "not a key" }, accessToken: async () => TOKEN })).toThrow(ProviderDataError);
  });
});

describe("OwnerFeedBarsProvider (reads the owner feed's file; contacts nothing)", () => {
  const doc = (o: Record<string, unknown> = {}) => JSON.stringify({ format: "twins-ohlc-v1", source: "kite-owner-feed", as_of: "2031-01-06T04:50:00.000Z", series: { "NSE:NIFTY": { interval_seconds: 900, bars: [
    { t: "2031-01-06T09:45:00+05:30", o: 1, h: 2, l: 0.5, c: 1.5, v: 0 }, { t: "2031-01-06T10:00:00+05:30", o: 1.5, h: 2, l: 1, c: 1.8, v: 0 }, { t: "2031-01-06T10:15:00+05:30", o: 1.8, h: 2, l: 1.7, c: 1.9, v: 0 }] } }, ...o });
  const req = { instrument: NIFTY, timeframe: "15m", from: new Date("2031-01-06T00:00:00Z"), to: new Date("2031-01-06T06:00:00Z") };
  it("returns only COMPLETED bars of the requested series, under the document's source name", async () => {
    const p = new OwnerFeedBarsProvider({ file: "/fixture/owner-feed.ohlc.json", read: () => doc(), now: () => new Date("2031-01-06T04:50:00Z") });
    const bars = await p.getHistoricalBars(req);
    expect(bars.map((b) => [b.source, b.timeframe, b.observedAt.toISOString()])).toEqual([["kite-owner-feed", "15m", "2031-01-06T04:15:00.000Z"], ["kite-owner-feed", "15m", "2031-01-06T04:30:00.000Z"]]);
    expect(await p.getHistoricalBars({ ...req, timeframe: "1d" })).toEqual([]);
    expect(await p.getHistoricalBars({ ...req, instrument: { symbol: "BANKNIFTY", exchange: "NSE" } })).toEqual([]);
  });
  it("a missing file is unavailable; an invalid document or a non owner-feed source is refused", async () => {
    await expect(new OwnerFeedBarsProvider({ file: "/x", read: () => { throw new Error("ENOENT"); } }).getHistoricalBars(req)).rejects.toThrow(ProviderUnavailableError);
    await expect(new OwnerFeedBarsProvider({ file: "/x", read: () => doc({ source: "yahoo" }) }).getHistoricalBars(req)).rejects.toThrow(ProviderDataError);
    await expect(new OwnerFeedBarsProvider({ file: "/x", read: () => doc({ format: "other" }) }).getHistoricalBars(req)).rejects.toThrow(ProviderDataError);
    expect(() => parseOwnerFeedOhlc({ format: "twins-ohlc-v1", source: "kite-owner-feed", as_of: "2031-01-06T04:50:00.000Z", series: { "NSE:NIFTY": { interval_seconds: 900, bars: [{ t: "2031-01-06T09:45:00+05:30", o: 1, h: 0.5, l: 2, c: 1 }] } } })).toThrow(ProviderDataError);
    expect(() => new OwnerFeedBarsProvider({ file: "relative.json" })).toThrow(ProviderDataError);
  });
});

describe("worker stored-ingestion configuration: OFF by default, strict", () => {
  it("nothing configured: nothing is ingested", () => {
    const c = loadMarketIngestionConfig({});
    expect(c).toEqual({ ownerFeedBars: null, upstox: null });
    expect(marketIngestionTargets(c)).toEqual([]);
  });
  it("a typo stops the worker; `on` needs an absolute file", () => {
    for (const env of [{ TWINS_MARKET_STORE_OWNER_FEED_BARS: "yes" }, { TWINS_MARKET_INGEST_UPSTOX: "ON" }, { TWINS_MARKET_STORE_OWNER_FEED_BARS: "on" }, { TWINS_MARKET_STORE_OWNER_FEED_BARS: "on", TWINS_OWNER_FEED_BARS_FILE: "rel.json" }, { TWINS_MARKET_INGEST_UPSTOX: "on" }]) {
      expect(() => loadMarketIngestionConfig(env), JSON.stringify(env)).toThrow(MarketIngestionConfigError);
    }
    expect(loadMarketIngestionConfig({ TWINS_MARKET_STORE_OWNER_FEED_BARS: "on", TWINS_AGENT_OHLC_PROVIDER: "reload:/s/feed/owner-feed.ohlc.json" }).ownerFeedBars).toEqual({ file: "/s/feed/owner-feed.ohlc.json" });
  });
  it("Upstox requests only VERIFIED canonical keys: with none verified, switching it on requests nothing; today NIFTY 50 and NIFTY BANK are confirmed (7 Dec 2026), SENSEX is not", () => {
    const none = CANONICAL_INDICES.map((i) => ({ ...i, providers: { ...i.providers, ...(i.providers.upstox ? { upstox: { ...i.providers.upstox, verified: false } } : {}) } }));
    expect(verifiedUpstoxKeys(none)).toEqual({});
    const c = loadMarketIngestionConfig({ TWINS_MARKET_INGEST_UPSTOX: "on", TWINS_UPSTOX_TOKEN_FILE: "/s/upstox-token" }, none);
    expect(c.upstox?.keys).toEqual({});
    expect(marketIngestionTargets(c)).toEqual([]);
    expect(verifiedUpstoxKeys()).toEqual({ "NSE:NIFTY": "NSE_INDEX|Nifty 50", "NSE:BANKNIFTY": "NSE_INDEX|Nifty Bank" });
    expect(Object.values(verifiedUpstoxKeys())).not.toContain("BSE_INDEX|SENSEX");
  });
  it("the token file must be a private regular file", () => {
    expect(readPrivateToken("/nonexistent/upstox-token")).toBeNull();
  });
});
