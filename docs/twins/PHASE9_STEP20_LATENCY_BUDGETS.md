# Phase 9, step 20: stated latency budgets for the pipeline (XC-06, 27 November 2026)

Found by the GR-16 re-verification (row XC-06: "no stated end-to-end latency budgets").

Branch `feat/p5-step20-latency-budgets`, worktree `.claude/worktrees/p5-step20`, on top of step 19.

**Status:** repository only. No migration. Nothing deployed, nothing committed.

## 1. What it does

| Part | Change |
|---|---|
| `packages/shared/src/ops/latencyBudget.ts` (`canary-latency-v1`, pure) | A budget for each of the canary's 13 stages, and 90 s for the whole run. `latencyVerdict` names every stage over its budget, and the whole run when it is over. A skipped stage took no time. A stage the budget does not name is reported, never passed silently. |
| Canary (`scripts/ops/canary.ts`) | Every result carries its `latency` verdict. |
| Operations (`/admin/operations/canary`, the canary frame) | The verdict is re-read field by field and shown. It reads "within budget (6.8 s of 90 s)", or the over-budget stages with their times, or "not recorded by this run" for an older result. |
| Alerts | `ops.canary.slow` (WARNING): the newest run PASSED but went over a budget. The scheduler reads the over-budget stages from `canary.json`. A FAILED run raises only `ops.canary.failed`. |

**How the budgets were set.** Five real canary runs on a throwaway local server, under a moderate load (another regression running), took 5.2 to 6.8 s in all:

| Stages | Slowest of the five runs |
|---|---|
| migrations (a fresh database) | 4.5 to 5.9 s |
| position_management | under 330 ms |
| distribution_evaluation | under 260 ms |
| paper_execution | under 210 ms |
| every other stage | under 130 ms |

Each budget is about ten times the slowest of the five, rounded up, so a breach means something is wrong rather than a busy machine. They are engineering defaults the owner may tighten. They change no behaviour: a breach only raises a WARNING.

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/ops/latencyBudget.test.ts` | 7/7: <ul><li>the budgets name exactly the canary's stages;</li><li>within budget;</li><li>stages over budget and the total;</li><li>skipped and unbudgeted stages;</li><li>the alert raised for a PASSED run over budget;</li><li>no alert within budget, for an older result, or with the failure alert instead.</li></ul> |
| `tests/integration/ops/canary.test.ts` (the real canary on an isolated database) | The verdict is recorded on a real run, every stage is budgeted, and Operations returns it. A breach is not asserted, because a loaded machine may breach. |
| Ops integration (9 files / 66 tests), contracts (7 / 99), frontend Operations and relay (41 / 320) | pass |

## 3. Limits

- The alert reaches anyone only once the scheduler runs (A-4) and an alert destination exists (O3).
- The budgets are for the synthetic canary chain. They are not market-to-decision latency in live trading, which does not run.
