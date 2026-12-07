import { describe, expect, it } from "vitest";
import {
  BrokerOutcomeUnknown, DEFAULT_LIVE_POLICY, LiveExecutionEngine, liveAdapterGate, liveTermsHash, memoryLiveLedger, mockBroker, onGrid, verifyLiveChain,
  type BrokerExecutionAdapter, type LiveAlert, type LiveContract, type LiveOrderIntent,
} from "../../../packages/execution/src/index";

/** The live execution path, proved with the in-memory MOCK broker only. SYNTHETIC contract terms and prices throughout: nothing here is a real lot size, tick or fill. */
const T0 = new Date("2031-01-06T05:00:00.000Z");
const C: LiveContract = { exchange: "NFO", tradingSymbol: "TESTIDX31JAN24500CE", underlying: "TESTIDX", instrumentType: "option", expiry: "2031-01-30", strike: 24500, optionType: "CE" };
const K = "NFO:TESTIDX31JAN24500CE";
const terms = (o: Partial<LiveOrderIntent> = {}): LiveOrderIntent => ({ contract: C, side: "BUY", quantity: 100, orderType: "LIMIT", limitPrice: 120.05, triggerPrice: null, product: "NRML", ...o });
function setup(o: { now?: Date; halted?: boolean; revalidate?: { ok: boolean; reasons: string[] } } = {}) {
  let clock = o.now ?? T0, halted = o.halted ?? false; const alerts: LiveAlert[] = [];
  const broker = mockBroker({ now: () => clock, funds: { available: 50_000, asOf: T0.toISOString() }, instruments: { [K]: { tradable: true, lotSize: 50, tickSize: "0.05", freezeQuantity: 1000 } }, quotes: { [K]: { bid: 119.9, ask: 120.1, last: 120, asOf: T0.toISOString() } } });
  const ledger = memoryLiveLedger();
  const engine = new LiveExecutionEngine({ adapter: broker, ledger, now: () => clock, alert: (a) => alerts.push(a),
    assertOrderAllowed: async () => { if (halted) throw new Error("halted"); }, revalidate: async () => o.revalidate ?? { ok: true, reasons: [] } });
  const send = (t = terms(), extra: Partial<{ decisionId: string; confirmedTermsHash: string }> = {}) => engine.submit({ userId: "u1", decisionId: extra.decisionId ?? "d1", approvalId: "a1", terms: t, confirmedTermsHash: extra.confirmedTermsHash ?? liveTermsHash(t) });
  return { broker, ledger, engine, alerts, send, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); }, halt: (h: boolean) => { halted = h; } };
}

describe("a real broker is refused, always", () => {
  it("the gate refuses any adapter that is not the mock, with no way around it", () => {
    expect(liveAdapterGate({ kind: "BROKER" })).toEqual({ allowed: false, reasons: ["real_broker_execution_not_authorised"] });
    expect(liveAdapterGate({ kind: "MOCK" }).allowed).toBe(true);
  });
  it("submitting through a real-broker adapter is refused before the broker, the ledger or the revalidation is touched", async () => {
    const touched: string[] = [], real: BrokerExecutionAdapter = { kind: "BROKER", name: "any-real-broker",
      funds: async () => { touched.push("funds"); return { available: 1e9, asOf: T0.toISOString() }; }, instrument: async () => { touched.push("instrument"); return null; }, quote: async () => { touched.push("quote"); return null; },
      requiredMargin: async () => { touched.push("margin"); return 0; }, place: async () => { touched.push("place"); return { brokerOrderId: "X" }; }, modify: async () => { touched.push("modify"); }, cancel: async () => { touched.push("cancel"); }, orders: async () => [] };
    const ledger = memoryLiveLedger(); let revalidated = false;
    const e = new LiveExecutionEngine({ adapter: real, ledger, now: () => T0, assertOrderAllowed: async () => {}, revalidate: async () => { revalidated = true; return { ok: true, reasons: [] }; } });
    expect(await e.submit({ userId: "u1", decisionId: "d1", approvalId: "a1", terms: terms(), confirmedTermsHash: liveTermsHash(terms()) })).toEqual({ status: "REFUSED", reasons: ["real_broker_execution_not_authorised"], checks: [] });
    expect(touched).toEqual([]); expect(revalidated).toBe(false); expect(await ledger.list(null)).toEqual([]);
  });
});

