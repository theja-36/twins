/**
 * PHASE 10 STEP 42 on REAL PostgreSQL, the real paper pipeline: a TRADER's own AUTO-EXECUTION rule (auto-execution-v1, migration 0100), PAPER only.
 *  - with no rule, or a disabled one, nothing happens: the decision waits for the trader's click;
 *  - below the minimum strength nothing happens; at it, the SAME approval service approves (reason "AUTO_RULE v<n>: ...") and the SAME paper execution request opens the position;
 *  - the daily cap holds the rest; the kill switch refuses the approval (revalidation), and nothing is forced;
 *  - the rule is the trader's own (row-level security), validated, versioned and append-only.
 * Synthetic fixtures (entry 100, stop 98); the strength is the candidate's recorded confidence strength.
 */
import { afterAll, describe, expect, it } from "vitest";
import { AutoRuleError, getApproval, getConfidenceAssessment, latestAutoExecutionRule, setAutoExecutionRule } from "../../../packages/database/src/index";
import { CONFIDENCE_MODEL_VERSION } from "../../../packages/confidence/src/index";
import { runAutoExecutionCycle } from "../../../packages/execution/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { closeClients, db, execDeps, getDecision, getPositionForDecision, NOW, ownerShared, pipeline, px, session, type Pipe } from "../support/tradingPipeline";

afterAll(async () => { configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 }); await closeClients(); });
const strength = async (p: Pipe) => (await getConfidenceAssessment(db, p.candId, CONFIDENCE_MODEL_VERSION))!.score;
const run = (p: Pipe) => { px.current = { price: 100, asOf: NOW.toISOString() }; return runAutoExecutionCycle(execDeps(), { users: [p.userId] }); };
const setRule = async (userId: string, enabled: boolean, minStrength: number, maxTradesPerDay = 5) => setAutoExecutionRule(db, userId, { enabled, minStrength, maxTradesPerDay, expectedLatest: (await latestAutoExecutionRule(db, userId))?.version ?? 0 });

