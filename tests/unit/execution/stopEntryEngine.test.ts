/**
 * Step 45 (GR-09 / PX-02): STOP and STOP_LIMIT entry orders through the REAL paper execution code (`requestPaperExecution`, `fillOrder`, `advanceOpenOrders`, `cancelOpenEntryOrder`), with the database
 * replaced by an in-memory store that mimics the SQL semantics that matter here: one execution request per decision, one entry order per decision key, compare-and-set order states, fills applied to
 * the order, and BOTH fill guards (0038's and migration 0103's `twins_paper_fill_stop_entry_guard`), so a fill the database would refuse fails the test instead of passing silently. The re-validation
 * of the decision is a stub that passes (its own tests are elsewhere); every other check of the request runs for real.
 *
 * Every expected fill is worked out by hand beside it: entry slippage is the default 5 bps, so a BUY fill is observed x 1.0005 (rounded up at 8 decimals) and a SELL fill observed x 0.9995 (down).
 * The plan: ACME, entry 100 to 102, stop loss 98 (BUY) or 104 (SELL), 100 shares in lots of 25. The real SQL, triggers and CHECK are covered by tests/integration/database/migrationUpgrade0103.test.ts.
 * Owner decision 2 Dec 2026: a STOP entry without a limit is refused at the request (`stop_entry_needs_limit`); the stop-entry machinery is therefore exercised as STOP_LIMIT with the limit at the plan's
 * worst entry (BUY 102, SELL 100). A gap through the trigger fills at the gap price only within that limit; beyond it the order rests.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Order { id: string; userId: string; accountId: string; decisionId: string; positionId: string | null; purpose: "ENTRY" | "EXIT"; exitReason: string | null; instrument: string; exchange: string; side: "BUY" | "SELL"; orderType: string; quantity: string; limitPrice: string | null; stopPrice: string | null; intendedPrice: string | null; filledQuantity: string; avgFillPrice: string | null; status: string; stateReason: string | null; createdAt: Date; key: string }
interface Fill { orderId: string; quantity: string; price: string; priceAsOf: Date; priceSource: string; expected: string | undefined }
interface Pos { id: string; userId: string; accountId: string; decisionId: string; instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string; initialQuantity: string; avgEntryPrice: string; initialStop: string; status: string; realizedPnl: string; realizedCosts: string; rules: unknown; openedAt: Date; stopLoss: string; targets: string[] }
interface Cand { id: string; underlying: string; exchange: string; side: "BUY" | "SELL"; strike: null; optionType: null; expiry: null; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: number[]; invalidation: null }
const T0 = new Date("2031-01-06T05:00:00Z");
const world = vi.hoisted(() => ({
  orders: [] as Order[], fills: [] as Fill[], positions: [] as Pos[], request: null as { id: string; decisionId: string; accountId: string; mode: string; state: string; idempotencyKey: string; checks: unknown; refusalReasons: unknown } | null,
  rejected: [] as Array<{ mode: string; reasons: unknown }>, monitoring: [] as Array<{ kind: string; payload: Record<string, unknown> }>, events: [] as string[], orderArgs: [] as Array<Record<string, unknown>>, invalidated: 0, revalidations: 0,
  now: new Date(0), quote: null as { price: number; asOf: string } | null,
  controls: [] as Array<{ id: string; userId: string | null; scope: string; scopeKey: string | null; kind: string; reason: string; setAt: string; expiresAt: string | null }>, controlsUnreadable: false,
  cand: null as unknown as Cand, decision: null as unknown as { id: string; userId: string; accountId: string; candidateId: string; permittedSize: { quantity: number; lots: number; maxLossAtStop: string }; workflowState: string; outcome: string; invalidated: { reasonCode: string } | null; validFrom: Date; validUntil: Date },
}));

vi.mock("@twins/decision", async (orig) => ({ ...(await orig<typeof import("@twins/decision")>()), revalidateDecision: async () => { world.revalidations++; return { passed: true, at: world.now.toISOString(), checks: [{ name: "risk_evaluation", ok: true, detail: "stub: passes" }], freshVerdict: "ALLOWED", freshLots: 4, approvedLots: 4 }; } }));
vi.mock("@twins/database", async (orig) => {
  const real = await orig<typeof import("@twins/database")>();
  // exact 8-decimal arithmetic for the totals (a float product such as 100 x 101.0505 must not gain a stray digit)
  const B = (s: string): bigint => { const [i, f = ""] = s.split("."); return BigInt(i as string) * 100000000n + BigInt((f + "00000000").slice(0, 8)); };
  const S = (b: bigint): string => `${b / 100000000n}.${String(b % 100000000n).padStart(8, "0")}`;
  const typeCheck = (o: { orderType: string; purpose: string; side: string; limitPrice: string | null; stopPrice: string | null }): boolean => { // paper_orders_type_check as migration 0103 leaves it
    const l = o.limitPrice === null ? null : Number(o.limitPrice), s = o.stopPrice === null ? null : Number(o.stopPrice);
    return (o.orderType === "MARKET" && l === null && s === null) || (o.orderType === "LIMIT" && l !== null && l > 0 && s === null) || (o.orderType === "STOP" && o.purpose === "ENTRY" && s !== null && s > 0 && l === null)
      || (o.orderType === "STOP_LIMIT" && o.purpose === "ENTRY" && s !== null && s > 0 && l !== null && l > 0 && ((o.side === "BUY" && l >= s) || (o.side === "SELL" && l <= s)));
  };
  return {
    ...real,
    getDecision: async () => world.decision, getCandidate: async () => world.cand,
    hasPaperPermission: async () => true, getApproval: async () => ({ action: "APPROVE", approverUserId: world.decision.userId }),
    invalidateDecision: async () => { world.invalidated++; },
    getExecutionRequest: async () => world.request,
    createExecutionRequest: async (_d: unknown, _u: string, q: { accountId: string; decisionId: string; mode: string; idempotencyKey: string; state: string; checks: unknown; refusalReasons: unknown }) => {
      if (q.state === "REJECTED") { world.rejected.push({ mode: q.mode, reasons: q.refusalReasons }); return { request: { id: "rq-rejected", ...q }, created: true }; }
      if (world.request) return { request: world.request, created: false };
      world.request = { id: "rq1", decisionId: q.decisionId, accountId: q.accountId, mode: q.mode, state: q.state, idempotencyKey: q.idempotencyKey, checks: q.checks, refusalReasons: q.refusalReasons }; return { request: world.request, created: true };
    },
    updateExecutionRequest: async (_d: unknown, _u: string, _id: string, state: string, checks: unknown) => { if (world.request) { world.request.state = state; world.request.checks = checks; } },
    createPaperOrder: async (_d: unknown, userId: string, o: { accountId: string; decisionId: string; purpose: "ENTRY" | "EXIT"; instrument: string; exchange: string; side: "BUY" | "SELL"; orderType: string; quantity: string; limitPrice: string | null; stopPrice?: string | null; idempotencyKey: string; createdAt?: Date | null }) => {
      world.orderArgs.push(o as unknown as Record<string, unknown>);
      const existing = world.orders.find((x) => x.key === o.idempotencyKey); if (existing) return { order: existing, created: false };
      const row: Order = { id: `o${world.orders.length + 1}`, userId, accountId: o.accountId, decisionId: o.decisionId, positionId: null, purpose: o.purpose, exitReason: null, instrument: o.instrument, exchange: o.exchange, side: o.side, orderType: o.orderType, quantity: o.quantity, limitPrice: o.limitPrice, stopPrice: o.stopPrice ?? null, intendedPrice: null, filledQuantity: "0", avgFillPrice: null, status: "PROPOSED", stateReason: null, createdAt: o.createdAt ?? new Date(world.now), key: o.idempotencyKey };
      if (!typeCheck(row)) throw new Error("violates check constraint paper_orders_type_check");
      world.orders.push(row); return { order: row, created: true };
    },
    advanceOrderStatus: async (_d: unknown, _u: string, id: string, from: string | readonly string[], to: string, reason: string | null) => {
      const o = world.orders.find((x) => x.id === id); if (!o || !(typeof from === "string" ? [from] : from).includes(o.status)) return false;
      o.status = to; o.stateReason = reason; return true;
    },
    getPaperOrder: async (_d: unknown, _u: string, id: string) => world.orders.find((x) => x.id === id) ?? null,
    listPaperOrders: async (_d: unknown, _u: string, o: { statuses?: readonly string[] }) => world.orders.filter((x) => !o.statuses || o.statuses.includes(x.status)),
    eachPaperOrder: async function* (_d: unknown, _u: string, o: { statuses?: readonly string[] }) { yield* world.orders.filter((x) => !o.statuses || o.statuses.includes(x.status)); },
    insertPaperFill: async (_d: unknown, _u: string, f: { orderId: string; quantity: string; price: string; priceSource: string; priceAsOf: Date; expectedFilledQuantity?: string }) => {
      const o = world.orders.find((x) => x.id === f.orderId); if (!o) throw new Error("no such order");
      if (f.expectedFilledQuantity !== undefined && Number(o.filledQuantity) !== Number(f.expectedFilledQuantity)) return null;
      const price = Number(f.price), qty = Number(f.quantity), buy = o.side === "BUY";
      // paper_fills_guard (0038)
      if (o.status !== "ACCEPTED" && o.status !== "PARTIALLY_FILLED") throw new Error("a fill needs an ACCEPTED or PARTIALLY_FILLED paper order");
      if (qty > Number(o.quantity) - Number(o.filledQuantity)) throw new Error("a fill cannot exceed the remaining order quantity");
      if (o.orderType === "LIMIT" && (buy ? price > Number(o.limitPrice) : price < Number(o.limitPrice))) throw new Error("a fill cannot be worse than the limit price");
      // paper_fills_stop_entry_guard (0103)
      if (o.orderType === "STOP" || o.orderType === "STOP_LIMIT") {
        if (buy ? price < Number(o.stopPrice) : price > Number(o.stopPrice)) throw new Error("a stop entry cannot fill before its trigger price is reached");
        if (o.orderType === "STOP_LIMIT" && (buy ? price > Number(o.limitPrice) : price < Number(o.limitPrice))) throw new Error("a fill cannot be worse than the limit price");
      }
      world.fills.push({ orderId: o.id, quantity: f.quantity, price: f.price, priceAsOf: f.priceAsOf, priceSource: f.priceSource, expected: f.expectedFilledQuantity });
      const nf = Number(o.filledQuantity) + qty; o.filledQuantity = String(nf); o.status = nf === Number(o.quantity) ? "FILLED" : "PARTIALLY_FILLED"; return `f${world.fills.length}`;
    },
    fillTotalsForDecision: async () => {
      const entry = world.fills.filter((f) => world.orders.find((o) => o.id === f.orderId)?.purpose === "ENTRY");
      return { entryQty: S(entry.reduce((a, f) => a + B(f.quantity), 0n)), entryValue: S(entry.reduce((a, f) => a + (B(f.quantity) * B(f.price)) / 100000000n, 0n)), exitQty: "0", exitValue: "0", costs: "0" };
    },
    getPositionForDecision: async () => world.positions[0] ?? null,
    createPaperPositionOnce: async (_d: unknown, userId: string, p: Omit<Pos, "id" | "userId" | "status" | "realizedPnl" | "realizedCosts" | "openedAt" | "initialStop">) => {
      const existing = world.positions[0]; if (existing) return { position: existing, created: false };
      const pos: Pos = { ...p, id: "p1", userId, initialStop: p.stopLoss, status: "OPEN", realizedPnl: "0", realizedCosts: "0", openedAt: new Date(world.now) }; world.positions.push(pos); return { position: pos, created: true };
    },
    applyPositionEntrySync: async (_d: unknown, _u: string, _id: string, p: { quantity: string; avgEntryPrice: string }) => { const pos = world.positions[0]; if (!pos) return false; pos.quantity = p.quantity; pos.avgEntryPrice = p.avgEntryPrice; world.events.push("ENTRY_FILL"); return true; },
    addPositionEvent: async (_d: unknown, _u: string, _id: string, kind: string) => { world.events.push(kind); },
    addMonitoringEvent: async (_d: unknown, _u: string, e: { kind: string; payload: Record<string, unknown> }) => { world.monitoring.push({ kind: e.kind, payload: e.payload }); },
    listActiveAccounts: async () => [{ accountId: "a1", userId: "u1" }],
    listActiveControls: async () => { if (world.controlsUnreadable) throw new Error("risk controls unreadable"); return world.controls; },
    listDecisionsNeedingPositionSync: async () => [],
  };
});

import { memorySpecProvider } from "@twins/planning";
import { advanceOpenOrders, cancelOpenEntryOrder, DEFAULT_EXECUTION_CONFIG, requestPaperExecution, STOP_ENTRY_TRIGGERED, STOP_PRICE_PREDATES_ORDER, type ExecutionConfig, type ExecutionDeps, type ExecutionOutcome } from "../../../packages/execution/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { FEES, SPEC } from "../planning/fixtures";

const provider = { name: "unit-fixture", dataSource: "FIXTURE" as const, price: async () => world.quote };
const deps = (o: Partial<ExecutionConfig> = {}): ExecutionDeps => ({ eval: { db: {} as never, specs: memorySpecProvider({ instruments: [SPEC], fees: [FEES] }), now: () => world.now } as never, prices: provider, config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true, ...o }, managementPolicy: async () => null });
/** Moves the clock to T0 + `min` minutes. */
const at = (min: number): Date => { world.now = new Date(T0.getTime() + min * 60_000); return world.now; };
/** The price source now shows `price`, observed at the clock's current time (or at `asOf`). */
const quote = (price: number | null, asOf: Date = world.now): void => { world.quote = price === null ? null : { price, asOf: asOf.toISOString() }; };
let keys = 0;
const request = (o: { stopPrice?: string; limitPrice?: string; mode?: "PAPER" | "ASSISTED_LIVE" } = {}, config: Partial<ExecutionConfig> = {}): Promise<ExecutionOutcome> =>
  requestPaperExecution(deps(config), { userId: "u1", decisionId: "d1", mode: o.mode ?? "PAPER", idempotencyKey: `exec-key-${String(++keys).padStart(6, "0")}`, ...(o.stopPrice !== undefined ? { stopPrice: o.stopPrice } : {}), ...(o.limitPrice !== undefined ? { limitPrice: o.limitPrice } : {}) });
