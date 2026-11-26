import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BrokerOutcomeUnknown, BrokerRejection, KiteOrderAdapter, LiveExecutionEngine, LOCKED_KITE_ORDER_TRANSPORT, LiveOrderLocked, kiteMarginBody, kiteModifyForm, kitePlaceForm, liveTermsHash, memoryLiveLedger, readKiteOrder, readKiteQuote, readKiteWrite,
  type BrokerPlaceRequest, type KiteOrderTransport, type KiteReads, type LiveContract,
} from "../../../packages/execution/src/index";
import { KiteClient, Session } from "../../../packages/kite/src/index";

/**
 * The Kite order adapter (D24: "Yes, write it, gated"). EVERYTHING HERE IS OFFLINE: a fake read client and a fake transport. No request reaches Kite.
 * Answers below are shaped after Kite Connect v3's documented examples; ids, symbols and prices are SYNTHETIC.
 */
const C: LiveContract = { exchange: "NFO", tradingSymbol: "NIFTY31JAN24500CE", underlying: "NIFTY", instrumentType: "option", expiry: "2031-01-30", strike: 24500, optionType: "CE" };
const REQ: BrokerPlaceRequest = { contract: C, side: "BUY", quantity: 75, orderType: "LIMIT", limitPrice: 120.05, triggerPrice: null, product: "NRML", tag: "a1b2c3d4e5f6a7b8c9d0" };
const T0 = new Date("2031-01-06T05:00:05.000Z");
const ok = (data: unknown) => ({ status: 200, body: JSON.stringify({ status: "success", data }) }), err = (status: number, error_type: string) => ({ status, body: JSON.stringify({ status: "error", message: "x", error_type }) });
function fakeTransport(answers: Array<{ status: number; body: string } | Error>) {
  const sent: Array<{ method: string; path: string; form?: Record<string, string>; body?: unknown }> = [];
  const next = async () => { const a = answers.shift(); if (!a) throw new Error("no answer"); if (a instanceof Error) throw a; return a; };
  const t: KiteOrderTransport = { write: async (method, path, form) => { sent.push({ method, path, form }); return next(); }, postJson: async (path, body) => { sent.push({ method: "POST", path, body }); return next(); } };
  return { t, sent };
}
const reads = (o: Partial<Record<string, unknown>> = {}): KiteReads & { asked: string[] } => {
  const asked: string[] = [];
  return { asked, getAccountJson: async <T,>(p: string) => { asked.push(p); return o[p] as T; }, getJson: async <T,>(p: string, q?: Record<string, string | readonly string[]>) => { asked.push(`${p}?i=${String(q?.["i"])}`); return o[p] as T; } };
};
const inst = async () => ({ tradable: true, lotSize: 75, tickSize: "0.05", freezeQuantity: 1800 });
const ROW = { order_id: "151220000000000", status: "OPEN", tradingsymbol: "NIFTY31JAN24500CE", exchange: "NFO", transaction_type: "BUY", order_type: "LIMIT", product: "NRML", quantity: 75, filled_quantity: 0, pending_quantity: 75, price: 120.05, trigger_price: 0, average_price: 0, order_timestamp: "2031-01-06 10:30:01", exchange_update_timestamp: "2031-01-06 10:30:02", status_message: null, tag: "a1b2c3d4e5f6a7b8c9d0" };

describe("lock 1: the engine never reaches the Kite adapter", () => {
  it("the adapter is a BROKER, and submitting through it is refused before any read or write", async () => {
    const r = reads(), { t, sent } = fakeTransport([ok({ order_id: "1" })]), a = new KiteOrderAdapter({ reads: r, instruments: inst, transport: t, now: () => T0 });
    expect(a.kind).toBe("BROKER");
    const e = new LiveExecutionEngine({ adapter: a, ledger: memoryLiveLedger(), now: () => T0, assertOrderAllowed: async () => {}, revalidate: async () => ({ ok: true, reasons: [] }) });
    const terms = { contract: C, side: "BUY" as const, quantity: 75, orderType: "LIMIT" as const, limitPrice: 120.05, triggerPrice: null, product: "NRML" as const };
    expect(await e.submit({ userId: "u", decisionId: "d", approvalId: "a", terms, confirmedTermsHash: liveTermsHash(terms) })).toMatchObject({ status: "REFUSED", reasons: ["real_broker_execution_not_authorised"] });
    expect(sent).toEqual([]); expect(r.asked).toEqual([]);
  });
});

