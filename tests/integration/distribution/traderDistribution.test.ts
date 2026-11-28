/**
 * D27 distribution and D28 super-admin against REAL PostgreSQL (migration 0071) and the real evaluation cycle. SYNTHETIC users, scan, research package, terms and fees.
 * Proves: only an active administrator sets a trader's policy (audited, append-only); only the super-admin manages administrators; the cycle records one distribution decision per (candidate, trader)
 * BEFORE sizing, evaluates only what it distributed, withholds when the trader's own policy is above the administrator's ceiling, or (D39, migration 0074) their own declared capital is above the
 * administrator's capital ceiling, and every trader reads only their own rows.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { sqlAuthStore } from "../../../packages/auth/src/index";
import { appendCapitalProfile, appendRiskPolicy, beginScan, createCandidateQueue, distributionPolicies, getOwnTraderPolicy, insertScanCandidates, listDistributions, listTraderSignals, recordDistribution, setTraderPolicy, storeResearchPackage } from "../../../packages/database/src/index";
import { memorySpecProvider, runEvaluationCycle, DEFAULT_EVALUATION_CONFIG } from "../../../packages/planning/src/index";
import { FEES, SPEC } from "../../unit/planning/fixtures";
import { closeClients, db, evalDeps, fixtureResearchPackage, newUser, NOW, ownerShared, session } from "../support/tradingPipeline";
/** Reads as a least-privilege role bound to `userId` (the test's owner connection bypasses row-level security, so isolation is proven only through this). */
const asUser = async (userId: string, s: string, p: unknown[] = []) => { const c = await session(userId); return (await c.query(s, p)).rows as Array<Record<string, unknown>>; };

