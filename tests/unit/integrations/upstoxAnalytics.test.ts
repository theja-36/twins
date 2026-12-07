/**
 * 0116 (owner decision 7 Dec 2026): Upstox as an alternative READ-ONLY market-data source through the Analytics Token. NO PROVIDER IS CONTACTED: Upstox is a fake HTTP layer whose answers are shaped
 * like the documented samples (Historical / Intraday Candle Data V3, Full Market Quotes, Option Contracts; pages read 2026-12-07). What is proven: only the allow-listed GETs can ever be sent (no
 * order, portfolio, user or payment path, no other method or host); the bars are mapped to the engines' FeedBar with IST offsets, completed bars only, a malformed answer failing the whole series; the
 * option read writes the same four documents (formats, keys) the Kite path writes and the engines accept them; the connection test is ONE quote; the token never reaches a log or an answer; the
 * token's expiry is one year from the stated generation day.
 */
import { describe, expect, it, vi } from "vitest";
import { UPSTOX_ANALYTICS_ALLOWED_GET, UPSTOX_ANALYTICS_MANIFEST, assertUpstoxAnalyticsRequest, createUpstoxAnalyticsAdapter, parseUpstoxContracts, parseUpstoxCandle, readUpstoxQuote } from "../../../apps/api/src/integrations/adapters/upstoxAnalytics";
import type { OptionDataResult, TestContext } from "../../../apps/api/src/integrations/contract";
import { expiryFor, validityEnd } from "../../../apps/api/src/integrations/credentialMeta";
import { refreshOwnerFeed, type FeedBar } from "../../../apps/api/src/integrations/ownerFeed";
import { refreshOwnerOptionFeed } from "../../../apps/api/src/integrations/ownerOptionFeed";
import { optionFeedQuery } from "../../../apps/api/src/integrations/ownerFeedRun";
import { SNAPSHOT_SPECS, parseOhlcFile } from "../../../packages/agents/src/index";
import type { MarketFeedScope } from "../../../packages/shared/src/index";