describe("lock 2: the default transport refuses every write, before anything is sent", () => {
  it("place, modify, cancel and the margin calculation all refuse with the locked transport", async () => {
    const a = new KiteOrderAdapter({ reads: reads(), instruments: inst });
    await expect(a.place(REQ)).rejects.toMatchObject({ name: "BrokerRejection", code: "LIVE_ORDER_TRANSPORT_LOCKED" });
    await expect(a.modify("151220000000000", { quantity: 75 })).rejects.toMatchObject({ code: "LIVE_ORDER_TRANSPORT_LOCKED" });
    await expect(a.cancel("151220000000000")).rejects.toMatchObject({ code: "LIVE_ORDER_TRANSPORT_LOCKED" });
    await expect(a.requiredMargin(REQ)).rejects.toBeInstanceOf(LiveOrderLocked);
    await expect(LOCKED_KITE_ORDER_TRANSPORT.write("POST", "/orders/regular", {})).rejects.toBeInstanceOf(LiveOrderLocked);
    expect(Object.isFrozen(LOCKED_KITE_ORDER_TRANSPORT)).toBe(true);
  });
  it("the repository contains no other order transport: nothing implements a write to Kite", () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (["node_modules", "dist", ".next"].includes(e.name) ? [] : walk(join(d, e.name))) : /\.(ts|tsx|mjs|js)$/.test(e.name) ? [join(d, e.name)] : []));
    const files = ["packages", "apps", "services", "adapters", "scripts"].flatMap((d) => walk(join(process.cwd(), d)));
    const implementers = files.filter((f) => /KiteOrderTransport\s*=\s*\{|implements\s+KiteOrderTransport|:\s*KiteOrderTransport\s*=/.test(readFileSync(f, "utf8")));
    expect(implementers.map((f) => f.slice(process.cwd().length + 1))).toEqual(["packages/execution/src/live/kiteOrderAdapter.ts"]); // only LOCKED_KITE_ORDER_TRANSPORT
    const wired = files.filter((f) => !f.includes("packages/execution/src/live/") && /new KiteOrderAdapter\(/.test(readFileSync(f, "utf8")));
    expect(wired).toEqual([]); // nothing in the product constructs it
  });
});

describe("lock 3: the read client still refuses every order write", () => {
  it("KiteClient has no write path to the order endpoints, whatever the method", async () => {
    let calls = 0; const c = new KiteClient({ apiKey: "testkey", session: new Session(), baseUrl: "http://127.0.0.1:9", fetch: (async () => { calls++; throw new Error("no"); }) as typeof fetch });
    await expect(c.getAccountJson("/orders/regular")).rejects.toMatchObject({ code: "NOT_ALLOWED" });
    await expect(c.getJson("/margins/orders")).rejects.toMatchObject({ code: "NOT_ALLOWED" }); expect(calls).toBe(0);
  });
});

