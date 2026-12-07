/**
 * 0116 (owner request 7 Dec 2026: "connect ANY ONE of three: Kite, Upstox or Dhan"): Dhan's Data API as a READ-ONLY market-data source. NO PROVIDER IS CONTACTED: Dhan is a fake HTTP layer
 * whose answers are shaped like the documented samples (User Profile, Renew Token, Intraday Historical Data, Expiry List, Option Chain; docs.dhanhq.co read 2026-12-07), and the clock the
 * pacing waits on is a fake that never really waits. What is proven: only the five allow-listed requests can ever be sent (no order, position, funds, trade, e-DIS or kill-switch path, no
 * other method, host, query or body key); the bars are mapped to the engines' FeedBar with IST offsets, completed bars only, a malformed answer failing the whole series; the option read keeps
 * Dhan's three-second option-chain spacing, writes the same document formats and keys as the Kite and Upstox paths, stamps them with the provider's own time and writes nothing when the market
 * is not producing data; the connection test is ONE profile call; the renewal stores nothing unless the new token is proven; the token never reaches a URL, a log or an answer.
 */
import { describe, expect, it, vi } from "vitest";
import { DHAN_DATA_ALLOWED, DHAN_DATA_MANIFEST, DHAN_MIN_GAP_MS, DHAN_RENEW_VERIFY_TRIES, DhanPacer, assertDhanDataRequest, createDhanDataAdapter, createDhanDataClient, dhanFailure, parseDhanCandles, parseDhanChain, parseDhanExpiryTime, readDhanOptionData, type DhanClock } from "../../../apps/api/src/integrations/adapters/dhanData";
import { isCandleCapable, isMarketDataCapable, isOptionDataCapable, isRenewCapable, validateConfig, validateSecret, type OptionDataResult, type TestContext } from "../../../apps/api/src/integrations/contract";
import { expiryFor } from "../../../apps/api/src/integrations/credentialMeta";
import { refreshOwnerFeed, type FeedBar } from "../../../apps/api/src/integrations/ownerFeed";
import { refreshOwnerOptionFeed } from "../../../apps/api/src/integrations/ownerOptionFeed";
import { optionFeedQuery } from "../../../apps/api/src/integrations/ownerFeedRun";
import { SNAPSHOT_SPECS, parseOhlcFile } from "../../../packages/agents/src/index";
import { CANONICAL_INDICES, type MarketFeedScope } from "../../../packages/shared/src/index";

