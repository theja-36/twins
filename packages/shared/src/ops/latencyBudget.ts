/**
 * XC-06 (Phase 9 step 20): STATED latency budgets for the pipeline (`canary-latency-v1`). The end-to-end canary runs the whole chain (scanner to a closed paper trade's outcome) on an isolated
 * database every time it is scheduled, and times every stage; these budgets say how long each stage may take before Operations is told (`ops.canary.slow`, WARNING). PURE.
 * How the numbers were set (27 Nov 2026): five real canary runs on a throwaway local server under a moderate load took 5.2 to 6.8 s in all; migrating the fresh database is 85% of that, every
 * other stage under 330 ms. Each budget is about ten times the slowest of the five, rounded up, so a budget breach means something is wrong rather than a busy machine. They are engineering
 * defaults the owner may tighten; they change no behaviour (a breach only raises a WARNING).
 */
export const LATENCY_BUDGET_VERSION = "canary-latency-v1";
export const CANARY_STAGE_BUDGET_MS: Readonly<Record<string, number>> = {
  isolation: 1_000, migrations: 60_000, accounts: 1_000, scan: 2_000, research: 2_000, admin_approval: 1_000, distribution_evaluation: 5_000, decision: 3_000, fixture_guard: 1_000,
  trader_approval: 2_000, paper_execution: 5_000, position_management: 5_000, outcome: 1_000,
};
export const CANARY_TOTAL_BUDGET_MS = 90_000;
export interface LatencyVerdict { version: typeof LATENCY_BUDGET_VERSION; totalMs: number; totalBudgetMs: number; overBudget: Array<{ stage: string; ms: number; budgetMs: number }>; unbudgeted: string[]; withinBudget: boolean }
/** Only stages that RAN (passed or failed) are measured; a skipped stage took no time. A stage the budget does not name is reported, never silently passed. */
export function latencyVerdict(stages: ReadonlyArray<{ name: string; status: string; ms: number }>, totalMs: number): LatencyVerdict {
  const overBudget: LatencyVerdict["overBudget"] = [], unbudgeted: string[] = [];
  for (const s of stages) {
    if (s.status !== "PASSED" && s.status !== "FAILED") continue;
    const b = CANARY_STAGE_BUDGET_MS[s.name];
    if (b === undefined) { unbudgeted.push(s.name); continue; }
    if (s.ms > b) overBudget.push({ stage: s.name, ms: s.ms, budgetMs: b });
  }
  if (totalMs > CANARY_TOTAL_BUDGET_MS) overBudget.push({ stage: "total", ms: totalMs, budgetMs: CANARY_TOTAL_BUDGET_MS });
  return { version: LATENCY_BUDGET_VERSION, totalMs, totalBudgetMs: CANARY_TOTAL_BUDGET_MS, overBudget, unbudgeted, withinBudget: overBudget.length === 0 && unbudgeted.length === 0 };
}
