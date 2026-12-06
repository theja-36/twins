/**
 * OWNER DECISION 5 Dec 2026 (migration 0114) against REAL PostgreSQL, wired as the worker wires it: "Signals the system filters with a success score above 75 must go to traders automatically. The
 * admin does not need to approve each one." Score = the candidate's confidence STRENGTH (confidence-strength-v1); comparison score >= threshold (inclusive).
 *  - the platform default (no rule row: `policy` answers null, as latestAutoReleasePolicy does on an empty table): 75.00 is released and distributed with NO review, recorded once
 *    (rule_source PLATFORM_DEFAULT, no version, strength 75.00) with its audit row (score, threshold, comparison); 74.90 is held back, recorded as HELD_BELOW_THRESHOLD, distributed to nobody;
 *  - "Release anyway": the administrator's APPROVED review of the held candidate distributes it on the next tick;
 *  - the kill switch (runtime safety state) holds every release; FIXTURE data is never released; a candidate released earlier stays released;
 *  - each trader's own policy still applies after the release (it can only withhold);
 *  - the administrator's queue shows the held-back candidate with "held back (score 74.9 < 75)" and the released one under autoReleased, through the strict browser relay schema;
 *  - the new rows are append-only.
 * SYNTHETIC fixtures (tradingPipeline); the 74.90 score is produced by a supplied strategy evidence (average R -0.025, LIVE) that only the PULLBACK setup gets. Nothing touches a provider.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { appendCapitalProfile, appendRiskPolicy, autoReleasesFor, beginScan, candidateVerdicts, createCandidateQueue, distributionPolicies, getCandidate, insertScanCandidates, latestReleaseScreenings, listRecentAutoReleases, listReviewQueue, recordAutoRelease, recordDistribution, recordReleaseScreening, reviewCandidate, setTraderPolicy, storeResearchPackage, withdrawnFrom } from "../../../packages/database/src/index";
import { candidateStrength, DEFAULT_EVALUATION_CONFIG, runEvaluationCycle, type StrategyProvider } from "../../../packages/planning/src/index";
import { assertIntakeEnabled, configureRuntimeState, inMemoryStateSource, type InMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { registerAdminReviewRoutes } from "../../../apps/api/src/adminReviewApi";
import { ReviewQueueRelay } from "../../../frontend/src/bff/schemas.adminReview";
import { closeClients, db, evalDeps, fixtureResearchPackage, newUser, NOW, ownerShared } from "../support/tradingPipeline";

const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []): Promise<T[]> => (await (await ownerShared()).query(s, p)).rows as T[];
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
let state: InMemoryStateSource;
const admin = { id: "" };
beforeAll(async () => {
  state = inMemoryStateSource(); configureRuntimeState({ source: state, ttlMs: 0, failureTtlMs: 0 });
  const c = await ownerShared(), id = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `ar75-${id}@example.invalid`]); await c.query("commit"); admin.id = id;
});
afterEach(() => { state.set({ INTAKE_ENABLED: true, KILL_SWITCH_ACTIVE: false }); state.failWith(null); });
afterAll(async () => { await closeClients(); });

/** 74.90 = the fixture research (75.00) with a scored strategy component of average R -0.025 (weight 8: -0.2 points of the 100 weight, halved): only the PULLBACK setup gets it. */
const strategy: StrategyProvider = { name: "test-strategy", strategyFor: async (x) => (x.setup === "PULLBACK" ? { playbookId: "pb-test", version: 1, resolvedOutcomes: 40, averageR: -0.025, winRate: 0.5, dataSource: "LIVE" } : null) };
async function ready(o: { setup?: string; dataSource?: "LIVE" | "FIXTURE" } = {}): Promise<{ id: string; u: string }> {
  const u = `AS${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`, ds = o.dataSource ?? "LIVE";
  const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: ds, now: NOW, leaseMs: 60_000 })).scanId;
  const id = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: u, exchange: "NSE", side: "BUY", setup: o.setup ?? "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, rankScore: 80,
    evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: NOW.toISOString(), reasons: [] }], dataSource: ds, correlationId: randomUUID(), createdAt: NOW, expiresAt: new Date("2031-01-06T08:00:00Z") } as never])).created[0] as string;
  const queue = createCandidateQueue(db, { underlyings: [u] }); await queue.claimNext(new Date(), []); await queue.complete(id);
  await storeResearchPackage(db, { candidateId: id, agentResults: fixtureResearchPackage(id), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
  return { id, u };
}
async function trader(): Promise<{ userId: string; accountId: string }> {
  const t = await newUser();
  await appendCapitalProfile(db, t.userId, { accountId: t.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  await appendRiskPolicy(db, t.userId, { accountId: t.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  return t;
}
const deps = () => ({ ...evalDeps(), strategy });
const strengthOf = async (id: string) => { const c = await getCandidate(db, id); if (!c) throw new Error(`no candidate ${id}`); return (await candidateStrength(deps(), c, NOW)).conf.score; };
/** the worker's wiring (services/worker/src/index.ts) with the rule row read as "none" (the platform default), scoped to this test's instruments and traders */
const cycle = (underlyings: string[], users: string[]) => runEvaluationCycle({ ...deps(), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, scope: { underlyings, users },
  distribution: { policies: () => distributionPolicies(db), dflt: "all", record: (userId, x) => recordDistribution(db, userId, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }), withdrawn: (userId, candidateId) => withdrawnFrom(db, userId, candidateId),
    approval: { mode: "required", verdicts: (ids) => candidateVerdicts(db, ids),
      autoRelease: { policy: async () => null, record: async (o) => { await recordAutoRelease(db, o); }, screened: (o) => recordReleaseScreening(db, o), safety: () => assertIntakeEnabled("planning.auto_release"), alreadyReleased: async (ids) => new Set((await autoReleasesFor(db, ids)).keys()) } } } });
const distributed = (id: string) => q<{ user_id: string; outcome: string; reason: string }>("select user_id, outcome, reason from distribution_events where candidate_id = $1 order by user_id", [id]);
const releases = (id: string) => q("select rule_source, policy_version, strength::text as strength, min_strength, confidence_model from candidate_auto_releases where candidate_id = $1", [id]);
const screenings = (id: string) => q("select outcome, strength::text as strength, min_strength, rule_source, policy_version, reason from candidate_release_screenings where candidate_id = $1 order by created_at", [id]);
const audits = (id: string) => q<{ actor_type: string; metadata: Record<string, unknown> }>("select actor_type, metadata from audit_events where event_type = 'opportunity.auto_released' and entity_id = $1", [id]);

describe("the platform default: score >= 75 released automatically (owner decision 5 Dec 2026)", () => {
  it("75.00 is released and distributed with NO review, recorded once with its audit row; 74.90 is held back and reaches nobody; Release anyway distributes it", async () => {
    const t = await trader(), at75 = await ready(), at749 = await ready({ setup: "PULLBACK" });
    expect(await strengthOf(at75.id)).toBe(75); expect(await strengthOf(at749.id)).toBe(74.9);

    const r1 = await cycle([at75.u, at749.u], [t.userId]);
    expect(r1).toMatchObject({ autoReleased: 1, heldBack: 1, heldBelowThreshold: 1, awaitingReview: 1, distributed: 1, autoReleaseRule: { source: "PLATFORM_DEFAULT", version: null, enabled: true, minScore: 75 } });
    expect(await q("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [at75.id])).toEqual([{ n: 0 }]); // no administrator step
    expect(await releases(at75.id)).toEqual([{ rule_source: "PLATFORM_DEFAULT", policy_version: null, strength: "75.00", min_strength: 75, confidence_model: "confidence-strength-v1" }]);
    expect(await audits(at75.id)).toEqual([{ actor_type: "system", metadata: expect.objectContaining({ score: 75, threshold: 75, comparison: "score >= threshold", ruleSource: "PLATFORM_DEFAULT", ruleVersion: null, scoreKind: "STRENGTH_UNCALIBRATED" }) }]);
    expect(await distributed(at75.id)).toEqual([{ user_id: t.userId, outcome: "DISTRIBUTED", reason: "default_all" }]);
    expect((await q("select count(*)::int n from risk_assessments where candidate_id = $1 and user_id = $2", [at75.id, t.userId]))[0]).toEqual({ n: 1 }); // sized and risk-checked for the trader as before

    expect(await releases(at749.id)).toEqual([]); expect(await distributed(at749.id)).toEqual([]);
    expect(await screenings(at749.id)).toEqual([{ outcome: "HELD_BELOW_THRESHOLD", strength: "74.90", min_strength: 75, rule_source: "PLATFORM_DEFAULT", policy_version: null, reason: "held back (score 74.9 < 75)" }]);

    const r2 = await cycle([at75.u, at749.u], [t.userId]); // the next tick: nothing is released twice, the hold is not recorded twice
    expect(r2).toMatchObject({ autoReleased: 0, heldBack: 1 }); expect(await releases(at75.id)).toHaveLength(1); expect(await audits(at75.id)).toHaveLength(1); expect(await screenings(at749.id)).toHaveLength(1);

    expect(await reviewCandidate(db, admin.id, { candidateId: at749.id, decision: "APPROVED", reason: "release anyway" })).toMatchObject({ status: "APPLIED" }); // "Release anyway"
    expect(await cycle([at749.u], [t.userId])).toMatchObject({ autoReleased: 0, distributed: 1, awaitingReview: 0 });
    expect(await distributed(at749.id)).toEqual([{ user_id: t.userId, outcome: "DISTRIBUTED", reason: "default_all" }]); expect(await releases(at749.id)).toEqual([]);
  }, 180_000);

  it("the kill switch holds every release (HELD_SAFETY); FIXTURE data is never released; once the switch is off the candidate is released", async () => {
    const t = await trader(), c = await ready(), fx = await ready({ dataSource: "FIXTURE" });
    state.set({ KILL_SWITCH_ACTIVE: true });
    expect(await cycle([c.u, fx.u], [t.userId])).toMatchObject({ autoReleased: 0, heldBack: 2, distributed: 0 });
    expect((await screenings(c.id)).map((x) => x["outcome"])).toEqual(["HELD_SAFETY"]); expect(await releases(c.id)).toEqual([]); expect(await distributed(c.id)).toEqual([]);
    state.set({ KILL_SWITCH_ACTIVE: false });
    expect(await cycle([c.u, fx.u], [t.userId])).toMatchObject({ autoReleased: 1, heldBack: 1, distributed: 1 });
    expect((await screenings(fx.id)).map((x) => x["outcome"])).toEqual(["HELD_SAFETY", "HELD_FIXTURE_DATA"]); // the safety state is checked first; with it clear, FIXTURE data is still held
    expect(await releases(fx.id)).toEqual([]); expect(await distributed(fx.id)).toEqual([]);
  }, 180_000);

  it("each trader's own policy still applies after the release: a trader whose policy excludes the underlying is withheld and never sized", async () => {
    const owner = randomUUID(), c0 = await ownerShared(); await c0.query("begin"); await c0.query("select set_config('twins.privilege_door', 'open', true)");
    await c0.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [owner, `ar75o-${owner}@example.invalid`]); await c0.query("commit");
    const open = await trader(), narrow = await trader(), c = await ready();
    const c1 = await ownerShared(); await c1.query("begin"); await c1.query("select set_config('twins.privilege_door', 'open', true)"); await c1.query("update users set owner_admin_id = $1 where id = any($2::uuid[])", [owner, [narrow.userId]]); await c1.query("commit");
    expect(await setTraderPolicy(db, owner, narrow.userId, { signalsEnabled: true, sources: null, underlyings: ["NOTTHIS"], maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "only one underlying" })).toBe(1);
    expect(await cycle([c.u], [open.userId, narrow.userId])).toMatchObject({ autoReleased: 1, distributed: 1, withheld: 1 });
    expect(await distributed(c.id)).toEqual([{ user_id: open.userId, outcome: "DISTRIBUTED", reason: "default_all" }, { user_id: narrow.userId, outcome: "WITHHELD", reason: "underlying_not_allowed" }].sort((a, b) => a.user_id.localeCompare(b.user_id)));
    expect((await q("select count(*)::int n from risk_assessments where candidate_id = $1 and user_id = $2", [c.id, narrow.userId]))[0]).toEqual({ n: 0 });
  }, 180_000);

  it("the administrator's queue: the held-back candidate with its label, the released one under autoReleased, through the strict browser relay; the rows are append-only", async () => {
    const t = await trader(), up = await ready(), low = await ready({ setup: "PULLBACK" });
    await cycle([up.u, low.u], [t.userId]);
    const app = Fastify();
    registerAdminReviewRoutes(app, { auth, mode: "required", now: () => NOW, refuse: async () => undefined,
      store: { queue: (v, o) => listReviewQueue(db, v, o), review: (x, o) => reviewCandidate(db, x, o),
        release: async (ids) => ({ rule: null, released: await autoReleasesFor(db, ids), screenings: await latestReleaseScreenings(db, ids), recent: await Promise.all((await listRecentAutoReleases(db, 20)).map(async (x) => ({ ...x, candidate: await getCandidate(db, x.candidateId) }))) }) } });
    const token = newSessionToken(), at = new Date(); await store.createSession({ userId: admin.id as never, tokenHash: hashSessionToken(token), createdAt: at, expiresAt: new Date(at.getTime() + 3600_000) });
    const res = await app.inject({ method: "GET", url: "/admin/opportunities/review-queue?limit=200", headers: { authorization: `Bearer ${token}` } }); expect(res.statusCode, res.body).toBe(200);
    const body = ReviewQueueRelay.parse(res.json());
    expect(body.autoRelease).toEqual({ source: "PLATFORM_DEFAULT", version: null, enabled: true, threshold: 75, comparison: "score >= threshold", scoreModel: "confidence-strength-v1" });
    expect(body.pending.map((p) => p.candidateId)).not.toContain(up.id); // released: not waiting for anyone
    expect(body.pending.find((p) => p.candidateId === low.id)?.release).toMatchObject({ status: "HELD_BACK", outcome: "HELD_BELOW_THRESHOLD", threshold: 75, label: "held back (score 74.9 < 75)", successScore: { value: 74.9, kind: "STRENGTH_UNCALIBRATED", winProbability: null } });
    expect(body.autoReleased?.find((x) => x.candidateId === up.id)).toMatchObject({ threshold: 75, ruleSource: "PLATFORM_DEFAULT", ruleVersion: null, successScore: { value: 75, kind: "STRENGTH_UNCALIBRATED" } });
    expect(body.note).toMatch(/75 or more is released to traders automatically/);
    await expect(q("update candidate_release_screenings set strength = 99 where candidate_id = $1", [low.id])).rejects.toThrow();
    await expect(q("delete from candidate_release_screenings where candidate_id = $1", [low.id])).rejects.toThrow();
    await expect(q("update candidate_auto_releases set strength = 1 where candidate_id = $1", [up.id])).rejects.toThrow();
    await app.close();
  }, 180_000);
});
