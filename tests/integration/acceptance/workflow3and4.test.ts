/**
 * ACCEPTANCE WORKFLOWS 3 and 4 (owner's Autonomous Completion Directive, 27 Nov 2026) on REAL PostgreSQL, through the product's own code at every step:
 *   3. candidate -> strategy decision -> risk validation -> ADMINISTRATOR'S APPROVAL
 *   4. administrator's approval -> CORRECT TRADER ALLOCATION -> NOTIFICATION
 * One READY independent candidate and three traders of one administrator:
 *  - before the approval: no trader receives it, nothing is recorded, nothing is sized (the gate, GR-05);
 *  - after the approval: the distribution step offers it ONLY to the traders whose policy allows it (A, B; C's policy excludes the origin); each allowed trader's candidate is sized
 *    and decided with their OWN capital and risk policy; a QUALIFIED decision yields an inbox notification for that trader and no one else;
 *  - the administrator's approval never approves anything for a trader: each decision waits for the trader's own approval (PENDING).
 * WHAT IS SUPPLIED (named where it happens): the research package (supportive), the instrument terms and the regime/liquidity providers (tradingPipeline's synthetic ones). Nothing is market data.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { appendCapitalProfile, appendRiskPolicy, beginScan, candidateVerdicts, createCandidateQueue, distributionPolicies, insertScanCandidates, listDecisions, listInbox, recordDistribution, reviewCandidate, setTraderPolicy, storeResearchPackage, withdrawnFrom } from "../../../packages/database/src/index";
import { DEFAULT_EVALUATION_CONFIG, memorySpecProvider, runEvaluationCycle } from "../../../packages/planning/src/index";
import { DEFAULT_DECISION_CONFIG, dispatchApprovalNotifications, runDecisionCycle } from "../../../packages/decision/src/index";
import { FEES, SPEC } from "../../unit/planning/fixtures";
import { closeClients, db, evalDeps, fixtureResearchPackage, newUser, NOW, ownerShared } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const q = async (s: string, p: unknown[] = []) => (await (await ownerShared()).query(s, p)).rows as Array<Record<string, unknown>>;
async function newAdmin(): Promise<string> {
  const c = await ownerShared(), id = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'x', 'ADMIN')", [id, `wf34-${id}@example.invalid`]); await c.query("commit");
  return id;
}
async function trader(adminId: string): Promise<{ userId: string; accountId: string }> {
  const t = await newUser(), c = await ownerShared();
  await c.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [t.userId, t.accountId]);
  await appendCapitalProfile(db, t.userId, { accountId: t.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  await appendRiskPolicy(db, t.userId, { accountId: t.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("update users set owner_admin_id = $1 where id = $2", [adminId, t.userId]); await c.query("commit");
  return t;
}
const POL = { signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "acceptance workflow 4" };

describe("acceptance workflows 3 and 4: decision and risk only after the administrator's approval; allocation to the right traders; notification to them only", () => {
  it("runs the chain end to end", async () => {
    const admin = await newAdmin(), A = await trader(admin), B = await trader(admin), C = await trader(admin), users = [A.userId, B.userId, C.userId];
    expect(await setTraderPolicy(db, admin, A.userId, POL)).toBe(1);
    expect(await setTraderPolicy(db, admin, B.userId, { ...POL, sources: ["INDEPENDENT"] })).toBe(1);
    expect(await setTraderPolicy(db, admin, C.userId, { ...POL, sources: ["TELEGRAM"] })).toBe(1); // C receives channel claims only
    // a READY independent candidate on an instrument only this test uses (research package SUPPLIED: supportive)
    const U = `W${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
    const cand = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: U, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, rankScore: 60,
      evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: NOW.toISOString(), reasons: [] }], dataSource: "LIVE", correlationId: randomUUID(), createdAt: new Date("2031-01-06T04:50:00Z"), expiresAt: new Date("2031-01-06T08:00:00Z") } as never])).created[0] as string;
    const queue = createCandidateQueue(db, { underlyings: [U] }); await queue.claimNext(new Date(), []); await queue.complete(cand);
    await storeResearchPackage(db, { candidateId: cand, agentResults: fixtureResearchPackage(cand), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });

    // the worker's distribution step, gate "required", and the decision cycle, scoped to this test's instrument and traders
    const specs = memorySpecProvider({ instruments: [{ ...SPEC, underlying: U }], fees: [FEES] });
    const evaluate = () => runEvaluationCycle({ ...evalDeps(), specs, config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, scope: { underlyings: [U], users },
      distribution: { policies: () => distributionPolicies(db), dflt: "none", record: (u, x) => recordDistribution(db, u, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }), withdrawn: (u, c) => withdrawnFrom(db, u, c), approval: { mode: "required", verdicts: (ids) => candidateVerdicts(db, ids) } } });
    const decide = () => runDecisionCycle({ ...evalDeps(), specs, config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [U], users } });
    const sized = async () => Number((await q("select count(*)::int n from risk_assessments where candidate_id = $1", [cand]))[0]?.["n"]);

    // WORKFLOW 3, before the administrator's approval: nothing reaches anyone, nothing is sized, no decision exists
    expect(await evaluate()).toMatchObject({ awaitingReview: 1, distributed: 0, evaluated: 0 });
    expect(await q("select count(*)::int n from distribution_events where candidate_id = $1", [cand])).toEqual([{ n: 0 }]);
    expect(await sized()).toBe(0);
    expect((await decide()).notifications).toEqual([]);

    // the ADMINISTRATOR'S APPROVAL (audited, final)
    expect((await reviewCandidate(db, admin, { candidateId: cand, decision: "APPROVED", reason: "acceptance workflow 3" })).status).toBe("APPLIED");
    expect((await q("select count(*)::int n from audit_events where event_type = 'candidate.admin_approved' and entity_id = $1 and actor_id = $2", [cand, admin]))[0]?.["n"]).toBe(1);

    // WORKFLOW 4: allocation by each trader's own policy, then risk sizing and a decision for each allowed trader with their own capital
    expect(await evaluate()).toMatchObject({ awaitingReview: 0, distributed: 2, withheld: 1, evaluated: 2 });
    expect(await q("select user_id, outcome, reason from distribution_events where candidate_id = $1 order by outcome, user_id", [cand])).toEqual([
      ...[A.userId, B.userId].sort().map((u) => ({ user_id: u, outcome: "DISTRIBUTED", reason: "policy_allows" })), { user_id: C.userId, outcome: "WITHHELD", reason: "source_not_allowed" }]);
    expect(await sized()).toBe(2);
    expect(Number((await q("select count(*)::int n from risk_assessments where candidate_id = $1 and user_id = $2", [cand, C.userId]))[0]?.["n"])).toBe(0); // withheld: never sized
    const report = await decide();
    expect(report.notifications.map((n) => n.userId).sort()).toEqual([A.userId, B.userId].sort());
    for (const u of [A.userId, B.userId]) expect((await listDecisions(db, u, { candidateId: cand, limit: 5 }))[0]).toMatchObject({ outcome: "QUALIFIED", workflowState: "PENDING" }); // the administrator approved nothing for the trader
    expect(await listDecisions(db, C.userId, { candidateId: cand, limit: 5 })).toEqual([]);

    // NOTIFICATION: each allowed trader's inbox has exactly one item for their own decision; C's has none
    expect(await dispatchApprovalNotifications({ db }, report.notifications)).toMatchObject({ created: 2, failed: 0 });
    for (const u of [A.userId, B.userId]) {
      const inbox = (await listInbox(db, u, { limit: 20 })).filter((i) => i.title.includes(U));
      expect(inbox).toHaveLength(1);
      expect(inbox[0]!.decisionId).toBe((await listDecisions(db, u, { candidateId: cand, limit: 1 }))[0]!.id);
    }
    expect((await listInbox(db, C.userId, { limit: 20 })).filter((i) => i.title.includes(U))).toEqual([]);
    expect((await dispatchApprovalNotifications({ db }, report.notifications)).created).toBe(0); // delivered once: a repeat creates nothing
  }, 120_000);
});
