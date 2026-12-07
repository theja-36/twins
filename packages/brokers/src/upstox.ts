import { BrokerOutcomeUnknown, BrokerRejection, type BrokerFunds, type BrokerOrder, type BrokerOrderState, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "@twins/execution";
import { AdapterBase, type AdapterOptions } from "./adapterBase";
import { LOCKED_BROKER_HTTP, type BrokerHttp } from "./http";
import { BrokerReadFailed, maskAccount, type BrokerPosition, type BrokerSession, type TraderBrokerAdapter } from "./types";
import { code, istToIso, nextIstTime, num, obj, orderCall, readCall, str, type ErrorReader } from "./util";

/**
 * A TRADER's own Upstox account, Upstox API v2/v3 (public documentation read 5 Dec 2026, https://upstox.com/developer/api-documentation/):
 *   authentication/ and get-token/ (OAuth: GET /v2/login/authorization/dialog, POST /v2/login/authorization/token form-encoded; the token lasts until 3:30 AM IST the next day),
 *   v3/place-order/, v3/modify-order/, v3/cancel-order/ (order calls on https://api-hft.upstox.com; the v2 order endpoints are marked deprecated), get-order-book/ and
 *   appendix/order-status/ (lowercase statuses), get-positions/, get-user-fund-margin/ (data.equity.available_margin), margin/ (POST /v2/charges/margin), get-full-market-quote/,
 *   response-structure/ ({status:"error", errors:[{error_code,message}]}), error-codes/ (UDAPI100050 invalid token), rate-limiting/ (orders 10/s).
 * Model: the trader brings their own Upstox app (client id = api key, client secret) with its redirect URL registered at Upstox.
 * The order tag (TWINS' idempotency key, 20 characters) is within v3's 40-character limit. Stop orders: SL and SL-M are accepted (supportsStopOrders = true).
 * Static IP: Upstox states order APIs must come from the trader's registered static IP (announcements/static-ip-apis/, effective 1 Apr 2026; error UDAPI1154).
 */
export const UPSTOX = { api: "https://api.upstox.com", hft: "https://api-hft.upstox.com", hosts: ["api.upstox.com", "api-hft.upstox.com", "assets.upstox.com"] } as const;
export const upstoxErrors: ErrorReader = (status, body) => {
  const e = obj(Array.isArray(obj(body)?.["errors"]) ? (obj(body)?.["errors"] as unknown[])[0] : null), c = str(e?.["error_code"]) ?? str(e?.["errorCode"]) ?? `HTTP_${status}`;
  return { code: code(c, `HTTP_${status}`), session: c === "UDAPI100050" || status === 401, retryable: false };
};
export const upstoxLoginUrl = (clientId: string, redirectUri: string, state: string): string =>
  `${UPSTOX.api}/v2/login/authorization/dialog?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;
/** Upstox: "the token lasts until 3:30 AM the following day, regardless of the time it was generated" (a token made before 03:30 expires at 03:30 the same day). */
export async function upstoxExchangeCode(http: BrokerHttp, app: { clientId: string; clientSecret: string; redirectUri: string }, authCode: string, now: Date): Promise<BrokerSession> {
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(authCode)) throw new BrokerRejection("INVALID_AUTH_CODE");
  const b = obj(await readCall(http, { kind: "AUTH", method: "POST", url: `${UPSTOX.api}/v2/login/authorization/token`, form: { code: authCode, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri, grant_type: "authorization_code" } }, upstoxErrors));
  const token = str(b?.["access_token"]); if (!token) throw new BrokerReadFailed("TOKEN_MISSING");
  return { accessToken: token, expiresAt: nextIstTime(now, 3, 30).toISOString(), accountRef: maskAccount(b?.["user_id"]) };
}
const PRODUCT = { MIS: "I", NRML: "D" } as const;
const STATE = (s: string, filled: number): BrokerOrderState => { const x = s.toLowerCase(); return x === "complete" ? "FILLED" : x === "cancelled" || x === "cancelled after market order" ? "CANCELLED" : x === "rejected" ? "REJECTED" : filled > 0 ? "PARTIALLY_FILLED" : "OPEN"; };
/** One row of GET /v2/order/retrieve-all. Any status not listed as final is OPEN (never assumed final). */
export function readUpstoxOrder(row: unknown): BrokerOrder | null {
  const r = obj(row); if (!r) return null; const id = str(r["order_id"]), qty = num(r["quantity"]), filled = num(r["filled_quantity"]) ?? 0, st = str(r["status"]);
  if (!id || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || qty === null || !st) return null;
  const state = STATE(st, filled), avg = num(r["average_price"]);
  return { brokerOrderId: id, tag: str(r["tag"]), state, quantity: qty, filledQuantity: filled, averagePrice: filled > 0 && avg !== null && avg > 0 ? avg : null, limitPrice: num(r["price"]) || null, triggerPrice: num(r["trigger_price"]) || null,
    rejectionReason: state === "REJECTED" ? (str(r["status_message"]) ?? "").slice(0, 200) || null : null, updatedAt: istToIso(r["exchange_timestamp"]) ?? istToIso(r["order_timestamp"]) ?? new Date(0).toISOString() };
}

export class UpstoxTraderAdapter extends AdapterBase implements TraderBrokerAdapter {
  readonly kind = "BROKER" as const; readonly name = "upstox"; readonly broker = "upstox" as const; readonly supportsStopOrders = true;
  private readonly http: BrokerHttp;
  constructor(o: AdapterOptions) { super(o); this.http = o.http ?? LOCKED_BROKER_HTTP; }
  private h(v3 = false): Record<string, string> { return { Authorization: `Bearer ${this.o.session.accessToken}`, Accept: "application/json", ...(v3 ? { "Api-Version": "3.0" } : {}) }; }
  private async get(path: string): Promise<unknown> { return obj(await readCall(this.http, { kind: "READ", method: "GET", url: `${UPSTOX.api}${path}`, headers: this.h() }, upstoxErrors))?.["data"]; }
  async verify(): Promise<{ accountRef: string | null }> { return { accountRef: maskAccount(obj(await this.get("/v2/user/profile"))?.["user_id"]) }; }
  async funds(): Promise<BrokerFunds> { const a = num(obj(obj(await this.get("/v2/user/get-funds-and-margin?segment=SEC"))?.["equity"])?.["available_margin"]); if (a === null) throw new BrokerReadFailed("FUNDS_UNREADABLE"); return { available: a, asOf: this.now().toISOString() }; }
  async quote(c: LiveContract): Promise<BrokerQuote | null> {
    const i = await this.resolve(c), d = obj(await this.get(`/v2/market-quote/quotes?instrument_key=${encodeURIComponent(i.token)}`)); if (!d) return null;
    const q = Object.values(d).map(obj).find((x) => x && x["instrument_token"] === i.token) ?? null; if (!q) return null;
    const top = (side: unknown): number | null => { const p = num(obj(Array.isArray(side) ? side[0] : null)?.["price"]); return p !== null && p > 0 ? p : null; };
    const depth = obj(q["depth"]) ?? {}, asOf = istToIso(q["timestamp"]) ?? istToIso(num(q["last_trade_time"])); if (!asOf) return null;
    const last = num(q["last_price"]); return { bid: top(depth["buy"]), ask: top(depth["sell"]), last: last !== null && last > 0 ? last : null, asOf };
  }
  async requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number> {
    const i = await this.resolve(r.contract);
    const d = obj(obj(await readCall(this.http, { kind: "READ", method: "POST", url: `${UPSTOX.api}/v2/charges/margin`, headers: this.h(), json: { instruments: [{ instrument_key: i.token, quantity: r.quantity, transaction_type: r.side, product: PRODUCT[r.product], ...(r.limitPrice !== null ? { price: r.limitPrice } : {}) }] } }, upstoxErrors))?.["data"]);
    const m = num(d?.["required_margin"]); if (m === null || m < 0) throw new BrokerReadFailed("MARGIN_UNREADABLE"); return m;
  }
  async place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }> {
    if (!/^[A-Za-z0-9]{1,40}$/.test(r.tag)) throw new BrokerRejection("INVALID_TAG");
    if (!Number.isInteger(r.quantity) || r.quantity <= 0) throw new BrokerRejection("INVALID_QUANTITY");
    const i = await this.resolve(r.contract), needsLimit = r.orderType === "LIMIT" || r.orderType === "SL", needsTrigger = r.orderType === "SL" || r.orderType === "SL-M";
    if ((needsLimit && !(r.limitPrice && r.limitPrice > 0)) || (needsTrigger && !(r.triggerPrice && r.triggerPrice > 0))) throw new BrokerRejection("INVALID_PRICE");
    const b = obj(await orderCall(this.http, { kind: "ORDER", method: "POST", url: `${UPSTOX.hft}/v3/order/place`, headers: this.h(true), json: { quantity: r.quantity, product: PRODUCT[r.product], validity: "DAY", price: needsLimit ? r.limitPrice : 0,
      tag: r.tag, instrument_token: i.token, order_type: r.orderType, transaction_type: r.side, disclosed_quantity: 0, trigger_price: needsTrigger ? r.triggerPrice : 0, is_amo: false, slice: false } }, upstoxErrors));
    const ids = obj(b?.["data"])?.["order_ids"], id = Array.isArray(ids) ? str(ids[0]) : null;
    if (b?.["status"] !== "success" || !id) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return { brokerOrderId: id };
  }
  private async current(id: string): Promise<BrokerOrder & { orderType: string }> {
    const rows = await this.get("/v2/order/retrieve-all"), row = (Array.isArray(rows) ? rows : []).map(obj).find((x) => x?.["order_id"] === id);
    const o = readUpstoxOrder(row); if (!o || !row) throw new BrokerRejection("ORDER_NOT_FOUND"); return { ...o, orderType: String(row["order_type"] ?? "LIMIT") };
  }
  async modify(id: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void> {
    const cur = await this.current(UpstoxTraderAdapter.orderId(id, /^[A-Za-z0-9_-]{1,40}$/));
    await orderCall(this.http, { kind: "ORDER", method: "PUT", url: `${UPSTOX.hft}/v3/order/modify`, headers: this.h(true), json: { order_id: id, validity: "DAY", order_type: cur.orderType,
      price: change.limitPrice ?? cur.limitPrice ?? 0, trigger_price: change.triggerPrice ?? cur.triggerPrice ?? 0, ...(change.quantity !== undefined ? { quantity: change.quantity } : {}) } }, upstoxErrors);
  }
  async cancel(id: string): Promise<void> { await orderCall(this.http, { kind: "ORDER", method: "DELETE", url: `${UPSTOX.hft}/v3/order/cancel?order_id=${encodeURIComponent(UpstoxTraderAdapter.orderId(id, /^[A-Za-z0-9_-]{1,40}$/))}`, headers: this.h(true) }, upstoxErrors); }
  async orders(): Promise<BrokerOrder[]> {
    const b = await readCall(this.http, { kind: "READ", method: "GET", url: `${UPSTOX.api}/v2/order/retrieve-all`, headers: this.h() }, upstoxErrors);
    const rows = Array.isArray(b) ? b : obj(b)?.["data"]; // the documented wrapper and the bare array of the sample are both accepted
    if (!Array.isArray(rows)) throw new BrokerReadFailed("ORDER_BOOK_UNREADABLE");
    const out = rows.map(readUpstoxOrder); if (out.some((x) => x === null)) throw new BrokerReadFailed("ORDER_BOOK_ROW_UNREADABLE"); return out as BrokerOrder[];
  }
  async positions(): Promise<BrokerPosition[]> {
    const rows = await this.get("/v2/portfolio/short-term-positions"); if (!Array.isArray(rows)) throw new BrokerReadFailed("POSITIONS_UNREADABLE");
    return rows.map((x) => { const p = obj(x) ?? {}; return { exchange: String(p["exchange"] ?? ""), tradingSymbol: String(p["trading_symbol"] ?? p["tradingsymbol"] ?? ""), product: String(p["product"] ?? ""), quantity: num(p["quantity"]) ?? 0, averagePrice: num(p["average_price"]), lastPrice: num(p["last_price"]), pnl: num(p["pnl"]), realised: num(p["realised"]), unrealised: num(p["unrealised"]) }; });
  }
}
