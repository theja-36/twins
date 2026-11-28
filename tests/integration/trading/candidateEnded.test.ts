/**
 * STEP 18 (SC-01, from the GR-16 re-verification) on REAL PostgreSQL: when a candidate ENDS after a decision was made on it (superseded by a revision, invalidated, withdrawn or expired),
 * the decision does not linger.
 *  - a PENDING decision is CANCELLED by the next decision cycle, with the reason recorded ("invalidated: CANDIDATE_ENDED" on its event);
 *  - an APPROVED decision whose position is not open is INVALIDATED by the cycle's revalidation (the candidate_active check, existing behaviour, asserted here);
 *  - an OPEN position is untouched: it is managed by its own stop and targets. Its decision is marked invalidated (the existing revalidation), which only stops a further ENTRY fill;
 *    exits are never blocked by an invalidated decision (packages/execution/src/monitor.ts);
 *  - a decision on a candidate that is still active is unaffected.
 * Synthetic fixtures only (the shared trading pipeline).
 */
import { afterAll, describe, expect, it } from "vitest";
import { applyRevalidation, getPositionForDecision, withdrawCandidate } from "../../../packages/database/src/index";
import { approveDecision, runDecisionCycle, DEFAULT_DECISION_CONFIG } from "../../../packages/decision/src/index";
import { closeClients, db, evalDeps, getDecision, NOW, ownerShared, pipeline, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const cycle = (u: string, user: string) => runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [u], users: [user] } });
const state = async (user: string, id: string) => (await getDecision(db, user, id))!;
const events = async (id: string) => (await (await ownerShared()).query("select to_state, reason from user_decision_events where decision_id = $1", [id])).rows as Array<{ to_state: string; reason: string | null }>;
const invalidation = async (id: string) => (await (await ownerShared()).query("select reason_code, detail from decision_invalidations where decision_id = $1", [id])).rows as Array<{ reason_code: string; detail: unknown }>;

describe("a decision on a candidate that has ended (SC-01)", () => {
  it("PENDING: cancelled by the next cycle when the candidate is withdrawn, with the reason recorded", async () => {
    const p = await pipeline(); expect((await state(p.userId, p.decisionId)).workflowState).toBe("PENDING");
    expect(await withdrawCandidate(db, p.candId, "the channel withdrew the call", NOW)).toBe(true);
    const r = await cycle(p.u, p.userId); expect(r.invalidated).toBeGreaterThanOrEqual(1);
    expect((await state(p.userId, p.decisionId)).workflowState).toBe("CANCELLED");
    expect(await events(p.decisionId)).toEqual(expect.arrayContaining([expect.objectContaining({ to_state: "CANCELLED", reason: "invalidated: CANDIDATE_ENDED" })]));
  }, 120_000);
  it("PENDING: the same when the candidate is invalidated (its levels broke)", async () => {
    const p = await pipeline();
    expect(await applyRevalidation(db, p.candId, { outcome: "INVALIDATED", reason: "price breached the invalidation level" }, NOW)).toBe(true);
    await cycle(p.u, p.userId); expect((await state(p.userId, p.decisionId)).workflowState).toBe("CANCELLED");
  }, 120_000);
  it("APPROVED but not opened: invalidated by the revalidation (candidate no longer active); nothing can execute it", async () => {
    const p = await pipeline(); await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` });
    expect((await state(p.userId, p.decisionId)).workflowState).toBe("APPROVED");
    expect(await withdrawCandidate(db, p.candId, "withdrawn after approval", NOW)).toBe(true);
    await cycle(p.u, p.userId); const d = await state(p.userId, p.decisionId);
    expect(d.invalidated?.reasonCode).toBe("REVALIDATION_FAILED");
    const inv = await invalidation(p.decisionId); expect(inv).toHaveLength(1); expect(JSON.stringify(inv[0]!.detail)).toContain("candidate_active");
  }, 120_000);
  it("an OPEN position is untouched (no further entry, exits never blocked), and a decision on an ACTIVE candidate is unaffected", async () => {
    const open = await pipeline(); await trade(open, "open"); const before = (await getPositionForDecision(db, open.userId, open.decisionId))!; expect(before.status).toBe("OPEN");
    expect(await withdrawCandidate(db, open.candId, "withdrawn after the entry", NOW)).toBe(true);
    await cycle(open.u, open.userId);
    const after = (await getPositionForDecision(db, open.userId, open.decisionId))!;
    expect([after.status, after.quantity, after.stopLoss]).toEqual([before.status, before.quantity, before.stopLoss]); // managed by its own stop and targets
    expect((await state(open.userId, open.decisionId)).workflowState).toBe("APPROVED"); // never cancelled once executed
    await trade(open, "partial"); expect(Number((await getPositionForDecision(db, open.userId, open.decisionId))!.quantity)).toBeLessThan(Number(before.quantity)); // an exit still works
    const live = await pipeline(); await cycle(live.u, live.userId); expect((await state(live.userId, live.decisionId)).workflowState).toBe("PENDING");
  }, 120_000);
});
