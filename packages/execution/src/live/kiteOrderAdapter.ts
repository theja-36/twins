import { parseQuoteTimestamp } from "@twins/kite";
import { BrokerOutcomeUnknown, BrokerRejection, type BrokerExecutionAdapter, type BrokerFunds, type BrokerInstrument, type BrokerOrder, type BrokerOrderState, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "./adapter";

/**
 * THE KITE ORDER ADAPTER (owner decision D24, 19 November 2026: "Yes, write it, gated"). Written against Kite Connect v3's documented order and margin API
 * (https://kite.trade/docs/connect/v3/orders/, /margins/, /user/; read on 19 November 2026). IT CANNOT SEND AN ORDER. Three locks, each sufficient on its own:
 *
 *   1. THE ENGINE'S GATE. Its kind is "BROKER"; `LiveExecutionEngine` refuses every BROKER adapter before it is touched (`liveAdapterGate`), with no setting that opens it.
 *   2. NO WRITE TRANSPORT EXISTS. Placing, modifying, cancelling and the margin calculation go through a `KiteOrderTransport`. The only one in this repository is
 *      `LOCKED_KITE_ORDER_TRANSPORT`, which refuses every call before anything is built into a request. It is the default and cannot be configured away:
 *      a working transport would have to be WRITTEN, which is the activation step D24 keeps separate.
 *   3. THE READ CLIENT HAS NO WRITE VERB. Funds, the order book and quotes go through the existing `KiteClient`, whose allow-list refuses every order path for
 *      POST, PUT and DELETE (pinned by `tests/unit/kite/allowlist.test.ts`). Nothing here widens that list.
 *
 * What is real and tested (with a fake transport and a fake read client only): the exact request each call would make, the reading of Kite's answers into the port's
 * types, and the classification of failures (a refusal by Kite is a REJECTION; a timeout, a 5xx or an unreadable success is UNKNOWN, because the order may exist).
 * Nothing here was sent to Kite. Kite's order `tag` is used as TWINS' idempotency key (alphanumeric, at most 20 characters, as documented).
 */
export interface KiteOrderTransport {
  /** A form-encoded write to an order path. Resolves with the HTTP status and body; throws on a network failure or a timeout. */
  write(method: "POST" | "PUT" | "DELETE", path: string, form: Record<string, string>): Promise<{ status: number; body: string }>;
  /** A JSON POST (the order-margin calculator). */
  postJson(path: string, body: unknown): Promise<{ status: number; body: string }>;
}
export class LiveOrderLocked extends Error { constructor(readonly operation: string) { super("live_order_transport_locked"); this.name = "LiveOrderLocked"; } }
/** The only order transport in the repository. Every call is refused before anything is sent. */
export const LOCKED_KITE_ORDER_TRANSPORT: KiteOrderTransport = Object.freeze({
  write: async (method: string, path: string): Promise<never> => { throw new LiveOrderLocked(`${method} ${path.split("/").slice(0, 3).join("/")}`); },
  postJson: async (path: string): Promise<never> => { throw new LiveOrderLocked(`POST ${path}`); },
});
/** The read side: `KiteClient` satisfies it (account reads and market-data reads, both GET only). */
export interface KiteReads { getAccountJson<T = unknown>(path: string, query?: Record<string, string | readonly string[]>): Promise<T>; getJson<T = unknown>(path: string, query?: Record<string, string | readonly string[]>): Promise<T> }
export interface KiteOrderAdapterOptions {
  reads: KiteReads;
  /** Lot, tick and freeze quantity for a contract: from the instrument list and the administrator's sizing terms. Never invented here. */
  instruments: (c: LiveContract) => Promise<BrokerInstrument | null>;
  now?: () => Date;
  /** Tests only. In the product this is always the locked transport (see the header). */
  transport?: KiteOrderTransport;
}

const EXCHANGES = new Set(["NSE", "BSE", "NFO", "BFO"]), SYMBOL = /^[A-Z0-9][A-Z0-9&_-]{0,39}$/, TAG = /^[A-Za-z0-9]{1,20}$/, ORDER_ID = /^[0-9]{1,20}$/;
const px = (n: number): string => { if (!Number.isFinite(n) || n <= 0) throw new BrokerRejection("INVALID_PRICE"); return String(n); };
const ident = (c: LiveContract): { exchange: string; tradingsymbol: string } => {
  if (!EXCHANGES.has(c.exchange) || !SYMBOL.test(c.tradingSymbol)) throw new BrokerRejection("INVALID_INSTRUMENT");
  return { exchange: c.exchange, tradingsymbol: c.tradingSymbol };
};
/** The form of `POST /orders/regular`. Only documented parameters; validity DAY; no autoslice, iceberg or market protection (an order above the freeze quantity is refused upstream, never split). */
export function kitePlaceForm(r: BrokerPlaceRequest): Record<string, string> {
  if (!Number.isInteger(r.quantity) || r.quantity <= 0) throw new BrokerRejection("INVALID_QUANTITY");
  if (!TAG.test(r.tag)) throw new BrokerRejection("INVALID_TAG");
  const f: Record<string, string> = { ...ident(r.contract), transaction_type: r.side, order_type: r.orderType, quantity: String(r.quantity), product: r.product, validity: "DAY", tag: r.tag };
  if (r.orderType === "LIMIT" || r.orderType === "SL") f["price"] = px(r.limitPrice ?? NaN);
  if (r.orderType === "SL" || r.orderType === "SL-M") f["trigger_price"] = px(r.triggerPrice ?? NaN);
  return f;
}
/** The form of `PUT /orders/regular/:order_id`: only what changes. */
export function kiteModifyForm(change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Record<string, string> {
  const f: Record<string, string> = {};
  if (change.quantity !== undefined) { if (!Number.isInteger(change.quantity) || change.quantity <= 0) throw new BrokerRejection("INVALID_QUANTITY"); f["quantity"] = String(change.quantity); }
  if (change.limitPrice !== undefined && change.limitPrice !== null) f["price"] = px(change.limitPrice);
  if (change.triggerPrice !== undefined && change.triggerPrice !== null) f["trigger_price"] = px(change.triggerPrice);
  if (Object.keys(f).length === 0) throw new BrokerRejection("NOTHING_TO_MODIFY");
  return f;
}
/** The body of `POST /margins/orders` (one order). */
export function kiteMarginBody(r: Omit<BrokerPlaceRequest, "tag">): unknown[] {
  return [{ ...ident(r.contract), transaction_type: r.side, variety: "regular", product: r.product, order_type: r.orderType, quantity: r.quantity, price: r.limitPrice ?? 0, trigger_price: r.triggerPrice ?? 0 }];
}
/**
 * Reads a write's answer. Kite refused it (4xx with its error type, or 429): a REJECTION, nothing was placed. A 5xx, Kite's network or general exception, or a
 * success that cannot be read: UNKNOWN, because the order may exist; only the order book can settle it.
 */
export function readKiteWrite(res: { status: number; body: string }): unknown {
  let j: Record<string, unknown> | null = null; try { const x = JSON.parse(res.body) as unknown; j = x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null; } catch { j = null; }
  const errorType = typeof j?.["error_type"] === "string" ? (j["error_type"] as string).slice(0, 40) : null;
  if (res.status >= 200 && res.status < 300) {
    const data = j?.["status"] === "success" ? j["data"] : undefined;
    if (data && typeof data === "object") return data;
    throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS");
  }
  if (res.status >= 500 || errorType === "NetworkException" || errorType === "GeneralException" || errorType === "DataException") throw new BrokerOutcomeUnknown(errorType ?? `HTTP_${res.status}`);
  if (res.status === 429) throw new BrokerRejection("RATE_LIMITED");
  if (res.status >= 400) throw new BrokerRejection(errorType ?? `HTTP_${res.status}`);
  throw new BrokerOutcomeUnknown(`HTTP_${res.status}`);
}
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const TERMINAL: Record<string, BrokerOrderState> = { COMPLETE: "FILLED", CANCELLED: "CANCELLED", REJECTED: "REJECTED" };
/** One row of `GET /orders`. A status Kite lists as interim, and any status not listed, is OPEN (or PARTIALLY_FILLED): never treated as final. null for a row that cannot be read. */
export function readKiteOrder(row: unknown): BrokerOrder | null {
  if (!row || typeof row !== "object") return null; const r = row as Record<string, unknown>;
  const id = typeof r["order_id"] === "string" ? r["order_id"] : null, qty = num(r["quantity"]), filled = num(r["filled_quantity"]) ?? 0, status = typeof r["status"] === "string" ? r["status"].toUpperCase() : null;
  if (!id || !ORDER_ID.test(id) || qty === null || qty < 0 || filled < 0 || !status) return null;
  const state: BrokerOrderState = TERMINAL[status] ?? (filled > 0 ? "PARTIALLY_FILLED" : "OPEN");
  const tag = typeof r["tag"] === "string" ? r["tag"] : Array.isArray(r["tags"]) && typeof r["tags"][0] === "string" ? (r["tags"][0] as string) : null;
  const avg = num(r["average_price"]), at = parseQuoteTimestamp(r["exchange_update_timestamp"]) ?? parseQuoteTimestamp(r["order_timestamp"]);
  return { brokerOrderId: id, tag, state, quantity: qty, filledQuantity: filled, averagePrice: filled > 0 && avg !== null && avg > 0 ? avg : null, limitPrice: num(r["price"]) || null, triggerPrice: num(r["trigger_price"]) || null,
    rejectionReason: state === "REJECTED" && typeof r["status_message"] === "string" ? r["status_message"].slice(0, 200) : null, updatedAt: at ?? new Date(0).toISOString() };
}
/** `GET /quote` for one instrument: best bid and ask from the depth (a price of 0 is an empty level), the last price, and Kite's own timestamp (never the fetch time). */
export function readKiteQuote(data: unknown, key: string): BrokerQuote | null {
  const q = data && typeof data === "object" ? (data as Record<string, unknown>)[key] : null; if (!q || typeof q !== "object") return null; const r = q as Record<string, unknown>;
  const asOf = parseQuoteTimestamp(r["timestamp"]); if (!asOf) return null;
  const top = (side: unknown): number | null => { const first = Array.isArray(side) ? (side[0] as Record<string, unknown> | undefined) : undefined; const p = num(first?.["price"]); return p !== null && p > 0 ? p : null; };
  const depth = (r["depth"] ?? {}) as Record<string, unknown>, last = num(r["last_price"]);
  return { bid: top(depth["buy"]), ask: top(depth["sell"]), last: last !== null && last > 0 ? last : null, asOf };
}

export class KiteOrderAdapter implements BrokerExecutionAdapter {
  readonly kind = "BROKER" as const;
  readonly name = "kite";
  private readonly transport: KiteOrderTransport;
  constructor(private readonly o: KiteOrderAdapterOptions) { this.transport = o.transport ?? LOCKED_KITE_ORDER_TRANSPORT; }
  private now(): Date { return (this.o.now ?? (() => new Date()))(); }
  /** `GET /user/margins/equity`: `net`, documented as the net cash balance available for trading. */
  async funds(): Promise<BrokerFunds> {
    const d = await this.o.reads.getAccountJson<Record<string, unknown>>("/user/margins/equity"), net = num(d?.["net"]);
    if (net === null) throw new BrokerOutcomeUnknown("FUNDS_UNREADABLE");
    return { available: net, asOf: this.now().toISOString() };
  }
  instrument(c: LiveContract): Promise<BrokerInstrument | null> { return this.o.instruments(c); }
  async quote(c: LiveContract): Promise<BrokerQuote | null> { const key = `${ident(c).exchange}:${c.tradingSymbol}`; return readKiteQuote(await this.o.reads.getJson("/quote", { i: key }), key); }
  /** `POST /margins/orders`: the sum of Kite's `total` for the order. Through the order transport, so locked like the rest. */
  async requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number> {
    const data = readKiteWrite(await this.transport.postJson("/margins/orders", kiteMarginBody(r)));
    const rows = Array.isArray(data) ? data : null; // the margin answer's data is a list
    if (!rows || rows.length === 0) throw new BrokerOutcomeUnknown("MARGIN_UNREADABLE");
    let total = 0; for (const x of rows) { const t = num((x as Record<string, unknown>)["total"]); if (t === null || t < 0) throw new BrokerOutcomeUnknown("MARGIN_UNREADABLE"); total += t; }
    return total;
  }
  async place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }> {
    const form = kitePlaceForm(r);
    let res: { status: number; body: string };
    try { res = await this.transport.write("POST", "/orders/regular", form); } catch (e) { if (e instanceof LiveOrderLocked) throw new BrokerRejection("LIVE_ORDER_TRANSPORT_LOCKED"); throw new BrokerOutcomeUnknown("NETWORK"); }
    const data = readKiteWrite(res), id = data && !Array.isArray(data) ? (data as Record<string, unknown>)["order_id"] : undefined;
    if (typeof id !== "string" || !ORDER_ID.test(id)) throw new BrokerOutcomeUnknown("MALFORMED_SUCCESS");
    return { brokerOrderId: id };
  }
  async modify(id: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void> { await this.call("PUT", id, kiteModifyForm(change)); }
  async cancel(id: string): Promise<void> { await this.call("DELETE", id, {}); }
  private async call(method: "PUT" | "DELETE", id: string, form: Record<string, string>): Promise<void> {
    if (!ORDER_ID.test(id)) throw new BrokerRejection("INVALID_ORDER_ID");
    let res: { status: number; body: string };
    try { res = await this.transport.write(method, `/orders/regular/${id}`, form); } catch (e) { if (e instanceof LiveOrderLocked) throw new BrokerRejection("LIVE_ORDER_TRANSPORT_LOCKED"); throw new BrokerOutcomeUnknown("NETWORK"); }
    readKiteWrite(res);
  }
  /** `GET /orders`: the day's order book. A row that cannot be read is left out and counted, never guessed. */
  async orders(): Promise<BrokerOrder[]> {
    const rows = await this.o.reads.getAccountJson<unknown>("/orders");
    if (!Array.isArray(rows)) throw new BrokerOutcomeUnknown("ORDER_BOOK_UNREADABLE");
    const out = rows.map(readKiteOrder);
    if (out.some((x) => x === null)) throw new BrokerOutcomeUnknown("ORDER_BOOK_ROW_UNREADABLE"); // a partial book would make reconciliation report false orphans or missing orders
    return out as BrokerOrder[];
  }
}
