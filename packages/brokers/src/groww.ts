import { BrokerOutcomeUnknown, BrokerRejection, type BrokerFunds, type BrokerOrder, type BrokerOrderState, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "@twins/execution";
import { AdapterBase, type AdapterOptions } from "./adapterBase";
import { LOCKED_BROKER_HTTP, type BrokerHttp, type BrokerHttpRequest } from "./http";
import { BrokerReadFailed, type BrokerPosition, type BrokerSession, type InstrumentRecord, type TraderBrokerAdapter } from "./types";
import { code, istToIso, nextIstTime, num, obj, orderCall, readCall, sha256hex, str, type ErrorReader } from "./util";

/**
 * A TRADER's own Groww account, Groww Trade API v1. Written from Groww's public documentation (read 5 Dec 2026): https://groww.in/trade-api/docs/curl (authentication, headers
 * Authorization: Bearer, X-API-VERSION: 1.0, errors {status:"FAILURE", error:{code,message}}, rate limits: orders 10/s), /orders (POST /v1/order/create, order_reference_id 8-20 characters,
 * duplicate -> GA007; /v1/order/modify, /v1/order/cancel, /v1/order/list, statuses NEW ... COMPLETED), /margin (GET /v1/margins/detail/user, POST /v1/margins/detail/orders total_requirement),
 * /portfolio (GET /v1/positions/user), /live-data (GET /v1/live-data/quote, last_trade_time in epoch ms), /instruments, and Groww's blog post of 2 Sep 2026 on static IPs for order calls.
 * Model: the trader either pastes the daily access token from Groww's API keys page, or stores their own API key + secret, from which TWINS obtains the day's token
 * (POST /v1/token/api/access, key_type "approval", checksum = SHA-256(secret + timestamp)); Groww requires the key to be approved in its dashboard each day. Tokens expire at 6:00 AM IST.
 * GA007 (duplicate order reference) is treated as OUTCOME UNKNOWN: an order with this TWINS key exists, and only the order book can say which one.
 * Groww's documentation lists no profile endpoint in the pages read, so verification reads the funds instead and the masked account reference stays empty. Stop orders: SL and SL_M (supportsStopOrders = true).
 */
export const GROWW = { api: "https://api.groww.in", hosts: ["api.groww.in", "growwapi-assets.groww.in"] } as const;
export const growwErrors: ErrorReader = (status, body) => {
  const c = str(obj(obj(body)?.["error"])?.["code"]) ?? `HTTP_${status}`;
  return { code: code(c, `HTTP_${status}`), session: c === "GA005" || status === 401, retryable: c === "GA000" || c === "GA003" || c === "GA007" };
};
const HEAD = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}`, Accept: "application/json", "X-API-VERSION": "1.0" });
/** The day's token from the trader's own API key + secret (the key must be approved in Groww's dashboard that day). */
export async function growwTokenFromKey(http: BrokerHttp, app: { apiKey: string; apiSecret: string }, now: Date): Promise<BrokerSession> {
  const ts = String(Math.floor(now.getTime() / 1000));
  const b = obj(await readCall(http, { kind: "AUTH", method: "POST", url: `${GROWW.api}/v1/token/api/access`, headers: HEAD(app.apiKey), json: { key_type: "approval", checksum: sha256hex(app.apiSecret + ts), timestamp: ts } }, growwErrors));
  const token = str(b?.["token"]) ?? str(obj(b?.["payload"])?.["token"]); if (!token) throw new BrokerReadFailed("TOKEN_MISSING");
  return { accessToken: token, expiresAt: istToIso(b?.["expiry"]) ?? nextIstTime(now, 6, 0).toISOString(), accountRef: null };
}
export const growwPastedSession = (accessToken: string, now: Date): BrokerSession => {
  if (!/^[A-Za-z0-9._-]{20,4096}$/.test(accessToken)) throw new BrokerRejection("INVALID_TOKEN");
  return { accessToken, expiresAt: nextIstTime(now, 6, 0).toISOString(), accountRef: null };
};
const segOf = (i: InstrumentRecord): "CASH" | "FNO" => (i.exchange === "NFO" || i.exchange === "BFO" ? "FNO" : "CASH");
const cashEx = (i: InstrumentRecord): string => (i.exchange === "BFO" || i.exchange === "BSE" ? "BSE" : "NSE");
const ORDER_TYPE = { LIMIT: "LIMIT", MARKET: "MARKET", SL: "SL", "SL-M": "SL_M" } as const;
const STATE = (s: string, filled: number): BrokerOrderState => s === "EXECUTED" || s === "COMPLETED" || s === "DELIVERY_AWAITED" ? "FILLED" : s === "CANCELLED" ? "CANCELLED" : s === "REJECTED" || s === "FAILED" ? "REJECTED" : filled > 0 ? "PARTIALLY_FILLED" : "OPEN";
export function readGrowwOrder(row: unknown): BrokerOrder | null {
  const r = obj(row); if (!r) return null; const id = str(r["groww_order_id"]), qty = num(r["quantity"]), filled = num(r["filled_quantity"]) ?? 0, st = str(r["order_status"]);
  if (!id || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || qty === null || !st) return null;
  const state = STATE(st.toUpperCase(), filled), avg = num(r["average_fill_price"]);
  return { brokerOrderId: id, tag: str(r["order_reference_id"]), state, quantity: qty, filledQuantity: filled, averagePrice: filled > 0 && avg !== null && avg > 0 ? avg : null, limitPrice: num(r["price"]) || null, triggerPrice: num(r["trigger_price"]) || null,
    rejectionReason: state === "REJECTED" ? (str(r["remark"]) ?? "").slice(0, 200) || null : null, updatedAt: istToIso(r["exchange_time"]) ?? istToIso(r["created_at"]) ?? new Date(0).toISOString() };
}

export class GrowwTraderAdapter extends AdapterBase implements TraderBrokerAdapter {
  readonly kind = "BROKER" as const; readonly name = "groww"; readonly broker = "groww" as const; readonly supportsStopOrders = true;
  private readonly http: BrokerHttp;
  constructor(o: AdapterOptions) { super(o); this.http = o.http ?? LOCKED_BROKER_HTTP; }
  private async call(kind: "READ" | "ORDER", method: "GET" | "POST", path: string, json?: unknown): Promise<Record<string, unknown> | null> {
    const req: BrokerHttpRequest = { kind, method, url: `${GROWW.api}${path}`, headers: HEAD(this.o.session.accessToken), ...(json !== undefined ? { json } : {}) };
    const b = obj(kind === "READ" ? await readCall(this.http, req, growwErrors) : await orderCall(this.http, req, growwErrors));
    if (b?.["status"] !== "SUCCESS") { if (kind === "ORDER") throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); throw new BrokerReadFailed("MALFORMED_RESPONSE"); }
    return obj(b["payload"]);
  }
  async verify(): Promise<{ accountRef: string | null }> { await this.funds(); return { accountRef: null }; }
  async funds(): Promise<BrokerFunds> { const a = num((await this.call("READ", "GET", "/v1/margins/detail/user"))?.["clear_cash"]); if (a === null) throw new BrokerReadFailed("FUNDS_UNREADABLE"); return { available: a, asOf: this.now().toISOString() }; }
  async quote(c: LiveContract): Promise<BrokerQuote | null> {
    const i = await this.resolve(c), q = await this.call("READ", "GET", `/v1/live-data/quote?exchange=${cashEx(i)}&segment=${segOf(i)}&trading_symbol=${encodeURIComponent(i.tradingSymbol)}`); if (!q) return null;
    const top = (side: unknown): number | null => { const p = num(obj(Array.isArray(side) ? side[0] : null)?.["price"]); return p !== null && p > 0 ? p : null; };
    const depth = obj(q["depth"]) ?? {}, asOf = istToIso(num(q["last_trade_time"])); if (!asOf) return null;
    const last = num(q["last_price"]); return { bid: top(depth["buy"]) ?? num(q["bid_price"]), ask: top(depth["sell"]) ?? num(q["offer_price"]), last: last !== null && last > 0 ? last : null, asOf };
  }
  async requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number> {
    const i = await this.resolve(r.contract);
    const p = await this.call("READ", "POST", `/v1/margins/detail/orders?segment=${segOf(i)}`, [{ trading_symbol: i.tradingSymbol, quantity: r.quantity, ...(r.limitPrice !== null ? { price: r.limitPrice } : {}), exchange: cashEx(i), segment: segOf(i), product: r.product, order_type: ORDER_TYPE[r.orderType], transaction_type: r.side }]);
    const m = num(p?.["total_requirement"]); if (m === null || m < 0) throw new BrokerReadFailed("MARGIN_UNREADABLE"); return m;
  }
  async place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }> {
    if (!/^[A-Za-z0-9]{8,20}$/.test(r.tag)) throw new BrokerRejection("INVALID_TAG");
    if (!Number.isInteger(r.quantity) || r.quantity <= 0) throw new BrokerRejection("INVALID_QUANTITY");
    const i = await this.resolve(r.contract), needsLimit = r.orderType === "LIMIT" || r.orderType === "SL", needsTrigger = r.orderType === "SL" || r.orderType === "SL-M";
    if ((needsLimit && !(r.limitPrice && r.limitPrice > 0)) || (needsTrigger && !(r.triggerPrice && r.triggerPrice > 0))) throw new BrokerRejection("INVALID_PRICE");
    const p = await this.call("ORDER", "POST", "/v1/order/create", { trading_symbol: i.tradingSymbol, quantity: r.quantity, ...(needsLimit ? { price: r.limitPrice } : {}), ...(needsTrigger ? { trigger_price: r.triggerPrice } : {}), validity: "DAY",
      exchange: cashEx(i), segment: segOf(i), product: r.product, order_type: ORDER_TYPE[r.orderType], transaction_type: r.side, order_reference_id: r.tag });
    const id = str(p?.["groww_order_id"]); if (!id) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return { brokerOrderId: id };
  }
  private async row(id: string): Promise<Record<string, unknown>> {
    for (const seg of ["FNO", "CASH"]) { const p = await this.call("READ", "GET", `/v1/order/detail/${encodeURIComponent(id)}?segment=${seg}`).catch(() => null); if (p && p["groww_order_id"] === id) return p; }
    throw new BrokerRejection("ORDER_NOT_FOUND");
  }
  async modify(id: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void> {
    const r = await this.row(GrowwTraderAdapter.orderId(id, /^[A-Za-z0-9_-]{1,40}$/));
    await this.call("ORDER", "POST", "/v1/order/modify", { groww_order_id: id, segment: String(r["segment"] ?? "FNO"), order_type: String(r["order_type"] ?? "LIMIT"), ...(change.quantity !== undefined ? { quantity: change.quantity } : {}),
      ...(change.limitPrice != null ? { price: change.limitPrice } : {}), ...(change.triggerPrice != null ? { trigger_price: change.triggerPrice } : {}) });
  }
  async cancel(id: string): Promise<void> { const r = await this.row(GrowwTraderAdapter.orderId(id, /^[A-Za-z0-9_-]{1,40}$/)); await this.call("ORDER", "POST", "/v1/order/cancel", { groww_order_id: id, segment: String(r["segment"] ?? "FNO") }); }
  async orders(): Promise<BrokerOrder[]> {
    const out: BrokerOrder[] = [];
    for (const seg of ["CASH", "FNO"]) for (let page = 0; page < 20; page++) {
      const rows = (await this.call("READ", "GET", `/v1/order/list?segment=${seg}&page=${page}&page_size=100`))?.["order_list"]; if (!Array.isArray(rows)) throw new BrokerReadFailed("ORDER_BOOK_UNREADABLE");
      const read = rows.map(readGrowwOrder); if (read.some((x) => x === null)) throw new BrokerReadFailed("ORDER_BOOK_ROW_UNREADABLE");
      out.push(...(read as BrokerOrder[])); if (rows.length < 100) break;
    }
    return out;
  }
  async positions(): Promise<BrokerPosition[]> {
    const rows = (await this.call("READ", "GET", "/v1/positions/user"))?.["positions"]; if (!Array.isArray(rows)) throw new BrokerReadFailed("POSITIONS_UNREADABLE");
    return rows.map((x) => { const p = obj(x) ?? {}, seg = String(p["segment"] ?? ""), ex = String(p["exchange"] ?? "NSE"); return { exchange: seg === "FNO" ? (ex === "BSE" ? "BFO" : "NFO") : ex, tradingSymbol: String(p["trading_symbol"] ?? ""), product: String(p["product"] ?? ""), quantity: num(p["quantity"]) ?? 0, averagePrice: num(p["net_price"]), lastPrice: null, pnl: num(p["realised_pnl"]), realised: num(p["realised_pnl"]), unrealised: null }; });
  }
}