const TOKEN = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzUxMiJ9.${"d".repeat(60)}.dhanAccessTokenSecret42`, NEW_TOKEN = `eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzUxMiJ9.${"n".repeat(60)}.dhanRenewedTokenSecret77`;
const CLIENT = "1000000001", OWNER = "d7cb7484-2883-4eb4-baaf-41fd10d1ba23", SCOPE: MarketFeedScope = { mode: "OWNER_ONLY", ownerUserId: OWNER };
const NOW = new Date("2026-12-03T05:00:00Z"); // Thursday 10:30 IST
const ctx = (now = NOW, token = TOKEN, client = CLIENT): TestContext => ({ config: { client_id: client }, secret: { access_token: token }, now: () => now, signal: new AbortController().signal });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
type Call = { url: string; path: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null; at: number };
/** A clock that never really waits: `sleep` moves its own time forward. */
function fakeClock(start = 1_000_000): DhanClock & { slept: number[] } { let t = start; const slept: number[] = []; return { slept, now: () => t, sleep: async (ms: number) => { slept.push(ms); t += ms; } }; }
function fake(route: (c: Call) => Response | Promise<Response>, clock: DhanClock = fakeClock()) {
  const calls: Call[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => { const url = String(input), h = Object.fromEntries(new Headers(init?.headers).entries()), c: Call = { url, path: new URL(url).pathname, method: init?.method ?? "GET", headers: h, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null, at: clock.now() }; calls.push(c); return route(c); }) as unknown as typeof fetch;
  return { f, calls, clock };
}
const sec = (iso: string): number => Date.parse(iso) / 1000;
/** The documented candle answer: one list per field, in the same order; timestamps are epoch seconds of each bar's OPEN. */
const candles = (opens: string[], close = 24_600): Record<string, unknown> => ({ open: opens.map(() => close - 5), high: opens.map(() => close + 10), low: opens.map(() => close - 10), close: opens.map((_, i) => close + i), volume: opens.map(() => 0), timestamp: opens.map(sec), open_interest: opens.map(() => 0) });
const minuteBars = (endIso: string, n = 5): string[] => Array.from({ length: n }, (_, i) => new Date(Date.parse(endIso) - (n - i) * 60_000).toISOString());
const leg = (last: number, o: Record<string, unknown> = {}) => ({ average_price: last, greeks: { delta: 0.5, theta: -14.8, gamma: 0.0011, vega: 12.6 }, implied_volatility: 13.7, last_price: last, oi: 6_234_500, previous_close_price: last + 3, previous_oi: 5_987_000, previous_volume: 98_234_500, security_id: 42_528, top_ask_price: last + 0.5, top_ask_quantity: 750, top_bid_price: last - 0.5, top_bid_quantity: 1125, volume: 112_345_000, ...o });
const chain = (spot: number, strikes: number[], edit: (oc: Record<string, unknown>) => void = () => undefined) => { const oc: Record<string, unknown> = {}; for (const s of strikes) oc[`${s}.000000`] = { ce: leg(Math.max(1, Math.round(spot) - s + 120)), pe: leg(Math.max(1, s - Math.round(spot) + 120)) }; edit(oc); return { data: { last_price: spot, oc }, status: "success" }; };
const STRIKES = Array.from({ length: 41 }, (_, i) => 24_000 + i * 50); // NIFTY: 24000 .. 26000
const BANK_STRIKES = Array.from({ length: 41 }, (_, i) => 50_000 + i * 100), BANK_SPOT = 52_140.7; // BANKNIFTY: 50000 .. 54000
/** A healthy Dhan: profile, one-minute and fifteen-minute bars for any index, expiries, and chains for NIFTY (13) and BANKNIFTY (25). */
function healthy(o: { minuteEnd?: string; expiries?: string[]; chainFor?: (expiry: string, scrip: number) => unknown } = {}) {
  return (c: Call): Response => {
    if (c.headers["access-token"] !== TOKEN && c.headers["access-token"] !== NEW_TOKEN) return json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "Client ID or user generated access token is invalid or expired." }, 401);
    if (c.path === "/v2/profile") return json({ dhanClientId: CLIENT, tokenValidity: "04/12/2026 09:05", activeSegment: "Equity, Derivative", ddpi: "Active", mtf: "Active", dataPlan: "Active", dataValidity: "2027-01-05 09:37:52.0" });
    if (c.path === "/v2/charts/intraday") return json(c.body?.["interval"] === "1" ? candles(minuteBars(o.minuteEnd ?? "2026-12-03T04:59:00Z")) : candles(["2026-12-02T09:45:00Z", "2026-12-03T03:45:00Z", "2026-12-03T04:00:00Z", "2026-12-03T04:15:00Z", "2026-12-03T04:30:00Z", "2026-12-03T04:45:00Z", "2026-12-03T05:00:00Z"]));
    if (c.path === "/v2/optionchain/expirylist") return json({ data: o.expiries ?? ["2026-11-26", "2026-12-03", "2026-12-10", "2026-12-17"], status: "success" });
    if (c.path === "/v2/optionchain") { const scrip = Number(c.body?.["UnderlyingScrip"]); return json(o.chainFor ? o.chainFor(String(c.body?.["Expiry"]), scrip) : scrip === 25 ? chain(BANK_SPOT, BANK_STRIKES) : chain(24_812.4, STRIKES)); }
    return json({ errorType: "Input_Exception", errorCode: "DH-905", errorMessage: "x" }, 400);
  };
}

describe("the allow-list: nothing else can be sent", () => {
  const intraday = { securityId: "13", exchangeSegment: "IDX_I", instrument: "INDEX", interval: "15", oi: "false", fromDate: "2026-11-13", toDate: "2026-12-04" };
  it("allows exactly the five documented read-only requests on api.dhan.co, with exactly the documented body keys", () => {
    expect(DHAN_DATA_ALLOWED.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /v2/profile", "GET /v2/RenewToken", "POST /v2/charts/intraday", "POST /v2/optionchain/expirylist", "POST /v2/optionchain"]);
    expect(() => assertDhanDataRequest("GET", "https://api.dhan.co/v2/profile")).not.toThrow();
    expect(() => assertDhanDataRequest("GET", "https://api.dhan.co/v2/RenewToken")).not.toThrow();
    expect(() => assertDhanDataRequest("POST", "https://api.dhan.co/v2/charts/intraday", intraday)).not.toThrow();
    expect(() => assertDhanDataRequest("POST", "https://api.dhan.co/v2/optionchain/expirylist", { UnderlyingScrip: 13, UnderlyingSeg: "IDX_I" })).not.toThrow();
    expect(() => assertDhanDataRequest("POST", "https://api.dhan.co/v2/optionchain", { UnderlyingScrip: 13, UnderlyingSeg: "IDX_I", Expiry: "2026-12-03" })).not.toThrow();
  });
  it("refuses every order, position, funds, trade, e-DIS, kill-switch, statement, IP or sign-in path, every other method, host, scheme, query and body key", () => {
    const refused: Array<[string, string, unknown?]> = [
      ["POST", "https://api.dhan.co/v2/orders", { dhanClientId: CLIENT }], ["GET", "https://api.dhan.co/v2/orders"], ["PUT", "https://api.dhan.co/v2/orders/1"], ["DELETE", "https://api.dhan.co/v2/orders/1"], ["POST", "https://api.dhan.co/v2/orders/slicing", {}],
      ["POST", "https://api.dhan.co/v2/super/orders", {}], ["POST", "https://api.dhan.co/v2/alerts/orders", {}], ["GET", "https://api.dhan.co/v2/positions"], ["DELETE", "https://api.dhan.co/v2/positions"], ["POST", "https://api.dhan.co/v2/positions/convert", {}],
      ["GET", "https://api.dhan.co/v2/holdings"], ["GET", "https://api.dhan.co/v2/fundlimit"], ["POST", "https://api.dhan.co/v2/margincalculator", {}], ["GET", "https://api.dhan.co/v2/trades"], ["GET", "https://api.dhan.co/v2/ledger"],
      ["GET", "https://api.dhan.co/v2/edis/tpin"], ["POST", "https://api.dhan.co/v2/edis/bulkform", {}], ["POST", "https://api.dhan.co/v2/killswitch"], ["GET", "https://api.dhan.co/v2/killswitch"], ["POST", "https://api.dhan.co/v2/pnlExit", {}],
      ["POST", "https://api.dhan.co/v2/ip/setIP", {}], ["PUT", "https://api.dhan.co/v2/ip/modifyIP", {}], ["POST", "https://auth.dhan.co/app/generateAccessToken", {}], ["POST", "https://auth.dhan.co/app/generate-consent", {}],
      ["POST", "https://api.dhan.co/v2/marketfeed/quote", { NSE_FNO: [42528] }], ["POST", "https://api.dhan.co/v2/charts/historical", intraday], ["GET", "https://api.dhan.co/v2/instrument/NSE_FNO"],
      ["POST", "https://api.dhan.co/v2/profile"], ["POST", "https://api.dhan.co/v2/RenewToken"], ["GET", "https://api.dhan.co/v2/profile", {}], ["GET", "https://api.dhan.co/v2/charts/intraday"], ["GET", "https://api.dhan.co/v2/optionchain"],
      ["GET", "http://api.dhan.co/v2/profile"], ["GET", "https://api.dhan.co.evil.test/v2/profile"], ["GET", "https://sandbox.dhan.co/v2/profile"], ["GET", "https://user:pw@api.dhan.co/v2/profile"], ["GET", "https://api.dhan.co:8443/v2/profile"],
      ["GET", "https://api.dhan.co/v2/profile?x=1"], ["GET", "https://api.dhan.co/v2/profile?"], ["GET", "https://api.dhan.co/v2/profile#x"], ["GET", "https://api.dhan.co/v2/profile/"], ["GET", "https://api.dhan.co/v2/../v2/orders"], ["GET", "https://API.DHAN.CO/v2/profile"], ["GET", "not a url"],
      ["POST", "https://api.dhan.co/v2/charts/intraday", { ...intraday, transactionType: "BUY" }], ["POST", "https://api.dhan.co/v2/charts/intraday", { securityId: "13" }], ["POST", "https://api.dhan.co/v2/charts/intraday", { ...intraday, exchangeSegment: "NSE_FNO" }],
      ["POST", "https://api.dhan.co/v2/charts/intraday", { ...intraday, instrument: "OPTIDX" }], ["POST", "https://api.dhan.co/v2/charts/intraday", { ...intraday, interval: "3" }], ["POST", "https://api.dhan.co/v2/charts/intraday", { ...intraday, fromDate: "2026-11-13 09:15:00" }],
      ["POST", "https://api.dhan.co/v2/charts/intraday", { ...intraday, securityId: "13; drop" }], ["POST", "https://api.dhan.co/v2/charts/intraday", "not an object"], ["POST", "https://api.dhan.co/v2/charts/intraday"],
      ["POST", "https://api.dhan.co/v2/optionchain", { UnderlyingScrip: 13, UnderlyingSeg: "IDX_I" }], ["POST", "https://api.dhan.co/v2/optionchain", { UnderlyingScrip: "13", UnderlyingSeg: "IDX_I", Expiry: "2026-12-03" }],
      ["POST", "https://api.dhan.co/v2/optionchain", { UnderlyingScrip: 13, UnderlyingSeg: "NSE_EQ", Expiry: "2026-12-03" }], ["POST", "https://api.dhan.co/v2/optionchain/expirylist", { UnderlyingScrip: 13, UnderlyingSeg: "IDX_I", quantity: 75 }],
    ];
    for (const [m, u, b] of refused) expect(() => assertDhanDataRequest(m, u, b), `${m} ${u} ${JSON.stringify(b)}`).toThrow("NOT_ALLOWED");
  });
  it("every request the adapter sends is on the allow-list and carries the token only in the access-token header, with the headers each page documents", async () => {
    const { f, calls } = fake(healthy());
    const a = createDhanDataAdapter({ fetch: f, clock: fakeClock() });
    await a.test(ctx()); await a.candles(ctx(), "NSE:NIFTY 50", { intervalSeconds: 900, from: new Date(NOW.getTime() - 3 * 86_400_000), to: NOW }); await a.observe(ctx(), "NSE:NIFTY 50"); await a.optionData(ctx(), optionFeedQuery({})); await a.renew(ctx());
    expect(new Set(calls.map((c) => `${c.method} ${c.path}`))).toEqual(new Set(DHAN_DATA_ALLOWED.map((r) => `${r.method} ${r.path}`)));
    for (const c of calls) {
      expect(() => assertDhanDataRequest(c.method, c.url, c.body ?? undefined)).not.toThrow();
      expect([TOKEN, NEW_TOKEN]).toContain(c.headers["access-token"]); expect(c.url).not.toContain(TOKEN); expect(JSON.stringify(c.body)).not.toContain(TOKEN); expect(c.headers["authorization"]).toBeUndefined();
      if (c.path.startsWith("/v2/optionchain")) expect(c.headers["client-id"]).toBe(CLIENT); else expect(c.headers["client-id"]).toBeUndefined();
      if (c.path === "/v2/RenewToken") expect(c.headers["dhanclientid"]).toBe(CLIENT); else expect(c.headers["dhanclientid"]).toBeUndefined();
    }
  });
  it("the manifest keeps the Client ID as plain configuration and the token as a write-only secret; nothing asks for a password, PIN or TOTP; no order capability", () => {
    expect(DHAN_DATA_MANIFEST).toMatchObject({ id: "dhan-data", category: "MARKET_DATA", hubSupport: "FULL", tokenLifetime: { field: "access_token", hours: 24 } });
    expect(DHAN_DATA_MANIFEST.fields.map((x) => [x.key, x.secret, x.required])).toEqual([["client_id", false, true], ["access_token", true, true]]);
    expect(DHAN_DATA_MANIFEST.fields.find((x) => x.key === "access_token")?.hint).toBe("LAST4");
    expect(JSON.stringify(DHAN_DATA_MANIFEST.fields.map((x) => x.key))).not.toMatch(/password|pin|totp|secret_key|api_secret/i); expect(DHAN_DATA_MANIFEST.login).toBeUndefined();
    expect(validateConfig(DHAN_DATA_MANIFEST, { client_id: CLIENT })).toMatchObject({ ok: true, complete: true }); expect(validateConfig(DHAN_DATA_MANIFEST, { client_id: "abc" }).ok).toBe(false);
    expect(validateConfig(DHAN_DATA_MANIFEST, { client_id: CLIENT, access_token: TOKEN }).ok).toBe(false); // the token is never plain configuration
    expect(validateSecret(DHAN_DATA_MANIFEST, { access_token: TOKEN }).ok).toBe(true); expect(validateSecret(DHAN_DATA_MANIFEST, { access_token: TOKEN, pin: "123456" }).ok).toBe(false);
    const a = createDhanDataAdapter();
    expect([isCandleCapable(a), isOptionDataCapable(a), isMarketDataCapable(a), isRenewCapable(a)]).toEqual([true, true, true, true]);
    expect(Object.keys(a).sort()).toEqual(["candles", "manifest", "observe", "optionData", "renew", "test"]); // no order, account or sign-in method exists
  });
  it("the three Dhan security IDs are confirmed, each with its official source (NIFTY 13 on Dhan's pages; BANKNIFTY 25 and SENSEX 51 on Dhan's own index list); anything else is never requested", async () => {
    expect(CANONICAL_INDICES.map((i) => [i.id, i.providers.dhan?.key, i.providers.dhan?.verified])).toEqual([["NSE:NIFTY 50", "13", true], ["NSE:NIFTY BANK", "25", true], ["BSE:SENSEX", "51", true]]);
    expect(CANONICAL_INDICES[0]?.providers.dhan?.basis).toContain("13 and IDX_I for NIFTY");
    for (const i of CANONICAL_INDICES.slice(1)) { expect(i.providers.dhan?.basis, i.id).toContain("api.dhan.co/v2/instrument/IDX_I"); expect(i.providers.dhan?.basis, i.id).toContain(`INDEX,${i.providers.dhan?.key},`); }
    const { f, calls } = fake(healthy()), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() });
    for (const id of ["NSE:RELIANCE", "NSE:FINNIFTY", "13", ""]) {
      expect(await a.candles(ctx(), id, { intervalSeconds: 900, from: new Date(NOW.getTime() - 86_400_000), to: NOW })).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
      expect(await a.observe(ctx(), id)).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    }
    expect(calls).toHaveLength(0);
  });
  it("every index is asked in the index segment IDX_I as an INDEX, SENSEX included (its row in Dhan's list is EXCH_ID BSE, SEGMENT I)", async () => {
    const { f, calls } = fake(healthy()), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() });
    for (const id of ["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"]) { expect((await a.candles(ctx(), id, { intervalSeconds: 900, from: new Date(NOW.getTime() - 86_400_000), to: NOW })).ok, id).toBe(true); expect((await a.observe(ctx(), id)).ok, id).toBe(true); }
    expect(calls.map((c) => c.body?.["securityId"])).toEqual(["13", "13", "25", "25", "51", "51"]);
    for (const c of calls) expect(c.body).toMatchObject({ exchangeSegment: "IDX_I", instrument: "INDEX", oi: "false" });
    expect(JSON.stringify(calls.map((c) => c.body))).not.toMatch(/BSE_|NSE_/);
  });
});

describe("the documented error codes and shapes", () => {
  it("maps Dhan's codes to fixed codes, a code winning over the HTTP status; an answer that says it failed is never data; the provider's text is never passed on", () => {
    expect(dhanFailure(200, { open: [] })).toBeNull(); expect(dhanFailure(200, { data: {}, status: "success" })).toBeNull();
    expect(dhanFailure(401, { errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "secret text" })).toBe("AUTH_FAILED");
    expect(dhanFailure(400, { errorCode: "807" })).toBe("CREDENTIAL_EXPIRED"); expect(dhanFailure(400, { errorCode: 809 })).toBe("AUTH_FAILED"); expect(dhanFailure(401, null)).toBe("CREDENTIAL_EXPIRED");
    expect(dhanFailure(400, { errorCode: "DH-902" })).toBe("PERMISSION_DENIED"); expect(dhanFailure(200, { status: "failed", data: { "806": "Data APIs not Subscribed" } })).toBe("PERMISSION_DENIED"); expect(dhanFailure(403, null)).toBe("PERMISSION_DENIED");
    expect(dhanFailure(200, { status: "failure", errorType: "RATE_LIMIT_ERROR", errorCode: "RL001", errorMessage: "Too many requests." })).toBe("RATE_LIMITED"); expect(dhanFailure(429, null)).toBe("RATE_LIMITED"); expect(dhanFailure(400, { errorCode: "805" })).toBe("RATE_LIMITED");
    expect(dhanFailure(500, null)).toBe("SERVER_ERROR"); expect(dhanFailure(400, { errorCode: "DH-908" })).toBe("SERVER_ERROR"); expect(dhanFailure(400, { errorCode: "DH-905" })).toBe("BAD_RESPONSE"); expect(dhanFailure(200, { status: "failed" })).toBe("BAD_RESPONSE");
  });
  it("candles: lists of equal length with whole epoch-second timestamps; anything else is refused whole", () => {
    expect(parseDhanCandles(candles(["2026-12-03T03:45:00Z", "2026-12-03T04:00:00Z"]))).toEqual([{ openMs: Date.parse("2026-12-03T03:45:00Z"), bar: { o: 24_595, h: 24_610, l: 24_590, c: 24_600, v: 0 } }, { openMs: Date.parse("2026-12-03T04:00:00Z"), bar: { o: 24_595, h: 24_610, l: 24_590, c: 24_601, v: 0 } }]);
    expect(parseDhanCandles({ open: [], high: [], low: [], close: [], volume: [], timestamp: [] })).toEqual([]);
    const ok = candles(["2026-12-03T03:45:00Z", "2026-12-03T04:00:00Z"]);
    for (const bad of [{ ...ok, timestamp: [sec("2026-12-03T03:45:00Z")] }, { ...ok, close: [1] }, { ...ok, timestamp: undefined }, { ...ok, timestamp: [Date.parse("2026-12-03T03:45:00Z"), Date.parse("2026-12-03T04:00:00Z")] /* milliseconds */ }, { ...ok, timestamp: ["2026-12-03T09:15:00+05:30", "x"] },
      { ...ok, timestamp: [1_449_100_000.5, 1_449_100_900] }, { ...ok, high: [Number.NaN, 1] }, { ...ok, low: ["24590", 1] }, { ...ok, volume: [-1, 0] }, { ...ok, volume: [0] }, { ...ok, volume: "none" }]) expect(parseDhanCandles(bad as Record<string, unknown>), JSON.stringify(bad)).toBeNull();
    expect(parseDhanCandles({ ...ok, volume: undefined })?.[0]?.bar.v).toBeNull(); // a missing volume is "not published", never zero
  });
  it("the renewed token's expiryTime without a zone is read as IST (the earliest plausible instant); a zone is honoured; anything else is not a time", () => {
    expect(parseDhanExpiryTime("2026-12-04T09:00:00.000")).toBe(Date.parse("2026-12-04T03:30:00Z")); expect(parseDhanExpiryTime("2026-12-04T09:00:00")).toBe(Date.parse("2026-12-04T03:30:00Z"));
    expect(parseDhanExpiryTime("2026-12-04T09:00:00Z")).toBe(Date.parse("2026-12-04T09:00:00Z")); expect(parseDhanExpiryTime("2026-12-04T09:00:00.000+05:30")).toBe(Date.parse("2026-12-04T03:30:00Z"));
    for (const bad of ["04/12/2026 09:00", "tomorrow", "", 1_796_000_000, null, undefined, "2026-13-45T99:00:00"]) expect(parseDhanExpiryTime(bad), String(bad)).toBeNull();
  });
});

describe("price bars for the owner feed", () => {
  it("ONE intraday request for the index, from the first day wanted to the day AFTER the newest (the documented sample), mapped to +05:30 bars with the forming bar dropped", async () => {
    const { f, calls } = fake(healthy()), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() });
    const r = await a.candles(ctx(), "NSE:NIFTY 50", { intervalSeconds: 900, from: new Date("2026-11-13T05:00:00Z"), to: NOW });
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([["POST", "/v2/charts/intraday", { securityId: "13", exchangeSegment: "IDX_I", instrument: "INDEX", interval: "15", oi: "false", fromDate: "2026-11-13", toDate: "2026-12-04" }]]);
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.bars.map((b) => b.t)).toEqual(["2026-12-02T15:15:00+05:30", "2026-12-03T09:15:00+05:30", "2026-12-03T09:30:00+05:30", "2026-12-03T09:45:00+05:30", "2026-12-03T10:00:00+05:30", "2026-12-03T10:15:00+05:30"]);
    expect(r.openBarDropped).toBe(true); // the 10:30 bar is still forming at 10:30
    expect(r.bars[0]).toEqual({ t: "2026-12-02T15:15:00+05:30", o: 24_595, h: 24_610, l: 24_590, c: 24_600, v: 0 });
  });
  it("a long range is read in windows of at most 85 days (Dhan documents 90 days per request); an interval Dhan does not document, or a reversed range, is refused before any request", async () => {
    const { f, calls } = fake(healthy()), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() });
    expect((await a.candles(ctx(), "NSE:NIFTY 50", { intervalSeconds: 900, from: new Date("2026-06-01T05:00:00Z"), to: NOW })).ok).toBe(true);
    const asked = calls.map((c) => [c.body?.["fromDate"], c.body?.["toDate"]]);
    expect(asked).toEqual([["2026-06-01", "2026-08-25"], ["2026-08-25", "2026-11-18"], ["2026-11-18", "2026-12-04"]]);
    for (const [from, to] of asked) expect((Date.parse(String(to)) - Date.parse(String(from))) / 86_400_000).toBeLessThanOrEqual(90);
    const n = calls.length;
    for (const q of [{ intervalSeconds: 180, from: new Date(NOW.getTime() - 86_400_000), to: NOW }, { intervalSeconds: 86_400, from: new Date(NOW.getTime() - 5 * 86_400_000), to: NOW }, { intervalSeconds: 900, from: NOW, to: new Date(NOW.getTime() - 1) }, { intervalSeconds: 900, from: new Date("2015-01-01T00:00:00Z"), to: NOW }])
      expect(await a.candles(ctx(), "NSE:NIFTY 50", q)).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" });
    expect(calls.length).toBe(n);
  });
  it("one malformed candle fails the whole series; a refused token, a missing Data API plan and a rate limit come back as fixed codes", async () => {
    const run = async (answer: () => Response) => { const { f } = fake(answer), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() }); return a.candles(ctx(), "NSE:NIFTY 50", { intervalSeconds: 900, from: new Date(NOW.getTime() - 86_400_000), to: NOW }); };
    const broken = candles(["2026-12-03T03:45:00Z", "2026-12-03T04:00:00Z"]); (broken["close"] as unknown[])[1] = "24601";
    expect(await run(() => json(broken))).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE" });
    expect(await run(() => json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "expired" }, 401))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" });
    expect(await run(() => json({ errorType: "Invalid_Access", errorCode: "DH-902", errorMessage: "not subscribed" }, 400))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" });
    expect(await run(() => json({ status: "failure", errorType: "RATE_LIMIT_ERROR", errorCode: "RL001", errorMessage: "slow down" }, 429))).toMatchObject({ ok: false, errorCode: "RATE_LIMITED" });
    expect(await run(() => new Response("<html>gateway</html>", { status: 502 }))).toMatchObject({ ok: false, errorCode: "SERVER_ERROR" });
    expect(await run(() => new Response("not json", { status: 200 }))).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE" });
  });
  it("the owner feed writes the engines' own snapshot from Dhan bars for all three indices, one request each", async () => {
    const { f, calls } = fake(healthy()), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() }), written: Record<string, string> = {};
    const canonical: Record<string, string> = { "NSE:NIFTY": "NSE:NIFTY 50", "NSE:BANKNIFTY": "NSE:NIFTY BANK", "BSE:SENSEX": "BSE:SENSEX" };
    const source = { provider: "dhan-data", bars: async (q: { instrument: string; intervalSeconds: number; from: Date; to: Date }): Promise<FeedBar[]> => { const r = await a.candles(ctx(), canonical[q.instrument] as string, q); if (!r.ok) throw new Error(r.errorCode); return r.bars; } };
    const out = await refreshOwnerFeed({ scope: SCOPE, userId: OWNER, source, instruments: Object.keys(canonical), intervalSeconds: 900, lookbackBars: 20 * 96, maxBarAgeSeconds: 4 * 86_400, now: NOW, write: async (name, text) => { written[name] = text; } });
    expect(out).toMatchObject({ status: "WRITTEN", provider: "dhan-data" }); if (out.status !== "WRITTEN") return;
    expect(out.instruments.map((i) => [i.instrument, i.status, i.bars])).toEqual([["NSE:NIFTY", "OK", 6], ["NSE:BANKNIFTY", "OK", 6], ["BSE:SENSEX", "OK", 6]]);
    const doc = JSON.parse(written["ohlc"] as string) as { source: string; series: Record<string, unknown> }; expect(doc.source).toBe("dhan-data-owner-feed"); expect(Object.keys(doc.series)).toEqual(["NSE:NIFTY", "NSE:BANKNIFTY", "BSE:SENSEX"]); expect(() => parseOhlcFile(doc)).not.toThrow();
    expect(calls.map((c) => [c.path, c.body?.["securityId"], c.body?.["exchangeSegment"]])).toEqual([["/v2/charts/intraday", "13", "IDX_I"], ["/v2/charts/intraday", "25", "IDX_I"], ["/v2/charts/intraday", "51", "IDX_I"]]);
  });
});

describe("option data: the documented spacing, the provider's own time, the engines' formats", () => {
  const read = async (route: (c: Call) => Response, o: { now?: Date; env?: Record<string, string> } = {}) => {
    const clock = fakeClock(), { f, calls } = fake(route, clock), a = createDhanDataAdapter({ fetch: f, clock });
    const q = optionFeedQuery(o.env ?? {}), r = await a.optionData(ctx(o.now ?? NOW), q);
    return { r, calls, clock, q };
  };
  it("one read, per underlying (NIFTY, then BANKNIFTY): the index's one-minute bars, the expiry list, then one chain per nearest expiry; three documents in the Kite path's formats and keys, stamped with the provider's time", async () => {
    const { r, calls, q } = await read(healthy());
    const perUnderlying = (scrip: number): unknown[] => [["/v2/charts/intraday", String(scrip), "1"], ["/v2/optionchain/expirylist", scrip, null], ["/v2/optionchain", scrip, "2026-12-03"], ["/v2/optionchain", scrip, "2026-12-10"]];
    expect(calls.map((c) => [c.path, c.body?.["securityId"] ?? c.body?.["UnderlyingScrip"], c.body?.["interval"] ?? c.body?.["Expiry"] ?? null])).toEqual([...perUnderlying(13), ...perUnderlying(25)]);
    expect(calls[0]?.body).toMatchObject({ securityId: "13", fromDate: "2026-12-03", toDate: "2026-12-04" }); expect(calls[2]?.body).toEqual({ UnderlyingScrip: 13, UnderlyingSeg: "IDX_I", Expiry: "2026-12-03" }); expect(calls[6]?.body).toEqual({ UnderlyingScrip: 25, UnderlyingSeg: "IDX_I", Expiry: "2026-12-03" });
    expect(r.ok).toBe(true); if (!r.ok) return;
    const each = 2 * (2 * q.quoteStrikesEachSide + 1) * 2;
    expect(r.requests).toBe(8); expect(r.requests).toBeLessThanOrEqual(10); // what the hub's answer may carry
    expect(r.underlyings).toEqual([{ underlying: "NIFTY", status: "OK", detail: null, expiries: ["2026-12-03", "2026-12-10"], contracts: each }, { underlying: "BANKNIFTY", status: "OK", detail: null, expiries: ["2026-12-03", "2026-12-10"], contracts: each }]);
    expect(r.kinds.map((k) => [k.kind, k.status])).toEqual([["instrument-reference", "omitted"], ["quotes", "included"], ["option-quotes", "included"], ["option-chain", "included"]]);
    expect(r.kinds[0]?.missing).toEqual([{ reason: "LOT_SIZE_NOT_PUBLISHED_BY_DHAN_OPTION_CHAIN", count: 1 }]); expect(r.documents["instrument-reference"]).toBeUndefined(); // a reference without lot sizes would stop every option signal
    const AT = "2026-12-03T04:59:00.000Z"; // the end of the newest completed one-minute bar: the provider's own time, never TWINS's clock
    for (const kind of ["quotes", "option-quotes", "option-chain"] as const) { const doc = r.documents[kind] as Record<string, unknown>; expect(doc["as_of"]).toBe(AT); expect(doc["source"]).toBe("dhan-option-chain"); expect(() => SNAPSHOT_SPECS.find((s) => s.kind === kind)?.parse(doc)).not.toThrow(); }
    const quotes = (r.documents["quotes"] as { quotes: Record<string, Record<string, unknown>> }).quotes, opt = (r.documents["option-quotes"] as { quotes: Record<string, Record<string, unknown>> }).quotes, chains = (r.documents["option-chain"] as { chains: Record<string, { underlying_price: number; as_of: string; rows: Array<Record<string, unknown>> }> }).chains;
    expect(quotes["NSE:NIFTY"]).toEqual({ bid: null, ask: null, last: 24_812.4, volume: null, avg_volume: null, open_interest: null, bid_depth: null, ask_depth: null, as_of: AT });
    expect(quotes["NSE:NIFTY:2026-12-03:24800:CE"]).toEqual({ bid: 131.5, ask: 132.5, last: 132, volume: 112_345_000, avg_volume: null, open_interest: 6_234_500, bid_depth: 1125, ask_depth: 750, as_of: AT });
    expect(opt["NSE:NIFTY:2026-12-03:24800:PE"]).toEqual({ premium: 108, bid: 107.5, ask: 108.5, iv: null, iv_previous: null, delta: null, gamma: null, theta: null, vega: null, open_interest: 6_234_500, volume: 112_345_000, underlying_price: 24_812.4, as_of: AT }); // Dhan's IV and greeks are not written until their units are confirmed
    expect(Object.keys(chains)).toEqual(["NSE:NIFTY:2026-12-03", "NSE:NIFTY:2026-12-10", "NSE:BANKNIFTY:2026-12-03", "NSE:BANKNIFTY:2026-12-10"]);
    expect(quotes["NSE:BANKNIFTY"]).toMatchObject({ last: BANK_SPOT, bid: null, ask: null, as_of: AT }); expect(Object.keys(quotes)).toHaveLength(2 + 2 * each); expect(Object.keys(opt)).toHaveLength(2 * each);
    expect(quotes["NSE:BANKNIFTY:2026-12-10:52100:CE"]).toMatchObject({ last: 161, bid: 160.5, ask: 161.5, open_interest: 6_234_500, as_of: AT }); expect(opt["NSE:BANKNIFTY:2026-12-10:52100:CE"]).toMatchObject({ premium: 161, underlying_price: BANK_SPOT, iv: null, delta: null });
    const bank = chains["NSE:BANKNIFTY:2026-12-03"]; expect(bank?.underlying_price).toBe(BANK_SPOT); expect(bank?.rows).toHaveLength((2 * q.chainStrikesEachSide + 1) * 2); expect(bank?.rows[0]).toMatchObject({ strike: 52_100 - q.chainStrikesEachSide * 100, option_type: "CE" });
    const first = chains["NSE:NIFTY:2026-12-03"]; expect(first?.underlying_price).toBe(24_812.4); expect(first?.rows).toHaveLength((2 * q.chainStrikesEachSide + 1) * 2); expect(first?.rows[0]).toEqual({ strike: 24_800 - q.chainStrikesEachSide * 50, option_type: "CE", iv: null, open_interest: 6_234_500, volume: 112_345_000 });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
  it("option-chain requests are at least three seconds apart (the documented limit), with no real waiting in this test; the spacing also holds between two reads", async () => {
    const clock = fakeClock(), { f, calls } = fake(healthy(), clock), a = createDhanDataAdapter({ fetch: f, clock });
    await a.optionData(ctx(), optionFeedQuery({})); await a.optionData(ctx(), optionFeedQuery({}));
    const chainCalls = calls.filter((c) => c.path.startsWith("/v2/optionchain"));
    expect(chainCalls).toHaveLength(12); // two reads x two underlyings x (the expiry list + two chains)
    for (let i = 1; i < chainCalls.length; i += 1) expect((chainCalls[i] as Call).at - (chainCalls[i - 1] as Call).at, `gap before request ${i}`).toBeGreaterThanOrEqual(3_000);
    expect(DHAN_MIN_GAP_MS.chain).toBeGreaterThanOrEqual(3_000); expect(clock.slept.filter((ms) => ms > 2_000).length).toBe(11);
    const eightSeconds = chainCalls.map((c) => chainCalls.filter((x) => x.at >= c.at && x.at < c.at + 8_000).length); expect(Math.max(...eightSeconds)).toBeLessThanOrEqual(3); // far inside "10 unique scrips per 8 seconds"
  });
  it("a pacer serialises its callers and waits on the injected clock only", async () => {
    const clock = fakeClock(5_000), p = new DhanPacer(clock), at: number[] = [];
    await Promise.all([1, 2, 3].map(() => p.acquire("chain").then(() => { at.push(clock.now()); })));
    expect(at).toEqual([5_000, 5_000 + DHAN_MIN_GAP_MS.chain, 5_000 + 2 * DHAN_MIN_GAP_MS.chain]); expect(clock.slept).toEqual([DHAN_MIN_GAP_MS.chain, DHAN_MIN_GAP_MS.chain]);
  });
  it("a closed market writes NOTHING: no completed one-minute bar today, or one older than the quote age limit, and no chain is even requested", async () => {
    for (const [route, detail] of [[healthy({ minuteEnd: "2026-12-03T04:10:00Z" }), "stale"], [(c: Call) => (c.path === "/v2/charts/intraday" ? json(candles([])) : healthy()(c)), "no_upstream_timestamp"]] as const) {
      const { r, calls } = await read(route);
      expect(r.ok).toBe(true); if (!r.ok) continue;
      expect(r.underlyings).toEqual([{ underlying: "NIFTY", status: "NO_INDEX_QUOTE", detail, expiries: [], contracts: 0 }, { underlying: "BANKNIFTY", status: "NO_INDEX_QUOTE", detail, expiries: [], contracts: 0 }]);
      expect(Object.keys(r.documents)).toEqual([]); expect(calls.map((c) => [c.path, c.body?.["securityId"]])).toEqual([["/v2/charts/intraday", "13"], ["/v2/charts/intraday", "25"]]); // one look at each index, and no option-chain request at all
      const out = await refreshOwnerOptionFeed({ scope: SCOPE, userId: OWNER, source: { provider: "dhan-data", read: async () => r }, query: optionFeedQuery({}), now: NOW, write: async () => { throw new Error("nothing may be written"); } });
      expect(out.status).toBe("NOTHING_USABLE");
    }
    const weekend = await read(healthy({ minuteEnd: "2026-12-04T09:59:00Z" }), { now: new Date("2026-12-05T05:00:00Z") }); // Saturday: Friday's bars are not today's
    expect(weekend.r.ok && weekend.r.underlyings.map((u) => u.status)).toEqual(["NO_INDEX_QUOTE", "NO_INDEX_QUOTE"]); expect(weekend.calls.map((c) => c.path)).toEqual(["/v2/charts/intraday", "/v2/charts/intraday"]);
  });
  it("the owner option feed accepts and writes exactly the three documents; a bar still forming is never the time", async () => {
    const { r } = await read(healthy({ minuteEnd: "2026-12-03T05:00:30Z" })); // the newest bar ends 30 seconds in the future: it is forming, the one before is used
    expect(r.ok && (r.documents["quotes"] as Record<string, unknown>)["as_of"]).toBe("2026-12-03T04:59:30.000Z");
    const written: string[] = [], out = await refreshOwnerOptionFeed({ scope: SCOPE, userId: OWNER, source: { provider: "dhan-data", read: async () => r as OptionDataResult }, query: optionFeedQuery({}), now: NOW, write: async (kind) => { written.push(kind); } });
    expect(out.status).toBe("WRITTEN"); expect(written).toEqual(["quotes", "option-quotes", "option-chain"]);
  });
  it("no expiry listed today or later, an unusable chain answer, a refused token and a missing Data API plan are each said plainly", async () => {
    const none = await read(healthy({ expiries: ["2026-11-26", "2026-12-02"] }));
    expect(none.r.ok && none.r.underlyings[0]).toMatchObject({ status: "NO_EXPIRY_LISTED" }); expect(none.calls.some((c) => c.path === "/v2/optionchain")).toBe(false);
    expect((await read(healthy({ chainFor: () => ({ data: { last_price: 0, oc: {} }, status: "success" }) }))).r).toMatchObject({ ok: false, stage: "OPTION_QUOTES", errorCode: "BAD_RESPONSE" });
    expect((await read((c) => (c.path === "/v2/optionchain/expirylist" ? json({ data: ["03-12-2026"], status: "success" }) : healthy()(c)))).r).toMatchObject({ ok: false, stage: "INSTRUMENTS", errorCode: "BAD_RESPONSE" });
    expect((await read(() => json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "expired" }, 401))).r).toMatchObject({ ok: false, stage: "INDEX_QUOTES", errorCode: "AUTH_FAILED" });
    expect((await read((c) => (c.path.startsWith("/v2/optionchain") ? json({ status: "failed", data: { "806": "Data APIs not Subscribed" } }, 400) : healthy()(c)))).r).toMatchObject({ ok: false, stage: "INSTRUMENTS", errorCode: "PERMISSION_DENIED" });
    const bad = await a(); expect(bad).toMatchObject({ ok: false, stage: "REQUEST", errorCode: "NOT_SUPPORTED" });
    async function a() { const { f } = fake(healthy()), ad = createDhanDataAdapter({ fetch: f, clock: fakeClock() }); return ad.optionData(ctx(), { ...optionFeedQuery({}), underlyings: ["NIFTY", "RELIANCE"] }); }
  });
  it("an underlying whose security ID is not confirmed is reported and NEVER requested, while the confirmed one is still read; one underlying failing on the provider fails the read", async () => {
    const clock = fakeClock(), { f, calls } = fake(healthy(), clock), client = createDhanDataClient({ token: TOKEN, clientId: CLIENT, pacer: new DhanPacer(clock), fetch: f });
    const r = await readDhanOptionData(client, optionFeedQuery({}), () => NOW, (u) => (u === "NIFTY" ? 13 : null));
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.underlyings.map((u) => [u.underlying, u.status, u.detail])).toEqual([["NIFTY", "OK", null], ["BANKNIFTY", "NO_INDEX_QUOTE", "security_id_not_confirmed"]]);
    expect(r.requests).toBe(4); expect(calls.every((c) => (c.body?.["securityId"] ?? String(c.body?.["UnderlyingScrip"])) === "13")).toBe(true);
    expect(Object.keys((r.documents["option-chain"] as { chains: Record<string, unknown> }).chains)).toEqual(["NSE:NIFTY:2026-12-03", "NSE:NIFTY:2026-12-10"]);
    const bankDown = await read((c) => (c.path === "/v2/optionchain" && c.body?.["UnderlyingScrip"] === 25 ? new Response("bad gateway", { status: 502 }) : healthy()(c)));
    expect(bankDown.r).toMatchObject({ ok: false, stage: "OPTION_QUOTES", errorCode: "SERVER_ERROR" }); // nothing half-read is offered
  });
  it("a malformed leg is refused and counted, a strike listed twice is refused on both, a zero price is 'no price'; a chain with an unusable row is left out whole", () => {
    const p = parseDhanChain({ last_price: 24_812.4, oc: { "24800.000000": { ce: leg(140), pe: leg(125, { oi: -5 }) }, "24850.000000": { ce: leg(0, { top_bid_price: 0, top_ask_price: 0 }), pe: "none" }, "24900": { ce: leg(90) }, "24900.000000": { ce: leg(91) }, abc: { ce: leg(1) }, "24950.000000": { ce: leg(70, { last_price: "70" }) } } });
    expect(p?.spot).toBe(24_812.4); expect(p?.rejected).toBe(6); // the negative OI, the non-object leg, both copies of 24900 CE, the non-numeric strike, the string price
    expect(p?.legs).toEqual([{ strike: 24_800, optionType: "CE", last: 140, bid: 139.5, ask: 140.5, bidQty: 1125, askQty: 750, oi: 6_234_500, volume: 112_345_000 }, { strike: 24_850, optionType: "CE", last: null, bid: null, ask: null, bidQty: null, askQty: null, oi: 6_234_500, volume: 112_345_000 }]);
    for (const notAChain of [null, {}, { last_price: 24_800 }, { last_price: "24800", oc: { "24800": {} } }, { last_price: 24_800, oc: {} }, { last_price: -1, oc: { "24800": {} } }, []]) expect(parseDhanChain(notAChain), JSON.stringify(notAChain)).toBeNull();
  });
  it("a crossed quote in the chain's window leaves that chain out whole and is counted; the other expiry is still written", async () => {
    const { r } = await read(healthy({ chainFor: (e, scrip) => (scrip === 25 ? chain(BANK_SPOT, BANK_STRIKES) : chain(24_812.4, STRIKES, (oc) => { if (e === "2026-12-03") (oc["24800.000000"] as { ce: Record<string, unknown> }).ce = leg(140, { top_bid_price: 141, top_ask_price: 139 }); })) }));
    expect(r.ok).toBe(true); if (!r.ok) return;
    const chains = (r.documents["option-chain"] as { chains: Record<string, unknown> }).chains; expect(Object.keys(chains)).toEqual(["NSE:NIFTY:2026-12-10", "NSE:BANKNIFTY:2026-12-03", "NSE:BANKNIFTY:2026-12-10"]);
    expect(r.kinds.find((k) => k.kind === "option-chain")).toMatchObject({ requested: 4, included: 3, missing: [{ reason: "row_unusable", count: 1 }] });
    expect(r.kinds.find((k) => k.kind === "quotes")?.missing).toEqual([{ reason: "quote_crossed", count: 1 }]);
    expect((r.documents["quotes"] as { quotes: Record<string, unknown> }).quotes["NSE:NIFTY:2026-12-03:24800:CE"]).toBeUndefined();
  });
});

describe("the connection test and the observation", () => {
  it("the test is ONE read-only profile call: it proves the token, reports the token's own validity and the Data API plan, and never claims data is flowing", async () => {
    const { f, calls } = fake(healthy()), a = createDhanDataAdapter({ fetch: f, clock: fakeClock() });
    const t = await a.test(ctx());
    expect(t).toMatchObject({ ok: true, authenticated: true, receivingData: null, evidence: { dataPlan: "ACTIVE", tokenExpiry: "VALID" }, credentialExpiresAt: "2026-12-04T03:35:00.000Z" }); // "04/12/2026 09:05" read as IST
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v2/profile"]); expect(JSON.stringify(t)).not.toContain(TOKEN);
  });
  it("a profile without the fields the current page no longer shows still proves the token (no expiry is claimed); another account's token, an expired one and a refused one fail", async () => {
    const run = async (answer: () => Response, c = ctx()) => { const { f } = fake(answer); return createDhanDataAdapter({ fetch: f, clock: fakeClock() }).test(c); };
    const bare = await run(() => json({ activeSegment: "Equity" })); expect(bare).toMatchObject({ ok: true, authenticated: true, evidence: { dataPlan: "UNKNOWN", tokenExpiry: "UNKNOWN" } }); expect(bare.credentialExpiresAt).toBeUndefined();
    expect(await run(() => json({ dhanClientId: CLIENT, dataPlan: "Deactive" }))).toMatchObject({ ok: true, evidence: { dataPlan: "INACTIVE" } });
    expect(await run(() => json({ dhanClientId: "1999999999", tokenValidity: "04/12/2026 09:05" }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", authenticated: false });
    expect(await run(() => json({ dhanClientId: CLIENT, tokenValidity: "03/12/2026 10:00" }))).toMatchObject({ ok: false, errorCode: "CREDENTIAL_EXPIRED" });
    expect(await run(() => json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "x" }, 401))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" });
    expect(await run(() => json({}), ctx(NOW, "short"))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" }); expect(await run(() => json({}), ctx(NOW, TOKEN, "not-a-number"))).toMatchObject({ ok: false, errorCode: "AUTH_FAILED" });
  });
  it("observe: the close of the newest completed one-minute bar at the moment it ended, labelled DELAYED; an old bar is STALE, none is unusable", async () => {
    const one = async (route: (c: Call) => Response) => { const { f } = fake(route); return createDhanDataAdapter({ fetch: f, clock: fakeClock() }).observe(ctx(), "NSE:NIFTY 50"); };
    const o = await one(healthy()); expect(o.ok).toBe(true); if (!o.ok) return;
    expect(o.observation).toMatchObject({ provider: "dhan", providerInstrumentId: "13", canonicalInstrumentId: "NSE:NIFTY 50", type: "QUOTE", provenance: "DELAYED", quality: "VALID", exchangeTimestamp: "2026-12-03T04:59:00.000Z" }); expect(o.observation.values.last).toBe("24604");
    const old = await one(healthy({ minuteEnd: "2026-12-03T04:30:00Z" })); expect(old.ok && old.observation.quality).toBe("STALE");
    const none = await one((c) => (c.path === "/v2/charts/intraday" ? json(candles([])) : healthy()(c))); expect(none.ok && none.observation.quality).toBe("INVALID");
  });
});

describe("the renewal: nothing replaces the old token unless the new one is proven", () => {
  const renewed = (o: Record<string, unknown> = {}) => ({ dhanClientId: CLIENT, dhanClientName: "JOHN DOE", dhanClientUcc: "ABCD12345E", givenPowerOfAttorney: true, accessToken: NEW_TOKEN, expiryTime: "2026-12-04T10:30:00.000", ...o });
  const run = async (route: (c: Call) => Response, clock = fakeClock()) => { const { f, calls } = fake(route, clock); return { r: await createDhanDataAdapter({ fetch: f, clock }).renew(ctx()), calls, clock }; };
  it("success: ONE RenewToken call with the stored token, then the NEW token is proven with the profile call; the answer names the earliest expiry the provider stated", async () => {
    const { r, calls } = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : c.headers["access-token"] === NEW_TOKEN ? json({ dhanClientId: CLIENT, tokenValidity: "04/12/2026 10:29", dataPlan: "Active" }) : json({}, 401)));
    expect(calls.map((c) => [c.method, c.path, c.headers["access-token"] === NEW_TOKEN ? "new" : "old"])).toEqual([["GET", "/v2/RenewToken", "old"], ["GET", "/v2/profile", "new"]]);
    expect(r).toMatchObject({ ok: true, secret: { access_token: NEW_TOKEN }, credentialExpiresAt: "2026-12-04T04:59:00.000Z" }); // the profile's 10:29 IST is earlier than the renewal's 10:30 IST
    const noTimes = await run((c) => (c.path === "/v2/RenewToken" ? json({ accessToken: NEW_TOKEN }) : json({ activeSegment: "Equity" })));
    expect(noTimes.r.ok).toBe(true); expect(noTimes.r.ok && noTimes.r.credentialExpiresAt).toBeUndefined(); // no time stated: the documented 24 hours is applied by the caller, nothing is invented here
  });
  it("a malformed renewal answer (no token, not a token, another account's) returns NOTHING to store and the new token is never tried", async () => {
    for (const body of [{}, { accessToken: 12345 }, { accessToken: "short" }, { accessToken: `has space ${"x".repeat(40)}` }, renewed({ dhanClientId: "1999999999" }), { data: { accessToken: NEW_TOKEN } }]) {
      const { r, calls } = await run((c) => (c.path === "/v2/RenewToken" ? json(body) : json({ dhanClientId: CLIENT })));
      expect(r, JSON.stringify(body)).toMatchObject({ ok: false, stage: "RENEW", errorCode: "BAD_RESPONSE" }); expect("secret" in r).toBe(false); expect(calls.map((c) => c.path)).toEqual(["/v2/RenewToken"]);
    }
    const html = await run((c) => (c.path === "/v2/RenewToken" ? new Response("<html>login</html>", { status: 200 }) : json({}))); expect(html.r).toMatchObject({ ok: false, stage: "RENEW", errorCode: "BAD_RESPONSE" });
  });
  it("Dhan refuses the renewal (an expired token cannot be renewed): a fixed code, nothing to store", async () => {
    expect((await run(() => json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "Token expired" }, 401))).r).toMatchObject({ ok: false, stage: "RENEW", errorCode: "AUTH_FAILED" });
    expect((await run(() => json({ errorCode: "807" }, 400))).r).toMatchObject({ ok: false, stage: "RENEW", errorCode: "CREDENTIAL_EXPIRED" });
    expect((await run(() => { throw new TypeError("fetch failed"); })).r).toMatchObject({ ok: false, stage: "RENEW", errorCode: "NETWORK" });
  });
  it("a new token Dhan then REFUSES is not stored (not retried); one that cannot be checked is tried again, with no real waiting, and stored only once it is proven", async () => {
    const refused = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : json({ errorCode: "DH-901" }, 401)));
    expect(refused.r).toMatchObject({ ok: false, stage: "VERIFY", errorCode: "AUTH_FAILED" }); expect(refused.calls.filter((c) => c.path === "/v2/profile")).toHaveLength(1);
    const other = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : json({ dhanClientId: "1999999999" }))); expect(other.r).toMatchObject({ ok: false, stage: "VERIFY", errorCode: "PERMISSION_DENIED" });
    const down = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : new Response("bad gateway", { status: 502 })));
    expect(down.r).toMatchObject({ ok: false, stage: "VERIFY", errorCode: "SERVER_ERROR" }); expect(down.calls.filter((c) => c.path === "/v2/profile")).toHaveLength(DHAN_RENEW_VERIFY_TRIES); expect(down.calls.filter((c) => c.path === "/v2/RenewToken")).toHaveLength(1); // Dhan is asked to renew ONCE
    let tries = 0; const flaky = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : (tries += 1) < 3 ? new Response("", { status: 503 }) : json({ dhanClientId: CLIENT })));
    expect(flaky.r).toMatchObject({ ok: true, secret: { access_token: NEW_TOKEN } }); expect(flaky.clock.slept.filter((ms) => ms >= 1_000)).toEqual([1_000, 2_000]);
  });
  it("neither token ever appears in a log line, and a failed renewal's answer carries neither", async () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "info")].map((s) => s.mockImplementation(() => undefined));
    const ok = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : json({ dhanClientId: CLIENT }))), bad = await run((c) => (c.path === "/v2/RenewToken" ? json(renewed()) : json({ errorCode: "DH-901", errorMessage: NEW_TOKEN }, 401)));
    expect(JSON.stringify(bad.r)).not.toContain(NEW_TOKEN); expect(JSON.stringify(bad.r)).not.toContain(TOKEN); expect(JSON.stringify(ok.r)).not.toContain(TOKEN);
    for (const s of spies) { expect(JSON.stringify(s.mock.calls)).not.toContain(TOKEN); expect(JSON.stringify(s.mock.calls)).not.toContain(NEW_TOKEN); s.mockRestore(); }
  });
});

describe("the recorded expiry", () => {
  const at = new Date("2026-12-03T05:00:00.000Z"), fields = { access_token: "et42" };
  it("what Dhan reports wins; without it, the documented 24 hours from the moment the token was stored or renewed; a later passing test never extends it", () => {
    expect(expiryFor(DHAN_DATA_MANIFEST, fields, at, { credentialExpiresAt: "2026-12-04T03:35:00.000Z" })).toEqual({ at: new Date("2026-12-04T03:35:00.000Z"), basis: "PROVIDER_REPORTED" });
    expect(expiryFor(DHAN_DATA_MANIFEST, fields, at)).toEqual({ at: new Date("2026-12-04T05:00:00.000Z"), basis: "DOCUMENTED_VALIDITY" });
    expect(expiryFor(DHAN_DATA_MANIFEST, {}, new Date(at.getTime() + 6 * 3_600_000))).toBeNull(); // a test (no credential stored at that moment) records nothing new: the stored time stands
    expect(expiryFor({ tokenLifetime: { field: "access_token", hours: 0, source: "x" } }, fields, at)).toBeNull(); expect(expiryFor({ tokenLifetime: { field: "access_token", hours: 24, source: "x" } }, fields, new Date(Number.NaN))).toBeNull();
  });
});