const open = (r: ExecutionOutcome) => r as Extract<ExecutionOutcome, { requestId: string }>;
const refused = (r: ExecutionOutcome) => r as Extract<ExecutionOutcome, { status: "REFUSED" }>;
const notes = () => world.monitoring.filter((m) => m.payload["note"] === STOP_ENTRY_TRIGGERED).map((m) => m.payload);
const fillsOf = () => world.fills.map((f) => [f.quantity, f.price]);
/** Step 45 after the owner's decision of 2 Dec 2026: the stop entries below carry a limit at the plan's worst entry (BUY 102, SELL 100). */
const STOP101 = { stopPrice: "101", limitPrice: "102" } as const, SELL101 = { stopPrice: "101", limitPrice: "100" } as const;
const sell = (): void => { world.cand = { ...world.cand, side: "SELL", stopLoss: 104, targets: [96, 92, 88] }; };

let safety = inMemoryStateSource();
beforeEach(() => {
  safety = inMemoryStateSource(); configureRuntimeState({ source: safety, ttlMs: 0, failureTtlMs: 0 }); // kill switch off, intake on (the seeded defaults)
  world.controls.length = 0; world.controlsUnreadable = false;
  world.orders.length = 0; world.fills.length = 0; world.positions.length = 0; world.rejected.length = 0; world.monitoring.length = 0; world.events.length = 0; world.orderArgs.length = 0;
  world.request = null; world.invalidated = 0; world.revalidations = 0; world.quote = null; at(0);
  world.cand = { id: "c1", underlying: "ACME", exchange: "NSE", side: "BUY", strike: null, optionType: null, expiry: null, entryLow: 100, entryHigh: 102, stopLoss: 98, targets: [104, 108, 112], invalidation: null };
  world.decision = { id: "d1", userId: "u1", accountId: "a1", candidateId: "c1", permittedSize: { quantity: 100, lots: 4, maxLossAtStop: "400" }, workflowState: "APPROVED", outcome: "QUALIFIED", invalidated: null, validFrom: new Date(T0.getTime() - 3_600_000), validUntil: new Date(T0.getTime() + 7_200_000) };
});