describe("preview: every check is reported, nothing is sent or written", () => {
  it("a well-formed order passes and shows the broker's figures", async () => {
    const { engine, broker, ledger } = setup(), p = await engine.preview(terms());
    expect(p).toMatchObject({ ok: true, reasons: [], adapterKind: "MOCK", requiredMargin: 12_005, notional: 12_005 });
    expect(broker.calls.some((c) => c.op === "place")).toBe(false); expect(await ledger.list(null)).toEqual([]);
  });
  it.each([
    ["not a lot multiple", { quantity: 120 }, "lot_multiple"],
    ["above the freeze quantity (never split)", { quantity: 1050 }, "freeze_quantity"],
    ["limit off the tick grid", { limitPrice: 120.03 }, "limit_on_tick"],
    ["limit far from the touch", { limitPrice: 130 }, "limit_near_touch"],
    ["a market order", { orderType: "MARKET" as const, limitPrice: null }, "order_type"],
    ["a stop order with no trigger", { orderType: "SL" as const }, "prices_present"],
    ["a buy stop whose trigger is above its limit", { orderType: "SL" as const, triggerPrice: 121 }, "trigger_side"],
    ["more margin than funds", { quantity: 500 }, "funds_cover_margin"],
  ])("%s is refused (%s)", async (_n, change, reason) => { const { engine } = setup(); expect((await engine.preview(terms(change))).reasons).toContain(reason); });
  it("an unknown or untradable instrument, a stale, missing or one-sided quote, and stale funds are each refused", async () => {
    const s = setup(); expect((await s.engine.preview(terms({ contract: { ...C, tradingSymbol: "NOPE" } }))).reasons).toContain("instrument");
    s.advance(DEFAULT_LIVE_POLICY.maxQuoteAgeMs + 1); expect((await s.engine.preview(terms())).reasons).toContain("quote_fresh");
    s.broker.setQuote(K, { bid: 119.9, ask: null, last: 120, asOf: new Date(T0.getTime() + DEFAULT_LIVE_POLICY.maxQuoteAgeMs + 1).toISOString() }); expect((await s.engine.preview(terms())).reasons).toEqual(expect.arrayContaining(["two_sided"]));
    s.broker.setQuote(K, null); expect((await s.engine.preview(terms())).reasons).toEqual(expect.arrayContaining(["quote_fresh", "two_sided"]));
    const f = setup(); f.advance(DEFAULT_LIVE_POLICY.maxFundsAgeMs + 1); f.broker.setQuote(K, { bid: 119.9, ask: 120.1, last: 120, asOf: new Date(T0.getTime() + DEFAULT_LIVE_POLICY.maxFundsAgeMs + 1).toISOString() });
    expect((await f.engine.preview(terms())).reasons).toEqual(["funds_fresh"]);
  });
  it("the tick check is exact decimal arithmetic", () => { expect(onGrid(120.05, "0.05")).toBe(true); expect(onGrid(0.15, "0.05")).toBe(true); expect(onGrid(120.03, "0.05")).toBe(false); expect(onGrid(1e21, "0.05")).toBeNull(); });
});

describe("submit: confirmed terms, every check again, recorded before the broker is called", () => {
  it("sends exactly the confirmed terms and records the request first, then the acknowledgement", async () => {
    const s = setup(), r = await s.send();
    expect(r.status).toBe("ACKNOWLEDGED"); if (r.status !== "ACKNOWLEDGED") return;
    expect(r.order).toMatchObject({ state: "OPEN", adapterKind: "MOCK", brokerOrderId: "MOCK-000001", request: { quantity: 100, limitPrice: 120.05 } });
    expect(r.order.events.map((e) => e.type)).toEqual(["SUBMIT_REQUESTED", "ACKNOWLEDGED"]); expect(verifyLiveChain(r.order).ok).toBe(true);
  });
  it("refuses terms that differ from what the person confirmed", async () => {
    const s = setup(); expect(await s.send(terms({ quantity: 150 }), { confirmedTermsHash: liveTermsHash(terms()) })).toMatchObject({ status: "REFUSED", reasons: ["confirmation_does_not_match_terms"] });
    expect(s.broker.calls.filter((c) => c.op === "place")).toHaveLength(0);
  });
  it("refuses while trading is halted, and when the server's revalidation fails, without calling the broker", async () => {
    const h = setup({ halted: true }); expect(await h.send()).toMatchObject({ status: "REFUSED", reasons: ["trading_halted_or_disabled"] });
    const v = setup({ revalidate: { ok: false, reasons: ["approval_expired"] } }); expect(await v.send()).toMatchObject({ status: "REFUSED", reasons: ["approval_expired"] });
    expect([...h.broker.calls, ...v.broker.calls].filter((c) => c.op === "place")).toHaveLength(0); expect(await h.ledger.list(null)).toEqual([]);
  });
  it("refuses when the market moved away since the preview (checks run again at sending time)", async () => {
    const s = setup(); s.broker.setQuote(K, { bid: 129.9, ask: 130.1, last: 130, asOf: T0.toISOString() });
    expect(await s.send()).toMatchObject({ status: "REFUSED", reasons: ["limit_near_touch"] });
  });
  it("is idempotent: the same user, decision and terms never create a second order", async () => {
    const s = setup(), a = await s.send(), b = await s.send();
    expect(a.status).toBe("ACKNOWLEDGED"); expect(b.status).toBe("DUPLICATE"); expect(s.broker.calls.filter((c) => c.op === "place")).toHaveLength(1);
  });
  it("a broker rejection is recorded as REJECTED", async () => {
    const s = setup(); s.broker.nextPlace("REJECT", "MARGIN_SHORTFALL"); const r = await s.send();
    expect(r).toMatchObject({ status: "REJECTED", order: { state: "REJECTED" } });
  });
});

