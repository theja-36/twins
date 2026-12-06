/**
 * OWNER DECISION 5 Dec 2026 (migration 0114): "Signals the system filters with a success score above 75 must go to traders automatically. The admin does not need to approve each one."
 * The pure screen (score >= threshold, inclusive; every other gate first) and the REAL runEvaluationCycle with its database calls stubbed:
 *  - no rule row: the platform default, ON at 75: 75.00 released (recorded once, distributed with no review), 74.9 held back and recorded as "held back (score 74.9 < 75)";
 *  - an owner rule overrides the default (another threshold, or OFF); an unreadable rule holds everything;
 *  - the kill switch / safety state, expiry, FIXTURE data, an invalid stop and the research verdict hold a candidate whatever its score;
 *  - after release each trader's own policy still decides (it can only withhold); a REJECTED review is never released; a candidate released earlier stays released.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ listActiveAccounts: vi.fn(), listActiveControls: vi.fn(), listCandidates: vi.fn(), getEffectiveRiskPolicy: vi.fn(), recordUserHalt: vi.fn(), getEffectiveCapitalProfile: vi.fn() }));
const ev = vi.hoisted(() => ({ evaluateCandidateForAccount: vi.fn(), candidateStrength: vi.fn() }));
vi.mock("@twins/database", async (orig) => ({ ...(await orig<typeof import("@twins/database")>()), ...db }));
vi.mock("../../../packages/planning/src/evaluate", () => ev);
import { DEFAULT_EVALUATION_CONFIG, runEvaluationCycle, type DistributionDeps } from "../../../packages/planning/src/cycle";
import { AUTO_RELEASE_DEFAULT_MIN_SCORE, effectiveAutoReleaseRule, heldBackLabel, meetsReleaseThreshold, releaseStopProblem, screenForRelease, successScoreOf, type ReleaseScreenInput } from "../../../packages/planning/src/autoRelease";
import type { TraderPolicy } from "../../../packages/planning/src/distribution";

const NOW = new Date("2031-01-06T05:00:00Z"), LATER = new Date("2031-01-06T08:00:00Z");
const A1 = { userId: "11111111-1111-4111-8111-111111111111", accountId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }, A2 = { userId: "22222222-2222-4222-8222-222222222222", accountId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const open = (userId: string): TraderPolicy => ({ userId, version: 3, signalsEnabled: true, sources: null, underlyings: null, maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true });
const cand = (id: string, o: Record<string, unknown> = {}) => ({ id, source: "INDEPENDENT", underlying: "AAA", side: "BUY", entryLow: 100, entryHigh: 100, stopLoss: 98, dataSource: "LIVE", expiresAt: LATER, ...o });
/** the strength each candidate id gets (score), its research assessment, and whether a fixture cap applied */
const strengths = new Map<string, { score: number; assessment?: string; halted?: boolean; fixture?: boolean }>();

type Rec = { userId: string; candidateId: string; outcome: string; reason: string };
function deps(o: { rule?: { version: number; enabled: boolean; minStrength: number } | null | "throws"; reviews?: Map<string, { decision: "APPROVED" | "REJECTED" }>; safety?: "refuses"; before?: string[]; policies?: TraderPolicy[] } = {}) {
  const recorded: Rec[] = [], released: Array<Record<string, unknown>> = [], screened: Array<Record<string, unknown>> = [];
  const dist: DistributionDeps = {
    policies: async () => o.policies ?? [open(A1.userId), open(A2.userId)], dflt: "all",
    record: async (userId, d) => { recorded.push({ userId, candidateId: d.candidateId, outcome: d.outcome, reason: d.reason }); return true; },
    approval: { mode: "required", verdicts: async () => o.reviews ?? new Map(),
      autoRelease: {
        policy: async () => { if (o.rule === "throws") throw new Error("db down"); return o.rule ?? null; },
        record: async (x) => { released.push(x); }, screened: async (x) => { screened.push(x); },
        ...(o.safety ? { safety: async () => { throw new Error("kill switch"); } } : {}),
        ...(o.before ? { alreadyReleased: async (ids: readonly string[]) => new Set(ids.filter((i) => o.before?.includes(i))) } : {}),
      } },
  };
  return { dist, recorded, released, screened };
}
const run = (dist: DistributionDeps) => runEvaluationCycle({ db: {} as never, config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, distribution: dist, specs: null, regime: null, portfolio: null, quotes: null, strategy: null, now: () => NOW });

