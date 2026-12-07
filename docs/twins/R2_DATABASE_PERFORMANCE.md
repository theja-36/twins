# R2 database performance

## 1. Method

### Database and data

- **A disposable database, `twins_perf`,** on the local `twins-pg-fresh` container (PostgreSQL 16, Docker Desktop on Apple M4, default `shared_buffers`). It was migrated from the repository and given the real role scripts.
- **The synthetic data** was bulk-loaded with triggers and FK checks off for the load only; every CHECK constraint still applied. Script: `scratchpad/r2/perf-load.sql`.
  - 2,002 users. One **heavy trader** holds 10 % of every table, one admin, the rest normal traders.
  - 200,000 decisions, 200,000 paper positions (30 % open) and 200,000 paper orders.
  - 300,000 news collection runs spread over 90 days.
  - 100,000 source approvals, 1,000 of them pending.
  - Later probes added 200,000 integration test runs and 100,000 more accounts.

### Running the queries

- **Every query is the exact runtime statement** from `packages/database/src/stores/*`, with the API's limits.
- **Every query runs as the real runtime role** (`app-role.sql` + `system-role.sql`, NOBYPASSRLS), bound to a user. The row-level-security predicate is therefore part of every plan, as in production.
- `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, 7 runs per query; the median is reported. Harness: `scratchpad/r2/perf-measure.mjs`; raw results: `perf-before.json`, `perf-final2.json`, `perf-q10.json`, `perf-accounts100k.json`, `perf-after0059.json`.

### How an index was chosen

An index was added only when the measured plan showed one of two things. Either the query scanned or sorted rows the result does not need, and the cost grew with **other tenants'** data; or a sort over all of the caller's rows that the index order removes. Everything else is recorded with its reason, in section 4.

## 2. Results (median ms; "buffers" = shared hit + read in the last run)

| Query (runtime role, RLS in force) | Before | Before plan | After | After plan | Buffers |
|---|---|---|---|---|---|
| Q1 positions list, heavy trader | 16.22 | Sort > **Seq Scan** | 0.13 | Index Scan (`paper_positions_user_opened_idx`) | 5,811 → 204 |
| Q1 positions list, light trader | 0.21 | Sort > Index Scan | 0.14 | Bitmap (new index) + Sort of 90 rows | 345 → 94 |
| Q2 OPEN positions, heavy | 2.65 | Sort > Bitmap (`(status, user_id)`) | 0.22 | Index Scan, no sort | 590 → 696 (see note) |
| Q2 OPEN positions, light | 0.06 | Index Scan | 0.06 | unchanged | 29 → 29 |
| Q6 orders list, heavy | 7.08 | Sort > Bitmap (`(user_id, idempotency_key)`) | 0.10 | Index Scan (`paper_orders_user_created_idx`) | 861 → 205 |
| Q6 orders list, light | 0.12 | Sort > Bitmap | 0.11 | Bitmap (new index) + Sort | 96 → 95 |
| Q7 decisions list, heavy (store form, with the invalidation join) | 6.23 | Sort > Bitmap (`user_decisions_user_idx`) | 0.10 | Index Scan (`user_decisions_user_created_idx`) | 615 → 203 |
| Q7 decisions list, light | 0.10 | Sort > Bitmap | 0.11 | unchanged shape | 95 → 95 |
| Q4 news usage aggregate, **light** trader | 14.77 | **Seq Scan** of all 300,000 runs | 0.12 | Bitmap (`news_runs_user_started_idx`) | 6,668 → 139 |
| Q4 news usage aggregate, heavy | 22.35 | Seq Scan | 9.79 (index) → **1.77** with the R2-E month bound | Bitmap | 6,668 → 694 |
| Q8 deep page (row 15,000), heavy — keyset | — | — | **0.11** | Index Scan | 207 |
| Q8b the same page by OFFSET 15000 (comparison only; the API has no offset) | — | — | 13.07 | Sort > Bitmap | 729 |
| Q9 positions API page 1 (newest first), heavy | — | — | 0.15 | Index Scan (backward) | 208 |
| Q9 orders API page 1 (newest first), heavy | — | — | 0.14 | Index Scan (backward) | 209 |
| Q3 accounts of a user, 2,001 accounts | 0.07 | Seq Scan | 0.08 | (no index yet) | 28 → 28 |
| Q3 accounts of a user, **102,001** accounts | 3.58 | Seq Scan | **0.04** | Index Scan (`accounts_user_created_idx`, 0059) | 1,365 → 6 |
| Q10 test runs of an instance, 200,000 runs, light / heavy | 5.16 / 8.16 | Sort > **Seq Scan** | 0.10 / 0.06 | Index Scan (`integration_test_runs_instance_created_idx`, 0059) | 2,276 → 96 / 26 |
| Q5 admin pending-approvals queue | 0.57 | Bitmap (partial `news_appr_one_open`) + Sort of 1,000 | 0.51 | unchanged | 1,015 |
| C1 control: runs of an instance | 0.08 | Index Scan (`news_runs_instance_idx`) | 0.07 | the planner now picks `news_runs_user_started_idx`; same cost | 56 → 57 |
| C3 control: position by decision | 0.06 | unique index | 0.06 | unchanged | 9 → 11 |

**Notes on the results:**
- **Q2 (heavy):** it reads about 100 more buffers but is 12× faster. The new index returns rows already in list order and filters `status`, instead of fetching every open row and sorting it.
- **C1:** the planner's choice changed with equal cost at this volume. If, at much larger volume, one instance holds a small share of a user's runs, the planner can still choose `news_runs_instance_idx` (it was not dropped).

## 3. Write cost (index maintenance)

Twenty-thousand-row bulk inserts into each table, in rolled-back transactions, 5 runs each (`scratchpad/r2/perf-write.sql`):

| Table | Median without the 0058 index | Median with it | Per row |
|---|---|---|---|
| paper_positions | 236 ms | 411 ms | +~9 µs |
| paper_orders | 273 ms | 627 ms | +~18 µs |
| user_decisions | 236 ms | 420 ms | +~9 µs |
| news_collection_runs | 496 ms | 580 ms | +~4 µs |

The timings are **noisy**: individual runs varied 2–3× under Docker on macOS. Read them as an upper bound on the order of magnitude. Application inserts are single-row transactions dominated by their triggers and the bind door, so a few microseconds per row is not material.

The 0059 tables are written rarely: an account once per user, a test run per manual click.

## 4. The audit's 24 candidates, one by one

The audit listed 24 objects with a `user_id` column but no `user_id`-led index. They are 21 base tables, `twins_txn_identity` and 2 views. Each was traced to its actual queries (`rg` over the stores), not judged by its columns.

| Candidate | Actual access path | Decision |
|---|---|---|
| `paper_positions` | owner list `user_id [, status] order by opened_at, id` | **Index added (0058)**: Q1/Q2 |
| `news_collection_runs` | per-user usage aggregate `where user_id` | **Index added (0058)**: Q4 |
| `accounts` | `where user_id order by created_at, id` | **Index added (0059)**: inconclusive at 2,001 rows (0.07 ms), 3.58 → 0.04 ms at 102,001 |
| `integration_test_runs` | `where instance_id … order by created_at desc` — **only the PK existed** | **Index added (0059)**: Q10. It is instance-led, not user-led: the query filters by instance. |
| `paper_fills` | by `(order_id, filled_at)`, and joins through `paper_orders` | No: the existing index serves it |
| `paper_position_events` | by `(position_id, at)` | No: existing index |
| `integration_events` | by `(instance_id, created_at desc)` | No: existing index |
| `marketplace_lifecycle_events` | by `(installation_id, created_at desc)` | No: existing index |
| `news_ingest_errors` | joined through runs by `(run_id, created_at)` | No: existing index |
| `integration_credentials` | by `instance_id` (unique partial and composite) | No: existing indexes |
| `telegram_connections` | by `instance_id` (unique) or `public_ref` (unique) | No |
| `news_source_approvals` | owner: by `instance_id` (partial unique leads with it); admin queue: partial index, Q5 0.57 ms | No |
| `news_collection_items` | PK `(run_id, news_evidence_id)` | No |
| `decision_invalidations` | by `decision_id` (unique) | No |
| `user_capital_profiles`, `user_risk_policies` | by `(account_id, effective_from)` | No: account-led index exists |
| `user_execution_permissions` | PK `(account_id, mode)` | No |
| `ai_budget_reservations`, `news_budget_reservations` | door-only, by `run_id` (unique) / `created_at` | No |
| `performance_snapshots`, `broker_connections` | no runtime reader or writer | No: nothing to serve |
| `twins_txn_identity` | keyed and policed by `xid` | No: a `user_id` index would serve nothing |
| `account_portfolio_facts`, `paper_position_fill_check` | views over indexed base tables | n/a. Not separately measured: the per-account subqueries use `(status, user_id)` and, from 0058, `(user_id, opened_at, id)`. |

**Two tables outside the list gained an index** because their hot list sorted every row the user owns: `paper_orders` and `user_decisions` (both 0058). They already had a `user_id`-led index, but not in list order.

**Indexes deliberately not dropped:** `paper_positions_open_idx`, `user_decisions_user_idx` and `news_runs_instance_idx` still serve other queries (the light-user OPEN list, the PENDING lists, the per-instance runs).

## 5. Queries and connections (R2-E)

| Item | Finding | Change |
|---|---|---|
| Unbounded lists | No session route returns an unbounded list. Lists are capped (≤ 200 API, ≤ 500 store); per-parent child lists (events, fills, approvals) are bounded by the parent. | — |
| **Truncated lists in background cycles (R2-D01 / R2-D02, defects)** | The position monitor read the **oldest 200** OPEN positions and the oldest 200 working orders per user. Four position look-ups scanned the **oldest 500** positions and picked one in memory. A trader's newest positions became invisible to stop/target management and to fill healing once those counts were passed. Reproduced on real PostgreSQL before the fix: 200 of 201 OPEN positions examined, and `reconcilePosition` returned `null` for the 600th position. | The monitor iterates **every** OPEN position and working order in bounded keyset pages (`eachPaperPosition`, `eachPaperOrder`). Look-ups use the exact indexed `getPaperPosition` / `getPositionForDecision`. `tests/integration/trading/r2MonitorPaging.test.ts` now passes. |
| N+1 | The positions route read a mark price once **per open position**. | One read per **instrument** per request, at one clock instant (`apps/api/src/userOps.ts`). The marks are identical: same provider, same freshness rule. |
| News usage aggregate | Each aggregate was already month-bounded inside a FILTER clause, but WHERE had only `user_id`. | The same month bound was added to WHERE. The result is identical: checked over 2,001 users, with 254,057 older rows excluded and 0 mismatches. Heavy-user cost 9.79 → 1.77 ms. |
| Pagination | Decisions, orders and positions are capped at 200 with no way to reach other rows. | Keyset cursors (section 6 and `R2_MIGRATION_AND_COMPATIBILITY.md`) |
| Pool sizing | API 10 (`pg` default, shared pool), worker 10, scheduler 1 + 3, approval bot 3, runner 2. Each `withUser` call holds a connection only for its one transaction. The API role has `statement_timeout 30s`, the bot 10 s. | No change. The total (about 29) is far below PostgreSQL's default `max_connections` of 100. |

## 6. Cursor pagination: cost

A keyset page costs the same at any depth: Q8 is 0.11 ms at row 15,000, against 13.07 ms for the same page by OFFSET. Every cursor equals its index order, `(ordering timestamp, id)`. The timestamp travels as integer microseconds, so rows sharing a millisecond are neither skipped nor repeated (tested with groups of 5 rows sharing one microsecond, and neighbours 1 µs apart).

## 7. Limitations (stated, not hidden)

- **The data is synthetic and the distributions are simple:** uniform timestamps, one heavy trader. Real skew may favour different plans.
- **One machine.** Docker Desktop on macOS, default `shared_buffers` (128 MB); some runs read from the OS cache. Production hardware and settings will differ in absolute numbers, not in plan shape.
- **Write-cost figures are noisy** (section 3).
- **Not measured:** `account_portfolio_facts` under volume, and lock wait times under real concurrent traffic during an index build. Build locking was verified functionally in `migrationUpgrade0058.test.ts` test 4.
- **No production-scale or staging measurement** was made; there is no access by rule.
