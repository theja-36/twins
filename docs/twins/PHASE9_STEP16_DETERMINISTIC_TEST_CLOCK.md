# Phase 9, step 16: one clock per paper trade; deterministic test time (27 November 2026)

**Owner's instruction** (27 Nov, relayed by the coordinator): "Investigate the two-clock issue and make test time deterministic without changing correct production timestamp behaviour."

Branch `feat/p5-step16-test-clock`, on top of step 15. It lives in worktree `.claude/worktrees/p5-step15`; its files are disjoint from step 15's (see the commit plan).

**Status:** repository only. No migration. Nothing deployed, nothing committed.

## 1. Investigation

The rows of one paper trade took their times from two clocks.

| Row | Time column | Clock before step 16 |
|---|---|---|
| Entry and exit orders | `paper_orders.created_at` | database `now()` (column default) |
| Fills | `paper_fills.filled_at` | database `now()` |
| Position | `paper_positions.opened_at` | database `now()` |
| Position close; outcome | `paper_positions.closed_at`, `trade_outcomes.closed_at` | the execution's clock (`eval.now`, else `new Date()`) |
| Outcome opening | `trade_outcomes.opened_at` | copied from the position, so the database clock |

**Production callers** (`apps/api/src/userOps.ts` and the worker's `mgmtDeps`) give the execution no clock, so both clocks are the wall clock of the same host. In production a trade's times are correct; they differ only by the database container's skew, measured at 1–2 ms in step 9.

**Tests** inject a fixed clock (Monday 6 January 2031, 10:30 IST). There, one trade opened at the real date and closed in 2031. Three consequences:

| # | Consequence |
|---|---|
| 1 | A resting order's time-to-live (`t − order.createdAt`, `packages/execution/src/monitor.ts`) saw every order as years old and expired it on the first pass. Three suites and both crash children worked around this with `orderTtlMinutes: 1e9`. One comment said so: "the fixtures' clock is in 2031 while orders are stamped with the real time". The TTL path could not be tested. |
| 2 | The learning engine read a trade's regime at its recorded opening, the wrong instant. Step 14's workflow-7 test had to date its synthetic bars to the real calendar. Step 15 removed that need (the regime recorded at decision time), but the timestamps themselves stayed wrong. |
| 3 | A trade's holding time in tests was about four years. |

## 2. The fix

**Store** (`packages/database/src/stores/executionStore.ts`):
- `createPaperOrder`, `insertPaperFill`, `createPaperPosition` and `createPaperPositionOnce` accept an optional event time (`createdAt`, `filledAt`, `openedAt`).
- The column is written as `coalesce(<time>, now())`: a given time is stored exactly; none means the database's `now()`, as before.

**Execution** (`packages/execution`):
- `injectedTime(d)` returns `d.eval.now()` only when a clock was injected, else `null`.
- It is passed for the entry order, every fill, the position, and the exit orders (automatic exits in `monitor.ts`, the trader's in `manual.ts`).

**Production is unchanged.** No production caller injects a clock, so every production row is still stamped by the database's `now()`, as a test proves. No migration; no column, default or constraint changed. The existing `trade_outcomes_time_check` (`closed_at >= opened_at`) now holds on one clock in tests too.

**Workarounds removed:** `orderTtlMinutes: 1e9` is gone from stage07, stage07Concurrency, the shared execution fixture and both crash children. The suites now run the real 30-minute time-to-live. The shared fixture's committed-exit helper stamps its rows on the fixture clock it represents.

## 2b. A latent fault the one clock exposed (found by the full regression, fixed)

**The fault:** `syncPosition` named a closed position's exit reason after "the last exit order by `(created_at, id)`". With a partial TARGET exit and a final STOP exit on one fixed clock, both orders have the same `created_at`, so the random `id` chose. stage07 then failed about half the time, recording TARGET_HIT for a position closed by its stop. In production the two orders' times differ, so the reason was right in practice, but the rule depended on that.

**The fix:** every path that fills an order passes that order to the sync (`filledOrderId`), and the closing reason is the reason of the exit order whose fill closes the position. The paths are:
- `fillOrder` through `healEntryFill`;
- the monitor's exit and resting-order passes;
- the trader's manual exit and its completion.

Only a repair pass that knows no order falls back to the time order. Evidence: the stage07 case passed 6 of 6 repeats after the fix (2 of 4 before). Two further repeats timed out under a machine load of 14 while the browser suite ran; they are not counted.

**The concurrency test, corrected:** `stage07Concurrency` inserts "a later fill whose worker died" directly. Those inserts now carry the fixture clock in their real sequence (NOW + 1 s, + 2 s, + 3 s). Before, they took the database clock while the engine's fills took the fixture clock: the same two-clock split, inside one test.

## 3. Proof

`tests/integration/trading/deterministicClock.test.ts` (real PostgreSQL):

| Test | What it proves |
|---|---|
| One clock | Under the fixed clock, a full trade's orders (entry and exit), fills, position open and close, and outcome are all at 2031-01-06T05:00:00Z. |
| TTL | A resting BUY limit (99, inside the plan) is ACCEPTED at the clock. It is still ACCEPTED 4 minutes later and EXPIRED ("order time-to-live passed") 6 minutes later, under a 5-minute TTL. No position is created. |
| Production unchanged | <ul><li>The API's and the worker's execution deps carry no clock (source check).</li><li>`injectedTime` is `null` for them.</li><li>Rows written without a time carry the database clock (between two `clock_timestamp()` readings), not the fixture's.</li></ul> |

**Negative control:** with `injectedTime` forced to `null` (the code before the fix), all three tests fail. The first fails on rows stamped 2026-11-27; the second on the order's creation time. The file was restored and checked.

Also: the full integration suite on a fresh database runs without the `1e9` workarounds (see the regression record).

## 4. Not changed, by design

These stay on the database clock in both production and tests:
- bookkeeping columns: `updated_at` on every table, and `created_at` of execution requests and position events;
- audit rows.

They record when the database wrote a row, not when a trading event happened.