describe("a BUY stop entry (trigger 101, limit 102: the plan's highest entry)", () => {
  // Owner decision 2 Dec 2026: a stop entry needs a limit (STOP_LIMIT); a plain STOP is refused at the request (see "a STOP without a limit is refused" below).
  // The generic machinery is exercised with the widest limit the plan allows: 102. A fill exactly at the trigger costs 101 x 1.0005 = 101.0505 <= 102.
  it("trigger not reached: the order is accepted and rests; no fill, no position, and the request stays open", async () => {
    quote(100.5);
    const r = open(await request(STOP101));
    expect(r).toMatchObject({ status: "ORDER_OPEN", duplicate: false, filledQuantity: "0", reason: "price has not reached the stop trigger" });
    expect(world.orders).toHaveLength(1); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "102", purpose: "ENTRY", side: "BUY", quantity: "100", status: "ACCEPTED", filledQuantity: "0" });
    expect(world.fills).toEqual([]); expect(world.positions).toEqual([]); expect(world.request?.state).toBe("ELIGIBLE"); expect(notes()).toEqual([]);
    const checks = world.request?.checks as Array<{ name: string; ok: boolean; detail: string }>;
    expect(checks.find((c) => c.name === "stop_entry_within_plan")).toMatchObject({ ok: true, detail: "stop trigger 101 with limit 102 lies within the approved plan" });
    expect(checks.find((c) => c.name === "stop_trigger_not_yet_reached")).toMatchObject({ ok: true, detail: "the price 100.5 has not reached the trigger 101" });
    expect(checks.some((c) => c.name === "limit_price_within_plan")).toBe(false); expect(checks.every((c) => c.ok)).toBe(true);
    // the worker's later passes: still below the trigger, still nothing
    at(1); quote(100.99); expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 0, waiting: 1, expired: 0 });
    expect(world.fills).toEqual([]); expect(world.orders[0]?.status).toBe("ACCEPTED");
  });

  it("an exact touch fills at the observed price plus slippage, opens the position from that fill and records what was observed", async () => {
    quote(100.5); const r = open(await request(STOP101));
    const seenAt = at(2); quote(101);
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 1, waiting: 0 });
    expect(fillsOf()).toEqual([["100.00000000", "101.05050000"]]); // 101 x 1.0005 = 101.0505 <= 102
    expect(world.orders[0]).toMatchObject({ status: "FILLED", filledQuantity: "100" }); expect(world.request?.state).toBe("COMPLETED");
    expect(world.positions).toHaveLength(1); expect(world.positions[0]).toMatchObject({ status: "OPEN", quantity: "100.00000000", avgEntryPrice: "101.05050000", stopLoss: "98" });
    expect(notes()).toEqual([{ note: STOP_ENTRY_TRIGGERED, orderId: r.orderId, orderType: "STOP_LIMIT", side: "BUY", stopPrice: "101", limitPrice: "102", observedPrice: 101, priceAsOf: seenAt.toISOString(), priceSource: "FIXTURE", provider: "unit-fixture", fillPrice: "101.05050000", quantity: "100.00000000" }]);
    expect(world.monitoring.map((m) => m.kind)).toEqual(["ALERT", "ENTRY_FILLED"]); expect(world.events).toEqual(["OPENED"]);
    // nothing more happens on later passes
    at(3); quote(103); expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 0, filled: 0 }); expect(world.fills).toHaveLength(1);
  });

  it("a gap beyond the limit rests (no fill at the gap price); a gap through the trigger within the limit fills at the gap price plus slippage, never at the trigger", async () => {
    quote(100.5); await request(STOP101);
    at(1); quote(104); // far through the trigger: 104 x 1.0005 = 104.052 > 102, so it rests (a plain STOP would have filled here with no ceiling)
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); expect(world.orders[0]?.status).toBe("ACCEPTED");
    at(2); quote(101.9); // through the trigger, inside the limit
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 });
    expect(fillsOf()).toEqual([["100.00000000", "101.95095000"]]); // 101.9 x 1.0005 = 101.95095 <= 102; not 101 and not 101.0505
    expect(world.positions[0]?.avgEntryPrice).toBe("101.95095000"); expect(notes()[0]).toMatchObject({ stopPrice: "101", limitPrice: "102", observedPrice: 101.9, fillPrice: "101.95095000" });
  });

  it("a partial fill does not arm the rest: the remainder also needs a price at or through the trigger", async () => {
    const half = { fillFraction: 0.5 }; // 100 shares in lots of 25: 50 per fill
    quote(100.5); await request(STOP101, half);
    at(1); quote(101); await advanceOpenOrders(deps(half));
    expect(fillsOf()).toEqual([["50.00000000", "101.05050000"]]); expect(world.orders[0]).toMatchObject({ status: "PARTIALLY_FILLED", filledQuantity: "50" }); expect(world.positions[0]?.quantity).toBe("50.00000000");
    at(2); quote(100.9); // back below the trigger: the open half waits
    expect(await advanceOpenOrders(deps(half))).toMatchObject({ examined: 1, filled: 0, waiting: 1 }); expect(world.fills).toHaveLength(1); expect(world.orders[0]?.status).toBe("PARTIALLY_FILLED");
    at(3); quote(101.2); // through it again
    expect(await advanceOpenOrders(deps(half))).toMatchObject({ filled: 1 });
    expect(fillsOf()).toEqual([["50.00000000", "101.05050000"], ["50.00000000", "101.25060000"]]); // 101.2 x 1.0005 = 101.2506 <= 102
    expect(world.orders[0]).toMatchObject({ status: "FILLED", filledQuantity: "100" }); expect(world.positions[0]).toMatchObject({ quantity: "100.00000000", avgEntryPrice: "101.15055000" }); // (101.0505 + 101.2506) / 2
    expect(notes().map((n) => [n["observedPrice"], n["quantity"]])).toEqual([[101, "50.00000000"], [101.2, "50.00000000"]]); expect(world.request?.state).toBe("COMPLETED");
  });
});

