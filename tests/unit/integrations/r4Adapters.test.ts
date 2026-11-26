/**
 * R4: adapter contract tests against FAKE fetch (no network). Responses are SYNTHETIC, written to the shapes the official pages document (read 2026-11-15); they are not provider data.
 */
import { describe, expect, it } from "vitest";
import { readBoundedText } from "../../../packages/shared/src/index";
import { createUpstoxAdapter, createUpstoxClient, parseUpstoxInstruments, upstoxCandleSeries, upstoxExchangeTime, upstoxProviderTime } from "../../../apps/api/src/integrations/adapters/upstox";
import { createDhanAdapter, parseDhanValidity } from "../../../apps/api/src/integrations/adapters/dhan";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import { createAiAdapter } from "../../../apps/api/src/integrations/adapters/aiProviders";
import { safeFetchJson } from "../../../apps/api/src/integrations/adapters/http";
import { cleanEvidence } from "../../../apps/api/src/integrations/contract";

const NOW = new Date("2026-11-16T05:00:00.000Z");
const jr = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });
const asF = (f: unknown) => f as typeof fetch;
const ctx = (config: Record<string, string>, secret: Record<string, string>) => ({ config, secret, now: () => NOW, signal: new AbortController().signal });
const UP_TOKEN = "eyJ0eXAiOiJKV1QiLCJrZXkiOiJ0ZXN0In0.synthetic.token";
const KEY = "NSE_INDEX|Nifty 50";
const upQuote = (e: Record<string, unknown>) => ({ status: "success", data: { "NSE_INDEX:Nifty 50": { instrument_token: KEY, symbol: "Nifty 50", last_price: 24350.15, ...e } } });

describe("bounded response reading", () => {
  it("refuses a declared oversize body before reading it, and an undeclared one while streaming", async () => {
    expect(await readBoundedText(new Response("x".repeat(10), { headers: { "content-length": "999999" } }), 100)).toEqual({ ok: false, reason: "too_large" });
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } });
    expect(await readBoundedText(new Response(endless), 4096)).toEqual({ ok: false, reason: "too_large" });
    expect(pulled).toBeLessThan(10); // stopped as soon as the cap was passed, not after buffering everything
    expect(await readBoundedText(new Response("héllo"), 100)).toEqual({ ok: true, text: "héllo", bytes: 6 });
  });
  it("the shared adapter helper maps an oversize body to BAD_RESPONSE", async () => {
    const r = await safeFetchJson("https://example.test/x", { headers: {}, signal: new AbortController().signal, fetch: asF(async () => new Response("{}", { headers: { "content-length": "5000000" } })) });
    expect(r).toEqual({ ok: false, code: "BAD_RESPONSE", status: 200 });
  });
});