describe("a lost answer is UNKNOWN until the broker's own book settles it", () => {
  it("accepted but the answer was lost: no retry is allowed, and reconciliation finds the order by its tag", async () => {
    const s = setup(); s.broker.nextPlace("LOSE_ANSWER_AFTER_ACCEPT"); const r = await s.send();
    expect(r).toMatchObject({ status: "UNKNOWN", order: { state: "UNKNOWN", brokerOrderId: null } }); expect(s.alerts.map((a) => a.code)).toContain("LIVE_ORDER_OUTCOME_UNKNOWN");
    expect(await s.send()).toMatchObject({ status: "REFUSED", reasons: ["awaiting_reconciliation"] });
    const rep = await s.engine.reconcile("u1"); expect(rep).toMatchObject({ changed: 1, stillUnknown: 0, orphans: [] });
    const [o] = await s.ledger.list("u1"); expect(o).toMatchObject({ state: "OPEN", brokerOrderId: "MOCK-000001" }); expect(o!.events.map((e) => e.type)).toContain("FOUND_BY_RECONCILIATION");
    expect(s.broker.calls.filter((c) => c.op === "place")).toHaveLength(1);
  });
  it("never reached the broker: it stays UNKNOWN through the grace period, then becomes NOT_PLACED", async () => {
    const s = setup(); s.broker.nextPlace("LOSE_ANSWER_BEFORE_ACCEPT"); await s.send();
    expect((await s.engine.reconcile("u1")).stillUnknown).toBe(1);
    s.advance(DEFAULT_LIVE_POLICY.unknownGraceMs); expect((await s.engine.reconcile("u1")).changed).toBe(1);
    expect((await s.ledger.list("u1"))[0]).toMatchObject({ state: "NOT_PLACED" });
  });
  it("an adapter error that is neither a rejection nor a timeout is also UNKNOWN, never REJECTED", async () => {
    const s = setup(); const place = s.broker.place; s.broker.place = async () => { throw new Error("socket hang up"); };
    expect(await s.send()).toMatchObject({ status: "UNKNOWN" }); s.broker.place = place; expect(BrokerOutcomeUnknown.name).toBe("BrokerOutcomeUnknown");
  });
});