beforeEach(() => {
  for (const f of [...Object.values(db), ...Object.values(ev)]) f.mockReset();
  strengths.clear();
  db.listActiveAccounts.mockResolvedValue([A1, A2]); db.getEffectiveRiskPolicy.mockResolvedValue(null); db.listActiveControls.mockResolvedValue([]);
  ev.evaluateCandidateForAccount.mockResolvedValue({ status: "EVALUATED", verdict: "ALLOW" });
  ev.candidateStrength.mockImplementation(async (_d: unknown, c: { id: string }) => {
    const s = strengths.get(c.id) ?? { score: 0 };
    return { stored: { id: `rp-${c.id}`, assessment: s.assessment ?? "RESEARCH_SUPPORTIVE" }, regimeObj: null, halted: s.halted ?? false, conf: { score: s.score, modelVersion: "confidence-strength-v1", caps: s.fixture ? [{ code: "FIXTURE_BACKED" }] : [] } };
  });
});

const base: ReleaseScreenInput = { score: 80, minScore: 75, assessment: "RESEARCH_SUPPORTIVE", halted: false, fixtureBacked: false, safetyRefused: false, candidate: { side: "BUY", entryLow: 100, entryHigh: 101, stopLoss: 98, dataSource: "LIVE", expiresAt: LATER }, now: NOW };
describe("the pure screen (score >= threshold, inclusive)", () => {
  it("the platform default is ON at 75 with no rule row; an owner rule overrides it", () => {
    expect(AUTO_RELEASE_DEFAULT_MIN_SCORE).toBe(75);
    expect(effectiveAutoReleaseRule(null)).toEqual({ source: "PLATFORM_DEFAULT", version: null, enabled: true, minScore: 75 });
    expect(effectiveAutoReleaseRule({ version: 4, enabled: false, minStrength: 85 })).toEqual({ source: "OWNER_POLICY", version: 4, enabled: false, minScore: 85 });
  });
  it("75 and 75.00 are released; 74.99 and 74.9 are held; a non-finite score is never released", () => {
    expect([75, 75.0, 100, 74.99, 74.9, 0, Number.NaN, Number.POSITIVE_INFINITY].map((x) => meetsReleaseThreshold(x, 75))).toEqual([true, true, true, false, false, false, false, false]);
    expect(screenForRelease({ ...base, score: 75 })).toEqual({ outcome: "RELEASED", reason: "score 75 >= 75" });
    expect(screenForRelease({ ...base, score: 74.9 })).toEqual({ outcome: "HELD_BELOW_THRESHOLD", reason: "held back (score 74.9 < 75)" });
    expect(heldBackLabel(74.99, 75)).toBe("held back (score 74.99 < 75)"); expect(heldBackLabel(60, 75)).toBe("held back (score 60 < 75)");
  });
  it("every other gate holds a candidate whatever its score, in a fixed order", () => {
    const hold = (o: Partial<ReleaseScreenInput>, c: Partial<ReleaseScreenInput["candidate"]> = {}) => screenForRelease({ ...base, score: 99, ...o, candidate: { ...base.candidate, ...c } }).outcome;
    expect(hold({ safetyRefused: true })).toBe("HELD_SAFETY");
    expect(hold({}, { expiresAt: NOW })).toBe("HELD_EXPIRED");
    expect(hold({}, { dataSource: "FIXTURE" })).toBe("HELD_FIXTURE_DATA"); expect(hold({ fixtureBacked: true })).toBe("HELD_FIXTURE_DATA");
    expect(hold({}, { stopLoss: null })).toBe("HELD_INVALID_STOP"); expect(hold({}, { stopLoss: 100.5 })).toBe("HELD_INVALID_STOP"); expect(hold({}, { side: "SELL" })).toBe("HELD_INVALID_STOP");
    expect(hold({ halted: true })).toBe("HELD_RESEARCH"); expect(hold({ assessment: "RESEARCH_ADVERSE" })).toBe("HELD_RESEARCH"); expect(hold({ assessment: null })).toBe("HELD_RESEARCH");
    expect(hold({ assessment: "RESEARCH_NEUTRAL" })).toBe("RELEASED");
    expect(releaseStopProblem({ side: "SELL", entryLow: 100, entryHigh: 101, stopLoss: 103, dataSource: "LIVE", expiresAt: LATER })).toBeNull();
  });
  it("the one score per candidate is labelled a strength, never a probability, unless a calibration run is CALIBRATED", () => {
    expect(successScoreOf(74.9, "confidence-strength-v1")).toEqual({ value: 74.9, scale: "0-100", kind: "STRENGTH_UNCALIBRATED", model: "confidence-strength-v1", winProbability: null, label: "Strength 74.9/100 (not a win probability; not yet calibrated on real outcomes)" });
    expect(successScoreOf(80, "m", { status: "CALIBRATING", probability: 0.6 })).toMatchObject({ kind: "STRENGTH_UNCALIBRATED", winProbability: null });
    expect(successScoreOf(80, "m", { status: "CALIBRATED", probability: 0.612 })).toMatchObject({ kind: "STRENGTH_CALIBRATED", winProbability: 0.612, value: 80 });
  });
});

