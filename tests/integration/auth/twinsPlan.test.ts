/**
 * PHASE 9 STEP 39 (PL-02) on REAL PostgreSQL, through the session-protected route: GET /decisions/:id carries the case's TWINS_PLAN (twins-plan-v1), separate from the source's plan.
 *  - the source's levels are copied exactly as the candidate recorded them, and the candidate row is unchanged afterwards;
 *  - each target is typed from the ladder in WHOLE lots of the permitted size: 104 a partial exit (and a review checkpoint under a management policy), 108 no action, 112 the final exit objective;
 *  - the continuation is the version a new execution would bind (or ABSENT), then the one the open position IS bound to; the fallback is the emergency policy, or ABSENT;
 *  - another trader's decision stays NOT_FOUND. Synthetic fixtures only (entry 100, stop 98, targets 104 / 108 / 112, invalidation 98 BELOW).
 */
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { getCandidate, latestEmergencyPolicy, latestManagementPolicy } from "../../../packages/database/src/index";
import { closeClients, db, getDecision, getPositionForDecision, NOW, pipeline, px, trade } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops: buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current }), now: () => NOW });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }

describe("GET /decisions/:id: the case's TWINS_PLAN (PL-02)", () => {
  it("separate from the source's plan, typed levels in whole lots, the policies it references; another trader's decision is NOT_FOUND", async () => {
    const p = await pipeline(), q = await pipeline(), t = await sessionFor(p.userId), d = (await getDecision(db, p.userId, p.decisionId))!, before = await getCandidate(db, d.candidateId);
    const get = async () => { const r = await app.inject({ method: "GET", url: `/decisions/${p.decisionId}`, headers: { authorization: `Bearer ${t}` } }); expect(r.statusCode, r.body).toBe(200); return r.json().twinsPlan; };
    const plan = await get(), lots = d.permittedSize!.lots, rung1 = Math.floor(lots * 0.5); // position-rules-v1: half the lots at the first target (whole lots), the rest at the last
    expect(lots).toBeGreaterThanOrEqual(2);
    expect(plan).toMatchObject({ version: "twins-plan-v1", caseRef: { candidateId: d.candidateId, decisionId: p.decisionId, origin: "INDEPENDENT" },
      sourcePlan: { entry: { kind: "at", low: 100, high: 100 }, stop: 98, targets: [104, 108, 112] },
      entry: { trigger: "at", permittedRange: { low: 100, high: 100 }, validFrom: new Date(d.validFrom).toISOString(), validUntil: new Date(d.validUntil).toISOString() },
      initialStop: { level: 98, validation: "VALID" }, partialExits: { lotFeasible: true, lots, rungs: [{ target: 104, lots: rung1 }] },
      stopAdjustment: { onlyTighter: true, validator: "stop-loss-v1", breakevenAfterTarget: 0, trailAfterR: "1" },
      invalidation: { level: 98, breachWhen: "BELOW" }, timeExit: { sessionCloseIst: "15:15 IST", maxHoldMinutes: null, expiry: null } });
    const mp = await latestManagementPolicy(db), ep = await latestEmergencyPolicy(db);
    expect(plan.levels.map((l: { price: number; types: string[]; exitLots: number }) => [l.price, l.types, l.exitLots])).toEqual([[104, mp ? ["PARTIAL_EXIT", "REVIEW_CHECKPOINT"] : ["PARTIAL_EXIT"], rung1], [108, [], 0], [112, ["HARD_EXIT_OBJECTIVE"], lots - rung1]]);
    expect(plan.continuation).toMatchObject(mp ? { status: "WOULD_BIND", policyVersion: mp.version } : { status: "ABSENT", policyVersion: null });
    expect(plan.fallback).toEqual(ep ? { emergencyPolicyVersion: ep.version, actions: ep.actions } : null);
    await trade(p, "open"); const bound = ((await getPositionForDecision(db, p.userId, p.decisionId))?.rules as { managementPolicyVersion?: number | null }).managementPolicyVersion ?? null;
    expect((await get()).continuation).toMatchObject(bound === null ? { status: "ABSENT", policyVersion: null } : { status: "BOUND", policyVersion: bound }); // the open position's own version
    expect(await getCandidate(db, d.candidateId)).toEqual(before); // the source's levels are never changed
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/twinsPlan.sample.json", JSON.stringify({ _note: "Captured from the REAL route GET /decisions/:id (twinsPlan) by tests/integration/auth/twinsPlan.test.ts (R5_CAPTURE=1). SYNTHETIC candidate and decision on a throwaway database.", before: plan, open: await get() }, null, 1) + "\n");
    expect((await app.inject({ method: "GET", url: `/decisions/${q.decisionId}`, headers: { authorization: `Bearer ${t}` } })).statusCode).toBe(404);
  }, 180_000);
});
