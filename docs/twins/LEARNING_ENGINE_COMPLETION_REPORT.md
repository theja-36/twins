# Learning engine completion report (26 November 2026)

*Deliverable 7, owner directive of 26 Nov 2026, sections 12 and 13. The lifecycle evidence from 26 Nov is in [FINAL_LEARNING_ENGINE_REPORT.md](FINAL_LEARNING_ENGINE_REPORT.md). This report adds the directive's checklist, the backtesting and validation rules, and one change made in this mission: the **survivorship** criterion. The standing rule holds: **the learning engine never changes a live trading rule, a risk limit or a strategy by itself.***

## 1. Lifecycle (section 12)

Data collection → trade outcome → attribution → pattern discovery → performance evaluation → drift detection → calibration proposal → human review → controlled release.

Every stage exists and is TESTED on fixtures (see the 26 Nov report, §1). On :3180 there are 1 445+ completed learning cycles, each with nothing to learn: there are no closed paper trades.

| Requested measure | Where |
|---|---|
| Strategy performance | outcome metrics per strategy version (`packages/outcomes`), quant run metrics |
| Signal source performance | attribution by source and channel; source scorecards |
| Agent performance | agent findings per research run; calibration of confidence (holdout) |
| Market regime performance | metrics per `REGIME:` segment in backtests and outcomes |
| Trader performance | per-trader analytics (each trader reads only their own) |
| Execution quality and slippage | fill price versus the reference price; stored per fill |
| Risk-adjusted returns | expectancy in R, profit factor, maximum drawdown, t-statistic |
| Calibration | confidence calibration runs; status UNCALIBRATED until a holdout exists |
| Degradation alerts | quant degradation findings per ten-trade bucket; drift events |
| Versioned model and strategy releases | `learning_versions` (PROPOSED → … → ACTIVE, `influences_live` only when ACTIVE); strategy versions with lifecycle events |
| No automatic promotion | a database check: ACTIVE needs an evaluation and an activation time; the strategy-learning cycle writes findings only |

## 2. Backtesting and strategy validation (section 13)

| Requirement | Rule | Code |
|---|---|---|
| Historical market replay | bar-by-bar engine; signal-history replay scores each signal only on bars after its own message time | `packages/quant/src/run.ts`, `replay.ts` |
| Realistic transaction costs | the dated fee schedule on every simulated trade; a run with zero charges fails COSTS | `simulate.ts`, validation |
| Slippage assumptions | per-family parameters; ambiguous bars (stop and target in one bar) counted and tested separately | `simulate.ts` |
| Out-of-sample tests | chronological holdout (train / validation / test); a run with no out-of-sample trades is INSUFFICIENT_EVIDENCE | `splits.ts`, `validation.ts` |
| Walk-forward validation | rolling or anchored folds; at least 3 folds with at least 60% profitable | `splits.ts`, `validation.ts` |
| Strategy comparisons | several parameter sets per run, with a Bonferroni-adjusted significance test over the trials | `validation.ts` (`criticalT`) |
| Market regime segmentation | metrics per regime; profit concentrated in one regime is reported (advisory) | `validation.ts` REGIME_DEPENDENCE |
| Drawdown analysis | maximum drawdown out of sample ≤ 25% | DRAWDOWN |
| Risk-adjusted performance | expectancy, profit factor, t-statistic, in-sample versus out-of-sample degradation | validation |
| Data leakage checks | segments never shuffled; a test range lies strictly after the data that chose its parameters; trades are purged at each segment end; an embargo is applied at each segment start | `splits.ts` |
| **Survivorship bias checks** | **new in this mission**: see §3 | `validation.ts` SURVIVORSHIP |
| Reproducible reports | each run stores its engine version, a checksum and the dataset's content hash; a signal history is pinned by id and content hash; hand reviews apply only up to the run's queue time | `service.ts` |
| Never use future information | bars from the future fail the data-quality gate; replay uses only bars after a message's time | dataset gate, replay |

## 3. Survivorship criterion (new)

`validateRun` now records a `SURVIVORSHIP` criterion on every run.

| Universe of the run | Criterion | Effect on the verdict |
|---|---|---|
| One instrument's own history | pass | none (membership cannot bias one series) |
| Several instruments, **point-in-time** membership declared | pass | mandatory |
| Several instruments chosen from **today's** constituents | **fail** | mandatory: the verdict is FAIL |
| Several instruments, basis not declared | unknown ("if from today's members, the result is survivor-biased") | advisory |
| Not reported by the caller | unknown | advisory |

The quant service reports the run's instrument count with the basis UNSTATED. **Datasets do not yet carry a membership basis**, so for multi-instrument runs the check is advisory until a dataset field records it; that field needs a migration. Tests: `tests/unit/quant/r5Validation.test.ts`, 2 changed and 1 new.

## 4. What only real data can do

Real performance figures need real closed paper trades, and real strategy validation needs licensed history (G-7). **No figure in any TWINS screen is presented as real performance**: the Performance screen labels outcome data as fixture-backed until real trades close.


## 5. Phase 2 (26 Nov 2026)

- **Universe provenance (migration 0089).** Every historical dataset records `universe_basis`:
  - `SINGLE_SERIES`: one instrument's own history;
  - `POINT_IN_TIME`: members as they were on each date;
  - `CURRENT_CONSTITUENTS`: today's members, survivor-biased;
  - `UNSTATED`: not declared, which is what every existing row reads.

  It also records an optional `universe_note` and `universe_as_of`. The dataset file declares them (`universe: { basis, note, asOf }`), and they are fixed at import like the rest of the version. The Data Centre and Quant Lab show the basis for each dataset.
- **Survivorship strengthened.** A multi-instrument run can pass validation only on a POINT_IN_TIME universe. CURRENT_CONSTITUENTS fails, and so does UNSTATED: the criterion is mandatory and unknown, so the verdict cannot be PASS. One instrument passes the criterion. Tests: `tests/unit/quant/datasetUniverse.test.ts` (3) and `r5Validation.test.ts`. On a fresh 90-migration database, the quant integration tests pass.
- **Learning connected to real trade outcomes.** This was already in place. The worker's learning cycle ingests each closed paper trade's `trade_outcomes` row into attributions, and from there into drift, calibration and proposals. This is proven end to end on fixtures by `tests/integration/demonstration/masterWorkflow.test.ts` and the ten-trader chain, both passing in the Phase 2 integration run. On :3180 it has nothing to learn until real paper trades close.
- **Trading Education.** The new Learn screen (`/learn`, trader) holds five modules and twelve lessons. Each lesson links to the screen it explains and says how TWINS itself applies the idea. It is teaching content only: no market figures, no performance, no advice.
