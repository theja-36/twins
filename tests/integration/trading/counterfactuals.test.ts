/**
 * PHASE 9 STEP 28 (OL-02) on REAL PostgreSQL: decisions that ENDED without a trade get a counterfactual (`counterfactual-plan-v1`) in counterfactual_reviews, and
 * "counterfactual rows cannot be selected into actual-performance views":
 *  - a rejected decision is evaluated on fixture bars and recorded; an executed decision is never evaluated; a second run records nothing new;
 *  - each trader sees only their own counterfactuals (row-level security as the bound user); the rows are append-only;
 *  - the actual figures (trade outcomes, attributions, the portfolio's realised equity) are identical before and after: a counterfactual is never an outcome;
 *  - off by default.
 * Synthetic fixtures only (the shared trading pipeline and hand-made bars).
 */
import { afterAll, describe, expect, it } from "vitest";
import { listCounterfactuals } from "../../../packages/database/src/index";
import { paperPortfolioProvider } from "../../../packages/execution/src/index";
import { approveDecision, rejectDecision } from "../../../packages/decision/src/index";
import { COUNTERFACTUAL_QUESTION, loadCounterfactualConfig, runCounterfactualCycle } from "../../../services/worker/src/counterfactuals";
import { closeClients, db, evalDeps, getDecision, NOW, owner, pipeline, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const ON = { enabled: true, intervalMs: 60_000, horizonBars: 20, batch: 50 };
const actual = async (userId: string, accountId: string) => {
  const c = await owner(), n = async (q: string) => Number((await c.query(q, [userId])).rows[0].n);
  const pf = await paperPortfolioProvider(db).portfolioFor({ userId, accountId, now: NOW });
  return { outcomes: await n("select count(*)::int n from trade_outcomes where user_id = $1"), attributions: await n("select count(*)::int n from outcome_attributions where user_id = $1"), equity: JSON.stringify(pf?.equityCurve ?? null), realized: pf?.realizedPnl ?? null };
};

describe("counterfactuals for decisions not taken (OL-02)", () => {
  it("off by default: nothing is read or written", async () => {
    expect(loadCounterfactualConfig({})).toMatchObject({ enabled: false }); expect(() => loadCounterfactualConfig({ TWINS_COUNTERFACTUALS_ENABLED: "yes" })).toThrow();
    expect(await runCounterfactualCycle({ db, candles: null, config: { ...ON, enabled: false }, now: () => NOW })).toMatchObject({ skipped: "DISABLED", recorded: 0 });
  });
  it("a rejected decision is evaluated and recorded apart; an executed one is not; each trader sees only their own; append-only; the actual figures do not move", async () => {
    const a = await pipeline(), b = await pipeline(), done = await pipeline({ userId: a.userId, accountId: a.accountId });
    await approveDecision(evalDeps(), { userId: done.userId, decisionId: done.decisionId, idempotencyKey: `approve-${done.decisionId.slice(0, 8)}` }); await trade(done, "open"); // taken: a paper position exists
    for (const p of [a, b]) expect(await rejectDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `reject-${p.decisionId.slice(0, 8)}`, reason: "not for me today" })).toMatchObject({ status: "REJECTED" });
    const da = (await getDecision(db, a.userId, a.decisionId))!, from = Date.parse(da.validFrom) + 1000, t = (k: number): string => new Date(from + k * 900_000).toISOString(); // bars that OPEN after the decision (one in progress at its time is never used)
    const bars = [{ t: t(0), open: 100.5, high: 101, low: 99.8, close: 100.2, volume: null }, { t: t(1), open: 100.2, high: 104.5, low: 100, close: 104.2, volume: null }]; // fills at 100, then the first target 104: +2R gross
    const db2 = (await getDecision(db, b.userId, b.decisionId))!, bFrom = Date.parse(db2.validFrom) + 1000, tb = (k: number): string => new Date(bFrom + k * 900_000).toISOString();
    const bBars = [{ t: tb(0), open: 100.5, high: 101, low: 99.8, close: 100.2, volume: null }, { t: tb(1), open: 99, high: 99.5, low: 97.5, close: 98 }].map((x) => ({ volume: null, ...x })); // fills at 100, then the stop 98: -1R
    const candles = { name: "fixture-ohlc", candles: async (q: { symbol: string }) => (q.symbol === a.u ? { intervalSeconds: 900, bars } : q.symbol === b.u ? { intervalSeconds: 900, bars: bBars } : null) };
    const later = new Date(Math.max(Date.parse(da.validUntil), Date.parse(db2.validUntil)) + 86_400_000);
    const before = await actual(a.userId, a.accountId);
    const r = await runCounterfactualCycle({ db, candles, config: ON, now: () => later, users: [a.userId, b.userId] });
    expect(r).toMatchObject({ examined: 2, recorded: 2, pending: 0, byStatus: { TARGET_1: 1, STOPPED: 1 } }); // the executed decision was never examined
    const mine = await listCounterfactuals(db, a.userId, 10);
    expect(mine).toHaveLength(1); expect(mine[0]).toMatchObject({ decisionId: a.decisionId, question: COUNTERFACTUAL_QUESTION, result: { kind: "COUNTERFACTUAL", status: "TARGET_1", rGross: 2, entry: { price: 100 }, exit: { price: 104, reason: "TARGET_1" }, decision: { workflowState: "REJECTED" }, source: "fixture-ohlc" } });
    const theirs = await listCounterfactuals(db, b.userId, 10); expect(theirs.map((x) => x.decisionId)).toEqual([b.decisionId]); expect(theirs[0]!.result).toMatchObject({ status: "STOPPED", rGross: -1 });
    expect(mine.some((x) => x.decisionId === b.decisionId)).toBe(false); // each trader sees only their own
    expect(await actual(a.userId, a.accountId)).toEqual(before); // ACCEPTANCE: no outcome, attribution or equity point came from a counterfactual
    expect(await runCounterfactualCycle({ db, candles, config: ON, now: () => later, users: [a.userId, b.userId] })).toMatchObject({ examined: 0, recorded: 0 }); // recorded once
    const c = await owner(); await expect(c.query("update counterfactual_reviews set result = '{}'::jsonb where decision_id = $1", [a.decisionId])).rejects.toThrow(); await expect(c.query("delete from counterfactual_reviews where decision_id = $1", [a.decisionId])).rejects.toThrow();
  }, 180_000);
  it("bars that end before an outcome conclude nothing yet; missing bars are NO_MARKET_DATA, never guessed", async () => {
    const p = await pipeline(); await rejectDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `reject-${p.decisionId.slice(0, 8)}`, reason: "x" });
    const d = (await getDecision(db, p.userId, p.decisionId))!, from = Date.parse(d.validFrom) + 1000, later = new Date(Date.parse(d.validUntil) + 86_400_000);
    const short = { name: "fixture-ohlc", candles: async () => ({ intervalSeconds: 900, bars: [{ t: new Date(from).toISOString(), open: 100.5, high: 101, low: 99.8, close: 100.2, volume: null }] }) };
    expect(await runCounterfactualCycle({ db, candles: short, config: ON, now: () => later, users: [p.userId] })).toMatchObject({ examined: 1, recorded: 0, pending: 1 });
    expect(await runCounterfactualCycle({ db, candles: { name: "empty", candles: async () => null }, config: ON, now: () => later, users: [p.userId] })).toMatchObject({ recorded: 1, byStatus: { NO_MARKET_DATA: 1 } });
    expect((await listCounterfactuals(db, p.userId, 5))[0]!.result).toMatchObject({ status: "NO_MARKET_DATA", reason: "NO_BARS" });
  }, 180_000);
});