describe("a SELL stop entry (trigger 101, limit 100: the plan's lowest entry; stop loss 104) is the mirror", () => {
  it("rests while the price is above the trigger, then an exact touch fills at the observed price minus slippage", async () => {
    sell(); quote(101.5);
    expect(open(await request(SELL101))).toMatchObject({ status: "ORDER_OPEN", reason: "price has not reached the stop trigger" }); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", side: "SELL", stopPrice: "101", limitPrice: "100" });
    at(1); quote(101.01); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
    at(2); quote(101); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 });
    expect(fillsOf()).toEqual([["100.00000000", "100.94950000"]]); // 101 x 0.9995 = 100.9495 >= 100
    expect(world.positions[0]).toMatchObject({ side: "SELL", avgEntryPrice: "100.94950000", stopLoss: "104" });
  });
  it("a gap down below the limit rests; a gap down through the trigger within the limit fills at the gap price", async () => {
    sell(); quote(101.5); await request(SELL101);
    at(1); quote(99.5); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); // 99.5 x 0.9995 = 99.45025 < 100
    at(2); quote(100.2); await advanceOpenOrders(deps());
    expect(fillsOf()).toEqual([["100.00000000", "100.14990000"]]); // 100.2 x 0.9995 = 100.1499 >= 100 (not 101, not 100.9495)
  });
  it("a SELL stop-limit rests when the gap is below its limit", async () => {
    sell(); quote(101.5); await request({ stopPrice: "101", limitPrice: "100.5" }); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "100.5" });
    at(1); quote(100.2); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); // 100.1499 < 100.5
    at(2); quote(100.8); await advanceOpenOrders(deps()); expect(fillsOf()).toEqual([["100.00000000", "100.74960000"]]); // 100.8 x 0.9995 = 100.7496 >= 100.5
  });
});

describe("a BUY stop-limit entry (trigger 101, limit 101.5)", () => {
  it("a gap beyond the limit does not fill: the order rests, and fills later only at the limit or better", async () => {
    quote(100.5);
    const first = open(await request({ stopPrice: "101", limitPrice: "101.5" }));
    expect(first).toMatchObject({ status: "ORDER_OPEN", reason: "price has not reached the stop trigger" }); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "101.5" });
    expect((world.request?.checks as Array<{ name: string; detail: string }>).find((c) => c.name === "stop_entry_within_plan")?.detail).toBe("stop trigger 101 with limit 101.5 lies within the approved plan");
    at(1); quote(104); // triggered, but 104 x 1.0005 = 104.052 > 101.5
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); expect(world.orders[0]?.status).toBe("ACCEPTED");
    expect(open(await request({ stopPrice: "101", limitPrice: "101.5" }))).toMatchObject({ status: "ORDER_OPEN", duplicate: true, orderId: first.orderId, reason: "the stop was triggered but the price is beyond the limit" });
    at(2); quote(101.45); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); // 101.45 x 1.0005 = 101.500725 > 101.5: still beyond
    at(3); quote(101.4); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 });
    expect(fillsOf()).toEqual([["100.00000000", "101.45070000"]]); // 101.4 x 1.0005 = 101.4507 <= 101.5
    expect(notes()[0]).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "101.5", observedPrice: 101.4 });
  });
  it("once triggered it does not become a plain limit: a later price back below the trigger does not fill it", async () => {
    quote(100.5); await request({ stopPrice: "101", limitPrice: "101.5" });
    at(1); quote(104); await advanceOpenOrders(deps()); // through the trigger, beyond the limit
    at(2); quote(100.8); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); // 100.8 would satisfy the limit, but it is below the trigger
  });
});

