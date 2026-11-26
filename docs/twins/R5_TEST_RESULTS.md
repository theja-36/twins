# R5 test results

> **Superseded in part (2026-11-16).** The R5 scope-completion pass built what this report lists as missing. The current status, evidence and remaining blockers are in `R5_FINAL_CLOSURE_REPORT.md`; where the two differ, that report is correct. The description of what existed before R5 is unchanged.

All runs are local, on disposable infrastructure: PostgreSQL 16 (`twins-pg-fresh`, database rebuilt from zero with 67 migrations for each full run), Redis 7, and the production frontend build with the stub backend.

**No real market data, Telegram export or provider was used.** Every bar in every test is synthetic and labelled FIXTURE. Nothing below is strategy performance.

## 1. Final results

| Suite | Result | R4.1 | Kind |
|---|---|---|---|
| Typecheck (`tsc -b`), frontend `tsc` | clean | clean | — |
| Lint, root | 0 errors (1 300 pre-existing warnings; none added) | same | — |
| Lint, frontend | clean | clean | — |
| Root unit | **4 678 / 4 678** | 4 642 (+36) | offline |
| Frontend unit | **499 / 499** | 499 (+0) | jsdom, real relay handler |
| Integration (brand-new database, crash and Docker suites) | **1 688 passed, 0 failed, 3 skipped** (`envGuard.test.ts`, as before); 138 files; 547 s | 1 673 (+15) | **real PostgreSQL, real Redis, real Docker** |
| Playwright (production build) | **563 / 563**; 20.9 min | 548 (+15) | real browser, stub backend |

The final integration and root-unit runs were made one after the other with nothing else running.

## 2. New R5 tests

| File | Tests | What it proves | Kind |
|---|---|---|---|
| `tests/unit/quant/r5QuantCore.test.ts` | 25 | The execution model and statistics against independently calculated answers; no look-ahead; chronological splits; reproducible runs; selection on training data only; cancellation; the setup detectors run inside the engine | **quantitative correctness** |
| `tests/unit/quant/r5Validation.test.ts` | 11 | The validation policy criterion by criterion (PASS, FAIL, INSUFFICIENT_EVIDENCE); the lifecycle gates; the strict specification; strategy definitions; dataset intake; the cycle configuration | offline |
| `tests/integration/quant/r5QuantResearch.test.ts` | 15 | Migration 0066; dataset intake to exact decimals; queued runs executed by the worker role; reproducibility; leases, restart recovery, cancellation, quotas; immutability; tenant isolation; platform datasets | **real PostgreSQL**, real runtime and worker roles |
| `frontend/e2e/r5QuantLab.spec.ts` | 15 | The whole workflow in a browser over real engine output; failure and cancellation; privacy and BFF strictness; 6 widths × 2 themes, no page overflow, no axe violations | **real browser** |

Not written: component-level unit tests for the three Quant Lab components. The browser tests cover them through the real BFF.

## 3. Quantitative correctness (independently calculated answers)

| Check | Expected | Engine |
|---|---|---|
| Long to target, 100 units: gross / charges / net | 1 000.00 / 66.82 / 933.18 | equal |
| Charge components (brokerage, exchange, SEBI, stamp, STT, GST) | 40.00, 10.50, 0.03, 0.30, 6.88, 9.11 | equal |
| R multiple | 1.86636 | equal |
| Slippage + half spread, tick rounding: entry / stop exit / net | 100.10 / 94.90 / −585.01 | equal |
| Gap through the stop (stop 95, open 93) | fill 93.00, loss 700 | equal |
| Stop and target in one bar | AMBIGUOUS, stop taken | equal |
| Risk sizing | 2 000 units; 1 000 with the notional cap; skipped under one lot | equal |
| Fee schedule change at entry time | 70.94 | equal |
| Five-trade statistics | win rate 0.6, profit factor 2.333333, drawdown 100.00 (8%), t 0.749269, Wilson [0.230724, 0.882379] | equal |
| Sharpe / Sortino, 22 days | 3.444629 / 6.204837 | equal |
| Normal quantile; critical t for 1, 20, 200 trials | 1.644854; 1.644854, 2.807034, 3.480756 | equal |

## 4. Measured, not about any strategy

| Measurement | Result |
|---|---|
| Reproducibility (real PostgreSQL) | two runs of the same inputs: identical checksum, row-identical trades; a 7 bps slippage change: different checksum |
| Dataset round trip | 3 000 bars stored; sampled bars read back equal |
| Engine speed, 20 250 five-minute bars, 4-fold walk-forward | SMA cross with 3 parameter sets: 185 ms. Donchian breakout: 181 ms. Setup detector (breakout long): 2 227 ms |
| Series preparation, 20 250 bars | 25 ms |
| Heap growth during those runs | at most 13 MB |
| Run through the worker cycle including database writes, 3 000 bars | about 1.3 s (one integration test) |

Not measured, because there is nothing real to measure: signal reconstruction accuracy, outcome classification accuracy, dataset coverage, strategy sample sizes, out-of-sample results.

The captured browser fixture happens to show a 63% win rate with a net loss after charges on synthetic bars. It illustrates why win rate is not a criterion; it is not a finding about any market.

## 5. What happened on the way (not hidden)

1. **A validation line in the BFF write handler was commented out by one of my edits.** About twenty existing relay tests failed at once; it was fixed before any counted run.
2. **The existing hostile-input suite found a 500** on run creation (an object where an id string was expected). Fixed; the id is type-checked before the pattern.
3. **The R2 tenancy sweep failed on the new tables**, as it should for anything non-canonical: five policies and one foreign key needed review. They are now listed as reviewed exceptions with their reasons (a dataset can be PLATFORM; a configuration may name a platform dataset but never another user's private one).
4. **The browser-boundary test failed**: browser code imported types from the BFF module. A types-only module now sits between them.
5. **Two existing trade-management tests timed out in one full run** while I was rebuilding the frontend at the same time. Alone, and in the clean full run, they pass.
6. **One root-unit password-hashing test timed out once** under the same kind of load. It passes in the clean run.
7. **My first worker-role test fixture was wrong** (system script only). The deployment provisions the worker role with both scripts; with that, the generic grants apply and no role-script change was needed.
8. **Existing tests changed:** seven migration-count pins (66 → 67); route counts and lists in three contract and allow-list tests; the screen list; the contract harness (a double for the quant routes); the tenancy sweep's reviewed lists. No assertion was weakened.

## 6. What these tests establish

| Level | State |
|---|---|
| Implemented and unit tested | the quant engine, validation, lifecycle, intake |
| Real PostgreSQL | the data model, ownership, the worker cycle, reproducibility |
| Real Redis, real Docker | regression suites only; R5 uses neither |
| Browser | the Quant Lab workflow |
| Real market data | **none** |
| Real strategy evidence | **none** |