afterAll(async () => { await closeClients(); });
const q = async (s: string, p: unknown[] = []) => (await (await ownerShared()).query(s, p)).rows as Array<Record<string, unknown>>;
/** An ADMIN row (the privilege guard admits it only with its door open, as the definer doors do). `sup`: also the platform owner. */
async function newAdmin(sup: boolean): Promise<string> {
  const c = await ownerShared(), id = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'x', 'ADMIN')", [id, `${id}@example.invalid`]);
  if (sup) await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'test')", [id]);
  await c.query("commit"); return id;
}
async function trader(): Promise<{ userId: string; accountId: string }> {
  const t = await newUser();
  await appendCapitalProfile(db, t.userId, { accountId: t.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  await appendRiskPolicy(db, t.userId, { accountId: t.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  return t;
}
const POL = { signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "test policy" };
/** D42 (migration 0075): a trader belongs to one administrator, as the approval door records it; the test's traders are inserted directly, so each is given its administrator here. */
async function own(adminId: string, ...traderIds: string[]): Promise<void> { const c = await ownerShared(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("update users set owner_admin_id = $1 where id = any($2::uuid[])", [adminId, traderIds]); await c.query("commit"); }

describe("trader policies and the super-admin (migration 0071)", () => {
  it("an active administrator sets a trader's policy (versions, audited, append-only); a trader, an administrator target or an unbound actor is refused", async () => {
    const sup = await newAdmin(true), plain = await newAdmin(false), other = await newAdmin(false), t = await trader(), t2 = await trader(); await own(plain, t.userId, t2.userId);
    expect(await setTraderPolicy(db, other, t.userId, POL)).toBeNull(); // D42: another administrator's trader is refused
    expect(await setTraderPolicy(db, plain, t.userId, { ...POL, sources: ["INDEPENDENT"] })).toBe(1); // a plain administrator manages their own traders
    expect(await setTraderPolicy(db, sup, t.userId, { ...POL, maxRiskPct: "0.5" })).toBe(2);
    expect(await setTraderPolicy(db, t2.userId, t.userId, POL)).toBeNull(); // a trader is not an administrator
    expect(await setTraderPolicy(db, sup, plain, POL)).toBeNull(); // the target must be a trader
    expect(await getOwnTraderPolicy(db, t.userId)).toMatchObject({ version: 2, maxRiskPct: 0.5, sources: null, createdBy: sup });
    expect(await getOwnTraderPolicy(db, t2.userId)).toBeNull(); // a trader sees only their own
    expect(await q("select actor_id, after_state->>'version' as v from audit_events where event_type = 'trader.policy_set' and entity_id = $1 order by created_at", [t.userId])).toEqual([{ actor_id: plain, v: "1" }, { actor_id: sup, v: "2" }]);
    await expect(q("update trader_policies set note = 'changed' where user_id = $1", [t.userId])).rejects.toThrow(/append-only/);
    const rows = (await distributionPolicies(db)).filter((r) => r.userId === t.userId || r.userId === t2.userId);
    expect(rows.find((r) => r.userId === t.userId)).toMatchObject({ version: 2, maxRiskPct: 0.5 }); expect(rows.find((r) => r.userId === t2.userId)).toMatchObject({ version: null });
  });
  it("only the super-admin promotes, demotes or suspends an administrator (the SQL doors), while a plain administrator still manages traders", async () => {
    const sup = await newAdmin(true), plain = await newAdmin(false), other = await newAdmin(false), t = await trader(), store = sqlAuthStore(db); await own(plain, t.userId);
    expect(await store.setActive(other as never, t.userId as never, false)).toBe(false); // D42: not their trader
    expect(await store.setRole(plain as never, t.userId as never, "ADMIN")).toBe(false);
    expect(await store.setActive(plain as never, sup as never, false)).toBe(false);
    expect(await store.setActive(plain as never, t.userId as never, false)).toBe(true); // suspending a trader
    expect(await store.setActive(plain as never, t.userId as never, true)).toBe(true);
    expect(await store.setRole(sup as never, t.userId as never, "ADMIN")).toBe(true);
    expect(await store.findUserById(sup as never)).toMatchObject({ role: "ADMIN", isSuperAdmin: true });
    expect(await store.findUserById(plain as never)).toMatchObject({ role: "ADMIN", isSuperAdmin: false });
  });
});

describe("distribution inside the evaluation cycle (D27)", () => {
  it("one recorded decision per (candidate, trader) before sizing; withheld means never evaluated; each trader reads only their own; a repeat cycle adds nothing", async () => {
    const admin = await newAdmin(false), allowed = await trader(), capped = await trader(), wrongSource = await trader(), capitalOver = await trader(), capitalWithin = await trader();
    await own(admin, allowed.userId, capped.userId, wrongSource.userId, capitalOver.userId, capitalWithin.userId);
    await setTraderPolicy(db, admin, allowed.userId, { ...POL, sources: ["INDEPENDENT"] });
    await setTraderPolicy(db, admin, capped.userId, { ...POL, maxRiskPct: "0.5" }); // their own policy risks 1 %: above the ceiling
    await setTraderPolicy(db, admin, wrongSource.userId, { ...POL, sources: ["TELEGRAM"] });
    // D39 (migration 0074): a capital ceiling on the trader's OWN declared capital (each test trader declares 10,00,000)
    await setTraderPolicy(db, admin, capitalOver.userId, { ...POL, maxCapital: "500000" }); await setTraderPolicy(db, admin, capitalWithin.userId, { ...POL, maxCapital: "2000000" });
    // a READY independent candidate with a supplied research package, on a synthetic underlying only this test uses
    const U = `D${randomUUID().slice(0, 7).toUpperCase().replace(/-/g, "")}`;
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
    const [cand] = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: U, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108], invalidation: { price: 98, breachWhen: "below" }, rankScore: 60, evidence: [], dataSource: "LIVE", correlationId: randomUUID(), createdAt: NOW, expiresAt: new Date(NOW.getTime() + 3_600_000) } as never])).created as [string];
    const queue = createCandidateQueue(db, { underlyings: [U] }); await queue.claimNext(new Date(), []); await queue.complete(cand);
    await storeResearchPackage(db, { candidateId: cand, agentResults: fixtureResearchPackage(cand), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
    const recorded: string[] = [];
    const deps = { ...evalDeps(), specs: memorySpecProvider({ instruments: [{ ...SPEC, underlying: U }], fees: [FEES] }), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, scope: { underlyings: [U], users: [allowed.userId, capped.userId, wrongSource.userId, capitalOver.userId, capitalWithin.userId] }, // this test's traders only (CycleScope): unscoped, the cycle walks every account in the shared database
      distribution: { policies: () => distributionPolicies(db), dflt: "none" as const, record: async (userId: string, x: { candidateId: string; outcome: "DISTRIBUTED" | "WITHHELD"; reason: string; policyVersion: number | null }) => { recorded.push(userId); return recordDistribution(db, userId, x); } } };
    const r1 = await runEvaluationCycle(deps);
    expect(r1.distributed).toBeGreaterThanOrEqual(1);
    const mine = async (u: string) => (await listDistributions(db, u, { limit: 10, userId: u })).filter((d) => d.candidateId === cand);
    expect(await mine(allowed.userId)).toMatchObject([{ outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 1 }]);
    expect(await mine(capped.userId)).toMatchObject([{ outcome: "WITHHELD", reason: "risk_policy_above_trader_ceiling" }]);
    expect(await mine(wrongSource.userId)).toMatchObject([{ outcome: "WITHHELD", reason: "source_not_allowed" }]);
    expect(await mine(capitalOver.userId)).toMatchObject([{ outcome: "WITHHELD", reason: "capital_above_trader_ceiling", policyVersion: 1 }]);
    expect(await mine(capitalWithin.userId)).toMatchObject([{ outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 1 }]);
    const assessed = async (u: string) => Number((await q("select count(*)::int as n from risk_assessments where user_id = $1 and candidate_id = $2", [u, cand]))[0]?.["n"]);
    expect(await assessed(allowed.userId)).toBe(1); expect(await assessed(capped.userId)).toBe(0); expect(await assessed(wrongSource.userId)).toBe(0); // withheld = never sized
    expect(await assessed(capitalOver.userId)).toBe(0); expect(await assessed(capitalWithin.userId)).toBe(1); // the capital ceiling stops sizing; within it, sizing uses the trader's own capital
    expect((await distributionPolicies(db)).find((r) => r.userId === capitalOver.userId)).toMatchObject({ maxCapital: 500000 });
    // row-level security: each trader sees only their own rows (and their own policy); an administrator sees every trader's
    expect(await asUser(allowed.userId, "select user_id from distribution_events where candidate_id = $1", [cand])).toEqual([{ user_id: allowed.userId }]);
    expect((await asUser(admin, "select user_id from distribution_events where candidate_id = $1", [cand])).length).toBeGreaterThanOrEqual(3);
    expect(await asUser(allowed.userId, "select user_id from trader_policies where user_id = $1", [capped.userId])).toEqual([]);
    expect(await asUser(allowed.userId, "select version from trader_policies where user_id = $1", [allowed.userId])).toEqual([{ version: 1 }]);
    await expect(asUser(allowed.userId, "insert into distribution_events (candidate_id, user_id, outcome, reason) values ($1, $2, 'DISTRIBUTED', 'forged_row')", [cand, capped.userId])).rejects.toThrow(/row-level security/); // never for another trader
    // the trader's signal feed: the distributed candidate, with their own decision state when the decision cycle has made one
    expect((await listTraderSignals(db, allowed.userId, 20)).find((s) => s.candidateId === cand)).toMatchObject({ underlying: U, source: "INDEPENDENT", side: "BUY", targets: [104, 108] });
    expect((await listTraderSignals(db, capped.userId, 20)).some((s) => s.candidateId === cand)).toBe(false);
    // a second cycle records nothing new: the first decision per (candidate, trader) stands
    const before = Number((await q("select count(*)::int as n from distribution_events where candidate_id = $1", [cand]))[0]?.["n"]);
    await runEvaluationCycle(deps);
    expect(Number((await q("select count(*)::int as n from distribution_events where candidate_id = $1", [cand]))[0]?.["n"])).toBe(before);
    await expect(q("delete from distribution_events where candidate_id = $1", [cand])).rejects.toThrow(/append-only/);
  });
});
