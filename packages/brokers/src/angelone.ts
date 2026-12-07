import { BrokerOutcomeUnknown, BrokerRejection, type BrokerFunds, type BrokerOrder, type BrokerOrderState, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "@twins/execution";
import { AdapterBase, type AdapterOptions } from "./adapterBase";
import { LOCKED_BROKER_HTTP, type BrokerHttp, type BrokerHttpRequest } from "./http";
import { BrokerReadFailed, maskAccount, type BrokerPosition, type BrokerSession, type TraderBrokerAdapter } from "./types";
import { code, istToIso, nextIstTime, num, obj, orderCall, readCall, str, type ErrorReader } from "./util";

/**
 * A TRADER's own Angel One account, SmartAPI. Angel's documentation pages (https://smartapi.angelbroking.com/docs) render in the browser only, so the paths and fields here are taken
 * from Angel One's OFFICIAL SDK sources (read 5 Dec 2026): https://github.com/angel-one/smartapi-python/blob/main/SmartApi/smartConnect.py and
 * https://github.com/angel-one/smartapi-javascript/blob/main/config/api.js, plus Angel One staff posts on https://smartapi.angelone.in/smartapi/forum (ordertag <= 20 characters from 15 Nov 2024,
 * error AB4008; order book 1 request/second; "all users are logged out daily at midnight"), and Angel One's notice on SmartAPI access from 1 April 2026
 * (https://www.angelone.in/news/market-updates/what-s-changing-in-angel-one-s-smartapi-access-from-april-1-2026: registered static IP for order calls; MARKET and IOC orders are not allowed for algo trading).
 * Model: the trader registers their own SmartAPI app (api key) and signs in through Angel's publisher login (https://smartapi.angelone.in/publisher-login?api_key=...&state=...), which
 * returns auth_token / refresh_token / feed_token to the app's redirect URL. That redirect's parameter names are taken from the SDK documentation and are NOT verified against a live
 * account; TWINS never asks for or stores the trader's Angel PIN or TOTP (the password login API is deliberately not used).
 * MARKET and SL-M orders are refused here (Angel prohibits market orders for API algo trading). Stop-limit orders: variety STOPLOSS, ordertype STOPLOSS_LIMIT (supportsStopOrders = true).
 */
export const ANGEL = { api: "https://apiconnect.angelone.in", publisher: "https://smartapi.angelone.in/publisher-login", hosts: ["apiconnect.angelone.in", "smartapi.angelone.in", "margincalculator.angelbroking.com"] } as const;
export const angelErrors: ErrorReader = (status, body) => {
  const b = obj(body), c = str(b?.["errorcode"]) ?? str(b?.["errorCode"]) ?? `HTTP_${status}`;
  return { code: code(c, `HTTP_${status}`), session: c === "AG8001" || c === "AG8002" || c === "AG8003" || status === 403 && /token/i.test(String(b?.["message"] ?? "")), retryable: false };
};
export const angelLoginUrl = (apiKey: string, state: string): string => `${ANGEL.publisher}?api_key=${encodeURIComponent(apiKey)}&state=${encodeURIComponent(state)}`;
/** The publisher login's redirect carries the session; it is valid until midnight IST (Angel logs every user out at 00:00). */
export const angelSessionFromRedirect = (p: { authToken: string; refreshToken?: string | null; feedToken?: string | null }, now: Date): BrokerSession => {
  if (!/^[A-Za-z0-9._-]{20,4096}$/.test(p.authToken)) throw new BrokerRejection("INVALID_AUTH_TOKEN");
  return { accessToken: p.authToken, expiresAt: nextIstTime(now, 0, 0).toISOString(), accountRef: null, ...(p.refreshToken ? { refreshToken: p.refreshToken } : {}), ...(p.feedToken ? { feedToken: p.feedToken } : {}) };
};
const PRODUCT = { MIS: "INTRADAY", NRML: "CARRYFORWARD" } as const;
const STATE = (s: string, filled: number): BrokerOrderState => { const x = s.toLowerCase(); return x === "complete" ? "FILLED" : x === "cancelled" ? "CANCELLED" : x === "rejected" ? "REJECTED" : filled > 0 ? "PARTIALLY_FILLED" : "OPEN"; };
export function readAngelOrder(row: unknown): BrokerOrder | null {
  const r = obj(row); if (!r) return null; const id = str(r["orderid"]), qty = num(r["quantity"]), filled = num(r["filledshares"]) ?? 0, st = str(r["orderstatus"]) ?? str(r["status"]);
  if (!id || !/^[A-Za-z0-9]{1,30}$/.test(id) || qty === null || !st) return null;
  const state = STATE(st, filled), avg = num(r["averageprice"]);
  return { brokerOrderId: id, tag: str(r["ordertag"]), state, quantity: qty, filledQuantity: filled, averagePrice: filled > 0 && avg !== null && avg > 0 ? avg : null, limitPrice: num(r["price"]) || null, triggerPrice: num(r["triggerprice"]) || null,
    rejectionReason: state === "REJECTED" ? (str(r["text"]) ?? "").slice(0, 200) || null : null, updatedAt: istToIso(r["exchorderupdatetime"]) ?? istToIso(r["updatetime"]) ?? new Date(0).toISOString() };
}

export class AngelOneTraderAdapter extends AdapterBase implements TraderBrokerAdapter {
  readonly kind = "BROKER" as const; readonly name = "angelone"; readonly broker = "angelone" as const; readonly supportsStopOrders = true;
  private readonly http: BrokerHttp;
  constructor(o: AdapterOptions) { super(o); this.http = o.http ?? LOCKED_BROKER_HTTP; }
  /** SmartAPI's required headers. The client IP / MAC headers carry fixed placeholders: TWINS does not send the trader's machine details. */
  private h(): Record<string, string> {
    return { Authorization: `Bearer ${this.o.session.accessToken}`, "Content-Type": "application/json", Accept: "application/json", "X-UserType": "USER", "X-SourceID": "WEB",
      "X-ClientLocalIP": "127.0.0.1", "X-ClientPublicIP": this.o.app["staticIp"] ?? "127.0.0.1", "X-MACAddress": "00:00:00:00:00:00", "X-PrivateKey": this.need("apiKey") };
  }
  private async call(kind: "READ" | "ORDER", method: "GET" | "POST", path: string, json?: unknown): Promise<unknown> {
    const req: BrokerHttpRequest = { kind, method, url: `${ANGEL.api}${path}`, headers: this.h(), ...(json !== undefined ? { json } : {}) };
    const b = obj(kind === "READ" ? await readCall(this.http, req, angelErrors) : await orderCall(this.http, req, angelErrors));
    if (b?.["status"] === false || b?.["success"] === false) { const e = angelErrors(200, b); if (kind === "READ") throw e.session ? new BrokerReadFailed(`SESSION:${e.code}`) : new BrokerReadFailed(e.code); throw new BrokerRejection(e.session ? "SESSION_INVALID" : e.code); }
    return b?.["data"];
  }
  async verify(): Promise<{ accountRef: string | null }> { return { accountRef: maskAccount(obj(await this.call("READ", "GET", "/rest/secure/angelbroking/user/v1/getProfile"))?.["clientcode"]) }; }
  async funds(): Promise<BrokerFunds> { const a = num(obj(await this.call("READ", "GET", "/rest/secure/angelbroking/user/v1/getRMS"))?.["availablecash"]); if (a === null) throw new BrokerReadFailed("FUNDS_UNREADABLE"); return { available: a, asOf: this.now().toISOString() }; }
  async quote(c: LiveContract): Promise<BrokerQuote | null> {
    const i = await this.resolve(c), d = obj(await this.call("READ", "POST", "/rest/secure/angelbroking/market/v1/quote/", { mode: "FULL", exchangeTokens: { [i.exchange]: [i.token] } }));
    const q = (Array.isArray(d?.["fetched"]) ? (d["fetched"] as unknown[]) : []).map(obj).find((x) => x && String(x["symbolToken"] ?? x["symboltoken"] ?? "") === i.token) ?? null; if (!q) return null;
    const top = (side: unknown): number | null => { const p = num(obj(Array.isArray(side) ? side[0] : null)?.["price"]); return p !== null && p > 0 ? p : null; };
    const depth = obj(q["depth"]) ?? {}, asOf = istToIso(q["exchFeedTime"]); if (!asOf) return null;
    const last = num(q["ltp"]); return { bid: top(depth["buy"]), ask: top(depth["sell"]), last: last !== null && last > 0 ? last : null, asOf };
  }
  async requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number> {
    const i = await this.resolve(r.contract);
    const d = obj(await this.call("READ", "POST", "/rest/secure/angelbroking/margin/v1/batch", { positions: [{ exchange: i.exchange, qty: r.quantity, price: r.limitPrice ?? 0, productType: PRODUCT[r.product], token: i.token, tradeType: r.side }] }));
    const m = num(d?.["totalMarginRequired"]); if (m === null || m < 0) throw new BrokerReadFailed("MARGIN_UNREADABLE"); return m;
  }
  private body(i: { tradingSymbol: string; token: string; exchange: string }, r: { side: string; orderType: string; product: "MIS" | "NRML"; quantity: number; limitPrice: number | null; triggerPrice: number | null }): Record<string, string> {
    if (r.orderType === "MARKET" || r.orderType === "SL-M") throw new BrokerRejection("MARKET_ORDERS_NOT_ALLOWED_BY_BROKER");
    const stop = r.orderType === "SL"; if (!(r.limitPrice && r.limitPrice > 0) || (stop && !(r.triggerPrice && r.triggerPrice > 0))) throw new BrokerRejection("INVALID_PRICE");
    return { variety: stop ? "STOPLOSS" : "NORMAL", tradingsymbol: i.tradingSymbol, symboltoken: i.token, transactiontype: r.side, exchange: i.exchange, ordertype: stop ? "STOPLOSS_LIMIT" : "LIMIT", producttype: PRODUCT[r.product], duration: "DAY",
      price: String(r.limitPrice), triggerprice: stop ? String(r.triggerPrice) : "0", quantity: String(r.quantity), squareoff: "0", stoploss: "0" };
  }
  async place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }> {
    if (!/^[A-Za-z0-9]{1,20}$/.test(r.tag)) throw new BrokerRejection("INVALID_TAG");
    if (!Number.isInteger(r.quantity) || r.quantity <= 0) throw new BrokerRejection("INVALID_QUANTITY");
    const i = await this.resolve(r.contract), d = obj(await this.call("ORDER", "POST", "/rest/secure/angelbroking/order/v1/placeOrder", { ...this.body(i, r), ordertag: r.tag }));
    const id = str(d?.["orderid"]); if (!id || !/^[A-Za-z0-9]{1,30}$/.test(id)) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return { brokerOrderId: id };
  }
  private async row(id: string): Promise<Record<string, unknown>> {
    const rows = await this.call("READ", "GET", "/rest/secure/angelbroking/order/v1/getOrderBook"), r = (Array.isArray(rows) ? rows : []).map(obj).find((x) => x?.["orderid"] === id);
    if (!r) throw new BrokerRejection("ORDER_NOT_FOUND"); return r;
  }
  async modify(id: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void> {
    const r = await this.row(AngelOneTraderAdapter.orderId(id, /^[A-Za-z0-9]{1,30}$/)), cur = readAngelOrder(r); if (!cur) throw new BrokerRejection("ORDER_NOT_FOUND");
    const stop = String(r["variety"] ?? "") === "STOPLOSS";
    await this.call("ORDER", "POST", "/rest/secure/angelbroking/order/v1/modifyOrder", { ...this.body({ tradingSymbol: String(r["tradingsymbol"] ?? ""), token: String(r["symboltoken"] ?? ""), exchange: String(r["exchange"] ?? "") },
      { side: String(r["transactiontype"] ?? ""), orderType: stop ? "SL" : "LIMIT", product: r["producttype"] === "CARRYFORWARD" ? "NRML" : "MIS", quantity: change.quantity ?? cur.quantity, limitPrice: change.limitPrice ?? cur.limitPrice, triggerPrice: change.triggerPrice ?? cur.triggerPrice }), orderid: id });
  }
  async cancel(id: string): Promise<void> {
    const r = await this.row(AngelOneTraderAdapter.orderId(id, /^[A-Za-z0-9]{1,30}$/));
    await this.call("ORDER", "POST", "/rest/secure/angelbroking/order/v1/cancelOrder", { variety: String(r["variety"] ?? "NORMAL"), orderid: id });
  }
  async orders(): Promise<BrokerOrder[]> {
    const rows = await this.call("READ", "GET", "/rest/secure/angelbroking/order/v1/getOrderBook");
    if (rows === null) return []; // SmartAPI answers data: null for an empty book
    if (!Array.isArray(rows)) throw new BrokerReadFailed("ORDER_BOOK_UNREADABLE");
    const out = rows.map(readAngelOrder); if (out.some((x) => x === null)) throw new BrokerReadFailed("ORDER_BOOK_ROW_UNREADABLE"); return out as BrokerOrder[];
  }
  async positions(): Promise<BrokerPosition[]> {
    const rows = await this.call("READ", "GET", "/rest/secure/angelbroking/order/v1/getPosition"); if (rows === null) return []; if (!Array.isArray(rows)) throw new BrokerReadFailed("POSITIONS_UNREADABLE");
    return rows.map((x) => { const p = obj(x) ?? {}; return { exchange: String(p["exchange"] ?? ""), tradingSymbol: String(p["tradingsymbol"] ?? ""), product: String(p["producttype"] ?? ""), quantity: num(p["netqty"]) ?? 0, averagePrice: num(p["netprice"]) ?? num(p["avgnetprice"]), lastPrice: num(p["ltp"]), pnl: num(p["pnl"]), realised: num(p["realised"]), unrealised: num(p["unrealised"]) }; });
  }
}