describe("the requests it would make (built and checked, never sent)", () => {
  it("place: only documented parameters, validity DAY, the idempotency key as the tag, no autoslice or market protection", () => {
    expect(kitePlaceForm(REQ)).toEqual({ exchange: "NFO", tradingsymbol: "NIFTY31JAN24500CE", transaction_type: "BUY", order_type: "LIMIT", quantity: "75", product: "NRML", validity: "DAY", tag: "a1b2c3d4e5f6a7b8c9d0", price: "120.05" });
    expect(kitePlaceForm({ ...REQ, orderType: "SL", triggerPrice: 119.5 })).toMatchObject({ order_type: "SL", price: "120.05", trigger_price: "119.5" });
  });
  it.each([
    ["an exchange outside NSE, BSE, NFO, BFO", { contract: { ...C, exchange: "MCX" } }, "INVALID_INSTRUMENT"],
    ["a symbol with a space or lower case", { contract: { ...C, tradingSymbol: "nifty 24500" } }, "INVALID_INSTRUMENT"],
    ["a tag longer than 20 characters", { tag: "a".repeat(21) }, "INVALID_TAG"],
    ["a tag with a dash", { tag: "abc-def" }, "INVALID_TAG"],
    ["a fractional quantity", { quantity: 7.5 }, "INVALID_QUANTITY"],
    ["a limit order with no price", { limitPrice: null }, "INVALID_PRICE"],
    ["a stop order with no trigger", { orderType: "SL" as const }, "INVALID_PRICE"],
  ])("refuses %s", (_n, change, code) => { expect(() => kitePlaceForm({ ...REQ, ...change } as BrokerPlaceRequest)).toThrow(expect.objectContaining({ code })); });
  it("modify sends only what changes; the margin body names the order exactly", () => {
    expect(kiteModifyForm({ quantity: 150 })).toEqual({ quantity: "150" }); expect(kiteModifyForm({ limitPrice: 119.95 })).toEqual({ price: "119.95" });
    expect(() => kiteModifyForm({})).toThrow(expect.objectContaining({ code: "NOTHING_TO_MODIFY" }));
    expect(kiteMarginBody(REQ)).toEqual([{ exchange: "NFO", tradingsymbol: "NIFTY31JAN24500CE", transaction_type: "BUY", variety: "regular", product: "NRML", order_type: "LIMIT", quantity: 75, price: 120.05, trigger_price: 0 }]);
  });
  it("with a test transport, each call goes to the documented path and method", async () => {
    const { t, sent } = fakeTransport([ok({ order_id: "151220000000000" }), ok({ order_id: "151220000000000" }), ok({ order_id: "151220000000000" }), ok([{ total: 9003.75 }])]);
    const a = new KiteOrderAdapter({ reads: reads(), instruments: inst, transport: t });
    expect(await a.place(REQ)).toEqual({ brokerOrderId: "151220000000000" }); await a.modify("151220000000000", { limitPrice: 119.95 }); await a.cancel("151220000000000");
    expect(await a.requiredMargin(REQ)).toBe(9003.75);
    expect(sent.map((s) => `${s.method} ${s.path}`)).toEqual(["POST /orders/regular", "PUT /orders/regular/151220000000000", "DELETE /orders/regular/151220000000000", "POST /margins/orders"]);
    await expect(a.cancel("../1")).rejects.toMatchObject({ code: "INVALID_ORDER_ID" });
  });
});

describe("reading Kite's answers: a refusal is a rejection; anything that may have placed the order is UNKNOWN", () => {
  it.each([[err(400, "InputException"), "InputException"], [err(400, "MarginException"), "MarginException"], [err(403, "TokenException"), "TokenException"], [err(429, "NetworkException"), "NetworkException"]])("%#: Kite refused: a rejection", (res, code) => {
    if (code === "NetworkException") { expect(() => readKiteWrite(res)).toThrow(BrokerOutcomeUnknown); return; }
    expect(() => readKiteWrite(res)).toThrow(expect.objectContaining({ name: "BrokerRejection", code }));
  });
  it("429 without an exception type is a rejection; a 5xx, Kite's general exception and an unreadable success are UNKNOWN", () => {
    expect(() => readKiteWrite({ status: 429, body: "" })).toThrow(expect.objectContaining({ code: "RATE_LIMITED" }));
    for (const r of [{ status: 502, body: "<html>" }, err(500, "GeneralException"), { status: 200, body: "{not json" }, ok(null), { status: 200, body: JSON.stringify({ status: "error" }) }]) expect(() => readKiteWrite(r)).toThrow(BrokerOutcomeUnknown);
  });
  it("a place whose answer has no usable order id, or whose transport failed mid-way, is UNKNOWN (the engine then reconciles by tag)", async () => {
    const { t } = fakeTransport([ok({ order_id: 42 }), new Error("socket hang up")]), a = new KiteOrderAdapter({ reads: reads(), instruments: inst, transport: t });
    await expect(a.place(REQ)).rejects.toBeInstanceOf(BrokerOutcomeUnknown); await expect(a.place(REQ)).rejects.toMatchObject({ code: "NETWORK" });
    expect(new BrokerRejection("x")).toBeInstanceOf(Error);
  });
});

