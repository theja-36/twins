/**
 * PHASE 9 STEP 29 (OL-07, migration 0095) on REAL PostgreSQL: every paper EXIT order records the level it was MEANT to achieve, so the outcome split can separate the plan's exit from how the
 * exit was carried out.
 *  - a target exit records the target it reached; a stop exit records the stop IN FORCE (after the plan's own trailing move); a manual exit records the observed price it was raised on;
 *  - an entry order records none; the level is set once and cannot be changed afterwards (trigger), and the column refuses a level on an entry or one that is not a positive price (CHECK);
 *  - the fills are where the paper engine filled them (exit slippage 5 bps by default), so the gap between the two is the exit effect, hand-calculated below.
 * Synthetic fixtures only (the shared trading pipeline: entry 100, stop 98, targets 104 / 108 / 112).
 */
import { afterAll, describe, expect, it } from "vitest";
import { createPaperOrder, getExecutionRequest } from "../../../packages/database/src/index";
import { requestPositionExit } from "../../../packages/execution/src/index";
import { closeClients, execDeps, getPositionForDecision, NOW, owner, pipeline, px, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const ordersOf = async (decisionId: string): Promise<Array<{ id: string; purpose: string; exit_reason: string | null; intended_price: string | null; qty: string; avg: string | null }>> =>
  (await (await owner()).query("select o.id, o.purpose, o.exit_reason, o.intended_price::text, o.filled_quantity::text as qty, o.avg_fill_price::text as avg from paper_orders o where o.decision_id = $1 order by o.created_at, o.id", [decisionId])).rows;

describe("exit orders record the level they were meant for (OL-07, 0095)", () => {
  it("a target exit records the target; the stop exit records the stop in force after the trailing move; the entry records none", async () => {
    const p = await pipeline(); await trade(p, "close"); // entry at 100; 104.2 reaches target 1 (half books); 105 tightens the stop; 99 goes through it
    const os = await ordersOf(p.decisionId), entry = os.find((o) => o.purpose === "ENTRY"), tgt = os.find((o) => o.exit_reason === "TARGET_HIT"), stop = os.find((o) => o.exit_reason === "STOP_HIT");
    expect(entry?.intended_price).toBeNull();
    expect(Number(tgt?.intended_price)).toBe(104); expect(Number(tgt?.avg)).toBeCloseTo(104.2 * 0.9995, 8); // 104.14790: sold 5 bps under the observed 104.2, ABOVE the target it was meant for
    const pos = (await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId))!;
    const moved = (await (await owner()).query("select payload->>'to' as to from paper_position_events where position_id = $1 and kind = 'STOP_MOVED' order by at desc, id desc limit 1", [pos.id])).rows[0]?.to as string | undefined;
    expect(moved, "the plan moved its stop before the stop exit").toBeTruthy(); expect(Number(moved)).toBeGreaterThan(98); // trailed above the planned stop
    expect(Number(stop?.intended_price)).toBe(Number(moved)); expect(Number(stop?.avg)).toBeCloseTo(99 * 0.9995, 8); // 98.95050: the stop it was meant for, filled through at the observed 99 less 5 bps
  }, 180_000);
  it("a manual exit names no level: it records the observed price it was raised on, so only the fill's own slippage is the exit effect", async () => {
    const p = await pipeline(); await trade(p, "open");
    const pos = (await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId))!;
    px.current = { price: 101, asOf: NOW.toISOString() };
    const r = await requestPositionExit(execDeps(), { userId: p.userId, positionId: pos.id, quantity: null, idempotencyKey: `manual-${p.decisionId.slice(0, 8)}` }); px.current = { price: 100, asOf: NOW.toISOString() };
    expect(r).toMatchObject({ ok: true, value: { status: "FILLED" } });
    const ex = (await ordersOf(p.decisionId)).find((o) => o.purpose === "EXIT")!;
    expect(ex.exit_reason).toBe("MANUAL_EXIT"); expect(Number(ex.intended_price)).toBe(101); expect(Number(ex.avg)).toBeCloseTo(101 * 0.9995, 8); // 100.94950
  }, 180_000);
  it("the level is set once: no change afterwards, even on an order still open; the column refuses a level on an entry or one that is not a positive price", async () => {
    const p = await pipeline(); await trade(p, "partial");
    const os = await ordersOf(p.decisionId), tgt = os.find((o) => o.exit_reason === "TARGET_HIT")!, c = await owner(), db = execDeps().eval.db;
    await expect(c.query("update paper_orders set intended_price = 103 where id = $1", [tgt.id])).rejects.toThrow(/cannot change/); // a FILLED order: refused by the order guard already
    // an exit that is still PROPOSED (the guard lets its status move): the new trigger alone holds its level fixed
    const pos = (await getPositionForDecision(db, p.userId, p.decisionId))!, rq = (await getExecutionRequest(db, p.userId, p.decisionId, "PAPER"))!;
    const { order } = await createPaperOrder(db, p.userId, { createdAt: null, accountId: p.accountId, decisionId: p.decisionId, executionRequestId: rq.id, positionId: pos.id, purpose: "EXIT", exitReason: "TARGET_HIT", instrument: pos.instrument, exchange: pos.exchange, side: "SELL", orderType: "MARKET", quantity: "1", limitPrice: null, intendedPrice: "108", idempotencyKey: `t29-${p.decisionId.slice(0, 8)}` });
    expect(order).toMatchObject({ status: "PROPOSED", intendedPrice: "108" });
    for (const v of ["107", null]) await expect(c.query("update paper_orders set intended_price = $2 where id = $1", [order.id, v])).rejects.toThrow(/the intended price of a paper order cannot change/);
    await c.query("update paper_orders set status = 'CANCELLED', state_reason = 'test: withdrawn' where id = $1", [order.id]); // its status still moves (the level does not)
    expect((await ordersOf(p.decisionId)).find((o) => o.id === order.id)?.intended_price).toBe("108");
    // an ENTRY never carries one, whatever the caller passes
    const entry = (await createPaperOrder(db, p.userId, { createdAt: null, accountId: p.accountId, decisionId: p.decisionId, executionRequestId: rq.id, positionId: null, purpose: "ENTRY", exitReason: null, instrument: pos.instrument, exchange: pos.exchange, side: "BUY", orderType: "MARKET", quantity: "1", limitPrice: null, intendedPrice: "100", idempotencyKey: `t29e-${p.decisionId.slice(0, 8)}` }).catch((e: Error) => e));
    if (!(entry instanceof Error)) expect(entry.order.intendedPrice).toBeNull(); // (the order guard may refuse the extra entry outright: either way no entry has a level)
    expect((await c.query("select count(*)::int n from paper_orders where purpose = 'ENTRY' and intended_price is not null")).rows[0].n).toBe(0);
    const def = (await c.query("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'paper_orders_intended_price_check'")).rows[0]?.d as string;
    expect(def).toMatch(/intended_price IS NULL/); expect(def).toMatch(/purpose = 'EXIT'/); expect(def).toMatch(/intended_price > /);
  }, 180_000);
});
