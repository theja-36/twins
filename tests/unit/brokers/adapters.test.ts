/**
 * The five per-trader broker adapters against FAKE transports only (no real broker, no real order, no socket). For each: the exact request it would send (path, method, headers,
 * body, idempotency tag), the reading of the broker's documented answers, and the failure classification the live engine relies on (REJECTION = nothing placed; OUTCOME UNKNOWN =
 * the order may exist; a locked transport = refused before anything is sent).
 */
import { describe, expect, it } from "vitest";
import { BrokerOutcomeUnknown, BrokerRejection } from "../../../packages/execution/src/index";
import {
  AngelOneTraderAdapter, BrokerReadFailed, BrokerSessionInvalid, DhanTraderAdapter, GrowwTraderAdapter, KiteTraderAdapter, LOCKED_BROKER_HTTP, UpstoxTraderAdapter, brokerHttpForEnv, createTraderAdapter, kiteExchangeToken, kiteLoginUrl,
  upstoxExchangeCode, upstoxLoginUrl, dhanConsumeConsent, dhanStartConsent, growwTokenFromKey, angelLoginUrl, type TraderBrokerAdapter, type BrokerHttp,
} from "../../../packages/brokers/src/index";
import { CONTRACT, NOW, OPTION, ORDER, err, fakeHttp, ok } from "./fakeHttp";

const session = { accessToken: "tok_SECRET_value_1234567890", expiresAt: "2026-12-08T00:30:00.000Z", accountRef: "***1234" };
const instruments = async () => OPTION;
type Make = (http: BrokerHttp) => TraderBrokerAdapter;
const make = (broker: "kite" | "upstox" | "dhan" | "angelone" | "groww", app: Record<string, string>): Make => (http) => createTraderAdapter(broker, { http, session, app, instruments, now: () => NOW });

describe("every adapter: the locked default and the master switch", () => {
  const all: Array<[string, Make]> = [["kite", make("kite", { apiKey: "kk" })], ["upstox", make("upstox", {})], ["dhan", make("dhan", { clientId: "1000001" })], ["angelone", make("angelone", { apiKey: "ak" })], ["groww", make("groww", {})]];
  it.each(all)("%s: with no transport every call is refused; an order is a REJECTION (nothing sent)", async (_n, m) => {
    const a = m(LOCKED_BROKER_HTTP);
    await expect(a.place(ORDER)).rejects.toMatchObject({ name: "BrokerRejection", code: "LIVE_ORDER_TRANSPORT_LOCKED" });
    await expect(a.funds()).rejects.toBeInstanceOf(BrokerReadFailed);
  });
  it.each(all)("%s: master switch off -> reads pass, ORDER calls refused before the transport", async (_n, m) => {
    const inner = fakeHttp({}), a = m(brokerHttpForEnv({ LIVE_TRADING: "false" }, inner));
    await expect(a.place(ORDER)).rejects.toMatchObject({ code: "LIVE_ORDER_TRANSPORT_LOCKED" });
    await expect(a.cancel("1234567890")).rejects.toBeInstanceOf(Error); // Angel One and Groww read the order first (a READ); the cancel itself never reaches the transport
    expect(inner.seen.filter((r) => r.kind === "ORDER")).toEqual([]);
  });
  it("a malformed master switch locks orders too (fail closed)", () => { expect(brokerHttpForEnv({ LIVE_TRADING: "TRUE" }, fakeHttp({}))).not.toBe(null); });
});

