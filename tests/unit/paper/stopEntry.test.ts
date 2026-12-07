import { describe, expect, it } from "vitest";
import { createTrade, exitNow, expirePending, step, DEFAULT_PAPER_CONFIG, PaperTradeError, type PaperConfig, type PaperTrade } from "../../../packages/paper/src/index";

/**
 * Step 45 (GR-09 / PX-02): a STOP ENTRY in the pure paper trade manager (packages/paper/src/manager.ts). The trade's `entryPrice` is then a TRIGGER: nothing fills until an observed price is at or through
 * it (BUY: at or above; SELL: at or below), and the fill is that OBSERVED price with adverse slippage, never the trigger. Every expected figure is worked out by hand beside it. Slippage is 10 bps
 * (0.001) where it matters, so the arithmetic is easy to check: a BUY fill is price x 1.001, a SELL fill price x 0.999 (the manager rounds to 6 decimals).
 */
const cfg = (o: Partial<PaperConfig> = {}): PaperConfig => ({ ...DEFAULT_PAPER_CONFIG, slippageBps: 10, trail: { kind: "none" }, ...o });
const T0 = "2026-11-06T04:00:00.000Z";
const at = (min: number): string => new Date(Date.parse(T0) + min * 60_000).toISOString();
const buyStop = (o: Partial<Parameters<typeof createTrade>[0]> = {}): PaperTrade => createTrade({ id: "t1", riskDecisionId: "d1", symbol: "NIFTY", side: "BUY", quantity: 100, entryPrice: 100, stop: 95, targets: [110, 120, 130], now: T0, entryType: "STOP", ...o }).trade;
const sellStop = (o: Partial<Parameters<typeof createTrade>[0]> = {}): PaperTrade => createTrade({ id: "s1", riskDecisionId: "d2", symbol: "NIFTY", side: "SELL", quantity: 10, entryPrice: 100, stop: 105, targets: [90], now: T0, entryType: "STOP", ...o }).trade;
const tick = (t: PaperTrade, price: number, min = 1, c: PaperConfig = cfg()) => step(t, { price, at: at(min) }, c);

describe("creating a stop entry", () => {
  it("records the entry type on the trade and on its CREATED event; a limit entry is stored exactly as before step 45 (no entry type at all)", () => {
    const s = createTrade({ id: "t", riskDecisionId: "d", symbol: "NIFTY", side: "BUY", quantity: 100, entryPrice: 100, stop: 95, targets: [110], now: T0, entryType: "STOP" });
    expect(s.trade).toMatchObject({ entryType: "STOP", entryPrice: 100, state: "PENDING_ENTRY", fillPrice: null }); expect(s.events).toEqual([{ type: "CREATED", at: T0, price: 100, quantity: 100, detail: { side: "BUY", stop: 95, targets: 1, entryType: "STOP" } }]);
    for (const entryType of [undefined, "LIMIT" as const]) {
      const l = createTrade({ id: "t", riskDecisionId: "d", symbol: "NIFTY", side: "BUY", quantity: 100, entryPrice: 100, stop: 95, targets: [110], now: T0, ...(entryType ? { entryType } : {}) });
      expect("entryType" in l.trade).toBe(false); expect(l.events[0]!.detail).toEqual({ side: "BUY", stop: 95, targets: 1 });
    }
  });
  it("refuses an unknown entry type, and keeps every other validation (the trigger is on the entry side of the stop, targets beyond it)", () => {
    expect(() => buyStop({ entryType: "MARKET" as never })).toThrow(new PaperTradeError("entry_type"));
    expect(() => buyStop({ stop: 100 })).toThrow(new PaperTradeError("stop_side")); expect(() => buyStop({ targets: [99] })).toThrow(new PaperTradeError("target_order")); expect(() => sellStop({ stop: 99 })).toThrow(new PaperTradeError("stop_side"));
  });
});

