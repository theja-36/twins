/**
 * Phase 8 step 10 (GR-05, migration 0091) against REAL PostgreSQL: the ADMINISTRATOR'S APPROVAL before distribution.
 *  - the door: only an ACTIVE ADMIN bound as themself may review; one review per candidate, final; a rejection needs a reason; a candidate that is no longer waiting is refused; every attempt is
 *    audited; the review rows cannot be changed or deleted;
 *  - row-level security: an administrator reads every review, a trader only the review of a candidate DISTRIBUTED to them;
 *  - the evaluation cycle, wired as the worker wires it: with the gate "required" an unreviewed candidate reaches nobody and nothing is recorded; once approved it reaches every trader whose policy
 *    allows it; a rejected one is withheld from every trader with reason admin_rejected;
 *  - the routes: administrators only (and only the feed owner when one is configured), approvals refused while the safety state refuses, rejections always accepted.
 * SYNTHETIC fixtures (tradingPipeline: FIXTURE prices, test instrument specs); nothing here touches a provider.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { applyRevalidation, beginScan, candidateVerdicts, createCandidateQueue, distributionPolicies, getCandidateReview, insertScanCandidates, listReviewQueue, recordDistribution, reviewCandidate, withUser, withdrawnFrom } from "../../../packages/database/src/index";
import { DEFAULT_EVALUATION_CONFIG, runEvaluationCycle, type AdminApprovalMode } from "../../../packages/planning/src/index";
import { registerAdminReviewRoutes } from "../../../apps/api/src/adminReviewApi";
import { closeClients, db, evalDeps, ownerShared, pipeline, session, type Pipe } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []): Promise<T[]> => (await (await ownerShared()).query(s, p)).rows as T[];
async function newAdmin(active = true): Promise<string> {
  const c = await ownerShared(), id = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', $3)", [id, `gr05-${id}@example.invalid`, active]); await c.query("commit");
  return id;
}
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), at = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: at, expiresAt: new Date(at.getTime() + 3600_000) }); return token; }
/** A READY candidate that expires BEFORE every pipeline candidate in the shared database (those all expire 2031-01-06T08:00Z), so the queue (soonest to expire first) lists it first. */
async function urgentReady(): Promise<{ id: string; u: string }> {
  const u = `UR${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`, at = new Date("2030-12-30T23:00:00Z");
  const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: at, leaseMs: 60_000 })).scanId;
  const id = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: u, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, rankScore: 60,
    evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: at.toISOString(), reasons: [] }], dataSource: "LIVE", correlationId: randomUUID(), createdAt: at, expiresAt: new Date("2030-12-31T00:00:00Z") } as never])).created[0] as string;
  const queue = createCandidateQueue(db, { underlyings: [u] }); await queue.claimNext(new Date(), []); await queue.complete(id);
  return { id, u };
}
const distributionRows = (candId: string) => q<{ user_id: string; outcome: string; reason: string }>("select user_id, outcome, reason from distribution_events where candidate_id = $1 order by user_id", [candId]);
/** The evaluation cycle exactly as the worker wires its distribution step (services/worker/src/index.ts), scoped to this test's instruments and traders. */
const cycle = (mode: AdminApprovalMode, underlyings: string[], users: string[]) => runEvaluationCycle({ ...evalDeps(), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, scope: { underlyings, users },
  distribution: { policies: () => distributionPolicies(db), dflt: "all", record: (userId, x) => recordDistribution(db, userId, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }), withdrawn: (userId, candidateId) => withdrawnFrom(db, userId, candidateId), approval: { mode, verdicts: (ids) => candidateVerdicts(db, ids) } } });

