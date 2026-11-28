# Phase 8, step 11: the end-to-end canary (GR-11), and finding F-1 (duplicate proposals)

27 November 2026. Owner's Autonomous Completion Directive. Branch `feat/p5-step11-canary` (worktree `.claude/worktrees/p5-step11`), built on the step 10 state.

**Status:**
- Repository only. Nothing is deployed and nothing is committed.
- No migration.
- :3180 still runs the restored Phase 4 build.

## 1. The canary

Requirement GR-11: a scheduled end-to-end canary on an isolated instance, with its result in Operations. It exists to catch silent breakage.

`scripts/ops/canary.ts` drives the platform's own stages, in order, on synthetic data. The result is written to `canary.json`, which Operations reads.

**Isolation** (refused, exit 2, before anything is written):
- The database comes only from `TWINS_CANARY_DATABASE_URL`, and its name must be `twins_canary` or `twins_canary_<suffix>`. A `DATABASE_URL` naming another database is refused.
- The database must hold no user the canary did not create (an `@canary.twins.invalid` address). A live or shared database always has one.
- A process the platform's live-trading guard refuses (`evaluateLiveGuard`: anything but paper or shadow) is refused. The canary also names no decision state: it asks the stop-loss package's `isExecutionEligibleState`, so the repository's safety scans stay unchanged.
- The canary uses its own connection pool. It reads no process-wide configuration and uses no Redis.
- The runtime safety state is read from the canary database's own controls.
- Every price, bar and instrument term is synthetic and in memory. There are no provider, broker or network calls.

**The 13 stages:**

| # | Stage | What must hold |
|---|---|---|
| 1 | isolation | as above |
| 2 | migrations | the database migrated to the repository head; the recorded count equals the journal |
| 3 | accounts | an administrator, and a trader with a paper account, capital profile and risk policy (synthetic; no sign-in possible) |
| 4 | scan | the real opportunity cycle scans a synthetic breakout (FIXTURE bars) and creates its candidate(s) labelled FIXTURE; a trade-path candidate is inserted |
| 5 | research | every candidate is handed out by the real research queue and becomes READY_FOR_DECISION with a supplied synthetic package |
| 6 | admin_approval | the administrator approves through the audited door (GR-05); a second review is refused |
| 7 | distribution_evaluation | the evaluation cycle with the gate set to `required`: only approved candidates are distributed; an unreviewed one is held with nothing recorded |
| 8 | decision | the trade-path decision is QUALIFIED and PENDING the trader's approval |
| 9 | fixture_guard | the scanner's fixture-backed decision is not QUALIFIED, carries FIXTURE_CANDIDATE, and the trader's approval of it is refused |
| 10 | trader_approval | the trader's own approval passes its fresh re-check |
| 11 | paper_execution | the paper position is OPEN |
| 12 | position_management | the first target is taken in part, the stop tightened, then the position closes on the stop |
| 13 | outcome | exactly one outcome row for the closed position |

**What it does NOT prove**, stated in the result's caveats:
- Research agents are not exercised: each candidate carries a supplied synthetic package.
- The trade-path candidate is labelled LIVE inside the isolated database only, so the paper-trade path can run. Stage 9 proves that fixture data itself cannot trade.

**Operations:**
- `GET /admin/operations/canary` returns the last result (fields bounded and sanitised) and the last ten runs.
- The overview has a **canary tile**:

| Canary result | Tile |
|---|---|
| PASSED | HEALTHY |
| PASSED, older than 26 hours | STALE |
| FAILED | FAILED |
| REFUSED | DEGRADED |
| never run, no status directory, or an unreadable file | UNKNOWN (never healthy) |

- The Recovery tab has an "End-to-end canary" frame: the result, the failed stage, all 13 stages and recent runs.

**Running it:** `bash tools/local-persistent/twins-local.sh canary`.
- It starts a throwaway tmpfs PostgreSQL on a random loopback port, runs the canary, writes `~/.twins-local/<instance>/status/canary.json` and removes the container.
- `start_api` now passes `TWINS_STATUS_DIR` to the API, so Operations can read the file. This takes effect at the next deploy.
- The launcher's usage text now prints the whole command list. Before, it stopped at line 21, so `pg-tools` and `build-backend` were never shown.

**Scheduling it is BLOCKED — USER AUTHORISATION REQUIRED.** It needs a host job. A ready template is `tools/local-persistent/com.twins.canary.plist.example`: a LaunchAgent at 18:30 daily, after market close, with install and removal steps in the file. Nothing is installed.

## 2. Finding F-1: one bar, several identical proposals (fixed)

**What the canary showed:** its first runs created two scanner candidates for one instrument, one side and one bar, with the same entry, stop and targets (setups BREAKOUT and PULLBACK).

**Measured on the 19 Nov feed** (read-only replay, 130 slots):
- 29 proposals in all;
- 16 of them sat in 7 same-slot groups, always with identical levels: momentum + pullback 3, breakout + momentum + pullback 2, breakout + pullback 1, breakout + momentum 1.

The detectors predate step 9, and the rank already counted the other setups as agreement. Yet each setup still became its own candidate, so a trader could be offered the same position two or three times.

**Fix, `same-exposure-merge-v1`** (`packages/opportunity/src/scan.ts`):
- Proposals for one instrument with the same side, signal bar, entry and stop are one exposure.
- The strongest is kept: by rank, then a fixed setup order (breakout, breakdown, momentum, reversal, pullback).
- The kept candidate records the others as `same_exposure_merged` evidence (setup, family, rank).
- The others become the skip reason `SAME_EXPOSURE_MERGED`; they are never created.
- Different levels are never merged. Neither are opposite sides.

**The 19 Nov validation, rerun with the fix:**

| | Before (V-1 + V-2) | After F-1 |
|---|---|---|
| Candidates | 22 | **14** |
| Outcomes | STOP_FIRST 4, NO_ENTRY 9, OPEN 9 | STOP_FIRST 4, NO_ENTRY 4, OPEN 6 |
| Lineage | 22/22 | 14/14 |
| Risk-rule refusals | 0 | 0 |
| Held as correlated | 16 | 12 |

The scan screen also now has words for all 20 skip reasons. Step 9's four new ones had been shown raw.

## 3. Tests

All on SYNTHETIC data.

| Suite | Result |
|---|---|
| Unit (`tests/unit/ops/canary.test.ts`) | 7/7: the isolation guard, refusal exit 2 with a REFUSED record, the status writer (last 50 runs), the Operations view (every state, field bounding) |
| Integration (`tests/integration/ops/canary.test.ts`) | 3/3: a fresh run on its own database (13/13), a repeat run, and a refusal once a foreign user exists (nothing written) |
| Operations shapes on the real API (`r3OpsShapes`) | 15/15, including the canary route; `frontend/e2e/fixtures/ops.sample.json` gained the captured canary output |
| Operations screen (`ops.test.tsx`) | 16/16: the canary frame (failed stage, 13 stages, stale / never run / not configured never healthy) and the canary tile |
| F-1 (`sameExposure.test.ts`) | 2/2; the opportunity suite 101/101; `scanEvidence` 4/4 (every reason labelled) |
| The launcher | `canary` as a throwaway verification instance: 13/13; the container removed; the directory removed afterwards |
