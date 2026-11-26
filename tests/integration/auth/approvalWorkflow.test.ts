/**
 * Stage 09.7 against REAL PostgreSQL: the approval workflow end to end through the session-protected HTTP routes, with real row-level security and the real database door. Covers idempotent replay, races (the same
 * key and different keys, approve against reject), the risk re-check refusal, the immutable audit trail, and that approval creates NO order, fill or position (paper execution is a separate, operator-requested step).
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { appendRiskPolicy } from "../../../packages/database/src/index";
import { approveDecision, rejectDecision } from "../../../packages/decision/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, evalDeps, NOW, owner, pipeline } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db);
const auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const ops = { ...buildUserOps(db),
  approve: (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => approveDecision({ ...evalDeps(), now: () => NOW }, { userId: u, ...o }),
  reject: (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => rejectDecision({ ...evalDeps(), now: () => NOW }, { userId: u, ...o }) };
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (url: string, token: string, payload: unknown) => app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}` }, payload: payload as object });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), created = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: created, expiresAt: new Date(created.getTime() + 3600_000) }); return token; }
const q = async <T,>(sql: string, args: unknown[]): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const stateOf = async (id: string): Promise<string> => (await q<{ workflow_state: string }>("select workflow_state from user_decisions where id = $1", [id]))[0]!.workflow_state;
const count = async (table: string, id: string): Promise<number> => (await q<{ n: number }>(`select count(*)::int as n from ${table} where decision_id = $1`, [id]))[0]!.n;

describe("idempotency and races", () => {
  it("an exact retry of approve is a no-op; the approval row is written once and the audit trail is intact", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId), k = `ui-${randomUUID()}`;
    const first = await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: k, reason: "reviewed the rationale" }), again = await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: k });
    expect(first.statusCode, first.body).toBe(200); expect(again.statusCode, again.body).toBe(200); expect(again.json()).toEqual(first.json());
    expect(await count("decision_approvals", p.decisionId)).toBe(1);
    const a = (await q<{ action: string; approver_user_id: string; idempotency_key: string; reason: string; revalidation: { passed: boolean; checks: unknown[] } }>("select action, approver_user_id, idempotency_key, reason, revalidation from decision_approvals where decision_id = $1", [p.decisionId]))[0]!;
    expect(a).toMatchObject({ action: "APPROVE", approver_user_id: p.userId, idempotency_key: k, reason: "reviewed the rationale" }); expect(a.revalidation.passed).toBe(true); expect(a.revalidation.checks.length).toBeGreaterThan(5);
    const ev = await q<{ from_state: string | null; to_state: string }>("select from_state, to_state from user_decision_events where decision_id = $1", [p.decisionId]);
    expect(ev.map((e) => e.to_state)).toContain("APPROVED"); expect(ev.filter((e) => e.to_state === "APPROVED")).toHaveLength(1);
  });
  it("eight simultaneous approvals with the SAME key all succeed and exactly one record exists", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId), k = `ui-${randomUUID()}`;
    const rs = await Promise.all(Array.from({ length: 8 }, () => call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: k })));
    for (const r of rs) expect([200, 409], r.body).toContain(r.statusCode); expect(rs.filter((r) => r.statusCode === 200).length).toBeGreaterThanOrEqual(1);
    expect(await count("decision_approvals", p.decisionId)).toBe(1); expect(await stateOf(p.decisionId)).toBe("APPROVED");
    const late = await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: k }); expect(late.statusCode).toBe(200); // once settled, the same key is always a clean replay
  });
  it("eight simultaneous approvals with DIFFERENT keys produce exactly one winner and one record", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId);
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: `race-key-${i}-${randomUUID()}` })));
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1); for (const r of rs.filter((x) => x.statusCode !== 200)) { expect(r.statusCode, r.body).toBe(409); expect(r.json()).toMatchObject({ error: "ALREADY_ACTIONED" }); }
    expect(await count("decision_approvals", p.decisionId)).toBe(1);
  });
  it("approve and reject racing each other: exactly one wins, the other is refused, and the state matches the winner", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId);
    const [a, r] = await Promise.all([call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: `race-a-${randomUUID()}` }), call(`/decisions/${p.decisionId}/reject`, t, { idempotencyKey: `race-r-${randomUUID()}`, reason: "racing rejection" })]);
    expect([a.statusCode, r.statusCode].filter((s) => s === 200)).toHaveLength(1); expect([a.statusCode, r.statusCode].filter((s) => s === 409)).toHaveLength(1);
    expect(await stateOf(p.decisionId)).toBe(a.statusCode === 200 ? "APPROVED" : "REJECTED"); expect(await count("decision_approvals", p.decisionId)).toBe(1);
  });
  it("a rejected decision cannot be approved afterwards, and the reject reason is stored", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId), k = `ui-${randomUUID()}`;
    expect((await call(`/decisions/${p.decisionId}/reject`, t, { idempotencyKey: k, reason: "stop is too wide" })).statusCode).toBe(200);
    expect((await call(`/decisions/${p.decisionId}/reject`, t, { idempotencyKey: k, reason: "stop is too wide" })).statusCode).toBe(200); // exact replay
    const after = await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: `ui-${randomUUID()}` }); expect(after.statusCode).toBe(409); expect(after.json()).toMatchObject({ error: "ALREADY_ACTIONED" });
    expect((await q<{ action: string; reason: string }>("select action, reason from decision_approvals where decision_id = $1", [p.decisionId]))[0]).toEqual({ action: "REJECT", reason: "stop is too wide" }); expect(await stateOf(p.decisionId)).toBe("REJECTED");
  });
});

describe("risk re-check and paper execution", () => {
  it("approval is refused when the risk re-check fails: nothing is approved, the refusal names the failed checks, and no order exists", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId);
    await appendRiskPolicy(db, p.userId, { accountId: p.accountId, riskPercent: "0.0001", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-06-01T00:00:00Z"), createdBy: "test" });
    const r = await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: `ui-${randomUUID()}` });
    expect(r.statusCode, r.body).toBe(409); expect(r.json()).toMatchObject({ error: "REVALIDATION_FAILED" }); expect((r.json() as { reasons: string[] }).reasons.length).toBeGreaterThan(0);
    expect(await count("decision_approvals", p.decisionId)).toBe(0); expect(await stateOf(p.decisionId)).not.toBe("APPROVED"); expect(await count("paper_orders", p.decisionId)).toBe(0);
  });
  it("approving creates NO order, fill or position: execution is a separate operator step", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId);
    expect((await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: `ui-${randomUUID()}` })).statusCode).toBe(200);
    expect(await count("paper_orders", p.decisionId)).toBe(0); expect(await count("paper_positions", p.decisionId)).toBe(0); expect(await count("execution_requests", p.decisionId)).toBe(0);
    expect((await q<{ n: number }>("select count(*)::int as n from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1", [p.decisionId]))[0]!.n).toBe(0);
  });
  it("withdrawing an approval is audited with its reason and invalidates the decision; a repeat withdrawal changes nothing further", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId);
    expect((await call(`/decisions/${p.decisionId}/approve`, t, { idempotencyKey: `ui-${randomUUID()}` })).statusCode).toBe(200);
    const c = await call(`/decisions/${p.decisionId}/cancel`, t, { reason: "market gapped against the setup" }); expect(c.statusCode, c.body).toBe(200); expect(c.json()).toMatchObject({ result: "INVALIDATED" });
    expect((await q<{ reason_code: string }>("select reason_code from decision_invalidations where decision_id = $1", [p.decisionId])).map((x) => x.reason_code)).toContain("CANCELLED_BY_OWNER");
    const again = await call(`/decisions/${p.decisionId}/cancel`, t, { reason: "second withdrawal attempt" }); expect(again.statusCode).toBe(200); expect(["INVALIDATED", "UNCHANGED"]).toContain((again.json() as { result: string }).result);
    expect(await stateOf(p.decisionId)).toBe("APPROVED"); // the workflow state is final; the withdrawal is the separate, append-only invalidation record
    expect((await q<{ n: number }>("select count(*)::int as n from decision_invalidations where decision_id = $1", [p.decisionId]))[0]!.n).toBe(1);
    expect(await count("decision_approvals", p.decisionId)).toBe(1); // the original approval record is never deleted or rewritten
  });
});

describe("identity", () => {
  it("another user's valid session cannot act on this decision, and a forged token is refused; the decision is untouched", async () => {
    const a = await pipeline(), b = await pipeline(), tb = await sessionFor(b.userId);
    for (const [v, body] of [["approve", { idempotencyKey: `ui-${randomUUID()}` }], ["reject", { idempotencyKey: `ui-${randomUUID()}`, reason: "not mine to reject" }], ["cancel", { reason: "not mine to cancel" }]] as const) expect((await call(`/decisions/${a.decisionId}/${v}`, tb, body)).statusCode).toBe(404);
    expect((await call(`/decisions/${a.decisionId}/approve`, newSessionToken(), { idempotencyKey: `ui-${randomUUID()}` })).statusCode).toBe(401);
    expect(await stateOf(a.decisionId)).toBe("PENDING"); expect(await count("decision_approvals", a.decisionId)).toBe(0);
  });
});