describe("the review door (0091)", () => {
  it("admits only an ACTIVE ADMIN bound as themself; validates; records one final review with its audit; refuses and audits a second one; the row cannot change", async () => {
    const p: Pipe = await pipeline(), ad = await newAdmin(), other = await newAdmin(), inactive = await newAdmin(false);
    expect(await reviewCandidate(db, p.userId, { candidateId: p.candId, decision: "APPROVED", reason: null })).toEqual({ status: "NOT_FOUND", code: null, reviewId: null }); // a trader
    expect(await reviewCandidate(db, inactive, { candidateId: p.candId, decision: "APPROVED", reason: null })).toMatchObject({ status: "NOT_FOUND" }); // an inactive administrator
    const spoof = await withUser(db, other, async (tx) => (tx as unknown as typeof db).execute(sql`select r_status from twins_review_candidate(${ad}::uuid, ${p.candId}::uuid, 'APPROVED', null)`)); // bound as one admin, acting as another
    expect((spoof as unknown as { rows: Array<{ r_status: string }> }).rows[0]?.r_status).toBe("NOT_FOUND");
    expect(await reviewCandidate(db, ad, { candidateId: p.candId, decision: "REJECTED", reason: "no" })).toMatchObject({ status: "INVALID" }); // a rejection needs a reason of 5+ characters
    expect(await reviewCandidate(db, ad, { candidateId: p.candId, decision: "MAYBE" as never, reason: null })).toMatchObject({ status: "INVALID" });
    expect(await reviewCandidate(db, ad, { candidateId: randomUUID(), decision: "APPROVED", reason: null })).toMatchObject({ status: "NOT_FOUND" });
    expect(await q("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [p.candId])).toEqual([{ n: 0 }]); // nothing above wrote a review

    const ok = await reviewCandidate(db, ad, { candidateId: p.candId, decision: "APPROVED", reason: "levels checked against the chart" });
    expect(ok).toMatchObject({ status: "APPLIED", code: null }); expect(ok.reviewId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await q("select decision, reason, actor_id, candidate_state, candidate_source from candidate_admin_reviews where candidate_id = $1", [p.candId])).toEqual([{ decision: "APPROVED", reason: "levels checked against the chart", actor_id: ad, candidate_state: "READY_FOR_DECISION", candidate_source: "INDEPENDENT" }]);
    expect(await q("select actor_id, metadata->>'reviewId' rid from audit_events where event_type = 'candidate.admin_approved' and entity_id = $1", [p.candId])).toEqual([{ actor_id: ad, rid: ok.reviewId }]);

    expect(await reviewCandidate(db, other, { candidateId: p.candId, decision: "REJECTED", reason: "second opinion disagrees" })).toEqual({ status: "REFUSED", code: "ALREADY_REVIEWED", reviewId: null }); // final
    expect(await q("select metadata->>'code' code from audit_events where event_type = 'candidate.admin_review_refused' and entity_id = $1 and actor_id = $2", [p.candId, other])).toEqual([{ code: "ALREADY_REVIEWED" }]);
    await expect(q("update candidate_admin_reviews set decision = 'REJECTED' where candidate_id = $1", [p.candId])).rejects.toThrow();
    await expect(q("delete from candidate_admin_reviews where candidate_id = $1", [p.candId])).rejects.toThrow();
    expect((await candidateVerdicts(db, [p.candId, randomUUID()])).get(p.candId)).toEqual({ decision: "APPROVED", reviewId: ok.reviewId });
  });
  it("refuses a candidate that is no longer waiting for a decision", async () => {
    const p = await pipeline(), ad = await newAdmin();
    expect(await applyRevalidation(db, p.candId, { outcome: "INVALIDATED", reason: "test: the setup failed" }, new Date())).toBe(true);
    expect(await reviewCandidate(db, ad, { candidateId: p.candId, decision: "APPROVED", reason: null })).toEqual({ status: "REFUSED", code: "CANDIDATE_NOT_ACTIVE", reviewId: null });
    expect(await q("select metadata->>'state' state from audit_events where event_type = 'candidate.admin_review_refused' and entity_id = $1", [p.candId])).toEqual([{ state: "INVALIDATED" }]);
  });
});

describe("row-level security on the reviews", () => {
  it("an administrator reads every review; a trader reads a review only once the candidate was DISTRIBUTED to them", async () => {
    const a = await pipeline(), b = await pipeline(), ad = await newAdmin();
    expect((await reviewCandidate(db, ad, { candidateId: a.candId, decision: "APPROVED", reason: null })).status).toBe("APPLIED");
    const read = async (userId: string): Promise<number> => { const c = await session(userId); return Number((await c.query("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [a.candId])).rows[0].n); };
    expect(await read(ad)).toBe(1);
    expect(await read(a.userId)).toBe(0); // not yet distributed to them
    await q("insert into distribution_events (candidate_id, user_id, outcome, reason, policy_version) values ($1, $2, 'DISTRIBUTED', 'policy_allows', null)", [a.candId, a.userId]);
    expect(await read(a.userId)).toBe(1);
    expect(await read(b.userId)).toBe(0); // another trader
    expect(await getCandidateReview(db, ad, a.candId)).toMatchObject({ decision: "APPROVED", actorId: ad, candidateSource: "INDEPENDENT" });
  });
});

describe("the evaluation cycle, wired as the worker wires it", () => {
  it("required: an unreviewed candidate reaches nobody and nothing is recorded; approved, it reaches every trader its policy allows; rejected, it is withheld from all with admin_rejected", async () => {
    const a = await pipeline(), b = await pipeline(), r = await pipeline(), ad = await newAdmin(), users = [a.userId, b.userId];
    const first = await cycle("required", [a.u], users);
    expect(first).toMatchObject({ candidates: 1, awaitingReview: 1, distributed: 0 });
    expect(await distributionRows(a.candId)).toEqual([]);
    expect((await reviewCandidate(db, ad, { candidateId: a.candId, decision: "APPROVED", reason: "checked" })).status).toBe("APPLIED");
    const second = await cycle("required", [a.u], users);
    expect(second).toMatchObject({ candidates: 1, awaitingReview: 0, distributed: 2 });
    expect(await distributionRows(a.candId)).toEqual([a.userId, b.userId].sort().map((u) => ({ user_id: u, outcome: "DISTRIBUTED", reason: "default_all" })));

    expect((await reviewCandidate(db, ad, { candidateId: r.candId, decision: "REJECTED", reason: "the stop sits inside the noise" })).status).toBe("APPLIED");
    expect(await cycle("required", [r.u], users)).toMatchObject({ adminRejected: 1, distributed: 0, withheld: 2, evaluated: 0 });
    expect(await distributionRows(r.candId)).toEqual([a.userId, b.userId].sort().map((u) => ({ user_id: u, outcome: "WITHHELD", reason: "admin_rejected" })));
    expect(await listReviewQueue(db, ad, { limit: 50, now: new Date() }).then((x) => x.pending.map((c) => c.id))).not.toContain(r.candId);
  });
  it("off: distribution by policy alone, as before step 10", async () => {
    const a = await pipeline();
    expect(await cycle("off", [a.u], [a.userId])).toMatchObject({ awaitingReview: 0, distributed: 1 });
    expect(await distributionRows(a.candId)).toEqual([{ user_id: a.userId, outcome: "DISTRIBUTED", reason: "default_all" }]);
  });
});

describe("the routes", () => {
  it("administrators only (the feed owner when configured); the queue lists the waiting candidate; approvals stop while the safety state refuses, rejections do not", async () => {
    const owner = await newAdmin(), other = await newAdmin(), u = await urgentReady(), a = { candId: u.id, u: u.u, userId: (await pipeline()).userId }, b = await pipeline();
    let safe = true;
    const app = Fastify();
    registerAdminReviewRoutes(app, { auth, mode: "required", marketFeed: { mode: "OWNER_ONLY", ownerUserId: owner } as never, now: () => new Date(),
      refuse: async () => { if (!safe) throw Object.assign(new Error("refused"), { code: "safety_refused" }); },
      store: { queue: (v, o) => listReviewQueue(db, v, o), review: (x, o) => reviewCandidate(db, x, o) } });
    const t = await sessionFor(owner), o = await sessionFor(other), tt = await sessionFor(a.userId);
    const get = (token: string, url = "/admin/opportunities/review-queue") => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
    const post = (token: string, id: string, payload: unknown) => app.inject({ method: "POST", url: `/admin/opportunities/${id}/review`, headers: { authorization: `Bearer ${token}` }, payload: payload as object });

    expect((await get(tt)).statusCode).toBe(403); expect((await post(tt, a.candId, { decision: "APPROVED" })).statusCode).toBe(403); // a trader
    expect((await get(o)).statusCode).toBe(403); expect((await post(o, a.candId, { decision: "APPROVED" })).statusCode).toBe(403); // an administrator who is not the feed owner (D3)
    const queue = await get(t); expect(queue.statusCode).toBe(200);
    const body = queue.json() as { mode: string; pending: Array<{ candidateId: string; source: string; underlying: string }> };
    expect(body.mode).toBe("required"); expect(body.pending.find((c) => c.candidateId === a.candId)).toMatchObject({ source: "INDEPENDENT", underlying: a.u });
    expect((await get(t, "/admin/opportunities/review-queue?limit=0")).statusCode).toBe(422); expect((await get(t, "/admin/opportunities/review-queue?user=x")).statusCode).toBe(422);

    expect((await post(t, a.candId, { decision: "REJECTED" })).statusCode).toBe(422); // no reason
    expect((await post(t, a.candId, { decision: "APPROVED", userId: owner })).statusCode).toBe(422); // an unknown field
    expect((await post(t, "not-a-uuid", { decision: "APPROVED" })).statusCode).toBe(422);
    expect((await post(t, randomUUID(), { decision: "APPROVED" })).statusCode).toBe(404);
    safe = false;
    const held = await post(t, a.candId, { decision: "APPROVED" }); expect(held.statusCode).toBe(409); expect((held.json() as { reasons: string[] }).reasons).toEqual(["safety_refused"]);
    expect(await q("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [a.candId])).toEqual([{ n: 0 }]);
    const rej = await post(t, b.candId, { decision: "REJECTED", reason: "duplicate of an open idea" }); expect(rej.statusCode).toBe(200); // a rejection only withholds: accepted
    expect(rej.json()).toMatchObject({ state: "APPLIED", decision: "REJECTED", candidateId: b.candId });
    safe = true;
    expect((await post(t, a.candId, { decision: "APPROVED" })).json()).toMatchObject({ state: "APPLIED", decision: "APPROVED" });
    const again = await post(t, a.candId, { decision: "REJECTED", reason: "changed my mind about it" });
    expect(again.statusCode).toBe(409); expect((again.json() as { reasons: string[] }).reasons).toEqual(["ALREADY_REVIEWED"]);
    const after = (await get(t)).json() as { pending: Array<{ candidateId: string }>; reviewed: Array<{ candidateId: string; decision: string; reviewedBy: string }> };
    expect(after.pending.map((c) => c.candidateId)).not.toContain(a.candId);
    expect(after.reviewed.filter((r) => r.candidateId === a.candId || r.candidateId === b.candId).map((r) => [r.candidateId, r.decision, r.reviewedBy]).sort()).toEqual([[a.candId, "APPROVED", owner], [b.candId, "REJECTED", owner]].sort());
  });
});
