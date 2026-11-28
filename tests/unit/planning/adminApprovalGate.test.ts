/**
 * GR-05 (migration 0091, Phase 8 step 10): the ADMINISTRATOR'S APPROVAL before distribution. The REAL runEvaluationCycle runs; only its database calls are stubbed.
 *  - required: a candidate with no review reaches no trader and NOTHING is recorded (a later approval still reaches them); APPROVED goes on to each trader's own policy; REJECTED is withheld from
 *    every trader with reason admin_rejected; unreadable reviews hold every candidate (fail closed) while the halts still run for every account.
 *  - off: distribution by policy alone, the reviews are not even read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ listActiveAccounts: vi.fn(), listActiveControls: vi.fn(), listCandidates: vi.fn(), getEffectiveRiskPolicy: vi.fn(), recordUserHalt: vi.fn(), getEffectiveCapitalProfile: vi.fn() }));
const ev = vi.hoisted(() => ({ evaluateCandidateForAccount: vi.fn() }));
vi.mock("@twins/database", async (orig) => ({ ...(await orig<typeof import("@twins/database")>()), ...db }));
vi.mock("../../../packages/planning/src/evaluate", () => ev);
import { DEFAULT_EVALUATION_CONFIG, runEvaluationCycle, type DistributionDeps } from "../../../packages/planning/src/cycle";
import { adminGate, loadAdminApprovalMode, type TraderPolicy } from "../../../packages/planning/src/distribution";

const NOW = new Date("2031-01-06T05:00:00Z");
const A1 = { userId: "11111111-1111-4111-8111-111111111111", accountId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, A2 = { userId: "22222222-2222-4222-8222-222222222222", accountId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const open = (userId: string): TraderPolicy => ({ userId, version: 3, signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true });
const C = (id: string) => ({ id, source: "INDEPENDENT", underlying: "AAA" });
type Rec = { userId: string; candidateId: string; outcome: string; reason: string; policyVersion: number | null };

function deps(mode: "required" | "off", verdicts: () => Promise<Map<string, { decision: "APPROVED" | "REJECTED" }>>) {
  const recorded: Rec[] = [], asked: string[][] = [];
  const dist: DistributionDeps = {
    policies: async () => [open(A1.userId), { ...open(A2.userId), underlyings: ["BBB"] }], dflt: "all",
    record: async (userId, d) => { recorded.push({ userId, candidateId: d.candidateId, outcome: d.outcome, reason: d.reason, policyVersion: d.policyVersion }); return true; },
    approval: { mode, verdicts: async (ids) => { asked.push([...ids]); return verdicts(); } },
  };
  return { dist, recorded, asked };
}
const run = (dist: DistributionDeps, logs: Array<[string, Record<string, unknown>]> = []) => runEvaluationCycle({ db: {} as never, config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, distribution: dist, specs: null, regime: null, portfolio: null, quotes: null, strategy: null, now: () => NOW, log: (e, f) => void logs.push([e, f]) });

beforeEach(() => {
  for (const f of [...Object.values(db), ev.evaluateCandidateForAccount]) f.mockReset();
  db.listActiveAccounts.mockResolvedValue([A1, A2]); db.listCandidates.mockResolvedValue([C("c-pending"), C("c-approved"), C("c-rejected")]); db.getEffectiveRiskPolicy.mockResolvedValue(null); db.listActiveControls.mockResolvedValue([]);
  ev.evaluateCandidateForAccount.mockResolvedValue({ status: "EVALUATED", verdict: "ALLOW" });
});

describe("the configuration", () => {
  it("defaults to required (the requirement as written; OWNER TO CONFIRM), accepts only required or off", () => {
    expect(loadAdminApprovalMode({})).toBe("required"); expect(loadAdminApprovalMode({ TWINS_DISTRIBUTION_ADMIN_APPROVAL: "" })).toBe("required");
    expect(loadAdminApprovalMode({ TWINS_DISTRIBUTION_ADMIN_APPROVAL: "off" })).toBe("off");
    for (const v of ["on", "REQUIRED", "false", "true"]) expect(() => loadAdminApprovalMode({ TWINS_DISTRIBUTION_ADMIN_APPROVAL: v })).toThrow(/exactly "required" or "off"/);
  });
  it("the pure gate: required passes only APPROVED; REJECTED rejects; no review or unreadable holds; off passes everything", () => {
    expect([adminGate("required", "APPROVED"), adminGate("required", "REJECTED"), adminGate("required", null), adminGate("required", "UNREADABLE")]).toEqual(["PASS", "REJECT", "HOLD", "HOLD"]);
    expect([adminGate("off", "APPROVED"), adminGate("off", "REJECTED"), adminGate("off", null), adminGate("off", "UNREADABLE")]).toEqual(["PASS", "PASS", "PASS", "PASS"]);
  });
});

describe("required", () => {
  it("no review: no trader gets it and nothing is recorded; APPROVED: each trader's own policy decides; REJECTED: withheld from every trader with reason admin_rejected", async () => {
    const d = deps("required", async () => new Map([["c-approved", { decision: "APPROVED" as const }], ["c-rejected", { decision: "REJECTED" as const }]]));
    const r = await run(d.dist);
    expect(d.asked).toEqual([["c-pending", "c-approved", "c-rejected"]]); // read once per cycle, for every candidate in it
    expect(d.recorded.filter((x) => x.candidateId === "c-pending")).toEqual([]);
    expect(d.recorded.filter((x) => x.candidateId === "c-approved")).toEqual([
      { userId: A1.userId, candidateId: "c-approved", outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: 3 },
      { userId: A2.userId, candidateId: "c-approved", outcome: "WITHHELD", reason: "underlying_not_allowed", policyVersion: 3 }, // the approval never overrides the trader's policy
    ]);
    expect(d.recorded.filter((x) => x.candidateId === "c-rejected")).toEqual([A1, A2].map((a) => ({ userId: a.userId, candidateId: "c-rejected", outcome: "WITHHELD", reason: "admin_rejected", policyVersion: 3 })));
    expect(ev.evaluateCandidateForAccount).toHaveBeenCalledTimes(1);
    expect((ev.evaluateCandidateForAccount.mock.calls[0] as [unknown, { userId: string; candidate: { id: string } }])[1]).toMatchObject({ userId: A1.userId, candidate: { id: "c-approved" } });
    expect(r).toMatchObject({ candidates: 3, awaitingReview: 1, adminRejected: 1, distributed: 1, withheld: 3, evaluated: 1, failed: 0 });
  });
  it("an approval given after a cycle that held the candidate still reaches the trader (nothing was recorded while it waited)", async () => {
    let verdicts = new Map<string, { decision: "APPROVED" | "REJECTED" }>();
    const d = deps("required", async () => verdicts);
    db.listCandidates.mockResolvedValue([C("c1")]);
    await run(d.dist); expect(d.recorded).toEqual([]); expect(ev.evaluateCandidateForAccount).not.toHaveBeenCalled();
    verdicts = new Map([["c1", { decision: "APPROVED" }]]);
    await run(d.dist); expect(d.recorded.map((x) => `${x.userId === A1.userId ? "A1" : "A2"}:${x.outcome}`)).toEqual(["A1:DISTRIBUTED", "A2:WITHHELD"]);
  });
  it("reviews that cannot be read hold EVERY candidate (fail closed, logged); the halt step still runs for every account", async () => {
    const logs: Array<[string, Record<string, unknown>]> = [], d = deps("required", async () => { throw new Error("connection reset"); });
    const r = await run(d.dist, logs);
    expect(d.recorded).toEqual([]); expect(ev.evaluateCandidateForAccount).not.toHaveBeenCalled();
    expect(db.getEffectiveRiskPolicy).toHaveBeenCalledTimes(2); // both accounts' halt state was still established
    expect(r).toMatchObject({ awaitingReview: 3, adminRejected: 0, distributed: 0, failed: 1 });
    expect(logs).toContainEqual(["planning.admin_review_read_failed", { candidates: 3, errorName: "Error", failClosed: true }]);
  });
  it("a candidate reassigned away from a trader stays withdrawn even when approved", async () => {
    const d = deps("required", async () => new Map([["c-approved", { decision: "APPROVED" as const }]]));
    d.dist.withdrawn = async (userId, id) => userId === A1.userId && id === "c-approved";
    db.listCandidates.mockResolvedValue([C("c-approved")]);
    await run(d.dist); expect(d.recorded.map((x) => x.userId)).toEqual([A2.userId]); expect(ev.evaluateCandidateForAccount).not.toHaveBeenCalled();
  });
});

describe("off", () => {
  it("distributes by policy alone and never reads the reviews", async () => {
    const d = deps("off", async () => { throw new Error("must not be called"); });
    const r = await run(d.dist);
    expect(d.asked).toEqual([]);
    expect(d.recorded.filter((x) => x.outcome === "DISTRIBUTED").map((x) => x.candidateId)).toEqual(["c-pending", "c-approved", "c-rejected"]);
    expect(r).toMatchObject({ awaitingReview: 0, adminRejected: 0, distributed: 3, withheld: 3 });
  });
  it("without the approval dependency (tests, the behaviour before step 10) there is no gate", async () => {
    const d = deps("required", async () => new Map()); delete d.dist.approval;
    expect(await run(d.dist)).toMatchObject({ awaitingReview: 0, distributed: 3 });
  });
});
