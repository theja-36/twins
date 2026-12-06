import { BrokerOutcomeUnknown, BrokerRejection, type BrokerFunds, type BrokerOrder, type BrokerOrderState, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "@twins/execution";
import { AdapterBase, type AdapterOptions } from "./adapterBase";
import { LOCKED_BROKER_HTTP, type BrokerHttp } from "./http";
import { BrokerReadFailed, maskAccount, type BrokerPosition, type BrokerSession, type InstrumentRecord, type TraderBrokerAdapter } from "./types";
import { code, istToIso, num, obj, orderCall, readCall, str, type ErrorReader } from "./util";

/**
 * A TRADER's own Dhan account, DhanHQ API v2. Written from Dhan's public documentation (https://docs.dhanhq.co/api/v2/, full export "Generated on 2026-11-25", read 5 Dec 2026):
 *   authentication (access token from web.dhan.co, valid 24 h; or the API key + secret consent flow: POST https://auth.dhan.co/app/generate-consent, browser login at
 *   https://auth.dhan.co/login/consentApp-login?consentAppId=..., redirect with tokenId, POST https://auth.dhan.co/app/consumeApp-consent), orders/place-order (POST /orders, correlationId <= 30
 *   characters [A-Za-z0-9_-]), orders/modify-order, orders/cancel-order, orders/get-orders (orderStatus TRANSIT, PENDING, PART_TRADED, TRADED, CANCELLED, REJECTED, EXPIRED...), portfolio/get-positions,
 *   funds/get-fund-limits (the field is spelled "availabelBalance"), funds/calculate-margin (totalMargin), market-quote (POST /marketfeed/quote: needs Dhan's paid Data API), annexure (DH-9xx codes).
 * Model: the trader pastes an access token generated on web.dhan.co (24 h) together with their Dhan client id, OR registers their own API key + secret for the consent sign-in.
 * Stop orders: STOP_LOSS and STOP_LOSS_MARKET are accepted (supportsStopOrders = true). Static IP: Dhan states it is mandatory for placing, modifying and cancelling orders.
 */
export const DHAN = { api: "https://api.dhan.co/v2", auth: "https://auth.dhan.co", hosts: ["api.dhan.co", "auth.dhan.co", "images.dhan.co"] } as const;
export const dhanErrors: ErrorReader = (status, body) => {
  const b = obj(body), c = str(b?.["errorCode"]) ?? str(b?.["errorType"]) ?? `HTTP_${status}`;
  return { code: code(c, `HTTP_${status}`), session: c === "DH-901" || c === "807" || c === "808" || c === "809", retryable: c === "DH-908" || c === "DH-909" || c === "800" };
};
/** The consent flow, step 1 (server side, with the trader's app id and secret): a consent id; step 2: the browser URL. */
export async function dhanStartConsent(http: BrokerHttp, app: { appId: string; appSecret: string; clientId: string }): Promise<{ loginUrl: string }> {
  const b = obj(await readCall(http, { kind: "AUTH", method: "POST", url: `${DHAN.auth}/app/generate-consent?client_id=${encodeURIComponent(app.clientId)}`, headers: { app_id: app.appId, app_secret: app.appSecret } }, dhanErrors));
  const id = str(b?.["consentAppId"]); if (!id || !/^[A-Za-z0-9_-]{4,128}$/.test(id)) throw new BrokerReadFailed("CONSENT_MISSING");
  return { loginUrl: `${DHAN.auth}/login/consentApp-login?consentAppId=${encodeURIComponent(id)}` };
}
/** Step 3: the tokenId from the redirect becomes the access token. */
export async function dhanConsumeConsent(http: BrokerHttp, app: { appId: string; appSecret: string }, tokenId: string, now: Date): Promise<BrokerSession> {
  if (!/^[A-Za-z0-9_-]{4,256}$/.test(tokenId)) throw new BrokerRejection("INVALID_TOKEN_ID");
  const b = obj(await readCall(http, { kind: "AUTH", method: "POST", url: `${DHAN.auth}/app/consumeApp-consent?tokenId=${encodeURIComponent(tokenId)}`, headers: { app_id: app.appId, app_secret: app.appSecret } }, dhanErrors));
  const token = str(b?.["accessToken"]); if (!token) throw new BrokerReadFailed("TOKEN_MISSING");
  return { accessToken: token, expiresAt: istToIso(b?.["expiryTime"]) ?? new Date(now.getTime() + 23 * 3600_000).toISOString(), accountRef: maskAccount(b?.["dhanClientId"]) };
}
/** A token the trader generated on web.dhan.co: valid 24 hours from generation (we count 23 to be safe; verification reads the profile before anything else). */
export const dhanPastedSession = (accessToken: string, clientId: string, now: Date): BrokerSession => {
  if (!/^[A-Za-z0-9._-]{20,4096}$/.test(accessToken) || !/^[0-9]{4,20}$/.test(clientId)) throw new BrokerRejection("INVALID_TOKEN");
  return { accessToken, expiresAt: new Date(now.getTime() + 23 * 3600_000).toISOString(), accountRef: maskAccount(clientId) };
};
const segmentOf = (i: InstrumentRecord): string => ({ NSE: "NSE_EQ", BSE: "BSE_EQ", NFO: "NSE_FNO", BFO: "BSE_FNO" } as Record<string, string>)[i.exchange] ?? "";
const PRODUCT = { MIS: "INTRADAY", NRML: "MARGIN" } as const;
const ORDER_TYPE = { LIMIT: "LIMIT", MARKET: "MARKET", SL: "STOP_LOSS", "SL-M": "STOP_LOSS_MARKET" } as const;
const STATE = (s: string, filled: number): BrokerOrderState => s === "TRADED" ? "FILLED" : s === "CANCELLED" || s === "EXPIRED" ? "CANCELLED" : s === "REJECTED" ? "REJECTED" : filled > 0 ? "PARTIALLY_FILLED" : "OPEN";
export function readDhanOrder(row: unknown): BrokerOrder | null {
  const r = obj(row); if (!r) return null; const id = str(r["orderId"]), qty = num(r["quantity"]), filled = num(r["filledQty"]) ?? 0, st = str(r["orderStatus"]);
  if (!id || !/^[0-9]{1,24}$/.test(id) || qty === null || !st) return null;
  const state = STATE(st.toUpperCase(), filled), avg = num(r["averageTradedPrice"]);
  return { brokerOrderId: id, tag: str(r["correlationId"]), state, quantity: qty, filledQuantity: filled, averagePrice: filled > 0 && avg !== null && avg > 0 ? avg : null, limitPrice: num(r["price"]) || null, triggerPrice: num(r["triggerPrice"]) || null,
    rejectionReason: state === "REJECTED" ? (str(r["omsErrorDescription"]) ?? "").slice(0, 200) || null : null, updatedAt: istToIso(r["updateTime"]) ?? istToIso(r["createTime"]) ?? new Date(0).toISOString() };
}

export class DhanTraderAdapter extends AdapterBase implements TraderBrokerAdapter {
  readonly kind = "BROKER" as const; readonly name = "dhan"; readonly broker = "dhan" as const; readonly supportsStopOrders = true;
  private readonly http: BrokerHttp;
  constructor(o: AdapterOptions) { super(o); this.http = o.http ?? LOCKED_BROKER_HTTP; }
  private h(): Record<string, string> { return { "access-token": this.o.session.accessToken, "client-id": this.need("clientId"), Accept: "application/json" }; }
  private async get(path: string): Promise<unknown> { return readCall(this.http, { kind: "READ", method: "GET", url: `${DHAN.api}${path}`, headers: this.h() }, dhanErrors); }
  async verify(): Promise<{ accountRef: string | null }> { return { accountRef: maskAccount(obj(await this.get("/profile"))?.["dhanClientId"]) }; }
  async funds(): Promise<BrokerFunds> { const b = obj(await this.get("/fundlimit")), a = num(b?.["availabelBalance"]) ?? num(b?.["availableBalance"]); if (a === null) throw new BrokerReadFailed("FUNDS_UNREADABLE"); return { available: a, asOf: this.now().toISOString() }; }
  async quote(c: LiveContract): Promise<BrokerQuote | null> {
    const i = await this.resolve(c), seg = segmentOf(i), id = Number(i.token); if (!seg || !Number.isSafeInteger(id)) return null;
    const b = obj(await readCall(this.http, { kind: "READ", method: "POST", url: `${DHAN.api}/marketfeed/quote`, headers: this.h(), json: { [seg]: [id] } }, dhanErrors));
    const q = obj(obj(obj(b?.["data"])?.[seg])?.[String(id)]); if (!q) return null;
    const top = (side: unknown): number | null => { const p = num(obj(Array.isArray(side) ? side[0] : null)?.["price"]); return p !== null && p > 0 ? p : null; };
    const depth = obj(q["depth"]) ?? {}, asOf = istToIso(q["last_trade_time"]); if (!asOf) return null;
    const last = num(q["last_price"]); return { bid: top(depth["buy"]), ask: top(depth["sell"]), last: last !== null && last > 0 ? last : null, asOf };
  }
  async requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number> {
    const i = await this.resolve(r.contract);
    const b = obj(await readCall(this.http, { kind: "READ", method: "POST", url: `${DHAN.api}/margincalculator`, headers: this.h(), json: { dhanClientId: this.need("clientId"), exchangeSegment: segmentOf(i), transactionType: r.side, quantity: r.quantity, productType: PRODUCT[r.product], securityId: i.token, price: r.limitPrice ?? 0, triggerPrice: r.triggerPrice ?? 0 } }, dhanErrors));
    const m = num(b?.["totalMargin"]); if (m === null || m < 0) throw new BrokerReadFailed("MARGIN_UNREADABLE"); return m;
  }
  async place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }> {
    if (!/^[A-Za-z0-9_-]{1,30}$/.test(r.tag)) throw new BrokerRejection("INVALID_TAG");
    if (!Number.isInteger(r.quantity) || r.quantity <= 0) throw new BrokerRejection("INVALID_QUANTITY");
    const i = await this.resolve(r.contract), needsLimit = r.orderType === "LIMIT" || r.orderType === "SL", needsTrigger = r.orderType === "SL" || r.orderType === "SL-M";
    if ((needsLimit && !(r.limitPrice && r.limitPrice > 0)) || (needsTrigger && !(r.triggerPrice && r.triggerPrice > 0))) throw new BrokerRejection("INVALID_PRICE");
    const b = obj(await orderCall(this.http, { kind: "ORDER", method: "POST", url: `${DHAN.api}/orders`, headers: this.h(), json: { dhanClientId: this.need("clientId"), correlationId: r.tag, transactionType: r.side, exchangeSegment: segmentOf(i),
      productType: PRODUCT[r.product], orderType: ORDER_TYPE[r.orderType], validity: "DAY", securityId: i.token, quantity: r.quantity, disclosedQuantity: 0, price: needsLimit ? r.limitPrice : 0, triggerPrice: needsTrigger ? r.triggerPrice : 0, afterMarketOrder: false } }, dhanErrors));
    const id = str(b?.["orderId"]); if (!id || !/^[0-9]{1,24}$/.test(id)) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return { brokerOrderId: id };
  }
  async modify(id: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void> {
    const oid = DhanTraderAdapter.orderId(id, /^[0-9]{1,24}$/), row = obj(await this.get(`/orders/${oid}`)), cur = readDhanOrder(row); if (!cur || !row) throw new BrokerRejection("ORDER_NOT_FOUND");
    await orderCall(this.http, { kind: "ORDER", method: "PUT", url: `${DHAN.api}/orders/${oid}`, headers: this.h(), json: { dhanClientId: this.need("clientId"), orderId: oid, orderType: String(row["orderType"] ?? "LIMIT"), legName: "NA", validity: "DAY",
      quantity: change.quantity ?? cur.quantity, price: change.limitPrice ?? cur.limitPrice ?? 0, triggerPrice: change.triggerPrice ?? cur.triggerPrice ?? 0, disclosedQuantity: 0 } }, dhanErrors);
  }
  async cancel(id: string): Promise<void> { await orderCall(this.http, { kind: "ORDER", method: "DELETE", url: `${DHAN.api}/orders/${DhanTraderAdapter.orderId(id, /^[0-9]{1,24}$/)}`, headers: this.h() }, dhanErrors); }
  async orders(): Promise<BrokerOrder[]> {
    const rows = await this.get("/orders"); if (!Array.isArray(rows)) throw new BrokerReadFailed("ORDER_BOOK_UNREADABLE");
    const out = rows.map(readDhanOrder); if (out.some((x) => x === null)) throw new BrokerReadFailed("ORDER_BOOK_ROW_UNREADABLE"); return out as BrokerOrder[];
  }
  async positions(): Promise<BrokerPosition[]> {
    const rows = await this.get("/positions"); if (!Array.isArray(rows)) throw new BrokerReadFailed("POSITIONS_UNREADABLE");
    return rows.map((x) => { const p = obj(x) ?? {}, seg = String(p["exchangeSegment"] ?? ""), r = num(p["realizedProfit"]), u = num(p["unrealizedProfit"]);
      return { exchange: seg.startsWith("BSE") ? (seg.endsWith("FNO") ? "BFO" : "BSE") : seg.endsWith("FNO") ? "NFO" : "NSE", tradingSymbol: String(p["tradingSymbol"] ?? ""), product: String(p["productType"] ?? ""), quantity: num(p["netQty"]) ?? 0, averagePrice: num(p["costPrice"]), lastPrice: null, pnl: r !== null || u !== null ? (r ?? 0) + (u ?? 0) : null, realised: r, unrealised: u }; });
  }
}
