/**
 * PHASE 9 STEP 41 (MD-06) on REAL PostgreSQL, the real paper pipeline: a price-feed OUTAGE and its RECONNECT. While the only price is older than the freshness limit (maxPriceAgeSeconds), the
 * state is STALE and nothing acts on it: the approved entry is not filled (the order waits, nothing is invented), and an open position is not exited even by a stale price beyond its stop
 * (it is recorded as PRICE_UNAVAILABLE / STALE and alerted as not monitored). When fresh prices return, the order fills and monitoring resumes on the fresh price. Synthetic fixtures (entry 100, stop 98).
 */
import { afterAll, describe, expect, it } from "vitest";
import { approveDecision } from "../../../packages/decision/src/index";
import { advanceOpenOrders, DEFAULT_EXECUTION_CONFIG, monitorPositions, requestPaperExecution, type AlertEvent } from "../../../packages/execution/src/index";
import { closeClients, evalDeps, execDeps, getPositionForDecision, NOW, owner, pipeline, px } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); px.current = { price: 100, asOf: NOW.toISOString() }; });
const LIMIT = DEFAULT_EXECUTION_CONFIG.maxPriceAgeSeconds;
const stale = (price: number) => ({ price, asOf: new Date(NOW.getTime() - (LIMIT + 60) * 1000).toISOString() }), fresh = (price: number) => ({ price, asOf: NOW.toISOString() });

describe("a feed outage and its reconnect (MD-06)", () => {
  it("stale: the entry waits and a stale price beyond the stop exits nothing; fresh again: the entry fills and the stop acts", async () => {
    const p = await pipeline(); px.current = fresh(100);
    await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` });
    px.current = stale(100); // the outage begins: the last price is older than the limit
    expect(await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `exec-${p.decisionId.slice(0, 8)}` })).toMatchObject({ status: "ORDER_OPEN", filledQuantity: expect.stringMatching(/^0(\.0+)?$/) });
    expect(await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId)).toBeNull();
    expect(await advanceOpenOrders(execDeps())).toMatchObject({ filled: 0 }); expect(await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId)).toBeNull(); // still waiting
    px.current = fresh(100); // reconnect
    await advanceOpenOrders(execDeps()); const pos = await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId); expect(pos).toMatchObject({ status: "OPEN" });
    px.current = stale(97); const alerts: AlertEvent[] = []; // outage again, and the only price is BELOW the stop
    expect(await monitorPositions({ ...execDeps(), alert: (a) => alerts.push(a) }, { users: [p.userId] })).toMatchObject({ positions: 1, monitored: 0, unmonitored: 1, exits: 0 });
    expect(alerts).toEqual([expect.objectContaining({ kind: "MONITORING_UNAVAILABLE", severity: "WARNING", detail: expect.stringContaining("(STALE); the position is NOT being monitored") })]);
    expect((await (await owner()).query("select kind, payload->>'reason' as reason from paper_position_events where position_id = $1 and kind = 'PRICE_UNAVAILABLE'", [pos!.id])).rows).toEqual([{ kind: "PRICE_UNAVAILABLE", reason: "STALE" }]);
    expect(await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId)).toMatchObject({ status: "OPEN" }); // nothing was done on a stale price
    px.current = fresh(97.5); // reconnect: the fresh price is below the stop, and the stop acts on it
    expect(await monitorPositions(execDeps(), { users: [p.userId] })).toMatchObject({ monitored: 1, unmonitored: 0, exits: 1 });
    expect(await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId)).toMatchObject({ status: "CLOSED", exitReason: "STOP_HIT" });
  }, 240_000);
});