describe("owner decision 2 Dec 2026: a STOP entry without a limit is refused until a gap-fill policy is set; STOP_LIMIT stays available", () => {
  it("BUY: a trigger with no limit is refused at the request with stop_entry_needs_limit, creates no request and no order, invalidates nothing; the same trigger with a limit is accepted", async () => {
    quote(100.5);
    const r = refused(await request({ stopPrice: "101" }));
    expect(r.status).toBe("REFUSED"); expect(r.reasons).toEqual(["stop_entry_within_plan: stop_entry_needs_limit"]);
    expect(r.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["stop_entry_within_plan"]); expect(r.checks.some((c) => c.name === "stop_trigger_not_yet_reached")).toBe(false);
    expect(world.orders).toEqual([]); expect(world.orderArgs).toEqual([]); expect(world.request).toBeNull(); expect(world.fills).toEqual([]); expect(world.positions).toEqual([]); expect(world.invalidated).toBe(0);
    expect(world.monitoring.map((m) => m.kind)).toEqual(["ORDER_REJECTED"]);
    // the trader may ask again with a limit: a STOP_LIMIT is accepted and rests
    expect(open(await request(STOP101))).toMatchObject({ status: "ORDER_OPEN", duplicate: false, reason: "price has not reached the stop trigger" });
    expect(world.orders).toHaveLength(1); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "102", status: "ACCEPTED" });
  });
  it("SELL: the mirror (trigger 101, stop loss 104): refused without a limit, nothing created; accepted with the limit 100", async () => {
    sell(); quote(101.5);
    const r = refused(await request({ stopPrice: "101" }));
    expect(r.reasons).toEqual(["stop_entry_within_plan: stop_entry_needs_limit"]);
    expect(world.orders).toEqual([]); expect(world.request).toBeNull(); expect(world.fills).toEqual([]); expect(world.invalidated).toBe(0);
    expect(open(await request(SELL101))).toMatchObject({ status: "ORDER_OPEN", duplicate: false }); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", side: "SELL", stopPrice: "101", limitPrice: "100" });
  });
  it("a trigger outside the plan still names the plan first (one problem at a time)", async () => {
    quote(100.5);
    expect(refused(await request({ stopPrice: "102.01" })).reasons).toEqual(["stop_entry_within_plan: stop_price_outside_plan"]);
    expect(world.orders).toEqual([]);
  });
  it("a repeat that names a trigger without a limit is refused too, and leaves the resting STOP_LIMIT order exactly as it was", async () => {
    quote(100.5); const a = open(await request(STOP101));
    expect(refused(await request({ stopPrice: "101" })).reasons).toEqual(["stop_entry_within_plan: stop_entry_needs_limit"]);
    expect(world.orders).toHaveLength(1); expect(world.orders[0]).toMatchObject({ id: a.orderId, orderType: "STOP_LIMIT", status: "ACCEPTED", filledQuantity: "0" }); expect(world.invalidated).toBe(0);
  });
});

describe("the request: validation against the plan and the price on hand", () => {
  it("refuses a trigger the price has already reached, creates nothing, invalidates nothing, and a corrected request is accepted", async () => {
    quote(101.2);
    const r = refused(await request(STOP101));
    expect(r.status).toBe("REFUSED"); expect(r.reasons).toEqual(["stop_trigger_not_yet_reached: the price 101.2 is already at or above the trigger 101: a stop entry waits for a move that has not happened yet"]);
    expect(r.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["stop_trigger_not_yet_reached"]);
    expect(world.orders).toEqual([]); expect(world.request).toBeNull(); expect(world.fills).toEqual([]); expect(world.invalidated).toBe(0); expect(world.monitoring.map((m) => m.kind)).toEqual(["ORDER_REJECTED"]);
    expect(refused(await request({ stopPrice: "101.2", limitPrice: "102" })).status).toBe("REFUSED"); // an exact touch is also "already reached"
    expect(open(await request({ stopPrice: "101.5", limitPrice: "102" }))).toMatchObject({ status: "ORDER_OPEN", duplicate: false }); expect(world.orders).toHaveLength(1); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101.5", limitPrice: "102" }); // 101.5 x 1.0005 = 101.55075 <= 102
  });
  it("SELL: refused when the price is already at or below the trigger", async () => {
    sell(); quote(100.8);
    expect(refused(await request(SELL101)).reasons[0]).toMatch(/^stop_trigger_not_yet_reached: the price 100\.8 is already at or below the trigger 101/); expect(world.orders).toEqual([]);
  });
  it("refuses a trigger or a limit outside the approved plan, before any price is looked at", async () => {
    quote(100.5);
    for (const [body, why] of [[{ stopPrice: "102.01" }, "stop_price_outside_plan"], [{ stopPrice: "98" }, "stop_price_outside_plan"], [{ stopPrice: "0" }, "stop_price_invalid"], [{ stopPrice: "101", limitPrice: "100.9" }, "stop_limit_price_outside_plan"], [{ stopPrice: "101", limitPrice: "103" }, "stop_limit_price_outside_plan"], [{ stopPrice: "101", limitPrice: "101.05" }, "stop_limit_leaves_no_room_for_slippage"]] as const) {
      const r = refused(await request(body));
      expect(r.status, why).toBe("REFUSED"); expect(r.reasons, why).toEqual([`stop_entry_within_plan: ${why}`]); expect(r.checks.some((c) => c.name === "stop_trigger_not_yet_reached"), why).toBe(false);
    }
    expect(world.orders).toEqual([]); expect(world.request).toBeNull(); expect(world.invalidated).toBe(0);
  });
  it("with no usable price the order rests (nothing is invented), and a price observed BEFORE the order was placed cannot trigger it", async () => {
    quote(null);
    const r = open(await request(STOP101));
    expect(r).toMatchObject({ status: "ORDER_OPEN", reason: "no usable price: NO_PRICE" }); expect(world.orders[0]).toMatchObject({ orderType: "STOP_LIMIT", status: "ACCEPTED" });
    expect((world.request?.checks as Array<{ name: string; ok: boolean; detail: string }>).find((c) => c.name === "stop_trigger_not_yet_reached")).toMatchObject({ ok: true, detail: "no usable price to compare with (NO_PRICE): the order rests until a price observed after it is at or through the trigger 101" });
    world.now = new Date(T0.getTime() + 30_000); quote(101.8, new Date(T0.getTime() - 10_000)); // through the trigger and inside the limit; 40 seconds old (inside the 60-second limit), but observed 10 seconds before the order existed
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
    expect(open(await request(STOP101))).toMatchObject({ status: "ORDER_OPEN", duplicate: true, reason: STOP_PRICE_PREDATES_ORDER });
    quote(101.8, new Date(T0.getTime() + 20_000)); // observed after the order was placed
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["100.00000000", "101.85090000"]]); // 101.8 x 1.0005 = 101.8509 <= 102
  });
  it("a stale price never triggers it", async () => {
    quote(100.5); await request(STOP101);
    at(5); quote(101.8, new Date(T0.getTime() + 60_000)); // observed 4 minutes ago: older than the 60-second limit
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
  });
  it("a live mode is refused whatever the order type: no order, and the refusal is recorded", async () => {
    quote(100.5);
    const r = refused(await request({ ...STOP101, mode: "ASSISTED_LIVE" }));
    expect(r.status).toBe("REFUSED"); expect(r.reasons).toContain("live_execution_disabled"); expect(world.orders).toEqual([]); expect(world.request).toBeNull(); expect(world.rejected.map((x) => x.mode)).toEqual(["ASSISTED_LIVE"]);
  });
});