describe("the cycle with the platform default (no rule row)", () => {
  it("75 is released with no review and distributed to every trader; 74.9 is held back, recorded once per tick-state, and reaches nobody", async () => {
    db.listCandidates.mockResolvedValue([cand("c-75"), cand("c-749")]); strengths.set("c-75", { score: 75 }); strengths.set("c-749", { score: 74.9 });
    const d = deps(), r = await run(d.dist);
    expect(r).toMatchObject({ autoReleased: 1, heldBack: 1, heldBelowThreshold: 1, awaitingReview: 1, distributed: 2, autoReleaseRule: { source: "PLATFORM_DEFAULT", version: null, enabled: true, minScore: 75 } });
    expect(d.released).toEqual([{ candidateId: "c-75", ruleSource: "PLATFORM_DEFAULT", policyVersion: null, strength: 75, minStrength: 75, confidenceModel: "confidence-strength-v1", researchPackageId: "rp-c-75" }]);
    expect(d.screened).toEqual([{ candidateId: "c-749", outcome: "HELD_BELOW_THRESHOLD", strength: 74.9, minStrength: 75, ruleSource: "PLATFORM_DEFAULT", policyVersion: null, confidenceModel: "confidence-strength-v1", reason: "held back (score 74.9 < 75)" }]);
    expect(d.recorded).toEqual([{ userId: A1.userId, candidateId: "c-75", outcome: "DISTRIBUTED", reason: "policy_allows" }, { userId: A2.userId, candidateId: "c-75", outcome: "DISTRIBUTED", reason: "policy_allows" }]);
  });
  it("a manual approval (Release anyway) of a held-back candidate distributes it; a REJECTED one is never released whatever its score", async () => {
    db.listCandidates.mockResolvedValue([cand("c-low"), cand("c-rej")]); strengths.set("c-low", { score: 40 }); strengths.set("c-rej", { score: 99 });
    const d = deps({ reviews: new Map([["c-low", { decision: "APPROVED" as const }], ["c-rej", { decision: "REJECTED" as const }]]) }), r = await run(d.dist);
    expect(r).toMatchObject({ autoReleased: 0, adminRejected: 1, awaitingReview: 0 }); expect(d.released).toEqual([]);
    expect(d.recorded.filter((x) => x.outcome === "DISTRIBUTED").map((x) => x.candidateId)).toEqual(["c-low", "c-low"]);
    expect(d.recorded.filter((x) => x.candidateId === "c-rej").map((x) => x.reason)).toEqual(["admin_rejected", "admin_rejected"]);
  });
  it("the trader's own policy still applies after an automatic release: it can only withhold", async () => {
    db.listCandidates.mockResolvedValue([cand("c-90")]); strengths.set("c-90", { score: 90 });
    const d = deps({ policies: [open(A1.userId), { ...open(A2.userId), underlyings: ["BBB"] }] }); await run(d.dist);
    expect(d.recorded).toEqual([{ userId: A1.userId, candidateId: "c-90", outcome: "DISTRIBUTED", reason: "policy_allows" }, { userId: A2.userId, candidateId: "c-90", outcome: "WITHHELD", reason: "underlying_not_allowed" }]);
    expect(ev.evaluateCandidateForAccount).toHaveBeenCalledTimes(1); // the withheld trader is never sized
  });
  it("the kill switch (safety state refuses): nothing is released, every unreviewed candidate is held as HELD_SAFETY", async () => {
    db.listCandidates.mockResolvedValue([cand("c-99")]); strengths.set("c-99", { score: 99 });
    const d = deps({ safety: "refuses" }), r = await run(d.dist);
    expect(r).toMatchObject({ autoReleased: 0, heldBack: 1, awaitingReview: 1, distributed: 0 }); expect(d.released).toEqual([]); expect(d.screened[0]).toMatchObject({ candidateId: "c-99", outcome: "HELD_SAFETY" }); expect(d.recorded).toEqual([]);
  });
  it("FIXTURE data, expiry, an invalid stop and adverse research hold a high score", async () => {
    db.listCandidates.mockResolvedValue([cand("c-fix", { dataSource: "FIXTURE" }), cand("c-exp", { expiresAt: NOW }), cand("c-stop", { stopLoss: 101 }), cand("c-adv"), cand("c-cap")]);
    for (const id of ["c-fix", "c-exp", "c-stop", "c-adv", "c-cap"]) strengths.set(id, { score: 95 }); strengths.set("c-adv", { score: 95, assessment: "RESEARCH_ADVERSE" }); strengths.set("c-cap", { score: 95, fixture: true });
    const d = deps(), r = await run(d.dist);
    expect(r).toMatchObject({ autoReleased: 0, heldBack: 5, heldBelowThreshold: 0, distributed: 0 });
    expect(d.screened.map((x) => [x["candidateId"], x["outcome"]])).toEqual([["c-fix", "HELD_FIXTURE_DATA"], ["c-exp", "HELD_EXPIRED"], ["c-stop", "HELD_INVALID_STOP"], ["c-adv", "HELD_RESEARCH"], ["c-cap", "HELD_FIXTURE_DATA"]]);
  });
});