describe("a BUY stop entry (trigger 100, stop 95, first target 110)", () => {
  it("trigger not reached: no fill, no event, the trade is unchanged", () => {
    for (const p of [96, 99, 99.99]) { const r = tick(buyStop(), p); expect(r.trade.state, String(p)).toBe("PENDING_ENTRY"); expect(r.trade.fillPrice).toBeNull(); expect(r.events).toEqual([]); }
  });
  it("an exact touch fills at the observed price plus slippage", () => {
    const r = tick(buyStop(), 100);
    expect(r.trade).toMatchObject({ state: "OPEN", fillPrice: 100.1, openedAt: at(1), extreme: 100.1, worst: 100.1, remainingQuantity: 100 }); // 100 x 1.001 = 100.1
    expect(r.events).toEqual([{ type: "ENTRY_FILLED", at: at(1), price: 100.1, quantity: 100, detail: { entryType: "STOP", trigger: 100, observed: 100 } }]);
  });
  it("a gap through the trigger fills at the gap price plus slippage, never at the trigger", () => {
    const r = tick(buyStop(), 103);
    expect(r.trade.fillPrice).toBe(103.103); // 103 x 1.001 = 103.103 (not 100, not 100.1)
    expect(r.events[0]).toMatchObject({ type: "ENTRY_FILLED", price: 103.103, detail: { trigger: 100, observed: 103 } });
    expect(tick(buyStop(), 103, 1, cfg({ slippageBps: 0 })).trade.fillPrice).toBe(103); // no slippage: exactly the observed price
  });
  it("the same tick that would fill a LIMIT entry (price below the entry) does not fill a stop entry, and the reverse", () => {
    const limit = buyStop({ entryType: "LIMIT" });
    expect(tick(buyStop(), 99).trade.state).toBe("PENDING_ENTRY"); expect(tick(limit, 99).trade.state).toBe("OPEN");
    expect(tick(buyStop(), 101).trade.state).toBe("OPEN"); expect(tick(limit, 101).trade.state).toBe("PENDING_ENTRY");
  });
  it("after the fill the trade is managed from its FILL price: a later stop-out books the loss from the gap fill", () => {
    const open = tick(buyStop(), 103).trade; // filled at 103.103
    const out = step(open, { price: 95, at: at(2) }, cfg());
    expect(out.trade).toMatchObject({ state: "CLOSED", closeReason: "STOP_LOSS", remainingQuantity: 0 });
    expect(out.trade.exits[0]!.price).toBe(94.905); // 95 x 0.999
    expect(out.trade.realizedPnl).toBeCloseTo(-819.8, 6); // (94.905 - 103.103) x 100
  });
  it("a fill at or beyond the first target is not made: the entry stays pending and can fill once the price is back inside it", () => {
    for (const p of [110, 125]) { const r = tick(buyStop(), p); expect(r.trade.state, String(p)).toBe("PENDING_ENTRY"); expect(r.events).toEqual([]); }
    expect(tick(buyStop(), 109.9).trade.state).toBe("PENDING_ENTRY"); // 109.9 x 1.001 = 110.0099: the FILL would be beyond the target
    const gapped = tick(buyStop(), 125).trade;
    const back = step(gapped, { price: 109.8, at: at(2) }, cfg());
    expect(back.trade).toMatchObject({ state: "OPEN", fillPrice: 109.9098 }); // 109.8 x 1.001 = 109.9098 < 110
  });
  it("a price observed before the trade was created cannot trigger it", () => {
    expect(step(buyStop(), { price: 103, at: at(-1) }, cfg()).trade.state).toBe("PENDING_ENTRY");
    expect(step(buyStop(), { price: 103, at: T0 }, cfg()).trade.state).toBe("OPEN"); // observed at the moment of creation: allowed
  });
});

describe("a SELL stop entry (trigger 100, stop 105, target 90) is the mirror", () => {
  it("trigger not reached while the price is above it", () => {
    for (const p of [104, 101, 100.01]) { const r = tick(sellStop(), p); expect(r.trade.state, String(p)).toBe("PENDING_ENTRY"); expect(r.events).toEqual([]); }
  });
  it("an exact touch and a gap fill at the observed price minus slippage", () => {
    expect(tick(sellStop(), 100).trade).toMatchObject({ state: "OPEN", fillPrice: 99.9 }); // 100 x 0.999
    const gap = tick(sellStop(), 97);
    expect(gap.trade.fillPrice).toBe(96.903); // 97 x 0.999 (not 100, not 99.9)
    expect(gap.events).toEqual([{ type: "ENTRY_FILLED", at: at(1), price: 96.903, quantity: 10, detail: { entryType: "STOP", trigger: 100, observed: 97 } }]);
  });
  it("no fill at or beyond the first target", () => {
    expect(tick(sellStop(), 90).trade.state).toBe("PENDING_ENTRY"); expect(tick(sellStop(), 85).trade.state).toBe("PENDING_ENTRY");
    expect(tick(sellStop(), 90.2).trade).toMatchObject({ state: "OPEN", fillPrice: 90.1098 }); // 90.2 x 0.999 = 90.1098 > 90
  });
});

describe("an unfilled stop entry ends exactly as an unfilled limit entry does", () => {
  it("expires after the entry expiry, also on a tick whose price is through the trigger (expiry is checked first)", () => {
    expect(tick(buyStop(), 99, 29).trade.state).toBe("PENDING_ENTRY");
    const late = tick(buyStop(), 103, 30); // 30 minutes: expired, although 103 is through the trigger
    expect(late.trade).toMatchObject({ state: "CANCELLED", cancelReason: "ENTRY_EXPIRED", fillPrice: null, closedAt: at(30) }); expect(late.events).toEqual([{ type: "CANCELLED", at: at(30), price: 103, quantity: null, detail: { reason: "ENTRY_EXPIRED" } }]);
    expect(tick(buyStop(), 103, 5, cfg({ entryExpiryMinutes: 5 })).trade.cancelReason).toBe("ENTRY_EXPIRED");
  });
  it("expires without any price (expirePending), and not a minute early", () => {
    expect(expirePending(buyStop(), at(29), cfg()).trade.state).toBe("PENDING_ENTRY");
    expect(expirePending(buyStop(), at(30), cfg()).trade).toMatchObject({ state: "CANCELLED", cancelReason: "ENTRY_EXPIRED" });
  });
  it("is cancelled when the stop loss is breached before the trigger, and at the session end", () => {
    expect(tick(buyStop(), 95).trade).toMatchObject({ state: "CANCELLED", cancelReason: "STOP_BREACHED_BEFORE_ENTRY" }); expect(tick(sellStop(), 105.5).trade).toMatchObject({ state: "CANCELLED", cancelReason: "STOP_BREACHED_BEFORE_ENTRY" });
    expect(exitNow(buyStop(), { price: 103, at: at(5) }, cfg(), "SQUARE_OFF").trade).toMatchObject({ state: "CANCELLED", cancelReason: "SESSION_END", fillPrice: null });
  });
  it("once cancelled, no later price fills it; a bad tick changes nothing", () => {
    const dead = tick(buyStop(), 103, 30).trade;
    expect(step(dead, { price: 103, at: at(31) }, cfg())).toEqual({ trade: dead, events: [] });
    const t = buyStop(); expect(step(t, { price: NaN, at: at(1) }, cfg()).trade).toBe(t); expect(step(t, { price: 103, at: "nope" }, cfg()).trade).toBe(t);
  });
});