describe("idempotency: one request and one order per decision", () => {
  it("a repeat while the order rests returns the same request and order and creates nothing", async () => {
    quote(100.5);
    const a = open(await request(STOP101)), b = open(await request(STOP101)), c = open(await request({}));
    expect(b).toMatchObject({ status: "ORDER_OPEN", duplicate: true, requestId: a.requestId, orderId: a.orderId }); expect(c).toMatchObject({ status: "ORDER_OPEN", duplicate: true, orderId: a.orderId, reason: "price has not reached the stop trigger" });
    expect(world.orders).toHaveLength(1); expect(world.orders[0]?.orderType).toBe("STOP_LIMIT"); expect(world.fills).toEqual([]); // the stored order decides: a repeat without a trigger does not turn it into a market order
  });
  it("a repeat after the price moved through the trigger fills the SAME order once (it is not refused as 'already reached'), and a further repeat adds nothing", async () => {
    quote(100.5); const a = open(await request(STOP101));
    at(1); quote(101.3);
    const b = open(await request(STOP101));
    expect(b).toMatchObject({ status: "FILLED", duplicate: true, orderId: a.orderId, filledQuantity: "100" }); expect(fillsOf()).toEqual([["100.00000000", "101.35065000"]]); // 101.3 x 1.0005 = 101.35065 <= 102
    expect(open(await request(STOP101))).toMatchObject({ status: "FILLED", duplicate: true, orderId: a.orderId }); expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 0, filled: 0 });
    expect(world.fills).toHaveLength(1); expect(world.orders).toHaveLength(1); expect(world.positions).toHaveLength(1); expect(notes()).toHaveLength(1);
  });
  it("two requests at the same moment still make one order", async () => {
    quote(100.5);
    const [a, b] = (await Promise.all([request(STOP101), request(STOP101)])).map(open);
    expect(a?.orderId).toBe(b?.orderId); expect(world.orders).toHaveLength(1); expect(world.fills).toEqual([]);
  });
});

describe("an unfilled stop entry ends as every unfilled entry does", () => {
  it("expires when the order time-to-live passes, also on a pass where the price is through the trigger (expiry first, no last-moment fill)", async () => {
    quote(100.5); await request(STOP101);
    at(30); quote(100.9); expect(await advanceOpenOrders(deps())).toMatchObject({ expired: 0, waiting: 1 }); // exactly 30 minutes: not yet
    at(31); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, expired: 1, filled: 0 });
    expect(world.orders[0]).toMatchObject({ status: "EXPIRED", stateReason: "order time-to-live passed", filledQuantity: "0" }); expect(world.fills).toEqual([]); expect(world.positions).toEqual([]);
    at(32); quote(101.8); expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 0, filled: 0 });
    // asking again neither revives it nor makes a second order (one entry order per decision, as for a limit entry)
    expect(open(await request({ stopPrice: "101.5", limitPrice: "102" }))).toMatchObject({ status: "ORDER_OPEN", duplicate: true, reason: "order is EXPIRED" }); expect(world.orders).toHaveLength(1); expect(world.fills).toEqual([]);
  });
  it("expires with the decision's validity window, whichever is first", async () => {
    world.decision.validUntil = new Date(T0.getTime() + 10 * 60_000);
    quote(100.5); await request(STOP101);
    at(10); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ expired: 1, filled: 0 }); expect(world.orders[0]).toMatchObject({ status: "EXPIRED", stateReason: "decision validity window passed" }); expect(world.fills).toEqual([]);
  });
  it("is cancelled when the decision is invalidated, and by its owner; neither fills afterwards", async () => {
    quote(100.5); await request(STOP101);
    world.decision.invalidated = { reasonCode: "CANDIDATE_ENDED" }; at(1); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ cancelled: 1, filled: 0 }); expect(world.orders[0]).toMatchObject({ status: "CANCELLED", stateReason: "decision invalidated: CANDIDATE_ENDED" }); expect(world.fills).toEqual([]);
  });
  it("the owner's cancel works on a resting stop entry exactly as on a limit entry", async () => {
    quote(100.5); const r = open(await request(STOP101));
    expect(await cancelOpenEntryOrder(deps(), { userId: "u1", orderId: r.orderId, reason: "changed my mind" })).toMatchObject({ ok: true, value: { status: "CANCELLED", changed: true, filledQuantity: "0", positionKept: false } });
    at(1); quote(101.8); expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 0, filled: 0 }); expect(world.fills).toEqual([]);
  });
});

describe("a resting stop entry is held while new entries are not allowed", () => {
  const HALT = { id: "h1", userId: "u1", scope: "USER", scopeKey: null, kind: "DAILY_LOSS_HALT", reason: "daily loss limit reached", setAt: T0.toISOString(), expiresAt: null };
  it("the platform kill switch: no fill although the price is through the trigger; nothing is cancelled; it fills once the switch is released", async () => {
    quote(100.5); await request(STOP101);
    safety.set({ KILL_SWITCH_ACTIVE: true }); at(1); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 0, waiting: 1, cancelled: 0, expired: 0 }); expect(world.fills).toEqual([]); expect(world.orders[0]?.status).toBe("ACCEPTED");
    const again = refused(await request(STOP101)); // asking again is refused by the same gate every entry request passes, and fills nothing
    expect(again.status).toBe("REFUSED"); expect(again.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["execution_gate"]); expect(world.fills).toEqual([]); expect(world.invalidated).toBe(0);
    safety.set({ KILL_SWITCH_ACTIVE: false }); at(2); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["100.00000000", "101.85090000"]]); // 101.8 x 1.0005 = 101.8509 <= 102
  });
  it("intake switched off holds it too", async () => {
    quote(100.5); await request(STOP101);
    safety.set({ INTAKE_ENABLED: false }); at(1); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
  });
  it("the trader's own daily-loss or drawdown halt: held, then filled when the halt is over; another kind of control does not hold it", async () => {
    quote(100.5); await request(STOP101);
    for (const kind of ["DAILY_LOSS_HALT", "DRAWDOWN_HALT"]) { world.controls.length = 0; world.controls.push({ ...HALT, kind }); at(1); quote(101.8); expect(await advanceOpenOrders(deps()), kind).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); }
    world.controls.length = 0; world.controls.push({ ...HALT, userId: "someone-else" }); at(2); quote(101.8); // not this trader's halt
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 }); expect(world.fills).toHaveLength(1);
  });
  it("halts that cannot be read hold it (fail closed)", async () => {
    quote(100.5); await request(STOP101);
    world.controlsUnreadable = true; at(1); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
  });
  it("a held stop entry still expires", async () => {
    quote(100.5); await request(STOP101);
    world.controls.push(HALT); at(31); quote(101.8);
    expect(await advanceOpenOrders(deps())).toMatchObject({ expired: 1, filled: 0 }); expect(world.orders[0]?.status).toBe("EXPIRED");
  });
  it("Phase C (TR-13): a resting LIMIT entry is held by the trader's halt as well (step 45 advanced it without asking: that unsafe behaviour is gone), and fills once the halt is over", async () => {
    quote(101); expect(open(await request({ limitPrice: "100.5" }))).toMatchObject({ status: "ORDER_OPEN", reason: "price has not reached the limit" });
    world.controls.push(HALT); at(1); quote(100.4);
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 0, waiting: 1, cancelled: 0, expired: 0 }); expect(world.fills).toEqual([]); expect(world.orders[0]?.status).toBe("ACCEPTED");
    world.controls.length = 0; at(2); quote(100.4);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["100.00000000", "100.45020000"]]); // 100.4 x 1.0005 = 100.4502 <= 100.5
  });
});

