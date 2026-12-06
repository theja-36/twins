/**
 * PHASE 10 STEP 42 against REAL PostgreSQL: the administrator's AUTO-RELEASE rule at the review gate (migration 0100), wired as the worker wires it.
 *  - with no enabled rule, an unreviewed candidate reaches nobody (the manual review is required, exactly as before);
 *  - with an enabled rule, a candidate whose STRENGTH (the same candidateStrength every evaluation records) is at or above the minimum and whose research is SUPPORTIVE or NEUTRAL and not halted is
 *    released ONCE (a candidate_auto_releases row with the strength, the minimum and the rule version) and distributed; below the minimum, or with ADVERSE research, it waits for the administrator;
 *  - a person's review always wins: a REJECTED candidate is never released;
 *  - the rule record: consecutive versions, a stale write refused, append-only.
 * Re-runnable on a used test database: rule versions are read relative to the newest one, and the teardown leaves the rule DISABLED for the files after this one.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AutoRuleError, approveAutoReleasePolicy, beginScan, candidateVerdicts, createCandidateQueue, distributionPolicies, getCandidate, insertScanCandidates, latestAutoReleasePolicy, recordAutoRelease, recordDistribution, reviewCandidate, storeResearchPackage, withdrawnFrom } from "../../../packages/database/src/index";
import { candidateStrength, DEFAULT_EVALUATION_CONFIG, runEvaluationCycle } from "../../../packages/planning/src/index";
import { closeClients, db, evalDeps, fixtureResearchPackage, newUser, NOW, ownerShared } from "../support/tradingPipeline";

const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []): Promise<T[]> => (await (await ownerShared()).query(s, p)).rows as T[];
const admin = { id: "" };
beforeAll(async () => {
  const c = await ownerShared(), id = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `ar-${id}@example.invalid`]);
  await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'phase-c-se08-test')", [id]); // Phase C SE-08 (0106): only the platform owner may append an auto-release rule version
  await c.query("commit"); admin.id = id;
});
afterAll(async () => {
  const cur = await latestAutoReleasePolicy(db); if (cur && cur.enabled) await approveAutoReleasePolicy(db, { approvedBy: admin.id, enabled: false, minStrength: cur.minStrength, note: "test teardown: auto-release off", expectedLatest: cur.version });
  await closeClients();
});
const rule = async (enabled: boolean, minStrength: number) => { const cur = (await latestAutoReleasePolicy(db))?.version ?? 0; return approveAutoReleasePolicy(db, { approvedBy: admin.id, enabled, minStrength, note: `test rule ${enabled ? "on" : "off"} at ${minStrength}`, expectedLatest: cur }); };
/** A READY candidate with a research package of the given assessment (the fixture package: SUPPORTIVE, score 0.6). */
async function ready(assessment = "RESEARCH_SUPPORTIVE"): Promise<{ id: string; u: string }> {
  const u = `AR${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
  const id = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: u, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, rankScore: 80,
    evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: NOW.toISOString(), reasons: [] }], dataSource: "LIVE", correlationId: randomUUID(), createdAt: NOW, expiresAt: new Date("2031-01-06T08:00:00Z") } as never])).created[0] as string;
  const queue = createCandidateQueue(db, { underlyings: [u] }); await queue.claimNext(new Date(), []); await queue.complete(id);
  await storeResearchPackage(db, { candidateId: id, agentResults: { ...fixtureResearchPackage(id), assessment }, assessment, haltReason: null });
  return { id, u };
}
const strengthOf = async (id: string) => (await candidateStrength(evalDeps(), (await getCandidate(db, id))!, NOW)).conf.score;
const cycle = (underlyings: string[], users: string[]) => runEvaluationCycle({ ...evalDeps(), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, scope: { underlyings, users },
  distribution: { policies: () => distributionPolicies(db), dflt: "all", record: (userId, x) => recordDistribution(db, userId, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }), withdrawn: (userId, candidateId) => withdrawnFrom(db, userId, candidateId),
    approval: { mode: "required", verdicts: (ids) => candidateVerdicts(db, ids), autoRelease: { policy: () => latestAutoReleasePolicy(db), record: async (o) => { await recordAutoRelease(db, o); } } } } });
const distributed = (id: string) => q<{ outcome: string; reason: string }>("select outcome, reason from distribution_events where candidate_id = $1", [id]);
/** 0114: strength is numeric(5,2) (the strength has two decimals), read back as a number here */
const releases = (id: string) => q<{ strength: number; min_strength: number; policy_version: number; confidence_model: string }>("select strength::float8 as strength, min_strength, policy_version, confidence_model from candidate_auto_releases where candidate_id = $1", [id]);

describe("the auto-release rule at the review gate (0100)", () => {
  it("no enabled rule: an unreviewed candidate waits for the administrator; an enabled rule at its strength releases it ONCE and it is distributed", async () => {
    const t = await newUser(), c = await ready(), s = await strengthOf(c.id);
    expect(s).toBeGreaterThan(0); expect(s).toBeLessThanOrEqual(100);
    await rule(false, 50);
    expect(await cycle([c.u], [t.userId])).toMatchObject({ autoReleased: 0, awaitingReview: 1, distributed: 0 }); expect(await distributed(c.id)).toEqual([]);
    const v = await rule(true, s);
    expect(await cycle([c.u], [t.userId])).toMatchObject({ autoReleased: 1, awaitingReview: 0, distributed: 1 });
    expect(await releases(c.id)).toEqual([{ strength: s, min_strength: s, policy_version: v.version, confidence_model: expect.stringMatching(/^confidence/) }]);
    expect(await distributed(c.id)).toEqual([{ outcome: "DISTRIBUTED", reason: "default_all" }]);
    await cycle([c.u], [t.userId]); expect(await releases(c.id)).toHaveLength(1); // once
  }, 120_000);

  it("below the minimum, or with ADVERSE research, the candidate waits; a REJECTED candidate is never released", async () => {
    const t = await newUser(), low = await ready(), adverse = await ready("RESEARCH_ADVERSE"), rejected = await ready();
    const s = await strengthOf(low.id); await rule(true, Math.min(s + 1, 100));
    if (s < 100) { expect(await cycle([low.u], [t.userId])).toMatchObject({ autoReleased: 0, awaitingReview: 1 }); expect(await releases(low.id)).toEqual([]); }
    await rule(true, 1); // the lowest minimum: only the research rule and a person's review can hold these back now
    expect(await cycle([adverse.u], [t.userId])).toMatchObject({ autoReleased: 0, awaitingReview: 1 }); expect(await releases(adverse.id)).toEqual([]);
    expect(await reviewCandidate(db, admin.id, { candidateId: rejected.id, decision: "REJECTED", reason: "the chart does not agree" })).toMatchObject({ status: "APPLIED" });
    expect(await cycle([rejected.u], [t.userId])).toMatchObject({ autoReleased: 0, adminRejected: 1 }); expect(await releases(rejected.id)).toEqual([]);
    expect(await distributed(rejected.id)).toEqual([{ outcome: "WITHHELD", reason: "admin_rejected" }]);
  }, 120_000);

  it("the rule record: consecutive versions, a stale write refused, a minimum outside 1-100 refused, no update or delete; the audit row", async () => {
    const cur = (await latestAutoReleasePolicy(db))?.version ?? 0;
    await expect(approveAutoReleasePolicy(db, { approvedBy: admin.id, enabled: true, minStrength: 85, note: "written without reading the newest", expectedLatest: cur - 1 })).rejects.toBeInstanceOf(AutoRuleError);
    await expect(approveAutoReleasePolicy(db, { approvedBy: admin.id, enabled: true, minStrength: 101, note: "a minimum above one hundred", expectedLatest: cur })).rejects.toMatchObject({ code: "VALIDATION" });
    const v = await approveAutoReleasePolicy(db, { approvedBy: admin.id, enabled: true, minStrength: 85, note: "release at 85 and above", expectedLatest: cur });
    expect(v).toMatchObject({ version: cur + 1, enabled: true, minStrength: 85 });
    await expect(q("update distribution_auto_release_policies set min_strength = 1 where version = $1", [v.version])).rejects.toThrow();
    await expect(q("delete from distribution_auto_release_policies where version = $1", [v.version])).rejects.toThrow();
    await expect(q("insert into distribution_auto_release_policies (version, enabled, min_strength, approved_by, note) values ($1, true, 50, $2, 'skipping a version')", [v.version + 2, admin.id])).rejects.toThrow(/not the next version/);
    // Phase C SE-08 (0106): unbound (any runtime transaction, the owner too) the database refuses the next version; bound as the platform owner it must name them as approver
    await expect(q("insert into distribution_auto_release_policies (version, enabled, min_strength, approved_by, note) values ($1, true, 50, $2, 'an unbound direct insert')", [v.version + 1, admin.id])).rejects.toThrow(/only the platform owner/);
    expect((await q<{ metadata: unknown }>("select metadata from audit_events where event_type = 'auto_release_rule.approved' and entity_id = $1", [v.id])).map((r) => r.metadata)).toEqual([{ version: cur + 1, previousVersion: cur === 0 ? null : cur, enabled: true, minStrength: 85 }]);
  }, 60_000);
});