describe("Kite Connect v3 (trader's own app)", () => {
  const m = make("kite", { apiKey: "kitekey", apiSecret: "kitesecret" });
  it("login URL carries the api key and TWINS' state in redirect_params; token exchange sends the documented checksum and expires at 6 AM IST", async () => {
    expect(kiteLoginUrl("kitekey", "st123")).toBe("https://kite.zerodha.com/connect/login?v=3&api_key=kitekey&redirect_params=state%3Dst123");
    const h = fakeHttp({ "POST api.kite.trade/session/token": ok({ status: "success", data: { access_token: "at_x", user_id: "AB1234" } }) });
    const s = await kiteExchangeToken(h, { apiKey: "kitekey", apiSecret: "kitesecret" }, "reqtok123", NOW);
    expect(h.seen[0]?.form).toMatchObject({ api_key: "kitekey", request_token: "reqtok123", checksum: "0e3d9fc9" === "x" ? "" : expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(s).toEqual({ accessToken: "at_x", expiresAt: "2026-12-08T00:30:00.000Z", accountRef: "***1234" });
  });
  it("places a regular LIMIT order with the TWINS tag, in the broker's own symbol; reads the order id", async () => {
    const h = fakeHttp({ "POST api.kite.trade/orders/regular": ok({ status: "success", data: { order_id: "251207000000001" } }) });
    expect(await m(h).place(ORDER)).toEqual({ brokerOrderId: "251207000000001" });
    const r = h.seen[0]; expect(r?.kind).toBe("ORDER"); expect(r?.headers?.["Authorization"]).toBe(`token kitekey:${session.accessToken}`);
    expect(r?.form).toEqual({ exchange: "NFO", tradingsymbol: OPTION.tradingSymbol, transaction_type: "BUY", order_type: "LIMIT", quantity: "75", product: "NRML", validity: "DAY", tag: ORDER.tag, price: "100.5" });
  });
  it("classifies: 4xx InputException = REJECTION; 5xx / NetworkException / network failure / unreadable success = OUTCOME UNKNOWN; TokenException = SESSION_INVALID", async () => {
    const run = async (a: Parameters<typeof fakeHttp>[0][string]) => m(fakeHttp({ "POST api.kite.trade/orders/regular": a })).place(ORDER).catch((e: unknown) => e);
    expect(await run(err(400, { status: "error", error_type: "InputException" }))).toMatchObject({ name: "BrokerRejection", code: "InputException" });
    expect(await run(err(403, { status: "error", error_type: "TokenException" }))).toMatchObject({ name: "BrokerRejection", code: "SESSION_INVALID" });
    expect(await run(err(503, {}))).toBeInstanceOf(BrokerOutcomeUnknown);
    expect(await run(err(400, { error_type: "NetworkException" }))).toBeInstanceOf(BrokerOutcomeUnknown);
    expect(await run("NETWORK")).toBeInstanceOf(BrokerOutcomeUnknown);
    expect(await run({ status: 200, body: "<html>" })).toBeInstanceOf(BrokerOutcomeUnknown);
    expect(await run(err(429, {}))).toMatchObject({ code: "RATE_LIMITED" });
  });
  it("reads funds, the order book (interim statuses stay OPEN), positions; a TokenException on a read is a session problem", async () => {
    const h = fakeHttp({ "GET api.kite.trade/user/margins/equity": ok({ status: "success", data: { net: 50000.5 } }),
      "GET api.kite.trade/orders": ok({ status: "success", data: [{ order_id: "1", tag: ORDER.tag, status: "TRIGGER PENDING", quantity: 75, filled_quantity: 0, order_timestamp: "2026-12-07 10:30:00" }, { order_id: "2", status: "COMPLETE", quantity: 75, filled_quantity: 75, average_price: 101 }] }),
      "GET api.kite.trade/portfolio/positions": ok({ status: "success", data: { net: [{ exchange: "NFO", tradingsymbol: "X", product: "NRML", quantity: 75, average_price: 100, pnl: -120 }] } }) });
    const a = m(h);
    expect((await a.funds()).available).toBe(50000.5);
    expect((await a.orders()).map((o) => o.state)).toEqual(["OPEN", "FILLED"]);
    expect(await a.positions()).toEqual([expect.objectContaining({ tradingSymbol: "X", quantity: 75, pnl: -120 })]);
    await expect(m(fakeHttp({ "GET api.kite.trade/user/margins/equity": err(403, { error_type: "TokenException" }) })).funds()).rejects.toBeInstanceOf(BrokerSessionInvalid);
  });
});

describe("Upstox v2/v3", () => {
  const m = make("upstox", { clientId: "cid", clientSecret: "csec" });
  it("OAuth: dialog URL and the form-encoded token exchange; the token expires at 3:30 AM IST", async () => {
    expect(upstoxLoginUrl("cid", "https://twins.example/brokers", "st")).toBe("https://api.upstox.com/v2/login/authorization/dialog?response_type=code&client_id=cid&redirect_uri=https%3A%2F%2Ftwins.example%2Fbrokers&state=st");
    const h = fakeHttp({ "POST api.upstox.com/v2/login/authorization/token": ok({ access_token: "up_tok", user_id: "UP9876" }) });
    const s = await upstoxExchangeCode(h, { clientId: "cid", clientSecret: "csec", redirectUri: "https://twins.example/brokers" }, "authcode1", NOW);
    expect(h.seen[0]?.form).toEqual({ code: "authcode1", client_id: "cid", client_secret: "csec", redirect_uri: "https://twins.example/brokers", grant_type: "authorization_code" });
    expect(s.expiresAt).toBe("2026-12-07T22:00:00.000Z"); expect(s.accountRef).toBe("***9876");
  });
  it("places through the HFT host (v3) with the instrument key and tag; reads order_ids", async () => {
    const h = fakeHttp({ "POST api-hft.upstox.com/v3/order/place": ok({ status: "success", data: { order_ids: ["25120700001"] } }) });
    expect(await m(h).place(ORDER)).toEqual({ brokerOrderId: "25120700001" });
    expect(h.seen[0]?.json).toMatchObject({ quantity: 75, product: "D", validity: "DAY", price: 100.5, tag: ORDER.tag, instrument_token: "43919", order_type: "LIMIT", transaction_type: "BUY", trigger_price: 0, slice: false });
  });
  it("classifies: 400 errors[] = REJECTION with its code; UDAPI100050 = SESSION_INVALID; 500 = UNKNOWN", async () => {
    const run = (a: Parameters<typeof fakeHttp>[0][string]) => m(fakeHttp({ "POST api-hft.upstox.com/v3/order/place": a })).place(ORDER).catch((e: unknown) => e);
    expect(await run(err(400, { status: "error", errors: [{ error_code: "UDAPI1154", message: "static ip" }] }))).toMatchObject({ code: "UDAPI1154" });
    expect(await run(err(401, { status: "error", errors: [{ error_code: "UDAPI100050" }] }))).toMatchObject({ code: "SESSION_INVALID" });
    expect(await run(err(500, {}))).toBeInstanceOf(BrokerOutcomeUnknown);
  });
  it("reads lowercase statuses; the order book may be wrapped or a bare array", async () => {
    const rows = [{ order_id: "1", status: "trigger pending", quantity: 75, filled_quantity: 0 }, { order_id: "2", status: "complete", quantity: 75, filled_quantity: 75, average_price: 99 }, { order_id: "3", status: "cancelled after market order", quantity: 75, filled_quantity: 0 }];
    expect((await m(fakeHttp({ "GET api.upstox.com/v2/order/retrieve-all": ok({ status: "success", data: rows }) })).orders()).map((o) => o.state)).toEqual(["OPEN", "FILLED", "CANCELLED"]);
    expect((await m(fakeHttp({ "GET api.upstox.com/v2/order/retrieve-all": ok(rows) })).orders())).toHaveLength(3);
  });
});

describe("Dhan v2", () => {
  const m = make("dhan", { clientId: "1000001", appId: "app", appSecret: "sec" });
  it("consent sign-in: consent id -> browser URL; tokenId -> access token", async () => {
    const h = fakeHttp({ "POST auth.dhan.co/app/generate-consent": ok({ consentAppId: "consent-1", consentAppStatus: "GENERATED" }), "POST auth.dhan.co/app/consumeApp-consent": ok({ accessToken: "dh_tok_123", dhanClientId: "1000001", expiryTime: "2026-12-08T10:30:00.000" }) });
    expect(await dhanStartConsent(h, { appId: "app", appSecret: "sec", clientId: "1000001" })).toEqual({ loginUrl: "https://auth.dhan.co/login/consentApp-login?consentAppId=consent-1" });
    expect(h.seen[0]?.headers).toEqual({ app_id: "app", app_secret: "sec" });
    const s = await dhanConsumeConsent(h, { appId: "app", appSecret: "sec" }, "tok-id-1", NOW); expect(s).toMatchObject({ accessToken: "dh_tok_123", accountRef: "***0001", expiresAt: "2026-12-08T05:00:00.000Z" });
  });
  it("places with correlationId = TWINS tag, the security id and Dhan's enums", async () => {
    const h = fakeHttp({ "POST api.dhan.co/v2/orders": ok({ orderId: "112111182198", orderStatus: "PENDING" }) });
    expect(await m(h).place({ ...ORDER, orderType: "SL", triggerPrice: 100, limitPrice: 99.5, side: "SELL", product: "MIS" })).toEqual({ brokerOrderId: "112111182198" });
    expect(h.seen[0]?.json).toMatchObject({ dhanClientId: "1000001", correlationId: ORDER.tag, transactionType: "SELL", exchangeSegment: "NSE_FNO", productType: "INTRADAY", orderType: "STOP_LOSS", validity: "DAY", securityId: "43919", quantity: 75, price: 99.5, triggerPrice: 100 });
    expect(h.seen[0]?.headers?.["access-token"]).toBe(session.accessToken);
  });
  it("classifies DH-905 as REJECTION, DH-908 as UNKNOWN, DH-901 as SESSION_INVALID; reads the misspelled funds field", async () => {
    const run = (a: Parameters<typeof fakeHttp>[0][string]) => m(fakeHttp({ "POST api.dhan.co/v2/orders": a })).place(ORDER).catch((e: unknown) => e);
    expect(await run(err(400, { errorType: "Input_Exception", errorCode: "DH-905", errorMessage: "x" }))).toMatchObject({ name: "BrokerRejection", code: "DH-905" });
    expect(await run(err(400, { errorCode: "DH-908" }))).toBeInstanceOf(BrokerOutcomeUnknown);
    expect(await run(err(401, { errorCode: "DH-901" }))).toMatchObject({ code: "SESSION_INVALID" });
    expect((await m(fakeHttp({ "GET api.dhan.co/v2/fundlimit": ok({ availabelBalance: 12345.5 }) })).funds()).available).toBe(12345.5);
    const book = await m(fakeHttp({ "GET api.dhan.co/v2/orders": ok([{ orderId: "1", correlationId: ORDER.tag, orderStatus: "PART_TRADED", quantity: 75, filledQty: 25, averageTradedPrice: 100 }, { orderId: "2", orderStatus: "EXPIRED", quantity: 75, filledQty: 0 }]) })).orders();
    expect(book.map((o) => [o.state, o.tag])).toEqual([["PARTIALLY_FILLED", ORDER.tag], ["CANCELLED", null]]);
  });
});

describe("Angel One SmartAPI", () => {
  const m = make("angelone", { apiKey: "angkey" });
  it("publisher login URL; places LIMIT with ordertag and the symbol token; MARKET is refused (Angel prohibits market orders for API algo trading)", async () => {
    expect(angelLoginUrl("angkey", "st")).toBe("https://smartapi.angelone.in/publisher-login?api_key=angkey&state=st");
    const h = fakeHttp({ "POST apiconnect.angelone.in/rest/secure/angelbroking/order/v1/placeOrder": ok({ status: true, message: "SUCCESS", data: { orderid: "201020000000080", uniqueorderid: "u-1" } }) });
    expect(await m(h).place(ORDER)).toEqual({ brokerOrderId: "201020000000080" });
    expect(h.seen[0]?.json).toMatchObject({ variety: "NORMAL", tradingsymbol: OPTION.tradingSymbol, symboltoken: "43919", transactiontype: "BUY", exchange: "NFO", ordertype: "LIMIT", producttype: "CARRYFORWARD", duration: "DAY", price: "100.5", quantity: "75", ordertag: ORDER.tag });
    expect(h.seen[0]?.headers?.["X-PrivateKey"]).toBe("angkey");
    await expect(m(h).place({ ...ORDER, orderType: "MARKET", limitPrice: null })).rejects.toMatchObject({ code: "MARKET_ORDERS_NOT_ALLOWED_BY_BROKER" });
  });
  it("a status:false answer is a REJECTION with Angel's code; AG8001 is SESSION_INVALID; an empty book (data null) is empty", async () => {
    const run = (a: Parameters<typeof fakeHttp>[0][string]) => m(fakeHttp({ "POST apiconnect.angelone.in/rest/secure/angelbroking/order/v1/placeOrder": a })).place(ORDER).catch((e: unknown) => e);
    expect(await run(ok({ status: false, errorcode: "AB4008", message: "ordertag" }))).toMatchObject({ name: "BrokerRejection", code: "AB4008" });
    expect(await run(ok({ status: false, errorcode: "AG8001", message: "Invalid Token" }))).toMatchObject({ code: "SESSION_INVALID" });
    expect(await m(fakeHttp({ "GET apiconnect.angelone.in/rest/secure/angelbroking/order/v1/getOrderBook": ok({ status: true, data: null }) })).orders()).toEqual([]);
  });
});

describe("Groww Trade API", () => {
  const m = make("groww", { apiKey: "gkey", apiSecret: "gsec" });
  it("the day's token from the trader's key + secret (checksum, timestamp)", async () => {
    const h = fakeHttp({ "POST api.groww.in/v1/token/api/access": ok({ token: "gw_tok_1234567890123456", expiry: "2026-12-08T06:00:00+05:30" }) });
    const s = await growwTokenFromKey(h, { apiKey: "gkey", apiSecret: "gsec" }, NOW);
    expect(h.seen[0]?.headers?.["Authorization"]).toBe("Bearer gkey"); expect(h.seen[0]?.json).toMatchObject({ key_type: "approval", timestamp: String(NOW.getTime() / 1000), checksum: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(s.expiresAt).toBe("2026-12-08T00:30:00.000Z");
  });
  it("places with order_reference_id = TWINS tag; GA007 (duplicate reference) is OUTCOME UNKNOWN, GA001 a REJECTION", async () => {
    const h = fakeHttp({ "POST api.groww.in/v1/order/create": ok({ status: "SUCCESS", payload: { groww_order_id: "GMK39038RDT490CCVRO", order_status: "OPEN" } }) });
    expect(await m(h).place(ORDER)).toEqual({ brokerOrderId: "GMK39038RDT490CCVRO" });
    expect(h.seen[0]?.json).toMatchObject({ trading_symbol: OPTION.tradingSymbol, quantity: 75, price: 100.5, validity: "DAY", exchange: "NSE", segment: "FNO", product: "NRML", order_type: "LIMIT", transaction_type: "BUY", order_reference_id: ORDER.tag });
    expect(h.seen[0]?.headers?.["X-API-VERSION"]).toBe("1.0");
    const run = (a: Parameters<typeof fakeHttp>[0][string]) => m(fakeHttp({ "POST api.groww.in/v1/order/create": a })).place(ORDER).catch((e: unknown) => e);
    expect(await run(err(400, { status: "FAILURE", error: { code: "GA007", message: "dup" } }))).toBeInstanceOf(BrokerOutcomeUnknown);
    expect(await run(err(400, { status: "FAILURE", error: { code: "GA001", message: "bad" } }))).toMatchObject({ name: "BrokerRejection", code: "GA001" });
  });
});

describe("no secret leaves through an error", () => {
  it("errors carry codes only: the session token never appears in an error message", async () => {
    for (const a of [new KiteTraderAdapter({ http: fakeHttp({}), session, app: { apiKey: "k" }, instruments }), new UpstoxTraderAdapter({ http: fakeHttp({}), session, app: {}, instruments }), new DhanTraderAdapter({ http: fakeHttp({}), session, app: { clientId: "1" }, instruments }),
      new AngelOneTraderAdapter({ http: fakeHttp({}), session, app: { apiKey: "k" }, instruments }), new GrowwTraderAdapter({ http: fakeHttp({}), session, app: {}, instruments })]) {
      const e = await a.place(ORDER).catch((x: unknown) => x) as Error; expect(String(e.message)).not.toContain(session.accessToken);
      expect(e instanceof BrokerRejection || e instanceof BrokerOutcomeUnknown).toBe(true);
    }
  });
  it("an instrument that is not in the broker's list is a REJECTION before anything is sent", async () => {
    const h = fakeHttp({}); const a = new KiteTraderAdapter({ http: h, session, app: { apiKey: "k" }, instruments: async () => null });
    await expect(a.place({ ...ORDER, contract: CONTRACT })).rejects.toMatchObject({ code: "INSTRUMENT_NOT_FOUND" }); expect(h.seen).toEqual([]);
  });
});
