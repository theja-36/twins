# R5 opportunity engine report

> **Superseded in part (2026-11-16).** The R5 scope-completion pass built what this report lists as missing. The current status, evidence and remaining blockers are in `R5_FINAL_CLOSURE_REPORT.md`; where the two differ, that report is correct. The description of what existed before R5 is unchanged.

**Status: the independent opportunity engine and its challenger existed before R5 and were not changed. R5 added the means to test its setups and to show that evidence. It did not change how opportunities are found, ranked or approved.**

## 1. What exists (earlier stages, unchanged)

| Piece | Where |
|---|---|
| Universe scan on OHLC, seven setup classes, each with entry, protective stop, targets, invalidation and reasons | `packages/opportunity/src/setups.ts`, `scan.ts` |
| Versioned ranking with explainable components | `rank.ts` |
| Candidate lifecycle (NEW → IN_RESEARCH → READY_FOR_DECISION …), dedupe, expiry | `lifecycle.ts`, `opportunityStore.ts` |
| Independent challenger agent, separate from the detector | `packages/agents/src/agents/independentChallenger.ts` |
| Fourteen deterministic research agents and their orchestrator | `packages/agents` |
| Mandatory path: decision engine → deterministic risk and capital → human approval → paper execution | `packages/decision`, `packages/risk`, `packages/execution`, `packages/paper` |
| Opportunities screen and candidate detail | `/opportunities` |

Known limit from the audit, still true: the engine has **no live price source wired** (regime and bars come from fixtures or snapshots), and confidence is an uncalibrated strength, not a probability.

## 2. What R5 added

1. **The seven setups are backtestable as they run live.** Each is a strategy family that calls the same detector on the bars up to the signal bar. A backtest of `SETUP_BREAKOUT_LONG` therefore tests the code that produces live candidates.
2. **Setup evidence.** The Quant Lab lists each setup with the user's own research status: NOT BACKTESTED, IN RESEARCH, VALIDATED, APPROVED FOR PAPER or REJECTED, and the strategies and last verdicts behind it.

This is evidence to read beside an opportunity. Nothing in the opportunity engine reads it.

## 3. Not built

| Brief requirement | State |
|---|---|
| Generating opportunities only from validated strategy versions | not built |
| Attaching the strategy version and its validation report to each candidate | not built |
| The challenger rejecting for "unreliable historical performance" or "potential overfitting" using backtest evidence | not built: the challenger does not read quant research |
| Ranking by validated evidence | not built |
| Calibrated probabilities | not available: calibration needs at least 200 real out-of-sample outcomes (existing rule) |
| Options, open-interest, implied-volatility and Greeks inputs | not available: no verified options feed |

**Why not wired.** Making validation status gate or weight opportunities changes what reaches the decision engine. The standing rule is that decision inputs do not change without a separate, approved design. The evidence is in place for that design; the wiring is a decision for the owner.

## 4. Safety confirmed

No R5 code writes to opportunity, decision, risk, approval, order, fill or position tables. Risk checks and human approval remain mandatory and unchanged.