const TOKEN = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.${"s".repeat(60)}.analyticsTokenSecret42`;
const OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23", SCOPE: MarketFeedScope = { mode: "OWNER_ONLY", ownerUserId: OWNER };
const NOW = new Date("2026-12-03T05:00:00Z"); // Thursday 10:30 IST
const ctx = (now = NOW, token = TOKEN): TestContext => ({ config: { label: "Upstox" }, secret: { analytics_token: token }, now: () => now, signal: new AbortController().signal });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
type Call = { url: string; method: string; auth: string | null };
function fake(route: (u: URL) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => { const url = String(input), h = new Headers(init?.headers); calls.push({ url, method: init?.method ?? "GET", auth: h.get("authorization") }); return route(new URL(url)); }) as unknown as typeof fetch;
  return { f, calls };
}
/** One V3 candle, as documented: [timestamp, open, high, low, close, volume, open_interest]. */
const candle = (iso: string, c: number): unknown[] => [iso, c - 5, c + 10, c - 10, c, 0, 0];
const istStamp = (ms: number): string => `${new Date(ms + 330 * 60_000).toISOString().slice(0, 19)}+05:30`;

describe("the GET allow-list: nothing else can be sent", () => {
  it("allows only the four documented market-data GETs, on api.upstox.com, with the documented query keys", () => {
    for (const ok of ["https://api.upstox.com/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/15/2026-12-03/2026-11-06", "https://api.upstox.com/v3/historical-candle/intraday/NSE_INDEX%7CNifty%20Bank/minutes/15",
      "https://api.upstox.com/v2/market-quote/quotes?instrument_key=NSE_INDEX%7CNifty+50", "https://api.upstox.com/v2/option/contract?instrument_key=NSE_INDEX%7CNifty+50&expiry_date=2026-12-09"]) expect(() => assertUpstoxAnalyticsRequest("GET", ok), ok).not.toThrow();
    expect(UPSTOX_ANALYTICS_ALLOWED_GET).toHaveLength(4);
  });
  it("refuses every order, GTT, portfolio, user, payment or charges path, every other method, host, scheme and query key", () => {
    const refused: Array<[string, string]> = [
      ["POST", "https://api.upstox.com/v2/order/place"], ["GET", "https://api.upstox.com/v2/order/place"], ["POST", "https://api.upstox.com/v3/order/place"], ["PUT", "https://api.upstox.com/v2/order/modify"], ["DELETE", "https://api.upstox.com/v2/order/cancel?order_id=1"],
      ["GET", "https://api.upstox.com/v2/order/retrieve-all"], ["GET", "https://api.upstox.com/v3/order/gtt"], ["GET", "https://api.upstox.com/v2/portfolio/long-term-holdings"], ["GET", "https://api.upstox.com/v2/user/profile"],
      ["GET", "https://api.upstox.com/v2/user/get-funds-and-margin"], ["GET", "https://api.upstox.com/v2/charges/brokerage"], ["GET", "https://api.upstox.com/v2/option/chain?instrument_key=NSE_INDEX%7CNifty+50"],
      ["POST", "https://api.upstox.com/v2/market-quote/quotes?instrument_key=NSE_INDEX%7CNifty+50"], ["GET", "http://api.upstox.com/v2/market-quote/quotes"], ["GET", "https://api.upstox.com.evil.test/v2/market-quote/quotes"],
      ["GET", "https://api-hft.upstox.com/v2/market-quote/quotes"], ["GET", "https://user:pw@api.upstox.com/v2/market-quote/quotes"], ["GET", "https://api.upstox.com:8443/v2/market-quote/quotes"],
      ["GET", "https://api.upstox.com/v2/market-quote/quotes?instrument_key=x&order_id=1"], ["GET", "https://api.upstox.com/v2/market-quote/../order/place"], ["GET", "https://api.upstox.com/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/15/2026-12-03/2026-11-06?x=1"],
      ["GET", "not a url"],
    ];
    for (const [m, u] of refused) expect(() => assertUpstoxAnalyticsRequest(m, u), `${m} ${u}`).toThrow("NOT_ALLOWED");
  });
  it("the adapter's every request is a GET to the allow-list carrying the token only in the Authorization header", async () => {
    const { f, calls } = fake(() => json({ status: "success", data: {} }));
    const a = createUpstoxAnalyticsAdapter({ fetch: f });
    await a.test(ctx()); await a.candles(ctx(), "NSE:NIFTY 50", { intervalSeconds: 900, from: new Date(NOW.getTime() - 3 * 86_400_000), to: NOW }); await a.optionData(ctx(), optionFeedQuery({}));
    expect(calls.length).toBeGreaterThan(2);
    for (const c of calls) { expect(c.method).toBe("GET"); expect(() => assertUpstoxAnalyticsRequest(c.method, c.url)).not.toThrow(); expect(c.auth).toBe(`Bearer ${TOKEN}`); expect(c.url).not.toContain(TOKEN); }
  });
  it("the manifest stores the token as a write-only secret and declares no order capability", () => {
    expect(UPSTOX_ANALYTICS_MANIFEST.fields.find((x) => x.key === "analytics_token")).toMatchObject({ secret: true, required: true, hint: "LAST4" });
    expect(UPSTOX_ANALYTICS_MANIFEST.fields.find((x) => x.key === "token_generated_on")).toMatchObject({ secret: false, required: false });
    expect(UPSTOX_ANALYTICS_MANIFEST.tokenValidity).toMatchObject({ field: "analytics_token", days: 365 }); expect(UPSTOX_ANALYTICS_MANIFEST.login).toBeUndefined();
  });
});

describe("the connection test: ONE read-only quote for NIFTY 50", () => {
  const quote = (ltt: string) => ({ status: "success", data: { "NSE_INDEX:Nifty 50": { ohlc: { open: 24600, high: 24700, low: 24500, close: 24650 }, depth: { buy: [], sell: [] }, timestamp: "2026-12-03T10:29:59.000+05:30", instrument_token: "NSE_INDEX|Nifty 50", symbol: "NIFTY", last_price: 24650.5, volume: 0, average_price: 0, oi: 0, net_change: 12.3, total_buy_quantity: 0, total_sell_quantity: 0, lower_circuit_limit: 0, upper_circuit_limit: 0, last_trade_time: ltt, oi_day_high: 0, oi_day_low: 0 } } });
  it("a fresh quote: authenticated and receiving data, after exactly one request", async () => {
    const { f, calls } = fake(() => json(quote(String(NOW.getTime() - 30_000))));
    expect(await createUpstoxAnalyticsAdapter({ fetch: f }).test(ctx())).toMatchObject({ ok: true, authenticated: true, receivingData: true, evidence: { quoteTimestamp: "EXCHANGE" } });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v2/market-quote/quotes"]); expect(new URL(calls[0]!.url).searchParams.get("instrument_key")).toBe("NSE_INDEX|Nifty 50");
  });
  it("market closed: authenticated, data flow false (an old exchange time); a 401 is an expired or refused token; a bad token is never sent", async () => {
    expect(await createUpstoxAnalyticsAdapter({ fetch: fake(() => json(quote(String(NOW.getTime() - 20 * 3_600_000)))).f }).test(ctx())).toMatchObject({ ok: true, authenticated: true, receivingData: false });
    const unauthorised = fake(() => json({ status: "error", errors: [{ errorCode: "UDAPI100050", message: `Invalid token ${TOKEN}` }] }, 401));
    const r = await createUpstoxAnalyticsAdapter({ fetch: unauthorised.f }).test(ctx());
    expect(r).toMatchObject({ ok: false, errorCode: "CREDENTIAL_EXPIRED", authenticated: false }); expect(JSON.stringify(r)).not.toContain(TOKEN);
    const none = fake(() => json({}));
    expect(await createUpstoxAnalyticsAdapter({ fetch: none.f }).test(ctx(NOW, "short"))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" }); expect(none.calls).toHaveLength(0);
  });
});

describe("15-minute bars (Historical + Intraday Candle Data V3)", () => {
  const T0 = Date.parse("2026-12-03T09:15:00+05:30");
  /** History: 2 Dec; intraday: today up to the bar still forming at 10:30 IST. Both newest first, as the documented samples are. */
  function upstox(o: { history?: unknown[][]; intraday?: unknown[][] } = {}) {
    const history = o.history ?? [candle("2026-12-02T15:15:00+05:30", 24500), candle("2026-12-02T15:00:00+05:30", 24490), candle("2026-12-02T09:15:00+05:30", 24400)];
    const intraday = o.intraday ?? [0, 1, 2, 3, 4, 5].map((k) => candle(istStamp(T0 + k * 900_000), 24600 + k)).reverse(); // 09:15 .. 10:30 (the 10:30 bar is still forming)
    return fake((u) => json({ status: "success", data: { candles: u.pathname.includes("/intraday/") ? intraday : history } }));
  }
  const q = (days: number) => ({ intervalSeconds: 900, from: new Date(NOW.getTime() - days * 86_400_000), to: NOW });
  it("maps to FeedBar with IST offsets, ascending, completed bars only, from the documented paths", async () => {
    const { f, calls } = upstox(), r = await createUpstoxAnalyticsAdapter({ fetch: f }).candles(ctx(), "NSE:NIFTY BANK", q(20));
    if (!r.ok) throw new Error(r.errorCode);
    expect(r.openBarDropped).toBe(true);
    expect(r.bars.map((b) => b.t)).toEqual(["2026-12-02T09:15:00+05:30", "2026-12-02T15:00:00+05:30", "2026-12-02T15:15:00+05:30", "2026-12-03T09:15:00+05:30", "2026-12-03T09:30:00+05:30", "2026-12-03T09:45:00+05:30", "2026-12-03T10:00:00+05:30", "2026-12-03T10:15:00+05:30"]);
    expect(r.bars[0]).toEqual({ t: "2026-12-02T09:15:00+05:30", o: 24395, h: 24410, l: 24390, c: 24400, v: 0 });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v3/historical-candle/NSE_INDEX%7CNifty%20Bank/minutes/15/2026-12-03/2026-11-13", "/v3/historical-candle/intraday/NSE_INDEX%7CNifty%20Bank/minutes/15"]);
  });
  it("a range longer than the documented one-month limit is read in windows of at most 28 days; nothing beyond it is cut silently", async () => {
    const { f, calls } = upstox(); await createUpstoxAnalyticsAdapter({ fetch: f }).candles(ctx(), "NSE:NIFTY 50", q(60));
    expect(calls.filter((c) => !c.url.includes("/intraday/")).map((c) => new URL(c.url).pathname.split("/").slice(-2).join(".."))).toEqual(["2026-12-03..2026-11-06", "2026-11-05..2026-10-09", "2026-10-08..2026-10-04"]);
    expect(await createUpstoxAnalyticsAdapter({ fetch: f }).candles(ctx(), "NSE:NIFTY 50", q(5000))).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
  });
  it("one malformed candle fails the whole series; an unconfirmed index (SENSEX) or an unsupported interval is never requested", async () => {
    for (const bad of [[1764733500000, 1, 2, 0.5, 1, 0, 0], ["2026-12-02 09:15:00", 1, 2, 0.5, 1, 0, 0], ["2026-12-02T09:15:00+05:30", "1", 2, 0.5, 1, 0, 0], ["2026-12-02T09:15:00+05:30", 1, 2, 0.5, 1, -3, 0], ["2026-12-02T09:15:00+05:30", 1]]) {
      expect(parseUpstoxCandle(bad), JSON.stringify(bad)).toBeNull();
      const { f } = upstox({ history: [candle("2026-12-02T15:15:00+05:30", 24500), bad as unknown[]] });
      expect(await createUpstoxAnalyticsAdapter({ fetch: f }).candles(ctx(), "NSE:NIFTY 50", q(5))).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE" });
    }
    const { f, calls } = upstox();
    expect(await createUpstoxAnalyticsAdapter({ fetch: f }).candles(ctx(), "BSE:SENSEX", q(5))).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    expect(await createUpstoxAnalyticsAdapter({ fetch: f }).candles(ctx(), "NSE:NIFTY 50", { ...q(5), intervalSeconds: 45 })).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    expect(calls).toHaveLength(0);
  });
  it("end to end: the owner feed writes the engines' OHLC snapshot from Upstox, labelled as such; SENSEX is reported, not invented", async () => {
    const { f } = upstox(), a = createUpstoxAnalyticsAdapter({ fetch: f }), files: Record<string, string> = {};
    const canonical: Record<string, string> = { "NSE:NIFTY": "NSE:NIFTY 50", "NSE:BANKNIFTY": "NSE:NIFTY BANK", "BSE:SENSEX": "BSE:SENSEX" };
    const source = { provider: "upstox-analytics", bars: async (x: { instrument: string; intervalSeconds: number; from: Date; to: Date }): Promise<FeedBar[]> => { const r = await a.candles(ctx(), canonical[x.instrument] as string, x); if (!r.ok) throw new Error(r.errorCode); return r.bars; } };
    const out = await refreshOwnerFeed({ scope: SCOPE, userId: OWNER, source, instruments: Object.keys(canonical), intervalSeconds: 900, lookbackBars: 20 * 96, maxBarAgeSeconds: 4 * 86_400, now: NOW, write: async (n, j) => { files[n] = j; } });
    expect(out).toMatchObject({ status: "WRITTEN", provider: "upstox-analytics" });
    expect(out.status === "WRITTEN" ? out.instruments.map((i) => [i.instrument, i.status]) : []).toEqual([["NSE:NIFTY", "OK"], ["NSE:BANKNIFTY", "OK"], ["BSE:SENSEX", "PROVIDER_ERROR"]]);
    const doc = JSON.parse(files["ohlc"] as string); expect(doc.source).toBe("upstox-analytics-owner-feed"); expect(() => parseOhlcFile(doc)).not.toThrow();
  });
});

describe("option data: the same four documents the Kite path writes", () => {
  const Q = optionFeedQuery({}), EXP = ["2026-12-09", "2026-12-16", "2026-12-30"], SPOT: Record<string, number> = { "NSE_INDEX|Nifty 50": 24612, "NSE_INDEX|Nifty Bank": 52040 };
  const contracts = (key: string, sym: string, step: number, base: number, seg = 0) => EXP.flatMap((expiry, e) => Array.from({ length: 41 }, (_x, k) => base + (k - 20) * step).flatMap((strike, k) => (["CE", "PE"] as const).map((t, j) => ({
    name: sym, segment: "NSE_FO", exchange: "NSE", expiry, weekly: true, instrument_key: `NSE_FO|${seg + e * 1000 + k * 2 + j + 1}`, exchange_token: String(seg + e * 1000 + k * 2 + j + 1), trading_symbol: `${sym} ${strike} ${t} ${expiry}`, tick_size: 5, lot_size: sym === "NIFTY" ? 75 : 35,
    instrument_type: t, freeze_quantity: 1800, underlying_key: key, underlying_type: "INDEX", underlying_symbol: sym, strike_price: strike, minimum_lot: sym === "NIFTY" ? 75 : 35 }))));
  const LISTS: Record<string, unknown[]> = { "NSE_INDEX|Nifty 50": [...contracts("NSE_INDEX|Nifty 50", "NIFTY", 50, 24600), { instrument_key: "NSE_FO|bad", underlying_key: "NSE_INDEX|Nifty 50" }, { ...contracts("NSE_INDEX|Nifty 50", "NIFTY", 50, 24600)[0] as object, expiry: "2025-01-02", strike_price: -1 }], "NSE_INDEX|Nifty Bank": contracts("NSE_INDEX|Nifty Bank", "BANKNIFTY", 100, 52000, 500_000) };
  const byKey = new Map(Object.values(LISTS).flat().map((c) => [(c as { instrument_key: string }).instrument_key, c as Record<string, unknown>]));
  function upstox(o: { quoteTime?: (key: string) => number; status?: (path: string) => number } = {}) {
    return fake((u) => {
      const s = o.status?.(u.pathname); if (s) return json({ status: "error", errors: [{ errorCode: "UDAPI100050", message: "nope" }] }, s);
      if (u.pathname === "/v2/option/contract") return json({ status: "success", data: LISTS[u.searchParams.get("instrument_key") as string] ?? [] });
      const keys = (u.searchParams.get("instrument_key") ?? "").split(","), data: Record<string, unknown> = {};
      for (const k of keys) {
        const c = byKey.get(k), at = String(o.quoteTime ? o.quoteTime(k) : NOW.getTime() - 20_000);
        data[c ? `NSE_FO:${c["trading_symbol"]}` : k.replace("|", ":")] = c ? { instrument_token: k, last_price: 120.5, volume: 15000, oi: 250000, depth: { buy: [{ quantity: 75, price: 120, orders: 2 }], sell: [{ quantity: 150, price: 121, orders: 3 }] }, timestamp: "2026-12-03T10:29:59.000+05:30", last_trade_time: at, total_buy_quantity: 1000, total_sell_quantity: 900 }
          : { instrument_token: k, last_price: SPOT[k], volume: 0, oi: 0, depth: { buy: [], sell: [] }, timestamp: "2026-12-03T10:29:59.000+05:30", last_trade_time: at };
      }
      return json({ status: "success", data });
    });
  }
  const read = async (o: Parameters<typeof upstox>[0] = {}) => { const u = upstox(o); return { calls: u.calls, r: await createUpstoxAnalyticsAdapter({ fetch: u.f }).optionData(ctx(), Q) }; };
  it("four read-only requests: the two contract lists, the index quotes, ONE quote request for the indices and the near-the-money options", async () => {
    const { r, calls } = await read();
    if (!r.ok) throw new Error(`${r.stage}:${r.errorCode}`);
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v2/option/contract", "/v2/option/contract", "/v2/market-quote/quotes", "/v2/market-quote/quotes"]);
    expect(r.requests).toBe(4); expect((new URL(calls[3]!.url).searchParams.get("instrument_key") ?? "").split(",")).toHaveLength(2 + 2 * 2 * 31 * 2);
    expect(r.underlyings).toEqual([{ underlying: "NIFTY", status: "OK", detail: null, expiries: ["2026-12-09", "2026-12-16"], contracts: 124 }, { underlying: "BANKNIFTY", status: "OK", detail: null, expiries: ["2026-12-09", "2026-12-16"], contracts: 124 }]);
    expect(r.instruments).toEqual({ inScope: 494, rejected: 2 }); // 3 expiries x 41 strikes x 2 per index, plus the two malformed NIFTY rows (refused, counted)
    expect(r.kinds.map((k) => [k.kind, k.status, k.included, k.requested])).toEqual([["instrument-reference", "included", 492, 492], ["quotes", "included", 250, 250], ["option-quotes", "included", 248, 248], ["option-chain", "included", 4, 4]]);
  });
  it("the documents have the Kite path's formats and keys, parse with the engines' own parsers, carry no derived greek, and are written by the owner feed", async () => {
    const { r } = await read(); if (!r.ok) throw new Error("read failed");
    const q = r.documents["quotes"] as { format: string; source: string; quotes: Record<string, Record<string, unknown>> }, o = r.documents["option-quotes"] as { quotes: Record<string, Record<string, unknown>> }, c = r.documents["option-chain"] as { format: string; chains: Record<string, { underlying_price: number; rows: unknown[] }> };
    expect([q.format, q.source, (r.documents["instrument-reference"] as { format: string; source: string }).format]).toEqual(["twins-quotes-v1", "upstox-rest", "twins-instrument-reference-v1"]);
    expect(q.quotes["NSE:NIFTY"]).toMatchObject({ last: 24612, bid: null, ask: null }); expect(q.quotes["NSE:NIFTY:2026-12-09:24600:CE"]).toMatchObject({ bid: 120, ask: 121, last: 120.5, volume: 15000, open_interest: 250000, bid_depth: 75, ask_depth: 150 });
    expect(o.quotes["NSE:BANKNIFTY:2026-12-16:52000:PE"]).toMatchObject({ premium: 120.5, iv: null, delta: null, gamma: null, theta: null, vega: null, underlying_price: 52040 });
    expect(Object.keys(c.chains).sort()).toEqual(["NSE:BANKNIFTY:2026-12-09", "NSE:BANKNIFTY:2026-12-16", "NSE:NIFTY:2026-12-09", "NSE:NIFTY:2026-12-16"]); expect(c.chains["NSE:NIFTY:2026-12-09"]!.rows).toHaveLength(2 * (2 * Q.chainStrikesEachSide + 1));
    for (const [kind, doc] of Object.entries(r.documents)) expect(() => SNAPSHOT_SPECS.find((s) => s.kind === kind)!.parse(doc), kind).not.toThrow();
    const written: Record<string, string> = {};
    const out = await refreshOwnerOptionFeed({ scope: SCOPE, userId: OWNER, source: { provider: "upstox-analytics", read: async () => r as OptionDataResult }, query: Q, now: NOW, write: async (k, j) => { written[k] = j; } });
    expect(out).toMatchObject({ status: "WRITTEN", provider: "upstox-analytics", written: ["instrument-reference", "quotes", "option-quotes", "option-chain"] });
  });
  it("nothing stale or untimed is passed off: an old option leaves its chain out whole; old index quotes mean no option is requested", async () => {
    const stale = await read({ quoteTime: (k) => (k === "NSE_FO|37" /* NIFTY 9 Dec 24500 CE, inside the chain window */ ? NOW.getTime() - 3 * 3_600_000 : NOW.getTime() - 20_000) }); if (!stale.r.ok) throw new Error("read failed");
    const chain = stale.r.kinds.find((k) => k.kind === "option-chain")!; expect(chain).toMatchObject({ status: "included", included: 3, requested: 4 }); expect(chain.missing).toEqual([{ reason: "row_stale", count: 1 }]);
    const noIndex = await read({ quoteTime: (k) => (k.startsWith("NSE_INDEX") ? NOW.getTime() - 3 * 3_600_000 : NOW.getTime()) }); if (!noIndex.r.ok) throw new Error("read failed");
    expect(noIndex.r.underlyings.map((u) => [u.underlying, u.status, u.detail])).toEqual([["NIFTY", "NO_INDEX_QUOTE", "stale"], ["BANKNIFTY", "NO_INDEX_QUOTE", "stale"]]); expect(noIndex.calls).toHaveLength(3);
    expect(readUpstoxQuote({ instrument_token: "x", last_price: 10 }, "index", NOW.getTime(), Q)).toEqual({ ok: false, reason: "no_upstream_timestamp" });
  });
  it("a refused token stops at the first request and is reported by class and stage only", async () => {
    const { r, calls } = await read({ status: () => 401 });
    expect(r).toMatchObject({ ok: false, errorCode: "CREDENTIAL_EXPIRED", stage: "INSTRUMENTS" }); expect(calls).toHaveLength(1);
    expect(await refreshOwnerOptionFeed({ scope: SCOPE, userId: OWNER, source: { provider: "upstox-analytics", read: async () => r }, query: Q, now: NOW, write: async () => { throw new Error("must not write"); } })).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "CREDENTIAL_EXPIRED", written: [] });
    expect((await read({ status: (p) => (p === "/v2/market-quote/quotes" ? 403 : 0) })).r).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", stage: "INDEX_QUOTES" });
  });
  it("contract rows: malformed ones and duplicates are refused and counted, never repaired or chosen between", () => {
    const row = { instrument_key: "NSE_FO|1", underlying_key: "NSE_INDEX|Nifty 50", expiry: "2026-12-09", strike_price: 24500, instrument_type: "CE", lot_size: 75 };
    expect(parseUpstoxContracts("NIFTY", "NSE_INDEX|Nifty 50", [row, { ...row, instrument_key: "NSE_FO|2" }, { ...row, strike_price: 24550, underlying_key: "NSE_INDEX|Nifty Bank" }, { ...row, strike_price: 24600, lot_size: 0 }, { ...row, strike_price: 24650, instrument_type: "FUT" }])).toEqual({ valid: [], rejected: 5 });
  });
});

describe("the token is never logged, echoed or returned", () => {
  it("no console or stdout output from any path, and no answer contains the token", async () => {
    const out: string[] = [], spies = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "debug")].map((s) => s.mockImplementation((...a: unknown[]) => { out.push(a.map(String).join(" ")); }));
    const w = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => { out.push(String(c)); return true; });
    try {
      const echo = fake(() => json({ status: "error", errors: [{ errorCode: "UDAPI100050", message: `token ${TOKEN} invalid` }] }, 400)), a = createUpstoxAnalyticsAdapter({ fetch: echo.f });
      const results = [await a.test(ctx()), await a.observe(ctx(), "NSE:NIFTY 50"), await a.candles(ctx(), "NSE:NIFTY 50", { intervalSeconds: 900, from: new Date(NOW.getTime() - 86_400_000), to: NOW }), await a.optionData(ctx(), optionFeedQuery({}))];
      for (const r of results) { expect(JSON.stringify(r)).not.toContain(TOKEN); expect(JSON.stringify(r)).not.toContain("UDAPI"); }
    } finally { for (const s of spies) s.mockRestore(); w.mockRestore(); }
    expect(out.join("\n")).not.toContain(TOKEN); expect(out).toEqual([]);
  });
});

describe("the token's expiry: one year from the day it was generated (DOCUMENTED_VALIDITY)", () => {
  const V = UPSTOX_ANALYTICS_MANIFEST.tokenValidity!;
  it("from the stated day, at the START of the anniversary day in IST (the earliest plausible end)", () => {
    expect(expiryFor(UPSTOX_ANALYTICS_MANIFEST, { analytics_token: "" }, NOW, undefined, { token_generated_on: "2026-11-20" })).toEqual({ at: new Date("2027-11-19T18:30:00.000Z"), basis: "DOCUMENTED_VALIDITY" });
    expect(validityEnd(V, {}, NOW)).toEqual(new Date("2027-12-02T18:30:00.000Z")); // no stated day: the day it was stored (3 Dec 2026 IST)
    expect(validityEnd(V, { token_generated_on: "2027-01-01" }, NOW)).toEqual(new Date("2027-12-02T18:30:00.000Z")); // a future day is not trusted
    expect(validityEnd(V, { token_generated_on: "2026-02-30" }, NOW)).toEqual(new Date("2027-12-02T18:30:00.000Z")); // nor an impossible one
    expect(validityEnd(V, { token_generated_on: "2025-11-01" }, NOW)!.getTime()).toBeLessThan(NOW.getTime()); // generated more than a year ago: already expired
  });
  it("the daily Kite cutoff is untouched: a manifest with a daily cutoff never uses the validity rule", () => {
    expect(expiryFor({ tokenExpiry: { field: "access_token", dailyCutoffIst: "06:00", source: "x" } }, { access_token: "" }, NOW, undefined, { token_generated_on: "2026-11-20" })).toEqual({ at: new Date("2026-12-04T00:30:00.000Z"), basis: "DOCUMENTED_DAILY_CUTOFF" });
  });
});
