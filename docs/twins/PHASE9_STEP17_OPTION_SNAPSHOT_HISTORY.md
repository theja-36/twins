# Phase 9, step 17: option-quote snapshot history (GR-12 / B-04, 27 November 2026)

**Owner's instruction** (27 Nov): "Complete the remaining Phase 5–9 and production-readiness requirements." GR-12 was the open P1 data item: "scheduled chain and quote snapshots… snapshot series stored".

Branch `feat/p5-step17-option-snapshots`, worktree `.claude/worktrees/p5-step17`, on top of steps 15–16.

**Status:**
- Repository only. Migration 0094 has run on a throwaway test database only.
- The cycle is OFF by default. Nothing deployed, nothing committed.

## 1. The gap

The owner feed writes ONE option-quote snapshot (`owner-feed.option-quotes.json`) and overwrites it. Two analytics built in step 7 need history:

| Analytic | Needs | Before step 17 |
|---|---|---|
| OI buildup | two observations of a contract | could never be calculated |
| IV rank | 60 past observations | could never be calculated |

On the live feed both were UNAVAILABLE for good.

## 2. What is built

| Part | What |
|---|---|
| `packages/shared/src/options/snapshots.ts` (`option-snapshot-v1`, pure) | One feed document becomes the stored record: <ul><li>each contract's premium, open interest, IV, bid, ask and volume, as given (a bad value is null, never repaired);</li><li>each chain's reference IV, under one rule (`chainReferenceIv`: the first contract in key order with a provider IV), which the current view uses too.</li></ul> A document without a data time, or with no valid contract key, is refused with the reason. |
| Migration 0094 `market_option_snapshots` | <ul><li>Platform market data (no user, no row-level security, like `opportunity_candidates`).</li><li>Append-only (no update, delete or truncate), so the role script grants SELECT and INSERT only.</li><li>Unique per file on the content hash AND on the data time, so a snapshot is stored once.</li><li>Checks on the version, file name, size and counts.</li></ul> |
| `packages/database/src/stores/optionSnapshotStore.ts` | `recordOptionSnapshot` (STORED or DUPLICATE), `optionSnapshotBefore` (the previous observation), `optionIvHistory` (reads the small `chain_iv` column only), `optionSnapshotCoverage` |
| `services/worker/src/optionSnapshots.ts` | The cycle. **Provider-free**: it reads the local file, stores it once per data time, and never writes, moves or renames the file. It refuses a symbolic link, a file over 16 MB, an unreadable file, or invalid JSON. |
| Worker wiring | `TWINS_OPTION_SNAPSHOTS_ENABLED` = `true` or `false`, strict, **default off**. `TWINS_OPTION_SNAPSHOT_FILE` is an absolute `owner-feed.<kind>.json` path; the repository launcher sets it for the worker. `TWINS_OPTION_SNAPSHOTS_INTERVAL_MS` runs from 60 000 to 3 600 000, default 300 000. |
| API (`GET /quant/options-analytics`) | <ul><li>OI buildup compares each contract with the stored snapshot just BEFORE the current file's data time.</li><li>IV rank ranks the chain's reference IV against the stored history (365 days, at least 60 observations).</li><li>The view carries `history`: count, first, last, and the previous observation used.</li><li>Without database history, the answer is exactly as before.</li></ul> |
| Browser | The relay schema carries `history`. The Market panel says how much history is stored and which earlier snapshot OI buildup compared with, or that none is stored yet. |

## 3. Proof

All synthetic (FIXTURE), on throwaway databases.

| Suite | Result |
|---|---|
| `tests/unit/options/optionSnapshots.test.ts` | 8/8: the record, no repaired values, the refusals, the chain IV rule, the strict configuration |
| `tests/integration/ops/optionSnapshots.test.ts` (real PostgreSQL, 95 migrations) | 5/5. <ul><li>Off: nothing read or stored.</li><li>STORED once. The same file again is a DUPLICATE; so is a rewrite at the same data time. A newer snapshot is STORED. Invalid JSON and a missing file store nothing.</li><li>Rows are append-only and their checks refuse a bad version or file name.</li><li>With two snapshots, OI buildup is CALCULATED for all 4 contracts. Without history, it is unchanged ("needs two observations").</li><li>With 61 stored IVs, IV rank is AVAILABLE (rank 100 for the window's highest IV).</li></ul> |
| `tests/unit/api/feedAnalytics.test.ts` | 8/8 (the view, its strict relay schema, lineage) |
| Tenancy sweep, schema, ops and contract integration | 18 files / 199 tests |

## 4. For the owner

- **Switching it on** (`TWINS_OPTION_SNAPSHOTS_ENABLED=true` on the worker) stores rows in the live database. It is a deploy change, so it needs your yes, with migration 0094.
  - The cycle calls no provider.
  - It records only what the feed already wrote.
  - A history accumulates only as fast as the feed file is refreshed. Today that is by hand, since the scheduler is off (A-4).
- **IV rank stays UNAVAILABLE on Kite** whatever the history: Kite's chain carries no IV. Model IVs need the risk-free rate (D9).
- **Retention:** the table grows by one row per feed refresh. A purge belongs to the retention schedule (GR-13, which needs your policy).