describe("the owner's rule overrides the default", () => {
  it("a rule at 80 holds 79 and releases 80; a rule OFF releases nothing; an unreadable rule holds everything", async () => {
    db.listCandidates.mockResolvedValue([cand("c-79"), cand("c-80")]); strengths.set("c-79", { score: 79 }); strengths.set("c-80", { score: 80 });
    const at80 = deps({ rule: { version: 7, enabled: true, minStrength: 80 } }); expect(await run(at80.dist)).toMatchObject({ autoReleased: 1, heldBelowThreshold: 1, autoReleaseRule: { source: "OWNER_POLICY", version: 7, minScore: 80 } });
    expect(at80.released.map((x) => [x["candidateId"], x["policyVersion"], x["ruleSource"]])).toEqual([["c-80", 7, "OWNER_POLICY"]]);
    const off = deps({ rule: { version: 8, enabled: false, minStrength: 75 } }); expect(await run(off.dist)).toMatchObject({ autoReleased: 0, heldBack: 0, awaitingReview: 2, distributed: 0 }); expect(off.screened).toEqual([]);
    const bad = deps({ rule: "throws" }); expect(await run(bad.dist)).toMatchObject({ autoReleased: 0, awaitingReview: 2, distributed: 0, autoReleaseRule: null });
  });
  it("a candidate released in an earlier tick stays released (not screened again, not recorded twice)", async () => {
    db.listCandidates.mockResolvedValue([cand("c-old")]); strengths.set("c-old", { score: 10 });
    const d = deps({ before: ["c-old"] }), r = await run(d.dist);
    expect(r).toMatchObject({ autoReleased: 0, heldBack: 0, awaitingReview: 0, distributed: 2 }); expect(d.released).toEqual([]); expect(ev.candidateStrength).not.toHaveBeenCalled();
  });
});