describe("Phase C (TR-13): the kill switch, intake and the trader's halts hold EVERY resting entry, never an exit", () => {
  const HALT = { id: "h1", userId: "u1", scope: "USER", scopeKey: null, kind: "DRAWDOWN_HALT", reason: "drawdown limit reached", setAt: T0.toISOString(), expiresAt: null };
  it("the kill switch holds a resting LIMIT entry; intake off holds it too; released, it fills", async () => {
    quote(101); await request({ limitPrice: "100.5" });
    safety.set({ KILL_SWITCH_ACTIVE: true }); at(1); quote(100.2);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
    safety.set({ KILL_SWITCH_ACTIVE: false, INTAKE_ENABLED: false }); at(2); quote(100.2);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
    safety.set({ INTAKE_ENABLED: true }); at(3); quote(100.2);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["100.00000000", "100.25010000"]]); // 100.2 x 1.0005 = 100.2501
  });
  it("a partly filled MARKET entry's remainder is held under the kill switch and under a halt; it fills once both are over", async () => {
    const half = { fillFraction: 0.5 }; // 100 shares in lots of 25: 50 per fill
    quote(101); expect(open(await request({}, half))).toMatchObject({ status: "PARTIALLY_FILLED", filledQuantity: "50" }); expect(fillsOf()).toEqual([["50.00000000", "101.05050000"]]); // 101 x 1.0005
    safety.set({ KILL_SWITCH_ACTIVE: true }); at(1); quote(101);
    expect(await advanceOpenOrders(deps(half))).toMatchObject({ examined: 1, filled: 0, waiting: 1 }); expect(world.fills).toHaveLength(1);
    safety.set({ KILL_SWITCH_ACTIVE: false }); world.controls.push(HALT); at(2); quote(101);
    expect(await advanceOpenOrders(deps(half))).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toHaveLength(1);
    world.controls.length = 0; at(3); quote(101.2);
    expect(await advanceOpenOrders(deps(half))).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["50.00000000", "101.05050000"], ["50.00000000", "101.25060000"]]); // 101.2 x 1.0005 = 101.2506
  });
  it("a safety state that cannot be read holds a resting entry (fail closed)", async () => {
    quote(101); await request({ limitPrice: "100.5" });
    world.controlsUnreadable = true; at(1); quote(100.2);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
  });
  it("an EXIT order is never held: under the kill switch and a halt it fills (reducing risk is never blocked)", async () => {
    quote(101); await request(); // the entry fills at 101.0505 and opens the position
    world.orders.push({ ...(world.orders[0] as (typeof world.orders)[number]), id: "x1", purpose: "EXIT", exitReason: "STOP_HIT", side: "SELL", orderType: "MARKET", limitPrice: null, stopPrice: null, filledQuantity: "0", avgFillPrice: null, status: "ACCEPTED", stateReason: null, createdAt: new Date(world.now), key: "exit:p1:STOP_HIT:all:100.00000000" });
    safety.set({ KILL_SWITCH_ACTIVE: true }); world.controls.push(HALT); at(1); quote(97);
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, filled: 1, waiting: 0 });
    expect(fillsOf()[1]).toEqual(["100.00000000", "96.95150000"]); // 97 x 0.9995 = 96.9515
  });
});

describe("Phase C (TR-16): an exit order never expires", () => {
  it("an exit that found no price rests past the 30-minute time-to-live and fills when a fresh price returns (an entry of the same age expires)", async () => {
    quote(101); await request(); // entry filled at 101.0505
    world.orders.push({ ...(world.orders[0] as (typeof world.orders)[number]), id: "x1", purpose: "EXIT", exitReason: "STOP_HIT", side: "SELL", orderType: "MARKET", limitPrice: null, stopPrice: null, filledQuantity: "0", avgFillPrice: null, status: "ACCEPTED", stateReason: null, createdAt: new Date(world.now), key: "exit:p1:STOP_HIT:all:100.00000000" });
    at(31); quote(null);
    expect(await advanceOpenOrders(deps())).toMatchObject({ examined: 1, expired: 0, filled: 0, waiting: 1 }); expect(world.orders[1]?.status).toBe("ACCEPTED");
    at(240); quote(null); // four hours later, still no price: still not expired
    expect(await advanceOpenOrders(deps())).toMatchObject({ expired: 0, waiting: 1 }); expect(world.orders[1]?.status).toBe("ACCEPTED");
    at(241); quote(97.5);
    expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1, expired: 0 }); expect(world.orders[1]).toMatchObject({ status: "FILLED", filledQuantity: "100" });
    expect(fillsOf()[1]).toEqual(["100.00000000", "97.45125000"]); // 97.5 x 0.9995 = 97.45125
  });
});

