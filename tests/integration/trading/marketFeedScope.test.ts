/**
 * Owner decision D3 ("staged, mine first") on REAL PostgreSQL: with a market feed owner, the evaluation and decision cycles compute nothing market-derived for any other user, while the housekeeping that
 * protects every account (expiry of pending decisions here) keeps running for all. Fixture providers and prices, as in the Stage 07 tests.
 */
import { afterAll, describe, expect, it } from "vitest";
import { appendCapitalProfile, appendRiskPolicy, listDecisions } from "../../../packages/database/src/index";
import { DEFAULT_DECISION_CONFIG, runDecisionCycle } from "../../../packages/decision/src/index";
import { DEFAULT_EVALUATION_CONFIG, runEvaluationCycle } from "../../../packages/planning/src/index";
import { loadMarketFeedScope, mayUseMarketData } from "../../../packages/shared/src/index";
import { NOW, closeClients, db, evalDeps, newUser, ownerShared, pipeline } from "../support/tradingPipeline";

// The cycles are scoped to this test's own users (`scope.users`): unscoped, they evaluate the candidate for EVERY active account the shared test database holds, about 10 ms per account per
// cycle (measured 27 Nov 2026), which pushed these two cases past the 20 s limit late in the suite. Production leaves `users` unset and evaluates every trader.
afterAll(async () => { await closeClients(); });
const count = async (sql: string, p: unknown[]): Promise<number> => Number((await (await ownerShared()).query(sql, p)).rows[0].n);
async function trader(): Promise<{ userId: string; accountId: string }> {
  const u = await newUser(), a = await ownerShared();
  await a.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [u.userId, u.accountId]);
  await appendCapitalProfile(db, u.userId, { accountId: u.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  await appendRiskPolicy(db, u.userId, { accountId: u.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  return u;
}
const EV = { ...DEFAULT_EVALUATION_CONFIG, enabled: true, reevaluateMinutes: 0 }, DC = { ...DEFAULT_DECISION_CONFIG, enabled: true };

describe("market feed scope in the worker's cycles", () => {
  it("nothing market-derived is computed for a user the feed is not licensed to; the owner is served; remove the scope and the other user is served too", async () => {
    const owner = await pipeline(), other = await trader(), scope = { underlyings: [owner.u], users: [owner.userId, other.userId] };
    const feed = loadMarketFeedScope({ TWINS_MARKET_FEED_OWNER: owner.userId }), marketDataUsers = (u: string): boolean => mayUseMarketData(feed, u);
    const assessments = (userId: string) => count("select count(*)::int n from risk_assessments where user_id = $1 and candidate_id = $2", [userId, owner.candId]);
    const decisions = async (userId: string) => (await listDecisions(db, userId, { candidateId: owner.candId, limit: 10 })).length;
    expect([await assessments(owner.userId), await decisions(owner.userId)]).toEqual([1, 1]); // the owner's own evaluation and decision, from the pipeline
    const ownerBefore = await assessments(owner.userId);

    const ev = await runEvaluationCycle({ ...evalDeps(), config: EV, scope, marketDataUsers });
    await runDecisionCycle({ ...evalDeps(), config: DC, scope, marketDataUsers });
    expect(ev.accounts).toBeGreaterThanOrEqual(2); // the other account was seen (its halts are still established) ...
    expect([await assessments(other.userId), await decisions(other.userId)]).toEqual([0, 0]); // ... and nothing was evaluated or decided for it
    expect(await assessments(owner.userId)).toBeGreaterThanOrEqual(ownerBefore); expect(await decisions(owner.userId)).toBeGreaterThanOrEqual(1);
    expect(await count("select count(*)::int n from confidence_assessments c join risk_assessments r on r.candidate_id = c.candidate_id where r.user_id = $1 and c.candidate_id = $2", [other.userId, owner.candId])).toBe(0);

    // the same two cycles WITHOUT the scope: the other account now gets its evaluation and a decision, so the scope was what withheld them
    await runEvaluationCycle({ ...evalDeps(), config: EV, scope });
    await runDecisionCycle({ ...evalDeps(), config: DC, scope });
    expect(await assessments(other.userId)).toBe(1); expect(await decisions(other.userId)).toBe(1);
  });
  it("housekeeping is for everyone: a pending decision of a non-owner still expires when its window passes under an owner-only scope", async () => {
    const owner = await pipeline(), other = await trader(), scope = { underlyings: [owner.u], users: [owner.userId, other.userId] };
    await runEvaluationCycle({ ...evalDeps(), config: EV, scope }); await runDecisionCycle({ ...evalDeps(), config: DC, scope }); // unscoped first, so the other user holds a pending decision
    const d = (await listDecisions(db, other.userId, { candidateId: owner.candId, limit: 5 }))[0]!;
    expect(d.workflowState).toBe("PENDING");
    const later = new Date(d.validUntil.getTime() + 60_000);
    await runDecisionCycle({ ...evalDeps(), now: () => later, config: DC, scope, marketDataUsers: (u) => u === owner.userId });
    const after = await listDecisions(db, other.userId, { candidateId: owner.candId, limit: 5 });
    expect(after.find((x) => x.id === d.id)?.workflowState).toBe("EXPIRED"); // ended for the non-owner too
    expect(after).toHaveLength(1); // and no new one was created for them
    expect(NOW.getTime()).toBeLessThan(later.getTime());
  });
});
