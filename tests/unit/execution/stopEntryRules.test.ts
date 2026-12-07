import { describe, expect, it } from "vitest";
import { fillPriceFor, limitWithinPlan, stopEntryWithinPlan, stopTriggerAlreadyReached } from "../../../packages/execution/src/execute";
import { str } from "../../../packages/planning/src/index";

/**
 * Step 45 (GR-09 / PX-02): the PURE rules of a stop entry in the paper execution engine. Every expected figure is worked out by hand in the comment beside it, at the engine's exact 8-decimal scale:
 * a BUY fill is observed x (1 + slippage) rounded UP, a SELL fill is observed x (1 - slippage) rounded DOWN. Entry slippage here is 5 bps (0.0005), exit slippage 7 bps, so a wrong one would show.
 * The engine around these rules (the order, the fills, expiry, idempotency) is in stopEntryEngine.test.ts; the database's own re-enforcement in tests/integration/database/migrationUpgrade0103.test.ts.
 */
const SLIP = { entry: 5, exit: 7 };
const order = (o: Partial<{ side: "BUY" | "SELL"; purpose: "ENTRY" | "EXIT"; orderType: string; limitPrice: string | null; stopPrice: string | null }>) => ({ side: "BUY" as const, purpose: "ENTRY" as const, orderType: "STOP", limitPrice: null, stopPrice: "101", ...o });
const fill = (o: Parameters<typeof order>[0], observed: number): string => { const r = fillPriceFor(order(o), observed, SLIP); return r.ok ? str(r.fill, 8) : `WAIT: ${r.reason}`; };

// The fill rule of a plain STOP row is unchanged and still tested here: since 2 Dec 2026 the request refuses a STOP without a limit, but the rule still governs any such row already on record.
describe("fillPriceFor: a BUY stop entry (trigger 101)", () => {
  it("does not fill while the observed price is below the trigger, however close", () => {
    for (const p of [95, 100.5, 100.99, 100.99999999]) expect(fill({}, p), String(p)).toBe("WAIT: price has not reached the stop trigger");
  });
  it("an exact touch fills at the OBSERVED price plus slippage", () => {
    expect(fill({}, 101)).toBe("101.05050000"); // 101 x 1.0005 = 101.0505
  });
  it("a gap through the trigger fills at the gap price plus slippage, never at the trigger", () => {
    expect(fill({}, 104)).toBe("104.05200000"); // 104 x 1.0005 = 104.052 (the trigger 101 and 101.0505 are not the fill)
    expect(fill({}, 250)).toBe("250.12500000"); // 250 x 1.0005 = 250.125: a stop without a limit has no ceiling
  });
  it("rounds a BUY fill UP at 8 decimals (never in the buyer's favour)", () => {
    expect(fill({}, 101.33333333)).toBe("101.38400000"); // 101.33333333 x 1.0005 = 101.383999996665 -> up -> 101.38400000
  });
  it("with no slippage a touch fills at exactly the observed price", () => {
    const r = fillPriceFor(order({}), 101, { entry: 0, exit: 0 }); expect(r.ok && str(r.fill, 8)).toBe("101.00000000");
  });
});

describe("fillPriceFor: a SELL stop entry (trigger 99) is the mirror", () => {
  const sell = { side: "SELL" as const, stopPrice: "99" };
  it("does not fill while the observed price is above the trigger", () => {
    for (const p of [105, 99.5, 99.01, 99.00000001]) expect(fill(sell, p), String(p)).toBe("WAIT: price has not reached the stop trigger");
  });
  it("an exact touch and a gap fill at the observed price minus slippage", () => {
    expect(fill(sell, 99)).toBe("98.95050000"); // 99 x 0.9995 = 98.9505
    expect(fill(sell, 96)).toBe("95.95200000"); // 96 x 0.9995 = 95.952 (not 99, not 98.9505)
  });
  it("rounds a SELL fill DOWN at 8 decimals (never in the seller's favour)", () => {
    expect(fill(sell, 98.33333333)).toBe("98.28416666"); // 98.33333333 x 0.9995 = 98.284166663335 -> down -> 98.28416666
  });
});

