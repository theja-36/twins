# R5 implementation map

**Date:** 2026-11-15. **Baseline:** branch `feat/master-build`, HEAD `ef028ec`, 650 uncommitted status entries, 66 migrations (0000–0065).

**Reading of the repository.** Most of the R5 architecture already existed. The one subsystem with no code at all was backtesting, which R2 had deliberately closed (decision D-R2-3). R5 therefore built the backtesting and quant-research spine properly and connected it to what exists, instead of rebuilding working modules.

**Status of R5 after this stage: partially complete.** The table below says exactly what was built and what was not.

## 1. Reused, unchanged

| Capability | Where | Used by R5 for |
|---|---|---|
| Setup detectors (breakout, breakdown, pullback, reversal, momentum) | `packages/opportunity/src/setups.ts` | seven backtestable strategy families |
| Exact decimal arithmetic, versioned fee schedules, per-leg charges | `packages/planning` (`decimal`, `specs`, `costs`) | every simulated trade's charges |
| Session-bound row-level security, system-role binding, active-user door | migration 0049, `withUser`, `twins_list_active_account_users` | ownership of all research rows; the worker cycle |
| Worker cycle pattern, progress heartbeat | `services/worker` | the backtest cycle |
| BFF strict relay, CSRF, route catalogue | `frontend/src/bff`, `packages/api-contracts` | 15 new routes |
| Telegram capture, parser v3, archive import, outcome labelling, scorecards, trust tiers, pattern training | `packages/signals`, `packages/historical` | not changed (see the Telegram report) |
| Opportunity scan, ranking, lifecycle, independent challenger agent | `packages/opportunity`, `packages/agents` | not changed (see the opportunity report) |
| Outcome tracking, attribution, drift, calibration | `packages/outcomes`, `packages/paper` | not changed (see the learning report) |
| Risk engine, approval, paper execution | `packages/risk`, `packages/decision`, `packages/execution`, `packages/paper` | not touched |

## 2. Built in R5

| Capability | State |
|---|---|
| Backtesting data model with separated entities and ownership (resolves D-R2-3) | built, real-PostgreSQL verified |
| Dataset intake: immutable, content-hashed versions; strict refusal; warnings reported | built, tested |
| Backtest engine: causal rules, next-bar fills, slippage, spread, gaps, intrabar ambiguity, lots, ticks, dated charges | built, quantitatively tested |
| Statistics with stated definitions | built, tested against independent answers |
| Chronological holdout and walk-forward, parameter selection on training data only, embargo, trial counting | built, tested |
| Causal market-regime tag with INSUFFICIENT_DATA and UNCERTAIN | built, tested |
| Versioned strategy definitions, research lifecycle, objective validation policy | built, real-PostgreSQL verified |
| Queued runs executed by the worker: leases, restart recovery, cancellation, quotas | built, real-PostgreSQL verified |
| Setup evidence: which opportunity-engine setups the user has backtested, and the verdict | built |
| Quant Lab screen: data centre, strategy lab, backtesting studio, report | built, browser verified |

## 3. Not built in R5 (stated plainly)

| Capability | Why | What it needs |
|---|---|---|
| Per-user Telegram history import, signal reconstruction states, relationship linking and realistic outcome replay | Not reached in this stage. The platform-level pipeline exists and was not rebuilt | Work described in the Telegram report |
| Historical options data (chains, Greeks, IV, OI) | No licensed options history exists in the repository and none may be fabricated | A licensed dataset and a data contract |
| Options, open-interest and event-driven strategy families | No data to test them on | Options and event history |
| Automated strategy discovery | Deliberately not built before a validation harness and real data exist: discovery without them is overfitting | Real datasets; then a discovery job that feeds the existing lifecycle |
| Opportunity generation driven by validated strategies; ranking changes | It would change decision inputs, which needs its own approved design | A design for how validation status may gate or weight opportunities |
| New learning analysis (failure and success analysis against backtest expectation, degradation monitoring of approved strategies) | Not reached | Described in the learning report |
| New or changed research agents | None added: no agent was needed for what was built | — |
| Intelligence dashboard, Telegram intelligence, opportunity, learning and performance screens | Existing screens were not changed; no new ones built | See the closure report |

## 4. The backtesting limitation and its resolution

R2 found that `backtests` fused a configuration with its run, had no template, benchmark or dataset notion, and held owner-less legacy rows. It closed both tables to every runtime role.

R5 does not open them. It adds a separate model (migration 0066) in which a dataset version, a strategy version, a configuration, a run, its trades, its statistics and its validation report are each their own owned table. The legacy tables stay closed and their ambiguous rows stay invisible.

## 5. Database and ownership implications

- Ten new tables, all FORCE row-level security on the transaction-bound user.
- No new role, door or SECURITY DEFINER function. No role-script change: the existing generic grant rule covers the new tables.
- Platform datasets are readable by every user and writable by no runtime role.

## 6. Data availability

| Data | In the repository |
|---|---|
| Real historical market bars | **none** |
| Real options history | **none** |
| Historical Telegram exports | **none** (the archive importer exists; no archive has been imported from this tree) |
| Paper outcomes | whatever the running paper engine has recorded; none in the test databases beyond fixtures |

So every R5 result in the tests comes from synthetic bars labelled FIXTURE. No strategy performance is claimed anywhere.

## 7. Constraints held

Paper only; no order path added; no paid or external call; no credential requested; protected paths and role scripts untouched; nothing committed or deployed.

## 8. Acceptance

See `R5_FINAL_CLOSURE_REPORT.md` for each criterion with its evidence or its gap.
