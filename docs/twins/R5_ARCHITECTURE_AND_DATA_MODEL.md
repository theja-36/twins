# R5 architecture and data model

## 1. Flow

```
dataset file ──► intake (refuse or accept, hash) ──► quant_datasets + quant_bars     (immutable)
hypothesis   ──► quant_strategies ──► quant_strategy_versions                         (immutable versions)
strategy version + dataset version + assumptions ──► quant_backtest_configs           (immutable)
                                                  └─► quant_backtest_runs  QUEUED     (API only queues)
worker cycle: claim (lease) ──► load bars in range ──► engine ──► one transaction:
                                 quant_backtest_trades + quant_backtest_metrics + run COMPLETED
                              ──► quant_validation_reports ──► strategy verdict (if waiting)
person: VALIDATED ──► APPROVED_FOR_PAPER   (explicit, recorded)
```

Nothing in this flow writes an order, a fill, a position, a decision or an approval. "Approved for paper" marks a strategy as eligible evidence; every paper trade still passes the deterministic risk engine and the person's approval, unchanged.

## 2. Tables (migration 0066)

| Table | Kind | Holds |
|---|---|---|
| `quant_datasets` | append-only | one dataset version: key, version, provider, provenance (REAL, DELAYED, FIXTURE, SIMULATED), licence note, content hash, series descriptors, quality; PRIVATE or PLATFORM |
| `quant_bars` | append-only | candles: instrument, interval, exchange bar-start time, exact-decimal OHLC, volume, open interest |
| `quant_strategies` | lifecycle | name, research category, hypothesis, state, current version |
| `quant_strategy_versions` | append-only | rule family, canonical definition, definition hash |
| `quant_strategy_events` | append-only | every state change: from, to, reason, actor, validation report |
| `quant_backtest_configs` | append-only | strategy version, dataset, full specification, specification hash |
| `quant_backtest_runs` | lifecycle | status, lease, attempts, progress, engine version, result checksum, summary |
| `quant_backtest_trades` | append-only | one row per simulated round trip with prices, quantity, exit reason, ambiguity flag, charges and P&L |
| `quant_backtest_metrics` | append-only | statistics per scope (ALL, IN_SAMPLE, OUT_OF_SAMPLE, folds, regimes, instruments, hours, benchmark, sensitivity) |
| `quant_validation_reports` | append-only | verdict and each criterion with observed and required values |

How this maps to the twelve entities the brief lists:

| Brief | Here |
|---|---|
| Strategy templates | the rule families in code (`packages/quant/src/rules.ts`), versioned; not a table, because a template is behaviour |
| Strategy versions | `quant_strategy_versions` |
| Backtest configurations / runs | `quant_backtest_configs` / `quant_backtest_runs` |
| Dataset snapshots | `quant_datasets` + `quant_bars` |
| Simulated orders, fills, position histories, trade outcomes | folded into `quant_backtest_trades`: the engine holds one position per instrument and fills whole orders, so an order, its fill and the position are one round trip. Separate tables would hold the same row three times |
| Performance metrics | `quant_backtest_metrics` |
| Validation reports | `quant_validation_reports` |
| Research experiments | a configuration plus its runs; the parameter grid and the trial count are part of the specification |

## 3. Ownership

- Every row carries its owner. `owner_key` is the user id for private data and the nil UUID for platform datasets, so children carry a NOT NULL composite owner key to their parent.
- A configuration may name only a dataset its owner can see; a run, trade, statistic or report may name only a parent of the same owner (composite foreign keys).
- Guards: append-only tables refuse every UPDATE and DELETE for every role; a finished run is immutable; a run cannot change owner or configuration; nothing is ever deleted.

## 4. Engine modules (`packages/quant`, pure)

| Module | Responsibility |
|---|---|
| `types` | series preparation, specification types, canonical JSON, hashing |
| `indicators` | causal indicators and the bar view that refuses any access beyond the signal bar |
| `rules` | eleven rule families: seven are the opportunity engine's setup detectors, four are textbook rules |
| `regime` | causal regime tag `quant-regime-v1` |
| `simulate` | execution model |
| `metrics` | statistics `quant-metrics-v1` |
| `splits` | holdout and walk-forward segments |
| `run` | selection on training data, reporting, benchmark, checksum (`quant-backtest-v1`) |
| `validation` | policy `quant-validation-v1` |
| `lifecycle` | state machine |
| `dataset` | intake rules `twins-quant-bars-v1` |
| `service` | validation of requests, quotas, the worker cycle |

## 5. Runtime

| Piece | Where |
|---|---|
| Routes (15) | `apps/api/src/quantApi.ts`; permissions `quant:read`, `quant:write` (private: an administrator holds neither) |
| Worker cycle | `services/worker/src/index.ts`; off unless `TWINS_QUANT_BACKTESTS_ENABLED=true` |
| Store | `packages/database/src/stores/quantStore.ts` |
| BFF | `frontend/src/bff/schemas.quant.ts`; three routes have their own larger body limits |
| Screen | `/quant` (Quant Lab) |

Limits: 20 datasets and 2 000 000 bars per user; 200 000 bars per import (100 000 through the browser); 50 strategies; 3 open runs; 8 instruments and 30 parameter sets per run; bars × parameter sets ≤ 3 000 000.

## 6. Versions recorded with every run

Engine, rule family and version, regime version, the specification hash, the dataset content hash, and the result checksum.

## 7. Trade-offs made

- **Sequential, single-process runs.** One run at a time per worker tick, bounded by quota. Enough for ten users; not a compute cluster.
- **Bars of a run are loaded into memory for the tested range only**, capped by quota. No streaming engine.
- **A crashed run restarts from the beginning.** Runs are deterministic, so a restart gives the same result; checkpointing was not worth its complexity.
- **Capital is constant** (no compounding), so statistics are comparable across trades.