describe("Upstox (R4-D)", () => {
  it("times: only the documented unambiguous forms are accepted", () => {
    expect(upstoxExchangeTime("1763269198000")).toBe("2025-11-16T04:59:58.000Z");
    expect(upstoxExchangeTime(1763269198000)).toBe("2025-11-16T04:59:58.000Z");
    for (const bad of ["2026-11-16T10:29:58+05:30", "1763269198", "16/11/2026 10:29", 1.5]) expect(upstoxExchangeTime(bad)).toBe("INVALID"); // ISO is NOT accepted as exchange time
    expect(upstoxExchangeTime(undefined)).toBeNull();
    expect(upstoxProviderTime("2026-11-16T10:29:58.099+05:30")).toBe("2026-11-16T04:59:58.099Z");
    expect(upstoxProviderTime("2026-11-16 10:29:58")).toBe("INVALID"); // no offset: never guessed
  });
  it("test: profile -> authenticated; fresh last_trade_time -> receivingData true; personal fields are never returned", async () => {
    const calls: string[] = [];
    const f = asF(async (u: string, init: RequestInit) => { calls.push(String(u)); expect((init.headers as Record<string, string>)["authorization"]).toBe(`Bearer ${UP_TOKEN}`); expect(init.method).toBe("GET"); expect(init.redirect).toBe("error");
      return String(u).includes("/user/profile") ? jr({ status: "success", data: { email: "someone@example.test", user_name: "Someone", user_id: "AB1234", is_active: true } }) : jr(upQuote({ last_trade_time: String(NOW.getTime() - 3000), timestamp: "2026-11-16T10:29:59.000+05:30" })); });
    const r = await createUpstoxAdapter({ indexKeysConfirmed: true /* R4.1: the quote path is exercised as it will run once the keys are confirmed; the default (unconfirmed) is tested in r41Onboarding.test.ts */, fetch: f }).test(ctx({ label: "u" }, { access_token: UP_TOKEN }));
    expect(r).toMatchObject({ ok: true, authenticated: true, receivingData: true, evidence: { accountActive: true, quoteTimestamp: "EXCHANGE" } });
    expect(JSON.stringify(r)).not.toMatch(/someone|AB1234|Someone/);
    expect(calls[1]).toBe("https://api.upstox.com/v2/market-quote/quotes?instrument_key=NSE_INDEX%7CNifty+50");
  });
  it("test: stale, provider-only and absent times are never reported as data flowing", async () => {
    const run = (e: Record<string, unknown>) => createUpstoxAdapter({ indexKeysConfirmed: true, fetch: asF(async (u: string) => (String(u).includes("/user/profile") ? jr({ status: "success", data: { is_active: true } }) : jr(upQuote(e)))) }).test(ctx({ label: "u" }, { access_token: UP_TOKEN }));
    expect((await run({ last_trade_time: String(NOW.getTime() - 3_600_000) })).receivingData).toBe(false);
    expect(await run({ timestamp: "2026-11-16T10:29:59.000+05:30" })).toMatchObject({ receivingData: null, evidence: { quoteTimestamp: "PROVIDER_ONLY" } });
    expect(await run({})).toMatchObject({ receivingData: null, evidence: { quoteTimestamp: "ABSENT" } });
    expect(await run({ last_trade_time: "2026-11-16T10:29:59+05:30" })).toMatchObject({ receivingData: null, evidence: { quoteTimestamp: "UNPARSABLE" } });
  });
  it("test: an inactive account, an expired token and an unknown instrument key fail closed", async () => {
    const t = (f: unknown) => createUpstoxAdapter({ indexKeysConfirmed: true, fetch: asF(f) }).test(ctx({ label: "u" }, { access_token: UP_TOKEN }));
    expect(await t(async () => jr({ status: "success", data: { is_active: false } }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { accountActive: false } });
    expect(await t(async () => jr({ status: "error", errors: [{ errorCode: "UDAPI100050", message: "Invalid token" }] }, 401))).toMatchObject({ ok: false, errorCode: "CREDENTIAL_EXPIRED", authenticated: false });
    expect(await t(async (u: string) => (String(u).includes("/user/profile") ? jr({ status: "success", data: { is_active: true } }) : jr({ status: "error", errors: [{ errorCode: "UDAPI1087" }] }, 400)))).toMatchObject({ ok: true, authenticated: true, receivingData: null });
    expect((await createUpstoxAdapter({ indexKeysConfirmed: true, fetch: asF(async () => jr({})) }).test(ctx({}, { access_token: "short" }))).errorCode).toBe("AUTH_FAILED");
  });
  it("observe: identity is checked by instrument_token, the map key is not trusted; another instrument is INSTRUMENT_MISMATCH", async () => {
    const o = (body: unknown) => createUpstoxAdapter({ indexKeysConfirmed: true, fetch: asF(async () => jr(body)) }).observe(ctx({}, { access_token: UP_TOKEN }), "NSE:NIFTY 50");
    const good = await o(upQuote({ last_trade_time: String(NOW.getTime() - 2000) }));
    expect(good.ok && good.observation).toMatchObject({ provider: "upstox", providerInstrumentId: KEY, canonicalInstrumentId: "NSE:NIFTY 50", quality: "VALID", values: { last: "24350.15" } });
    const other = await o({ status: "success", data: { "NSE_INDEX:Nifty Bank": { instrument_token: "NSE_INDEX|Nifty Bank", last_price: 51000, last_trade_time: String(NOW.getTime()) } } });
    expect(other.ok && other.observation.issues.map((i) => i.code)).toContain("INSTRUMENT_MISMATCH");
    const dup = await o({ status: "success", data: { a: { instrument_token: KEY, last_price: 1 }, b: { instrument_token: KEY, last_price: 2 } } });
    expect(dup).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE" });
    expect(await createUpstoxAdapter({ indexKeysConfirmed: true, fetch: asF(async () => jr({})) }).observe(ctx({}, { access_token: UP_TOKEN }), "NSE:UNKNOWN")).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
  });
  it("candles (v3): documented order, ISO-with-offset times only, series validation applied", async () => {
    const c = createUpstoxClient({ token: UP_TOKEN, fetch: asF(async (u: string) => { expect(String(u)).toBe("https://api.upstox.com/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/15/2026-11-16/2026-11-13"); return jr({ status: "success", data: { candles: [["2026-11-16T09:30:00+05:30", 2, 3, 1, 2, 0, 0], ["2026-11-16T09:15:00+05:30", 1, 2, 1, 2, 0, 0], [1763269198000, 1, 2, 1, 2, 0, 0]] } }); }) });
    expect((await c.candles(KEY, { unit: "minutes", interval: 301, toDate: "2026-11-16", fromDate: "2026-11-13" })).ok).toBe(false); // outside the documented 1-300
    const r = await c.candles(KEY, { unit: "minutes", interval: 15, toDate: "2026-11-16", fromDate: "2026-11-13" });
    expect(r.ok).toBe(true);
    const s = upstoxCandleSeries(r.ok ? r.value : [], { key: KEY, canonicalId: "NSE:NIFTY 50", exchange: "NSE", segment: "INDEX", symbol: "NIFTY 50", interval: "15m" }, { intervalSeconds: 900, isTradingDay: () => true, holidaysConfigured: true, now: NOW });
    expect(s.invalid).toBe(1); // the numeric timestamp (unit undocumented) is refused
    expect(s.report.outOfOrder).toBe(true);
    expect(s.candles.map((x) => x.values.open)).toEqual(["1", "2"]);
    expect(s.candles[0]?.provenance).toBe("HISTORICAL");
  });
  it("instrument master: identity checks, duplicate keys refused on both rows", () => {
    const fo = { segment: "NSE_FO", instrument_type: "CE", exchange_token: "36702", lot_size: 75, expiry: 1764064800000, strike_price: 24300, underlying_key: "NSE_INDEX|Nifty 50", trading_symbol: "NIFTY 24300 CE" };
    const r = parseUpstoxInstruments([
      { segment: "NSE_INDEX", instrument_type: "INDEX", instrument_key: "NSE_INDEX|Nifty 50", exchange_token: 26000, trading_symbol: "NIFTY" },
      { ...fo, instrument_key: "NSE_FO|36702" }, { ...fo, instrument_key: "NSE_FO|36703", lot_size: 0 }, { ...fo, instrument_key: "NSE_EQ|36704" }, { ...fo, instrument_key: "NSE_FO|36705", strike_price: null },
      { ...fo, instrument_key: "NSE_FO|1" }, { ...fo, instrument_key: "NSE_FO|1" }, "junk",
    ]);
    expect(r.valid.map((i) => i.instrumentKey)).toEqual(["NSE_INDEX|Nifty 50", "NSE_FO|36702"]);
    expect(r.rejected.map((x) => x.reason)).toEqual(["bad_lot_size", "segment_mismatch", "bad_strike", "duplicate_instrument_key", "duplicate_instrument_key", "not_an_object"]);
  });
});

describe("Dhan (R4-D): fail-closed timestamps preserved; token validity read conservatively", () => {
  it("tokenValidity DD/MM/YYYY HH:MM is read in IST (the earliest plausible instant), and impossible dates are refused", () => {
    expect(new Date(parseDhanValidity("16/11/2026 10:30") as number).toISOString()).toBe("2026-11-16T05:00:00.000Z");
    expect(parseDhanValidity("16/11/2026 10:30:15")).toBe(Date.parse("2026-11-16T05:00:15Z"));
    for (const bad of ["31/02/2026 10:00", "2026-11-16 10:30", "16/11/2026", 123]) expect(parseDhanValidity(bad)).toBeNull();
  });
  it("a token whose IST validity has passed is EXPIRED even when the server clock is UTC", async () => {
    const t = (validity: string) => createDhanAdapter({ fetch: asF(async () => jr({ dhanClientId: "1000000001", tokenValidity: validity, dataPlan: "Active" })) }).test(ctx({ client_id: "1000000001" }, { access_token: "tok_synthetic_0123" }));
    expect((await t("16/11/2026 10:29")).errorCode).toBe("CREDENTIAL_EXPIRED"); // 04:59 UTC < 05:00 UTC now (read as UTC it would wrongly be valid for 5.5 h)
    expect(await t("16/11/2026 12:00")).toMatchObject({ ok: true, authenticated: true, receivingData: null, evidence: { dataPlan: "ACTIVE", tokenExpiry: "VALID" } });
  });
  it("data plan evidence and unknown formats", async () => {
    const t = (body: Record<string, unknown>) => createDhanAdapter({ fetch: asF(async () => jr({ dhanClientId: "1000000001", ...body })) }).test(ctx({ client_id: "1000000001" }, { access_token: "tok_synthetic_0123" }));
    expect((await t({ dataPlan: "Deactive", tokenValidity: "garbage" })).evidence).toEqual({ dataPlan: "INACTIVE", tokenExpiry: "UNKNOWN" });
    expect((await t({})).receivingData).toBeNull(); // never measured: Dhan quotes have no defined exchange time
  });
});

describe("Kite observe (R4-E)", () => {
  const kiteSecret = { api_key: "abcdefghij", access_token: "acc_token_0123456789abcdef" };
  it("one GET /quote; exchange timestamp from `timestamp` (IST); the day OHLC is not carried into the quote", async () => {
    const urls: string[] = [];
    const a = createKiteAdapter({ fetch: asF(async (u: string) => { urls.push(String(u)); return jr({ status: "success", data: { "NSE:NIFTY 50": { instrument_token: 256265, last_price: 24350.15, timestamp: "2026-11-16 10:29:58", ohlc: { open: 24300, high: 24400, low: 24200, close: 24100 } } } }); }) });
    const r = await a.observe(ctx({ plan: "connect" }, kiteSecret), "NSE:NIFTY 50");
    expect(r.ok && r.observation).toMatchObject({ provider: "kite", quality: "VALID", exchangeTimestamp: "2026-11-16T04:59:58.000Z", values: { last: "24350.15", open: null, close: null } });
    expect(urls).toEqual(["https://api.kite.trade/quote?i=NSE%3ANIFTY+50"]);
  });
  it("Personal plan and unknown instruments are refused before any request", async () => {
    let called = 0; const a = createKiteAdapter({ fetch: asF(async () => { called++; return jr({}); }) });
    expect(await a.observe(ctx({ plan: "personal" }, kiteSecret), "NSE:NIFTY 50")).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" });
    expect(await a.observe(ctx({ plan: "connect" }, kiteSecret), "NSE:RELIANCE")).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    expect(called).toBe(0);
  });
  it("an absent instrument is INSTRUMENT_MISMATCH and a bad timestamp INVALID_TIMESTAMP, never a fresh quote", async () => {
    const o = (data: unknown) => createKiteAdapter({ fetch: asF(async () => jr({ status: "success", data })) }).observe(ctx({ plan: "connect" }, kiteSecret), "NSE:NIFTY 50");
    const missing = await o({});
    expect(missing.ok && missing.observation.quality).toBe("INVALID");
    const bad = await o({ "NSE:NIFTY 50": { last_price: 1, timestamp: "0000-00-00 00:00:00" } });
    expect(bad.ok && bad.observation.issues.map((i) => i.code)).toContain("INVALID_TIMESTAMP");
  });
});

describe("OpenRouter key check (R4 defect fix)", () => {
  it("the connection test calls /key, not the public model catalogue", async () => {
    const urls: string[] = [];
    const r = await createAiAdapter("openrouter", { fetch: asF(async (u: string) => { urls.push(String(u)); return jr({ data: { label: "x", usage: 0.5, limit: null } }); }) }).test(ctx({ label: "o" }, { api_key: "sk-or-v1-synthetic0123456789" }));
    expect(r).toMatchObject({ ok: true, authenticated: true });
    expect(urls).toEqual(["https://openrouter.ai/api/v1/key"]);
  });
  it("a rejected key fails even though the catalogue would answer", async () => {
    const r = await createAiAdapter("openrouter", { fetch: asF(async (u: string) => (String(u).endsWith("/models") ? jr({ data: [] }) : jr({ error: { code: 401 } }, 401))) }).test(ctx({ label: "o" }, { api_key: "sk-or-v1-synthetic0123456789" }));
    expect(r).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", authenticated: false });
  });
});

describe("test evidence", () => {
  it("only fixed, non-personal enum values survive", () => {
    expect(cleanEvidence({ dataPlan: "ACTIVE", accountActive: true, email: "a@b.c", plan: "connect", quoteTimestamp: "made-up", tokenExpiry: "VALID" } as never)).toEqual({ dataPlan: "ACTIVE", accountActive: true, plan: "connect", tokenExpiry: "VALID" });
  });
});
