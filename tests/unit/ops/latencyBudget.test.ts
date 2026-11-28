/**
 * XC-06 (Phase 9 step 20): stated latency budgets for the pipeline, checked on every canary run (`canary-latency-v1`), and the WARNING a breach raises. Pure; synthetic inputs.
 */
import { describe, expect, it } from "vitest";
import { CANARY_STAGE_BUDGET_MS, CANARY_TOTAL_BUDGET_MS, LATENCY_BUDGET_VERSION, latencyVerdict } from "../../../packages/shared/src/ops/latencyBudget";
import { evaluateOpsAlerts, RULE, type CanaryFacts } from "../../../packages/shared/src/ops/alertRules";
import { STAGES } from "../../../scripts/ops/canary";

const NOW = Date.parse("2026-11-27T12:00:00Z");
const base = { now: NOW, components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: "2026-11-27T01:00:00Z", lastAttemptOk: true }, redisOk: true };
const canary = (o: Partial<CanaryFacts>): CanaryFacts => ({ present: true, readable: true, outcome: "PASSED", finishedAt: "2026-11-27T11:00:00Z", failedStage: null, ...o });
const ran = (ms: Record<string, number>) => STAGES.map((name) => ({ name, status: "PASSED", ms: ms[name] ?? 10 }));

describe("the budgets", () => {
  it("name every stage the canary runs, and nothing else", () => { expect(Object.keys(CANARY_STAGE_BUDGET_MS).sort()).toEqual([...STAGES].sort()); expect(CANARY_TOTAL_BUDGET_MS).toBe(90_000); });
  it("a run within every budget", () => { expect(latencyVerdict(ran({ migrations: 5_900 }), 6_800)).toEqual({ version: LATENCY_BUDGET_VERSION, totalMs: 6_800, totalBudgetMs: 90_000, overBudget: [], unbudgeted: [], withinBudget: true }); });
  it("names each stage over its budget, and the whole run when it is over", () => {
    const v = latencyVerdict(ran({ decision: 3_001, paper_execution: 9_000 }), 95_000);
    expect(v.overBudget).toEqual([{ stage: "decision", ms: 3_001, budgetMs: 3_000 }, { stage: "paper_execution", ms: 9_000, budgetMs: 5_000 }, { stage: "total", ms: 95_000, budgetMs: 90_000 }]); expect(v.withinBudget).toBe(false);
  });
  it("a skipped stage took no time; a stage the budget does not name is reported, never passed silently", () => {
    const v = latencyVerdict([{ name: "decision", status: "SKIPPED", ms: 99_999 }, { name: "new_stage", status: "PASSED", ms: 1 }], 10);
    expect([v.overBudget, v.unbudgeted, v.withinBudget]).toEqual([[], ["new_stage"], false]);
  });
});

describe("ops.canary.slow", () => {
  it("is a WARNING raised by a PASSED run over budget, naming the stages", () => {
    expect(RULE["ops.canary.slow"]).toMatchObject({ severity: "WARNING" });
    const out = evaluateOpsAlerts({ ...base, canary: canary({ overBudget: ["decision", "total"] }) });
    expect(out.map((a) => a.ruleId)).toEqual(["ops.canary.slow"]); expect(out[0]?.summary).toContain("decision, total");
  });
  it("is not raised within budget, for an older result without a verdict, or when the run FAILED (the failure alert says more)", () => {
    expect(evaluateOpsAlerts({ ...base, canary: canary({ overBudget: [] }) })).toEqual([]);
    expect(evaluateOpsAlerts({ ...base, canary: canary({}) })).toEqual([]);
    expect(evaluateOpsAlerts({ ...base, canary: canary({ outcome: "FAILED", failedStage: "decision", overBudget: ["decision"] }) }).map((a) => a.ruleId)).toEqual(["ops.canary.failed"]);
  });
});