describe("fills, cancels, modifications and the kill switch", () => {
  it("partial then full fills become events with the broker's quantities and average price", async () => {
    const s = setup(); await s.send(); s.broker.fill("MOCK-000001", 50, 120); await s.engine.reconcile("u1");
    expect((await s.ledger.list("u1"))[0]).toMatchObject({ state: "PARTIALLY_FILLED", filledQuantity: 50, averagePrice: 120 });
    s.broker.fill("MOCK-000001", 50, 120.1); await s.engine.reconcile("u1"); const [o] = await s.ledger.list("u1");
    expect(o).toMatchObject({ state: "FILLED", filledQuantity: 100 }); expect(o!.averagePrice).toBeCloseTo(120.05, 6); expect(verifyLiveChain(o!).ok).toBe(true);
  });
  it("a cancel works while halted (it reduces risk); a modify does not", async () => {
    const s = setup(); const r = await s.send(); if (r.status !== "ACKNOWLEDGED") throw new Error("setup"); s.halt(true);
    expect(await s.engine.modify("u1", r.order.id, { quantity: 50 })).toMatchObject({ ok: false, reason: "trading_halted_or_disabled" });
    expect(await s.engine.cancel("u1", r.order.id)).toMatchObject({ ok: true, order: { state: "CANCELLED" } });
  });
  it("a modification stays within what was approved", async () => {
    const s = setup(); const r = await s.send(); if (r.status !== "ACKNOWLEDGED") throw new Error("setup"); const id = r.order.id;
    expect(await s.engine.modify("u1", id, { quantity: 150 })).toMatchObject({ ok: false, reason: "exceeds_approved_quantity" });
    expect(await s.engine.modify("u1", id, { quantity: 60 })).toMatchObject({ ok: false, reason: "lot_multiple" });
    expect(await s.engine.modify("u1", id, { limitPrice: 120.1 })).toMatchObject({ ok: false, reason: "price_worse_than_approved" });
    expect(await s.engine.modify("u1", id, { limitPrice: 120.02 })).toMatchObject({ ok: false, reason: "limit_on_tick" });
    s.broker.fill("MOCK-000001", 50, 120); await s.engine.reconcile("u1");
    expect(await s.engine.modify("u1", id, { quantity: 0 })).toMatchObject({ ok: false, reason: "lot_multiple" });
    expect(await s.engine.modify("u1", id, { quantity: 50, limitPrice: 119.95 })).toMatchObject({ ok: true, order: { events: expect.arrayContaining([expect.objectContaining({ type: "MODIFIED" })]) } });
  });
  it("another user can neither see, cancel nor modify an order", async () => {
    const s = setup(); const r = await s.send(); if (r.status !== "ACKNOWLEDGED") throw new Error("setup");
    expect(await s.engine.cancel("u2", r.order.id)).toEqual({ ok: false, reason: "not_found", order: null });
    expect(await s.engine.modify("u2", r.order.id, { quantity: 50 })).toEqual({ ok: false, reason: "not_found", order: null });
    expect(await s.ledger.list("u2")).toEqual([]);
  });
  it("the kill switch's cancel-all cancels every open order and reports a filled one as nothing to cancel", async () => {
    const s = setup(); await s.send(terms(), { decisionId: "d1" }); await s.send(terms({ quantity: 50 }), { decisionId: "d2" }); await s.send(terms({ quantity: 150 }), { decisionId: "d3" });
    s.broker.fill("MOCK-000003", 150, 120); await s.engine.reconcile("u1"); s.halt(true);
    expect(await s.engine.cancelAll(null)).toEqual({ attempted: 2, cancelled: 2, failed: [] });
    expect((await s.ledger.list("u1")).map((r) => r.state).sort()).toEqual(["CANCELLED", "CANCELLED", "FILLED"]);
  });
});

describe("reconciliation reports what does not match", () => {
  it("an order on the broker that TWINS did not place is an orphan and a CRITICAL alert", async () => {
    const s = setup(); await s.send(); s.broker.injectOrder({ brokerOrderId: "ELSEWHERE-1" });
    const rep = await s.engine.reconcile(null); expect(rep.orphans).toEqual(["ELSEWHERE-1"]); expect(s.alerts.map((a) => a.code)).toContain("LIVE_ORPHAN_BROKER_ORDERS");
  });
  it("an acknowledged order that disappeared from the broker's book is reported, not invented", async () => {
    const s = setup(); await s.send(); const orders = s.broker.orders; s.broker.orders = async () => [];
    const rep = await s.engine.reconcile("u1"); expect(rep.missingAtBroker).toHaveLength(1); expect(s.alerts.map((a) => a.code)).toContain("LIVE_ORDER_MISSING_AT_BROKER");
    expect((await s.ledger.list("u1"))[0]!.state).toBe("OPEN"); s.broker.orders = orders;
  });
});

describe("the ledger is append-only and tamper-evident", () => {
  it("changing any past event breaks the chain at that event", async () => {
    const s = setup(); await s.send(); s.broker.fill("MOCK-000001", 100, 120); await s.engine.reconcile("u1");
    const rec = [...s.ledger.raw.values()][0]!; expect(verifyLiveChain(rec)).toEqual({ ok: true, brokenAt: null });
    rec.events[1]!.detail["brokerOrderId"] = "MOCK-999999"; expect(verifyLiveChain(rec)).toEqual({ ok: false, brokenAt: 2 });
  });
  it("a second record with the same key is refused by the store itself", async () => {
    const l = memoryLiveLedger(), base = { userId: "u1", decisionId: "d", approvalId: "a", key: "k", previewHash: "h", adapterKind: "MOCK" as const, adapterName: "m", request: { ...terms(), tag: "k" } };
    await l.create(base, { at: T0, detail: {} }); await expect(l.create(base, { at: T0, detail: {} })).rejects.toThrow();
  });
});
