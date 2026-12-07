# TWINS learning engine report (26 November 2026)

*Deliverable 9. Code: `packages/outcomes`, `packages/quant` (intelligence, eligibility), `packages/database/src/schema/learning.ts`. Live: read-only counts on :3180. Rule kept: **the learning engine never changes a live trading rule or a risk limit by itself**; every change goes through a person and a versioned release.*

## 1. The lifecycle

| Stage (directive order) | Implementation | Tests | On :3180 |
|---|---|---|---|
| Data collection | worker outcome cycle ingests closed paper trades per user (`runLearningCycle`) | `outcomes/*` | **1 445 cycles completed since 19 Nov, each with 0 users / 0 trades ingested** |
| Outcome analysis | `metrics.ts`, `decisionQuality.ts`, `funnel.ts` | yes | no input |
| Attribution | `attribution.ts` → `outcome_attributions` (source, channel, strategy version) | yes | 0 rows |
| Pattern discovery | D32 historical signal intelligence (chronological train / validation / out-of-sample, channel × strategy × regime) | `historical/*`, `quant/*` | no replay run on :3180 |
| Calibration | `calibration.ts` (holdout), confidence calibration runs | yes | status UNCALIBRATED, holdout 0 (worker log) |
| Drift / degradation monitoring | `drift.ts`; quant degradation findings per ten-trade bucket | yes | no findings (no trades) |
| Improvement proposal | quant proposals (suspension, research) written as findings; never applied automatically | yes | 0 |
| Human review | a person decides each proposal (DISMISSED records the reason; ACCEPTED moves a strategy through its ordinary lifecycle) | yes | — |
| Controlled release | `learning_versions`: PROPOSED → … → ACTIVE; ACTIVE requires an evaluation and an activation time; `influences_live` only when ACTIVE (database checks) | yes | 0 versions |
| Post-release monitoring | the same drift and degradation tests on the released version | yes | — |
| Rollback | every state change is an append-only `learning_version_events` row, so a rollback is a recorded fact, not an edit | yes | — |

## 2. Safety properties (checked in code)

- No learning output writes a risk limit, a capital ceiling, a sizing term or an approval: those tables change only through their own doors, by a person (risk policy versions; administrator terms).
- The strategy-learning cycle "writes findings only. It never moves a strategy, never edits a version and never touches an opportunity or a decision" (`packages/quant/src/intelligence.ts`).
- AI may explain a closed trade's lessons (`learning-explanation`, advisory) but has never run (AI routes off).

## 3. Status

**TESTED on fixtures; idle on :3180 for lack of input.** The engine needs real closed paper trades in number; that waits on the paper-trading chain (see the paper-trading report). Nothing was built here: every stage exists, and adding code would not create data.