describe("Phase C (TR-08): a MARKET entry never fills beyond the approved plan (plan: BUY 100 to 102, stop 98; SELL 100 to 102, stop 104)", () => {
  const reasons = (r: ExecutionOutcome) => refused(r).reasons;
  it("BUY: refused above the worst entry 102 and at or below the stop 98, creating nothing; at exactly 102 it fills at 102 x 1.0005 = 102.051", async () => {
    for (const [p, code] of [[102.01, "market_price_beyond_planned_entry"], [110, "market_price_beyond_planned_entry"], [98, "market_price_at_or_beyond_stop"], [97, "market_price_at_or_beyond_stop"]] as const) {
      quote(p); const r = await request();
      expect(r.status, String(p)).toBe("REFUSED"); expect(reasons(r)[0], String(p)).toMatch(new RegExp(`^market_price_within_plan: ${code}: the price ${p} is outside the approved plan`));
      expect(refused(r).checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["market_price_within_plan"]);
    }
    expect(world.orders).toEqual([]); expect(world.request).toBeNull(); expect(world.fills).toEqual([]); expect(world.invalidated).toBe(0); // a refusal invalidates nothing: the trader may try again in range
    quote(102); expect(open(await request())).toMatchObject({ status: "FILLED", filledQuantity: "100" }); expect(fillsOf()).toEqual([["100.00000000", "102.05100000"]]);
    expect((world.request?.checks as Array<{ name: string; ok: boolean; detail: string }>).find((c) => c.name === "market_price_within_plan")).toMatchObject({ ok: true, detail: "the price 102 lies within the approved plan" });
  });
  it("BUY: a better price than the range (99, above the stop) is not refused: it fills at 99 x 1.0005 = 99.0495", async () => {
    quote(99); expect(open(await request())).toMatchObject({ status: "FILLED" }); expect(fillsOf()).toEqual([["100.00000000", "99.04950000"]]);
  });
  it("SELL mirror: refused below the worst entry 100 and at or above the stop 104; at 100 it fills at 100 x 0.9995 = 99.95", async () => {
    sell();
    for (const [p, code] of [[99.99, "market_price_beyond_planned_entry"], [104, "market_price_at_or_beyond_stop"], [104.5, "market_price_at_or_beyond_stop"]] as const) { quote(p); expect(reasons(await request())[0], String(p)).toMatch(new RegExp(`^market_price_within_plan: ${code}`)); }
    expect(world.orders).toEqual([]);
    quote(100); expect(open(await request())).toMatchObject({ status: "FILLED" }); expect(fillsOf()).toEqual([["100.00000000", "99.95000000"]]);
  });
  it("no price at the request: the order rests; a later price beyond the plan does not fill it (it waits, with the reason); a price back in range fills it", async () => {
    quote(null); expect(open(await request())).toMatchObject({ status: "ORDER_OPEN", reason: "no usable price: NO_PRICE" });
    expect((world.request?.checks as Array<{ name: string; ok: boolean; detail: string }>).find((c) => c.name === "market_price_within_plan")).toMatchObject({ ok: true, detail: "no usable price to compare with (NO_PRICE): the order rests, and each fill is checked against the plan" });
    at(1); quote(103); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]);
    expect(open(await request())).toMatchObject({ status: "ORDER_OPEN", duplicate: true, reason: "market_price_beyond_planned_entry" }); // a repeat resumes the same order, and its fill is bounded too
    at(2); quote(97.9); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toEqual([]); // below the stop
    at(3); quote(101.5); expect(await advanceOpenOrders(deps())).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["100.00000000", "101.55075000"]]); // 101.5 x 1.0005 = 101.55075
  });
  it("a partly filled MARKET entry's remainder is bounded too", async () => {
    const half = { fillFraction: 0.5 };
    quote(101); await request({}, half); expect(fillsOf()).toEqual([["50.00000000", "101.05050000"]]);
    at(1); quote(102.4); expect(await advanceOpenOrders(deps(half))).toMatchObject({ filled: 0, waiting: 1 }); expect(world.fills).toHaveLength(1);
    at(2); quote(101.8); expect(await advanceOpenOrders(deps(half))).toMatchObject({ filled: 1 }); expect(fillsOf()[1]).toEqual(["50.00000000", "101.85090000"]); // 101.8 x 1.0005 = 101.8509
  });
  it("a plan with no entry level or no stop cannot bound a market entry: refused", async () => {
    world.cand = { ...world.cand, entryLow: null, entryHigh: null }; quote(101);
    expect(reasons(await request())[0]).toMatch(/^market_price_within_plan: market_entry_needs_planned_entry_and_stop/); expect(world.orders).toEqual([]);
  });
});

describe("what did not change", () => {
  it("a market entry fills at once at the observed price, and its order is written without any stop price", async () => {
    quote(100.5);
    expect(open(await request())).toMatchObject({ status: "FILLED", filledQuantity: "100" }); expect(fillsOf()).toEqual([["100.00000000", "100.55025000"]]); // 100.5 x 1.0005 = 100.55025
    expect(world.orders[0]).toMatchObject({ orderType: "MARKET", stopPrice: null, limitPrice: null }); expect("stopPrice" in (world.orderArgs[0] as object)).toBe(false); expect(notes()).toEqual([]);
    expect((world.request?.checks as Array<{ name: string }>).some((c) => c.name.startsWith("stop_"))).toBe(false);
  });
  it("a limit entry keeps its own check and rule (and is not subject to the 'observed before the order' rule)", async () => {
    world.now = new Date(T0.getTime() + 30_000); quote(100.4, new Date(T0.getTime() + 10_000)); // observed 20 seconds before the order
    expect(open(await request({ limitPrice: "100.5" }))).toMatchObject({ status: "FILLED" }); expect(fillsOf()).toEqual([["100.00000000", "100.45020000"]]); // 100.4 x 1.0005 = 100.4502 <= 100.5
    expect(world.orders[0]).toMatchObject({ orderType: "LIMIT", limitPrice: "100.5", stopPrice: null }); expect("stopPrice" in (world.orderArgs[0] as object)).toBe(false);
    expect((world.request?.checks as Array<{ name: string }>).map((c) => c.name)).toContain("limit_price_within_plan"); expect(notes()).toEqual([]);
  });
});

describe("Phase C (TR-34, TR-27): the tick grid of named prices, and the entry window at fill time (tick 0.05; session 09:15 to 15:30 IST, no new entry from 15:15)", () => {
  it("a limit or stop trigger off the 0.05 grid is refused at the request, creating nothing; on the grid it is accepted", async () => {
    quote(101);
    for (const [body, bad] of [[{ limitPrice: "100.52" }, "limit 100.52"], [{ stopPrice: "101.03", limitPrice: "102" }, "stop 101.03"], [{ stopPrice: "101", limitPrice: "101.33" }, "limit 101.33"]] as const) {
      quote(body.stopPrice ? 100.5 : 101); const r = refused(await request(body));
      expect(r.status, bad).toBe("REFUSED"); expect(r.reasons, bad).toEqual([`price_on_tick_grid: price_off_tick_grid: ${bad} is not a multiple of the tick 0.05`]);
    }
    expect(world.orders).toEqual([]); expect(world.request).toBeNull(); expect(world.invalidated).toBe(0);
    quote(101); expect(open(await request({ limitPrice: "100.55" }))).toMatchObject({ status: "ORDER_OPEN" });
    expect((world.request?.checks as Array<{ name: string; ok: boolean; detail: string }>).find((c) => c.name === "price_on_tick_grid")).toMatchObject({ ok: true, detail: "limit 100.55 on the tick 0.05" });
  });
  it("a resting LIMIT entry does not fill after 15:15 IST although the price reaches it; it waits (and later expires as before)", async () => {
    const long = { orderTtlMinutes: 1440 }; world.decision.validUntil = new Date(T0.getTime() + 10 * 3_600_000);
    at(280); quote(101); expect(open(await request({ limitPrice: "100.5" }, long))).toMatchObject({ status: "ORDER_OPEN" }); // 15:10 IST
    at(286); quote(100.2); // 15:16 IST: in the closing buffer
    expect(await advanceOpenOrders(deps(long))).toMatchObject({ examined: 1, filled: 0, waiting: 1, expired: 0 }); expect(world.fills).toEqual([]);
    at(284); quote(100.2); // (the same order at 15:14 IST would fill: 100.2 x 1.0005 = 100.2501)
    expect(await advanceOpenOrders(deps(long))).toMatchObject({ filled: 1 }); expect(fillsOf()).toEqual([["100.00000000", "100.25010000"]]);
  });
});
