/**
 * PHASE 9 STEP 36 (EX-06) on REAL PostgreSQL, the real paper pipeline: the monitor watches the candidate's recorded thesis INVALIDATION level on every tick.
 *  - a breach of a level the stop has not reached raises ONE alert (THESIS_INVALIDATED, WARNING) and one monitoring event; the position stays open (nothing is closed by it);
 *  - it is recorded once per position, however many ticks stay beyond the level; the stop still exits the position when it is reached;
 *  - when the level IS the stop (the detectors' own setups), the stop exits on that tick and no invalidation alert is raised.
 * Synthetic fixtures only (entry 100, stop 98).
 */
import { afterAll, describe, expect, it } from "vitest";
import { monitorPositions, THESIS_INVALIDATED, type AlertEvent } from "../../../packages/execution/src/index";
import { closeClients, execDeps, getPositionForDecision, NOW, owner, pipeline, px, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const tick = async (userId: string, price: number, alerts: AlertEvent[]) => { px.current = { price, asOf: NOW.toISOString() }; const r = await monitorPositions({ ...execDeps(), alert: (a) => alerts.push(a) }, { users: [userId] }); px.current = { price: 100, asOf: NOW.toISOString() }; return r; };
const notes = async (decisionId: string) => (await (await owner()).query("select payload from trade_monitoring_events where decision_id = $1 and kind = 'ALERT' and payload->>'note' = $2", [decisionId, THESIS_INVALIDATED])).rows.map((r) => r.payload);

describe("the thesis invalidation level, watched on every tick (EX-06)", () => {
  it("a level above the stop: breached at 98.9 -> one alert, the position stays open; again at 98.8 -> nothing new; the stop at 97.9 still exits", async () => {
    const p = await pipeline(undefined, { draft: { invalidation: { price: 99, breachWhen: "BELOW", condition: "the breakout fails back under 99" } } }); await trade(p, "open");
    const alerts: AlertEvent[] = [];
    expect(await tick(p.userId, 99.5, alerts)).toMatchObject({ invalidations: 0, exits: 0 }); // above the level: nothing
    expect(await tick(p.userId, 98.9, alerts)).toMatchObject({ invalidations: 1, exits: 0 });
    expect(alerts.filter((a) => a.kind === THESIS_INVALIDATED)).toEqual([expect.objectContaining({ severity: "WARNING", decisionId: p.decisionId, detail: expect.stringMatching(/at or below the invalidation level 99 \(the breakout fails back under 99\); the stop 98(\.0+)? still applies, and nothing was closed/) })]);
    expect((await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId))?.status).toBe("OPEN");
    expect(await notes(p.decisionId)).toEqual([expect.objectContaining({ note: THESIS_INVALIDATED, invalidation: { price: 99, breachWhen: "BELOW", condition: "the breakout fails back under 99" }, price: 98.9 })]);
    expect(await tick(p.userId, 98.8, alerts)).toMatchObject({ invalidations: 0 }); expect(await notes(p.decisionId)).toHaveLength(1); // recorded once
    expect(await tick(p.userId, 97.9, alerts)).toMatchObject({ exits: 1, invalidations: 0 }); // the stop, not the alert, closes it
    expect((await getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId))?.status).toBe("CLOSED");
  }, 180_000);
  it("the level IS the stop (the detectors' own setups): the stop exits on that tick and no invalidation alert is raised", async () => {
    const p = await pipeline(); await trade(p, "open"); const alerts: AlertEvent[] = []; // the synthetic candidate's invalidation is 98 BELOW, its stop 98
    expect(await tick(p.userId, 97.5, alerts)).toMatchObject({ exits: 1, invalidations: 0 }); expect(alerts.filter((a) => a.kind === THESIS_INVALIDATED)).toEqual([]); expect(await notes(p.decisionId)).toEqual([]);
  }, 180_000);
});