describe("fillPriceFor: a stop-limit entry", () => {
  const buy = { orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "101.5" };
  const sell = { side: "SELL" as const, orderType: "STOP_LIMIT", stopPrice: "99", limitPrice: "98.5" };
  it("BUY: needs the trigger first, then fills only while the fill is at the limit or better", () => {
    expect(fill(buy, 100.9)).toBe("WAIT: price has not reached the stop trigger");
    expect(fill(buy, 101)).toBe("101.05050000"); // 101.0505 <= 101.5
    expect(fill(buy, 101.4)).toBe("101.45070000"); // 101.4 x 1.0005 = 101.4507 <= 101.5
    expect(fill(buy, 101.45)).toBe("WAIT: the stop was triggered but the price is beyond the limit"); // 101.45 x 1.0005 = 101.500725 > 101.5
  });
  it("BUY: a gap beyond the limit does not fill (the order rests), and a fill exactly at the limit is allowed", () => {
    expect(fill(buy, 104)).toBe("WAIT: the stop was triggered but the price is beyond the limit"); // 104.052 > 101.5
    expect(fill({ ...buy, limitPrice: "101.0505" }, 101)).toBe("101.05050000"); // fill == limit
    expect(fill({ ...buy, limitPrice: "101.05049999" }, 101)).toBe("WAIT: the stop was triggered but the price is beyond the limit");
  });
  it("SELL: the mirror", () => {
    expect(fill(sell, 99.2)).toBe("WAIT: price has not reached the stop trigger");
    expect(fill(sell, 99)).toBe("98.95050000"); // 98.9505 >= 98.5
    expect(fill(sell, 98.6)).toBe("98.55070000"); // 98.6 x 0.9995 = 98.5507 >= 98.5
    expect(fill(sell, 98.5)).toBe("WAIT: the stop was triggered but the price is beyond the limit"); // 98.5 x 0.9995 = 98.45075 < 98.5
    expect(fill(sell, 96)).toBe("WAIT: the stop was triggered but the price is beyond the limit"); // a gap below the limit rests
  });
});

describe("fillPriceFor: what did not change, and what fails closed", () => {
  it("a market order fills at the observed price with the slippage of its purpose", () => {
    expect(fill({ orderType: "MARKET", stopPrice: null }, 100)).toBe("100.05000000"); // entry, 5 bps
    expect(fill({ orderType: "MARKET", stopPrice: null, side: "SELL", purpose: "EXIT" }, 100)).toBe("99.93000000"); // exit, 7 bps: 100 x 0.9993
    expect(fill({ orderType: "MARKET", stopPrice: null, purpose: "EXIT" }, 100)).toBe("100.07000000"); // a BUY exit (closing a short)
  });
  it("a limit order keeps its rule and its reason", () => {
    expect(fill({ orderType: "LIMIT", stopPrice: null, limitPrice: "100" }, 99.9)).toBe("99.94995000"); // 99.9 x 1.0005 = 99.94995 <= 100
    expect(fill({ orderType: "LIMIT", stopPrice: null, limitPrice: "100" }, 100)).toBe("WAIT: price has not reached the limit"); // 100.05 > 100
    expect(fill({ orderType: "LIMIT", stopPrice: null, limitPrice: "100", side: "SELL" }, 100.1)).toBe("100.04995000"); // 100.1 x 0.9995
  });
  it("a stop order with no trigger on record never fills (the database forbids such a row; a row read from before 0103 has no stop price at all)", () => {
    expect(fill({ stopPrice: null }, 500)).toBe("WAIT: stop entry has no trigger price on record");
    const r = fillPriceFor({ side: "BUY", purpose: "ENTRY", orderType: "STOP_LIMIT", limitPrice: "600" }, 500, SLIP); expect(r.ok).toBe(false);
  });
  it("a stop price on a market or limit row is ignored by the rule (the database refuses such a row)", () => {
    expect(fill({ orderType: "MARKET", stopPrice: "999" }, 100)).toBe("100.05000000");
  });
});

