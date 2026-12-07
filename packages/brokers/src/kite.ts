import { BrokerOutcomeUnknown, BrokerRejection, kiteMarginBody, kiteModifyForm, kitePlaceForm, readKiteOrder, readKiteQuote, type BrokerFunds, type BrokerOrder, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "@twins/execution";
import { AdapterBase, type AdapterOptions } from "./adapterBase";
import { LOCKED_BROKER_HTTP, type BrokerHttp, type BrokerHttpRequest } from "./http";
import { BrokerReadFailed, maskAccount, type BrokerPosition, type BrokerSession, type TraderBrokerAdapter } from "./types";
import { code, nextIstTime, num, obj, orderCall, readCall, sha256hex, str, type ErrorReader } from "./util";

/**
 * A TRADER's own Zerodha Kite Connect v3 account (owner decision 5 Dec 2026). Written from Kite Connect v3's public documentation, read 5 Dec 2026:
 *   https://kite.trade/docs/connect/v3/user/ (login flow, POST /session/token, checksum = SHA-256(api_key + request_token + api_secret), token valid until 6 AM the next day,
 *   header "Authorization: token api_key:access_token", "X-Kite-Version: 3"), https://kite.trade/docs/connect/v3/orders/ (regular orders, tag <= 20 alphanumeric, statuses),
 *   https://kite.trade/docs/connect/v3/margins/ (POST /margins/orders), https://kite.trade/docs/connect/v3/market-quotes/ (GET /quote), https://kite.trade/docs/connect/v3/portfolio/.
 * Model: the trader brings their own Kite Connect app (api key + api secret; ₹500/month "Connect" plan or the free "Personal" plan for orders). The request/answer formats are the
 * existing, tested ones in packages/execution/src/live/kiteOrderAdapter.ts (reused here); the transport differs: this adapter uses the trader's own session, never the administrator's.
 * The administrator's market-data client (packages/kite) is not used and stays read-only.
 * Stop orders: Kite accepts SL and SL-M regular orders (supportsStopOrders = true).
 */
export const KITE = { api: "https://api.kite.trade", login: "https://kite.zerodha.com/connect/login", hosts: ["api.kite.trade", "kite.zerodha.com"] } as const;
export const kiteErrors: ErrorReader = (status, body) => {
  const t = str(obj(body)?.["error_type"]) ?? `HTTP_${status}`;
  return { code: code(t, `HTTP_${status}`), session: t === "TokenException", retryable: t === "NetworkException" || t === "GeneralException" || t === "DataException" };
};
/** The browser sign-in URL. `state` comes back in redirect_params (Kite returns them to the registered redirect URL with request_token). */
export const kiteLoginUrl = (apiKey: string, state: string): string => `${KITE.login}?v=3&api_key=${encodeURIComponent(apiKey)}&redirect_params=${encodeURIComponent(`state=${state}`)}`;
/** Exchanges the one-time request_token for the trader's access token. */
export async function kiteExchangeToken(http: BrokerHttp, app: { apiKey: string; apiSecret: string }, requestToken: string, now: Date): Promise<BrokerSession> {
  if (!/^[A-Za-z0-9]{6,64}$/.test(requestToken)) throw new BrokerRejection("INVALID_REQUEST_TOKEN");
  const body = obj(await readCall(http, { kind: "AUTH", method: "POST", url: `${KITE.api}/session/token`, headers: { "X-Kite-Version": "3" },
    form: { api_key: app.apiKey, request_token: requestToken, checksum: sha256hex(app.apiKey + requestToken + app.apiSecret) } }, kiteErrors));
  const d = obj(body?.["data"]), token = str(d?.["access_token"]);
  if (!token) throw new BrokerReadFailed("TOKEN_MISSING");
  return { accessToken: token, expiresAt: nextIstTime(now, 6, 0).toISOString(), accountRef: maskAccount(d?.["user_id"]) };
}

export class KiteTraderAdapter extends AdapterBase implements TraderBrokerAdapter {
  readonly kind = "BROKER" as const; readonly name = "kite"; readonly broker = "kite" as const; readonly supportsStopOrders = true;
  private readonly http: BrokerHttp;
  constructor(o: AdapterOptions) { super(o); this.http = o.http ?? LOCKED_BROKER_HTTP; }
  private h(): Record<string, string> { return { "X-Kite-Version": "3", Authorization: `token ${this.need("apiKey")}:${this.o.session.accessToken}` }; }
  private async read(path: string): Promise<unknown> { return obj(await readCall(this.http, { kind: "READ", method: "GET", url: `${KITE.api}${path}`, headers: this.h() }, kiteErrors))?.["data"]; }
  private async order(r: Omit<BrokerHttpRequest, "headers" | "kind">): Promise<Record<string, unknown>> {
    const b = obj(await orderCall(this.http, { ...r, kind: "ORDER", headers: this.h() }, kiteErrors));
    const d = b?.["status"] === "success" ? obj(b["data"]) : null; if (!d) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return d;
  }
  async verify(): Promise<{ accountRef: string | null }> { return { accountRef: maskAccount(obj(await this.read("/user/profile"))?.["user_id"]) }; }
  async funds(): Promise<BrokerFunds> { const net = num(obj(await this.read("/user/margins/equity"))?.["net"]); if (net === null) throw new BrokerReadFailed("FUNDS_UNREADABLE"); return { available: net, asOf: this.now().toISOString() }; }
  async quote(c: LiveContract): Promise<BrokerQuote | null> { const i = await this.resolve(c), key = `${i.exchange}:${i.tradingSymbol}`; return readKiteQuote(await this.read(`/quote?i=${encodeURIComponent(key)}`), key); }
  async requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number> {
    const i = await this.resolve(r.contract);
    const b = obj(await readCall(this.http, { kind: "READ", method: "POST", url: `${KITE.api}/margins/orders`, headers: this.h(), json: kiteMarginBody({ ...r, contract: { ...r.contract, tradingSymbol: i.tradingSymbol } }) }, kiteErrors));
    const rows = Array.isArray(b?.["data"]) ? (b["data"] as unknown[]) : null; if (!rows?.length) throw new BrokerReadFailed("MARGIN_UNREADABLE");
    let total = 0; for (const x of rows) { const t = num(obj(x)?.["total"]); if (t === null || t < 0) throw new BrokerReadFailed("MARGIN_UNREADABLE"); total += t; } return total;
  }
  async place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }> {
    const i = await this.resolve(r.contract), d = await this.order({ method: "POST", url: `${KITE.api}/orders/regular`, form: kitePlaceForm({ ...r, contract: { ...r.contract, tradingSymbol: i.tradingSymbol } }) });
    const id = str(d["order_id"]); if (!id || !/^[0-9]{1,20}$/.test(id)) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS"); return { brokerOrderId: id };
  }
  async modify(id: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void> { await this.order({ method: "PUT", url: `${KITE.api}/orders/regular/${KiteTraderAdapter.orderId(id, /^[0-9]{1,20}$/)}`, form: kiteModifyForm(change) }); }
  async cancel(id: string): Promise<void> { await this.order({ method: "DELETE", url: `${KITE.api}/orders/regular/${KiteTraderAdapter.orderId(id, /^[0-9]{1,20}$/)}` }); }
  async orders(): Promise<BrokerOrder[]> {
    const rows = await this.read("/orders"); if (!Array.isArray(rows)) throw new BrokerReadFailed("ORDER_BOOK_UNREADABLE");
    const out = rows.map(readKiteOrder); if (out.some((x) => x === null)) throw new BrokerReadFailed("ORDER_BOOK_ROW_UNREADABLE"); return out as BrokerOrder[];
  }
  async positions(): Promise<BrokerPosition[]> {
    const net = obj(await this.read("/portfolio/positions"))?.["net"]; if (!Array.isArray(net)) throw new BrokerReadFailed("POSITIONS_UNREADABLE");
    return net.map((x) => { const p = obj(x) ?? {}; return { exchange: String(p["exchange"] ?? ""), tradingSymbol: String(p["tradingsymbol"] ?? ""), product: String(p["product"] ?? ""), quantity: num(p["quantity"]) ?? 0, averagePrice: num(p["average_price"]), lastPrice: num(p["last_price"]), pnl: num(p["pnl"]), realised: num(p["realised"]), unrealised: num(p["unrealised"]) }; });
  }
}
