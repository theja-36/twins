/**
 * PHASE 9 STEP 40 (SZ-02) on REAL PostgreSQL, the real evaluation and paper pipeline: the funds an account's OPEN paper positions already hold are not available again.
 * The evaluation reads the REAL paper portfolio (paperPortfolioProvider: the account's open paper positions). One account with 300,000 of capital and a 2% risk budget (6,000): the first decision is sized by its risk budget (its notional well under 300,000); once it is OPEN, the second decision in the
 * same account is bounded by what is left uncommitted (300,000 less the first position's entry notional), and its limits say so. Synthetic fixtures only (entry 100, stop 98).
 */
import { afterAll, describe, expect, it } from "vitest";
import { appendCapitalProfile, appendRiskPolicy, getDecision } from "../../../packages/database/src/index";
import { paperPortfolioProvider } from "../../../packages/execution/src/index";
import { closeClients, db, getPositionForDecision, newUser, ownerShared, pipeline, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
describe("uncommitted funds bound the next position (SZ-02)", () => {
  it("the second decision in the same account is sized from what the first open position left uncommitted", async () => {
    const user = await newUser(), a = await ownerShared();
    await a.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [user.userId, user.accountId]);
    await appendCapitalProfile(db, user.userId, { accountId: user.accountId, totalCapital: "300000", availableCapital: "300000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, user.userId, { accountId: user.accountId, riskPercent: "2", maxRiskPerTrade: null, maxDailyLoss: "50000", maxConcurrentPositions: 20, maxLots: 100000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    const real = paperPortfolioProvider(db), p1 = await pipeline(user, { portfolio: real }), d1 = (await getDecision(db, user.userId, p1.decisionId))!;
    expect(d1.permittedSize).not.toBeNull(); const q1 = d1.permittedSize!.quantity;
    await trade(p1, "open"); const pos1 = (await getPositionForDecision(db, user.userId, p1.decisionId))!, held = Number(pos1.avgEntryPrice) * Number(pos1.quantity);
    expect(held).toBeGreaterThan(200000); expect(held).toBeLessThan(300000); // the first is risk-bound (6,000 at about 2 a unit) and holds most of the 300,000
    const p2 = await pipeline(user, { portfolio: real }), d2 = (await getDecision(db, user.userId, p2.decisionId))!;
    const res = (await a.query("select result from risk_assessments where id = $1", [d2.riskAssessmentId])).rows[0]?.result as Record<string, unknown> | undefined;
    const sizing = (res?.["sizing"] ?? null) as { lots: number; quantity: number; grossExposure: string; limitsApplied: string[] } | null; expect(sizing, JSON.stringify(Object.keys(res ?? {}))).not.toBeNull();
    expect(sizing?.limitsApplied.find((l) => l.startsWith("funds_uncommitted="))).toBeDefined();
    const left = Number(sizing!.limitsApplied.find((l) => l.startsWith("funds_uncommitted="))!.split("=")[1]);
    expect(left).toBeCloseTo(300000 - held, 2); // exactly what the first position does not hold
    expect(d2.permittedSize?.quantity ?? 0).toBeLessThan(q1); expect(Number(sizing!.grossExposure)).toBeLessThanOrEqual(left + 0.01);
  }, 240_000);
});
