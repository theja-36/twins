/** Step 45 (stop entries, migration 0103): what the BFF lets through. The execute body may carry a trigger (and a limit) as exact decimal STRINGS and nothing else; an order row may carry `stopPrice` (absent from a service before step 45). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ExecuteBody } from "./schemas.approval";
import { OrdersRelay } from "./schemas.control";

const S = JSON.parse(readFileSync(new URL("../../e2e/fixtures/paper.sample.json", import.meta.url), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const KEY = "exec-key-000000001";
const row = (o: Record<string, unknown>) => ({ ...JSON.parse(JSON.stringify(S["orders"][0])), status: "ACCEPTED", filledQuantity: "0", avgFillPrice: null, ...o });

describe("execute body (step 45)", () => {
  it("accepts a key alone, a limit, a stop trigger, and a trigger with a limit", () => {
    expect(ExecuteBody.parse({ idempotencyKey: KEY })).toEqual({ idempotencyKey: KEY });
    expect(ExecuteBody.parse({ idempotencyKey: KEY, limitPrice: "99.5" })).toEqual({ idempotencyKey: KEY, limitPrice: "99.5" });
    expect(ExecuteBody.parse({ idempotencyKey: KEY, stopPrice: "101.50" })).toEqual({ idempotencyKey: KEY, stopPrice: "101.50" });
    expect(ExecuteBody.parse({ idempotencyKey: KEY, stopPrice: "101.5", limitPrice: "102.00000001" })).toEqual({ idempotencyKey: KEY, stopPrice: "101.5", limitPrice: "102.00000001" });
  });
  it("refuses a trigger that is not an exact decimal string, and every field that would name a side, a quantity, a mode or an order type", () => {
    for (const bad of [101.5, "", "-1", "1e3", "101.123456789", "1,000", " 101", null]) expect(ExecuteBody.safeParse({ idempotencyKey: KEY, stopPrice: bad }).success, String(bad)).toBe(false);
    for (const extra of ["side", "quantity", "mode", "orderType", "triggerPrice", "price", "userId"]) expect(ExecuteBody.safeParse({ idempotencyKey: KEY, stopPrice: "101", [extra]: "x" }).success, extra).toBe(false);
    expect(ExecuteBody.safeParse({ stopPrice: "101" }).success).toBe(false); // the idempotency key stays required
  });
});

describe("orders relay (step 45)", () => {
  it("keeps a stop entry's trigger as its exact string, a stop-limit's trigger and limit, and null for every other order", () => {
    const r = OrdersRelay.parse({ orders: [row({ orderType: "STOP", stopPrice: "101.50000000", limitPrice: null }), row({ orderType: "STOP_LIMIT", stopPrice: "101.5", limitPrice: "102" }), row({ orderType: "MARKET", stopPrice: null })] });
    expect(r.orders.map((o) => [o.orderType, o.stopPrice, o.limitPrice])).toEqual([["STOP", "101.50000000", null], ["STOP_LIMIT", "101.5", "102"], ["MARKET", null, null]]);
  });
  it("still accepts a row from a service before step 45 (no stopPrice key), and refuses a trigger sent as a number", () => {
    expect(S["orders"][0]).not.toHaveProperty("stopPrice");
    expect(OrdersRelay.parse({ orders: S["orders"] }).orders[0]!.stopPrice).toBeUndefined();
    expect(OrdersRelay.safeParse({ orders: [row({ orderType: "STOP", stopPrice: 101.5 })] }).success).toBe(false);
  });
});
