/**
 * STEP 16 (owner, 27 Nov 2026: "Investigate the two-clock issue and make test time deterministic without changing correct production timestamp behaviour"), on REAL PostgreSQL.
 *
 * THE ISSUE. A paper trade's EXIT rows were stamped by the execution's clock (`eval.now`: the fixed 2031 clock in tests), its ENTRY rows (the order, the fill, the position) by the database's
 * now(). Under a fixed test clock one trade therefore opened at the real date and closed in 2031. Its consequences, now fixed:
 *  - a resting order's time-to-live (`t - order.createdAt`) saw every order as years old, so the suites had to set `orderTtlMinutes: 1e9` to keep orders alive;
 *  - the learning engine read a trade's regime at the wrong instant.
 * THE FIX. An entry-side row takes the INJECTED clock's time when one is injected. When none is (every production caller: the API and the worker build their execution deps without a clock),
 * the database's now() stamps it exactly as before. Production timestamps keep their source and meaning; tests get one deterministic clock.
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { createPaperOrder, getExecutionRequest, getPositionForDecision, insertPaperFill, listPaperOrders, setOrderStatus } from "../../../packages/database/src/index";
import { approveDecision } from "../../../packages/decision/src/index";
import { DEFAULT_EXECUTION_CONFIG, advanceOpenOrders, injectedTime, requestPaperExecution } from "../../../packages/execution/src/index";
import { closeClients, db, evalDeps, execDeps, NOW, ownerShared, pipeline, px, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const q = async (s: string, p: unknown[] = []) => (await (await ownerShared()).query(s, p)).rows as Array<Record<string, unknown>>;
const iso = (v: unknown): string => new Date(v as string).toISOString();

describe("step 16: one clock per paper trade", () => {
  it("under an injected clock, every event time of a paper trade is on that clock: the orders, the fills, the position, the outcome", async () => {
    const p = await pipeline(); await trade(p, "close");
    const orders = await q("select purpose, created_at from paper_orders where decision_id = $1 order by created_at, purpose", [p.decisionId]);
    const fills = await q("select f.filled_at from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1", [p.decisionId]);
    const pos = await q("select opened_at, closed_at, status from paper_positions where decision_id = $1", [p.decisionId]), out = await q("select opened_at, closed_at from trade_outcomes where decision_id = $1", [p.decisionId]);
    expect(orders.length).toBeGreaterThanOrEqual(2); expect(new Set(orders.map((o) => o["purpose"]))).toEqual(new Set(["ENTRY", "EXIT"]));
    expect(new Set([...orders.map((o) => iso(o["created_at"])), ...fills.map((f) => iso(f["filled_at"]))])).toEqual(new Set([NOW.toISOString()]));
    expect(pos).toHaveLength(1); expect([iso(pos[0]!["opened_at"]), iso(pos[0]!["closed_at"]), pos[0]!["status"]]).toEqual([NOW.toISOString(), NOW.toISOString(), "CLOSED"]);
    expect(out.map((o) => [iso(o["opened_at"]), iso(o["closed_at"])])).toEqual([[NOW.toISOString(), NOW.toISOString()]]); // one clock: the trade opened and closed at the fixture's 10:30 IST
  }, 120_000);

  it("a resting order's time-to-live is measured on one clock: it lives under the fixed clock, and expires once that clock passes the TTL", async () => {
    const p = await pipeline(); px.current = { price: 100, asOf: NOW.toISOString() };
    await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` });
    const ttl = { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true, orderTtlMinutes: 5 };
    const at = (ms: number) => ({ ...execDeps(), eval: { ...evalDeps(), now: () => new Date(NOW.getTime() + ms) }, config: ttl });
    // a BUY limit at 99 (inside the plan: above the stop at 98, at or below the entry at 100) rests while the price is 100 (ACCEPTED, unfilled)
    expect((await requestPaperExecution(at(0), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `exec-${p.decisionId.slice(0, 8)}`, limitPrice: "99" })).status).toBe("ORDER_OPEN");
    const order = async () => (await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 5 })).find((o) => o.purpose === "ENTRY")!;
    expect([(await order()).status, (await order()).createdAt.toISOString()]).toEqual(["ACCEPTED", NOW.toISOString()]);
    // before step 16 the order was stamped with the real date and this first pass expired it (it looked years old); now its age is 4 minutes of the same clock
    await advanceOpenOrders(at(4 * 60_000)); expect((await order()).status).toBe("ACCEPTED");
    await advanceOpenOrders(at(6 * 60_000)); const o = await order(); expect([o.status, o.stateReason]).toEqual(["EXPIRED", "order time-to-live passed"]);
    expect(await getPositionForDecision(db, p.userId, p.decisionId)).toBeNull();
  }, 120_000);

  it("PRODUCTION BEHAVIOUR IS UNCHANGED: with no injected clock nothing is passed, and the database's own now() stamps the rows", async () => {
    // the production callers build their execution deps WITHOUT a clock
    const api = readFileSync("apps/api/src/userOps.ts", "utf8"), worker = readFileSync("services/worker/src/index.ts", "utf8");
    // (E2E-01, 5 Dec 2026: the strategy evidence is the channel playbook provider, no longer null; still no clock)
    expect(api).toMatch(/const evalDeps = \{ db, specs, regime: null, portfolio: paperPortfolioProvider\(db\), quotes: null, strategy: channelPlaybookStrategyProvider\(db\) \};/);
    expect(worker).toMatch(/const mgmtDeps = \{ eval: \{ db: workerDb\.db, specs: specProvider, regime: null, portfolio: paperPortfolioProvider\(workerDb\.db\), quotes: null, strategy: strategyProvider \}/);
    const noClock = { ...execDeps(), eval: { ...evalDeps(), now: undefined } };
    expect(injectedTime(noClock)).toBeNull(); expect(injectedTime(execDeps())?.toISOString()).toBe(NOW.toISOString());
    // the store, given no time, stamps with the database clock (between two readings of it); given one, stores exactly that
    const p = await pipeline(); await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` });
    await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `exec-${p.decisionId.slice(0, 8)}` });
    const rq = (await getExecutionRequest(db, p.userId, p.decisionId, "PAPER"))!, pos = (await getPositionForDecision(db, p.userId, p.decisionId))!;
    const dbNow = async () => Date.parse(iso((await q("select clock_timestamp() t"))[0]!["t"]));
    const before = await dbNow();
    const { order } = await createPaperOrder(db, p.userId, { accountId: p.accountId, decisionId: p.decisionId, executionRequestId: rq.id, positionId: pos.id, purpose: "EXIT", exitReason: "MANUAL", instrument: pos.instrument, exchange: pos.exchange, side: "SELL", orderType: "MARKET", quantity: "1", limitPrice: null, idempotencyKey: `dbclock-${p.decisionId.slice(0, 8)}` });
    await setOrderStatus(db, p.userId, order.id, "SUBMITTED", "t"); await setOrderStatus(db, p.userId, order.id, "ACCEPTED", "t");
    const fill = await insertPaperFill(db, p.userId, { orderId: order.id, quantity: "1", price: "100", costs: "0", priceSource: "FIXTURE", priceAsOf: NOW });
    const after = await dbNow(), filledAt = Date.parse(iso((await q("select filled_at from paper_fills where id = $1", [fill]))[0]!["filled_at"]));
    for (const t of [order.createdAt.getTime(), filledAt]) { expect(t).toBeGreaterThanOrEqual(before - 1000); expect(t).toBeLessThanOrEqual(after + 1000); } // the database clock, not 2031
    expect(order.createdAt.getTime()).not.toBe(NOW.getTime());
  }, 120_000);
});