describe("reading the order book, funds and quotes", () => {
  it("maps statuses: COMPLETE is filled; CANCELLED and REJECTED are final; every interim or unknown status stays open", () => {
    expect(readKiteOrder(ROW)).toEqual({ brokerOrderId: "151220000000000", tag: "a1b2c3d4e5f6a7b8c9d0", state: "OPEN", quantity: 75, filledQuantity: 0, averagePrice: null, limitPrice: 120.05, triggerPrice: null, rejectionReason: null, updatedAt: "2031-01-06T05:00:02.000Z" });
    expect(readKiteOrder({ ...ROW, status: "COMPLETE", filled_quantity: 75, average_price: 120 })).toMatchObject({ state: "FILLED", averagePrice: 120 });
    expect(readKiteOrder({ ...ROW, status: "OPEN", filled_quantity: 25, average_price: 120 })).toMatchObject({ state: "PARTIALLY_FILLED", filledQuantity: 25 });
    expect(readKiteOrder({ ...ROW, status: "REJECTED", status_message: "Insufficient funds" })).toMatchObject({ state: "REJECTED", rejectionReason: "Insufficient funds" });
    for (const s of ["TRIGGER PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED", "MODIFY PENDING", "CANCEL PENDING", "MODIFIED", "SOMETHING NEW"]) expect(readKiteOrder({ ...ROW, status: s })?.state).toBe("OPEN");
    expect(readKiteOrder({ ...ROW, tag: undefined, tags: ["fromtags"] })?.tag).toBe("fromtags");
    for (const bad of [null, {}, { ...ROW, order_id: 151 }, { ...ROW, order_id: "abc" }, { ...ROW, quantity: "x" }, { ...ROW, status: 3 }]) expect(readKiteOrder(bad)).toBeNull();
  });
  it("an order book with a row it cannot read is UNKNOWN as a whole (a partial book would make reconciliation report false orphans)", async () => {
    const a = new KiteOrderAdapter({ reads: reads({ "/orders": [ROW, { order_id: "x" }] }), instruments: inst });
    await expect(a.orders()).rejects.toMatchObject({ code: "ORDER_BOOK_ROW_UNREADABLE" });
    expect(await new KiteOrderAdapter({ reads: reads({ "/orders": [ROW] }), instruments: inst }).orders()).toHaveLength(1);
  });
  it("funds are Kite's equity `net`; quotes take depth, last price and Kite's own time (empty levels are no price)", async () => {
    const r = reads({ "/user/margins/equity": { enabled: true, net: 50250.5, available: { cash: 51000, live_balance: 50250.5 } }, "/quote": { "NFO:NIFTY31JAN24500CE": { timestamp: "2031-01-06 10:30:04", last_price: 120, depth: { buy: [{ price: 119.95, quantity: 75 }], sell: [{ price: 0, quantity: 0 }] } } } });
    const a = new KiteOrderAdapter({ reads: r, instruments: inst, now: () => T0 });
    expect(await a.funds()).toEqual({ available: 50250.5, asOf: T0.toISOString() });
    expect(await a.quote(C)).toEqual({ bid: 119.95, ask: null, last: 120, asOf: "2031-01-06T05:00:04.000Z" });
    expect(r.asked).toEqual(["/user/margins/equity", "/quote?i=NFO:NIFTY31JAN24500CE"]);
    expect(readKiteQuote({ "NFO:X": { last_price: 1 } }, "NFO:X")).toBeNull(); // no Kite timestamp: no quote (the fetch time is never used instead)
    await expect(new KiteOrderAdapter({ reads: reads({ "/user/margins/equity": { net: "n/a" } }), instruments: inst }).funds()).rejects.toBeInstanceOf(BrokerOutcomeUnknown);
  });
});