describe("stopTriggerAlreadyReached (the request-time comparison)", () => {
  it("BUY: at or above the trigger; SELL: at or below it; an exact touch counts", () => {
    expect([100.99, 101, 101.01].map((p) => stopTriggerAlreadyReached("BUY", "101", p))).toEqual([false, true, true]);
    expect([99.01, 99, 98].map((p) => stopTriggerAlreadyReached("SELL", "99", p))).toEqual([false, true, true]);
    expect(stopTriggerAlreadyReached("BUY", "101.00000001", 101)).toBe(false); // exact decimals, no float tolerance
  });
});

describe("stopEntryWithinPlan: the trigger and the limit against the approved plan", () => {
  const BUY = { entryLow: 100, entryHigh: 102, stopLoss: 98 }, SELL = { entryLow: 100, entryHigh: 102, stopLoss: 104 };
  // Owner decision 2 Dec 2026: a stop entry needs a limit. The trigger band is checked with the limit equal to the trigger and no slippage (the narrowest limit the rule admits), so only the trigger decides.
  it("BUY trigger: above the stop loss and at or below the plan's highest entry", () => {
    for (const t of ["98.01", "100", "101", "102"]) expect(stopEntryWithinPlan("BUY", t, t, BUY), t).toBeNull();
    for (const t of ["98", "97", "102.01", "150"]) expect(stopEntryWithinPlan("BUY", t, t, BUY), t).toBe("stop_price_outside_plan");
    for (const t of ["98", "102.01"]) expect(stopEntryWithinPlan("BUY", t, null, BUY), t).toBe("stop_price_outside_plan"); // with no limit the plan is still named first
  });
  it("SELL trigger: below the stop loss and at or above the plan's lowest entry", () => {
    for (const t of ["100", "101", "103.99"]) expect(stopEntryWithinPlan("SELL", t, t, SELL), t).toBeNull();
    for (const t of ["99.99", "104", "110"]) expect(stopEntryWithinPlan("SELL", t, t, SELL), t).toBe("stop_price_outside_plan");
  });
  it("the band is the one a limit entry obeys", () => {
    for (const p of ["98", "98.01", "101", "102", "102.01"]) expect(stopEntryWithinPlan("BUY", p, p, BUY) === null, p).toBe(limitWithinPlan("BUY", p, BUY) === null);
    for (const p of ["99.99", "100", "103.99", "104"]) expect(stopEntryWithinPlan("SELL", p, p, SELL) === null, p).toBe(limitWithinPlan("SELL", p, SELL) === null);
  });
  it("owner decision 2 Dec 2026: a trigger inside the plan WITHOUT a limit is refused with stop_entry_needs_limit, BUY and SELL, whatever the slippage", () => {
    for (const t of ["98.01", "100", "101", "102"]) for (const slip of [0, 5]) expect(stopEntryWithinPlan("BUY", t, null, BUY, slip), `${t}/${slip}`).toBe("stop_entry_needs_limit");
    for (const t of ["100", "101", "103.99"]) for (const slip of [0, 5]) expect(stopEntryWithinPlan("SELL", t, null, SELL, slip), `${t}/${slip}`).toBe("stop_entry_needs_limit");
    expect(stopEntryWithinPlan("BUY", "100", null, { entryLow: 100, entryHigh: null, stopLoss: 98 })).toBe("stop_entry_needs_limit");
    // the same triggers with a limit (STOP_LIMIT) are still accepted
    expect(stopEntryWithinPlan("BUY", "101", "102", BUY, 5)).toBeNull(); // a fill at the trigger costs 101.0505 <= 102
    expect(stopEntryWithinPlan("SELL", "101", "100", SELL, 5)).toBeNull(); // a fill at the trigger gets 100.9495 >= 100
  });
  it("refuses a malformed or zero price, and a plan without an entry or a stop", () => {
    for (const t of ["0", "0.0", "abc", "1e2", "-5", "", "101.123456789", " 101"]) expect(stopEntryWithinPlan("BUY", t, null, BUY), t).toBe("stop_price_invalid");
    for (const l of ["0", "x", "-1"]) expect(stopEntryWithinPlan("BUY", "101", l, BUY), l).toBe("limit_price_invalid");
    expect(stopEntryWithinPlan("BUY", "101", null, { entryLow: null, entryHigh: null, stopLoss: 98 })).toBe("stop_entry_needs_planned_entry_and_stop");
    expect(stopEntryWithinPlan("BUY", "101", null, { entryLow: 100, entryHigh: 102, stopLoss: null })).toBe("stop_entry_needs_planned_entry_and_stop");
    expect(stopEntryWithinPlan("BUY", "100", "100", { entryLow: 100, entryHigh: null, stopLoss: 98 })).toBeNull(); // one planned entry: it is the band's edge
    expect(stopEntryWithinPlan("BUY", "100.01", "100.01", { entryLow: 100, entryHigh: null, stopLoss: 98 })).toBe("stop_price_outside_plan");
  });
  it("BUY stop-limit: the limit lies between the trigger and the highest planned entry, and leaves room for the slippage of a fill at the trigger", () => {
    expect(stopEntryWithinPlan("BUY", "101", "101.5", BUY, 5)).toBeNull(); // a fill at the trigger costs 101.0505 <= 101.5
    expect(stopEntryWithinPlan("BUY", "101", "102", BUY, 5)).toBeNull();
    expect(stopEntryWithinPlan("BUY", "101", "100.9", BUY, 5)).toBe("stop_limit_price_outside_plan"); // below the trigger
    expect(stopEntryWithinPlan("BUY", "101", "102.5", BUY, 5)).toBe("stop_limit_price_outside_plan"); // above the plan
    expect(stopEntryWithinPlan("BUY", "101", "101.0505", BUY, 5)).toBeNull(); // exactly the cost of a fill at the trigger
    expect(stopEntryWithinPlan("BUY", "101", "101.05", BUY, 5)).toBe("stop_limit_leaves_no_room_for_slippage"); // 101.0505 > 101.05: it could never fill
    expect(stopEntryWithinPlan("BUY", "101", "101", BUY, 0)).toBeNull(); // no slippage: the limit may equal the trigger
    expect(stopEntryWithinPlan("BUY", "101", "101", BUY, 5)).toBe("stop_limit_leaves_no_room_for_slippage");
    expect(stopEntryWithinPlan("BUY", "102", "102", BUY, 5)).toBe("stop_limit_leaves_no_room_for_slippage"); // a trigger at the plan's edge has no limit that could fill
  });
  it("SELL stop-limit: the mirror", () => {
    expect(stopEntryWithinPlan("SELL", "101", "100.5", SELL, 5)).toBeNull(); // a fill at the trigger gets 101 x 0.9995 = 100.9495 >= 100.5
    expect(stopEntryWithinPlan("SELL", "101", "101.5", SELL, 5)).toBe("stop_limit_price_outside_plan"); // above the trigger
    expect(stopEntryWithinPlan("SELL", "101", "99.5", SELL, 5)).toBe("stop_limit_price_outside_plan"); // below the plan's lowest entry
    expect(stopEntryWithinPlan("SELL", "101", "100.9495", SELL, 5)).toBeNull();
    expect(stopEntryWithinPlan("SELL", "101", "100.95", SELL, 5)).toBe("stop_limit_leaves_no_room_for_slippage"); // 100.9495 < 100.95
  });
});
