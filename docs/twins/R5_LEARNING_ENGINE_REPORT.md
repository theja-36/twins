# R5 learning engine report

> **Superseded in part (2026-11-16).** The R5 scope-completion pass built what this report lists as missing. The current status, evidence and remaining blockers are in `R5_FINAL_CLOSURE_REPORT.md`; where the two differ, that report is correct. The description of what existed before R5 is unchanged.

**Status: the outcome-learning loop existed before R5 and was not changed. R5 added the controlled research lifecycle that a learning proposal must pass through. It did not add new learning analysis.**

## 1. What exists (earlier stages, unchanged)

| Piece | Where |
|---|---|
| Outcome recorded in the same transaction as the paper close | `packages/outcomes`, `packages/paper` |
| Attribution of closed positions to their decisions; funnel; decision quality | `packages/outcomes` |
| Insights with a minimum sample | `insights.ts` |
| Drift detection (two-proportion z) | `drift.ts` |
| Confidence calibration with a 200 out-of-sample floor | `calibration.ts` |
| Versioned learning records | `learning_versions`, `learning_version_events` |
| Learning Insights and Outcomes & Performance screens | `/insights`, `/performance` |
| Rule: the learning job reads outcomes and writes only attributions, insights and its own run record; it cannot change a limit, weight, strategy, playbook or permission | worker cycle |

All of it runs on paper outcomes; in the repository those are fixtures, so nothing is validated yet.

## 2. What R5 added to the loop

The brief's loop is OBSERVE → COLLECT → VALIDATE → ANALYSE → HYPOTHESISE → TEST → VALIDATE OUT-OF-SAMPLE → HUMAN REVIEW → APPROVE → MONITOR.

| Step | R5 |
|---|---|
| Hypothesise | a research strategy with a recorded hypothesis |
| Test | a queued, reproducible backtest of an immutable version |
| Validate out of sample | the validation report; in-sample profit is not a criterion |
| Human review, approve | APPROVED_FOR_PAPER only by a person, only on a passing report for the current version |
| Version, preserve, roll back | every change is a new version; old versions and their evidence stay; history is append-only |
| No automatic promotion | VALIDATED is system-set from evidence; approval is human-only; there is no path that changes an approved strategy's rules |
| Suspend | a person or the system may suspend an approved strategy (the state and edge exist) |

## 3. Not built

| Brief requirement | State |
|---|---|
| Failure analysis per losing trade with evidence-backed causes (regime, late entry, liquidity, volatility change, event, slippage, gap) | not built |
| Success analysis and repeatability | not built |
| Comparing live paper outcomes of a strategy with its backtest expectation | not built: paper trades are not linked to a research strategy version |
| Automatic suspension on degradation | not built: the SUSPENDED state exists, nothing triggers it |
| Distribution-shift and provider-quality monitoring feeding research | not built (drift on outcome proportions exists) |
| Learning from historical Telegram signals | not built (see the Telegram report) |
| Learning Centre screen | not built; Learning Insights is unchanged |

## 4. What it needs

1. Paper trades that carry the research strategy version that produced them.
2. Real paper outcomes in sufficient number.
3. A monitor that compares realised expectancy and drawdown with the validated out-of-sample range and proposes SUSPENDED, for a person to confirm.