describe("a trader's auto-execution rule (PAPER only)", () => {
  it("no rule: nothing; below the minimum: nothing; at it: approved by the rule through the approval service and executed on paper", async () => {
    const p = await pipeline(), s = await strength(p);
    expect((await getDecision(db, p.userId, p.decisionId))?.workflowState).toBe("PENDING");
    expect(await run(p)).toMatchObject({ traders: 0, approved: 0 }); // no rule
    if (s < 100) { await setRule(p.userId, true, s + 1); expect(await run(p)).toMatchObject({ traders: 1, examined: 1, belowStrength: 1, approved: 0 }); expect((await getDecision(db, p.userId, p.decisionId))?.workflowState).toBe("PENDING"); }
    await setRule(p.userId, false, 1); expect(await run(p)).toMatchObject({ traders: 0, approved: 0 }); // a disabled rule does nothing, whatever its minimum
    const v = await setRule(p.userId, true, s);
    const alerts: string[] = []; px.current = { price: 100, asOf: NOW.toISOString() };
    expect(await runAutoExecutionCycle({ ...execDeps(), alert: (a) => alerts.push(`${a.kind}:${a.detail}`) }, { users: [p.userId] })).toMatchObject({ traders: 1, approved: 1, executed: 1, refused: 0 });
    expect((await getDecision(db, p.userId, p.decisionId))?.workflowState).toBe("APPROVED");
    expect(await getApproval(db, p.userId, p.decisionId)).toMatchObject({ action: "APPROVE", approverUserId: p.userId, idempotencyKey: `auto-approve-${p.decisionId}` });
    expect((await (await ownerShared()).query("select reason from decision_approvals where decision_id = $1", [p.decisionId])).rows).toEqual([{ reason: `AUTO_RULE v${v.version}: strength ${s} >= ${s} (PAPER, auto-execution-v1)` }]); // the approval names the rule
    expect(await getPositionForDecision(db, p.userId, p.decisionId)).toMatchObject({ status: "OPEN" });
    expect(alerts).toEqual([expect.stringContaining(`AUTO_EXECUTED:paper order placed automatically under your rule v${v.version}`)]);
    expect(await run(p)).toMatchObject({ examined: 0, approved: 0 }); // nothing pending any more: exactly once
  }, 240_000);

  it("the daily cap holds the rest; the kill switch refuses the approval and nothing is forced", async () => {
    const p = await pipeline(), s = await strength(p), q = await pipeline({ userId: p.userId, accountId: p.accountId });
    await setRule(p.userId, true, s, 1);
    expect(await run(p)).toMatchObject({ approved: 1, executed: 1, capReached: 1 }); // two pending, a cap of one per IST day
    const still = [await getDecision(db, p.userId, p.decisionId), await getDecision(db, p.userId, q.decisionId)].map((d) => d?.workflowState).sort();
    expect(still).toEqual(["APPROVED", "PENDING"]);
    const r = await pipeline(), st = inMemoryStateSource(); configureRuntimeState({ source: st, ttlMs: 0, failureTtlMs: 0 }); await setRule(r.userId, true, await strength(r));
    st.set({ KILL_SWITCH_ACTIVE: true });
    const out = await run(r); expect(out).toMatchObject({ approved: 0, executed: 0, refused: 1 }); expect(out.refusals[0]).toMatchObject({ decisionId: r.decisionId, step: "APPROVAL" });
    expect((await getDecision(db, r.userId, r.decisionId))?.workflowState).not.toBe("APPROVED"); expect(await getPositionForDecision(db, r.userId, r.decisionId)).toBeNull();
    st.set({ KILL_SWITCH_ACTIVE: false }); configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 });
  }, 300_000);

  it("the rule is the trader's own: validated, versioned, append-only, invisible to anyone else; the audit row", async () => {
    const p = await pipeline(), other = await pipeline();
    await expect(setAutoExecutionRule(db, p.userId, { enabled: true, minStrength: 0, maxTradesPerDay: 5, expectedLatest: 0 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(setAutoExecutionRule(db, p.userId, { enabled: true, minStrength: 80, maxTradesPerDay: 21, expectedLatest: 0 })).rejects.toBeInstanceOf(AutoRuleError);
    const v1 = await setRule(p.userId, true, 80, 3);
    expect(v1).toMatchObject({ version: 1, enabled: true, minStrength: 80, maxTradesPerDay: 3, mode: "PAPER" });
    await expect(setAutoExecutionRule(db, p.userId, { enabled: false, minStrength: 80, maxTradesPerDay: 3, expectedLatest: 0 })).rejects.toMatchObject({ code: "CONCURRENT_CHANGE" });
    expect(await latestAutoExecutionRule(db, other.userId)).toBeNull(); // another trader sees none of it
    const asOther = await session(other.userId); // a role without BYPASSRLS, bound as the other trader (the test owner is a superuser and would see every row)
    expect((await asOther.query("select count(*)::int as n from trader_auto_execution_rules where user_id = $1", [p.userId])).rows).toEqual([{ n: 0 }]); // row-level security
    const a = await ownerShared();
    await expect(a.query("update trader_auto_execution_rules set min_strength = 1 where id = $1", [v1.id])).rejects.toThrow();
    await expect(a.query("delete from trader_auto_execution_rules where id = $1", [v1.id])).rejects.toThrow();
    await expect(a.query("insert into trader_auto_execution_rules (user_id, version, enabled, min_strength, max_trades_per_day, mode) values ($1, 2, true, 80, 3, 'LIVE')", [p.userId])).rejects.toThrow(/check/); // PAPER only, by the database
    expect((await a.query("select metadata from audit_events where event_type = 'auto_execution_rule.set' and entity_id = $1", [v1.id])).rows.map((r) => r.metadata)).toEqual([{ version: 1, enabled: true, minStrength: 80, maxTradesPerDay: 3, mode: "PAPER" }]);
  }, 180_000);
});
