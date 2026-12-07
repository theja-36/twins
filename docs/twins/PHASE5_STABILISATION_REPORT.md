# Phase 5, stabilisation: steps 1–5 (27 November 2026)

*Owner's Master Execution Directive, Stage 2. It follows the [Phase 4 acceptance audit](PHASE4_ACCEPTANCE_AUDIT.md) and works through its plan (§7), steps 1 to 5. This is engineering work in the repository only:*
- *nothing is deployed, committed or pushed;*
- *nothing on :3180 was restarted or changed;*
- *no live migration was applied;*
- *the scheduler was not started on :3180.*

*Every test ran on the spare ports 3170/4070 and on test containers. The four kept containers (`twins-pg-local`, `twins-redis-local`, `twins-fpa-pg`, `twins-fpa-redis`) were not touched. Throwaway containers I started were removed afterwards, and `twins-redis-crash` was returned to its stopped state.*

## 1. What was done

| Step | Item | Status | What changed | Evidence |
|---|---|---|---|---|
| 1 | **D-1**: the Operations Centre read the platform as FAILED because of dead process rows | **TESTED** (repository) | **Root cause:** the API had no signal handler, so `pkill` (restart-api, up, down) ended it without its final STOPPED beat. A row killed by a reboot stays RUNNING the same way. **Fix:** (a) `apps/api/src/shutdown.ts`: on SIGTERM or SIGINT the server closes, which writes STOPPED; a hung close, or a second signal, exits anyway. (b) `replacedInstances` (`packages/shared/src/ops/health.ts`): an instance that a later start of the same component replaced, and that is no longer beating, is history. The workers view (`opsApi.ts`) lists it under `previous` (count plus the 10 most recent) and leaves it out of the health. The newest instance of a component is never replaced, so a component that is really down still reads FAILED. (c) `listHeartbeats` reads up to 500 rows (it read 100, ordered by component, so many API rows would have pushed the worker's rows off the page). (d) The screen folds "Earlier instances: N (replaced by a later start; not counted in the health)". (e) The relay schema accepts `previous`, as an optional field. | Unit: `replacedInstances.test.ts` 10/10. It reproduces the live shape (worker 98766 HEALTHY, worker 17480 dead, worker state FAILED before the fix) and covers shutdown on SIGTERM and SIGINT, the grace timeout, a second signal and error-name-only logging. Integration: `r3OpsApi` 10/10, with a new D-1 case on the real API and real roles. **Negative control:** with the fix removed, the new case fails. The ops contract test `r3OpsShapes` 14/14 parses the real output with the updated strict schema. Frontend unit `ops.test` 14/14 (new fold test). Browser: the `operations` spec opens the fold before its axe check (§3). |
| 1b | **D-4**: no ops alert could fire on :3180 | **TESTED** (repository); **live needs the owner's yes** | The scheduler gains a **provider-free mode** (`TWINS_SCHEDULER_PROVIDER_JOBS=off`, `services/scheduler/src/jobPolicy.ts`). Every job that leads to an outside provider call (today `market_bars_enqueue`, the Yahoo fetch) is registered DISABLED: published, never fired, never caught up. A non-empty watchlist is refused, and any value other than on or off is refused. Ops alerts, retention, risk-decision expiry and the circuit-breaker evaluation run as before. The launcher gains `scheduler [status\|on\|off --reason]`, recorded like the pipeline switch. Once on, the next `up` starts the scheduler, always provider-free, with the opportunity enqueue off and no pipeline or feed settings. `status` reports which mode is running, or a scheduler it did not start. The alert evaluator already judged each component by its newest instance, so dead rows raise no alert (new integration case). | Unit `providerFree.test.ts` 5/5. It checks that every `market_data` schedule is on the provider list, so a new provider job cannot slip past the switch. Integration `r3Scheduler` 13/13 (new: a replaced dead instance raises no alert). **Real run:** the scheduler ran provider-free for about 10 s against the test database and test Redis. Its log: "market_bars_enqueue is DISABLED; no job leads to an outside provider call", risk housekeeping scheduled, then a clean SIGTERM shutdown. |
| 2 | Route × role × theme sweep in the suite; console errors fail it | **TESTED** | `frontend/e2e/routeAccess.spec.ts` covers 47 routes × TRADER/ADMIN × light/dark. The role gate must match the access table `e2e/fixtures/routeAccess.json` exactly. The theme must be applied, with no sideways scroll at 1280 px, **no console or page error and no failed relay call**. `src/nav/registryAccess.test.ts` ties the table to the registry and to the owner's two rules: no administration screen for a trader, no private trading screen for an administrator. | Unit 3/3; browser: §3. |
| 3 | **D-5**: playbook detail gate | **TESTED** | `/strategies/[id]` now takes the list's gate (administrators), matching the API (D33). A trader gets "Not available to you", and the page no longer calls the API. The `strategies` spec asserts the heading and that no playbook request is made. | Browser §3; the access table says `{TRADER: false, ADMIN: true}`. |
| 3 | **D-6**: missing app icon | **TESTED** | `frontend/src/app/favicon.ico`: a plain 32 px mark (accent-blue rounded square, white T), 172 bytes. The middleware already exempts `/favicon.ico`. | The route sweep fails on any console error (§3). |
| 3 | **N-1**: `r2LoginBoundary` depended on list order | **TESTED** | When the list says it is `truncated`, the test checks the total instead of looking for the new user. Otherwise it looks for the user by email. The no-hash assertions are unchanged. | `r2LoginBoundary` 14/14 on the reused `twins_ci` (610 users), where it had failed. |
| 3 | **D-3**: secret-scan gate red | **BLOCKED: owner decision** | No change. I prepared two changes: give frontend test files (`frontend/e2e/`, `*.test.ts(x)`) the same exemption from the low-confidence patterns that `tests/` and `docs/` already have, and allow-list the three exact synthetic values with reasons. The safety layer of this session **refused** the change as weakening a security control. That is the owner's call, so the scanner is untouched. The backend unit suite stays at 1 failure until the owner decides (§4). | `scripts/ci/secret-scan.mjs` unchanged (`git diff` empty). |
| 4 | **R-1**: the API and worker ran from the working tree | **TESTED** (repository); **using it needs the owner's yes** | Launcher `build-backend`: it copies ONE COMMITTED state (`git archive HEAD` of apps, services, packages, adapters, scripts, infrastructure and the root manifests) plus the installed node_modules, whose workspace links are relative. The copy goes to `~/.twins-local/backend` with a BUILD_INFO naming the commit, and the previous copy is kept as `backend.prev`. It is **refused while the runtime code has uncommitted changes**. Once a copy exists, the services, migrations, role scripts, `verify-db` and `pending-migrations` all use it. Without a copy, nothing changes. `status` now says where the backend runs from and warns: "with UNCOMMITTED runtime changes: a restart would ship them". | Refusal on today's dirty tree: exit 1, nothing written. **Success path in a throwaway local clone**, with HOME pointed at the scratchpad (`~/.twins-local` never touched): BUILD_INFO "built … from f3e3b69 (committed; …)", 348 MB. In the copy, `@twins/database` resolves to the copy's own `packages/database`, and the API module loads. The clone was then deleted. |
| 5 | Crash and queue recovery suites | **TESTED** | No code change. The two suites the audit left NOT TESTED ran on a fresh throwaway database (90 migrations) with `twins-redis-crash` on 16379. That is the container the BullMQ Docker case requires by name; it was started for the run and stopped again. | **21/21**: `crashRecovery` 1/1; `r3BullmqLocks` 9/9, including Redis paused for 4 s mid-stream and a server-side connection kill; `executionCrashRecovery` 3/3; `outcomeCrashRecovery` 6/6; `researchCrashRecovery` 2/2. |

## 2. Found on the way (recorded, not yet changed)

- **The scheduler also owns housekeeping.** Risk-decision expiry and the periodic circuit-breaker evaluation run only in the scheduler. Breakers are still **enforced** at sizing and approval (`breakerGate` evaluates on demand). On :3180, however, **20 risk decisions are still PENDING** (the newest version of each; the oldest is from 21 Nov; read-only count of 27 Nov). Nothing expires them while the scheduler is off. Turning the provider-free scheduler on (D-4) also restores this. The launcher's note says so.
- **The relay schema caps `processes` at 100.** Before D-1, the live table would have reached that limit after about 11 more restarts. The Operations Centre's workers section would then have failed its parse. The fix returns only the current instances.

## 3. Regression (27 Nov 2026)

<!--REG-->
| Check | Result |
|---|---|
| Backend type check (`tsc -b`) | 0 errors |
| Backend lint | 0 errors |
| Backend unit (15 new) | 5 386 passed / 1 failed (the secret-scan gate, D-3, owner decision A-1) |
| Frontend type check / lint | 0 / 0 |
| Frontend unit | 824 passed / 0 failed (4 new) |
| Frontend production build | OK |
| Browser suite, spare ports 3170/4070, stub API (36 spec files incl. the new `routeAccess`, 35.3 min) | **1 240 passed / 0 failed / 0 flaky**; `routeAccess` 4/4 (47 routes × 2 roles × 2 themes, no console error); `operations` 19 (axe with the earlier-instances fold open); `strategies` 19 |
| Integration, full suite on a FRESH throwaway database (90 migrations) | **1 941 passed / 1 failed / 57 skipped** (skipped: the guarded crash and rehearsal suites, run separately). The failure is `marketFeedScope` "housekeeping is for everyone": a 20 s timeout. It is pre-existing (it also timed out in the audit, before any Phase 5 change). Those two cases run the full evaluation and decision cycles over every row in the database. **Fixed** with a 60 s budget for those two cases only, assertions unchanged. Re-run alone: **2/2** (12.3 s and 1.3 s). |
| Crash and recovery (fresh database + `twins-redis-crash`) | 21 / 21 |
<!--/REG-->

### 3b. Final regression after the priority 2 fixes (27 Nov 2026, 15:19–16:27 UTC, main checkout)

Run on a fresh throwaway database (`twins-p5s-*`, 90 migrations). The browser suite ran on spare ports 3170/4070. The two failures of the first run are resolved at their root causes:
- **The secret-scan gate:** D-3 fixtures rewritten; the scanner is unchanged.
- **`marketFeedScope`:** the cycles evaluate every active account. The tests now scope to their own users with `scope.users`, and the 60 s budget is gone.

| Check | Result |
|---|---|
| Backend type check (`tsc -b`) / lint | 0 / 0 (lint now ignores the local `.claude/` tool folder, which holds other worktrees) |
| Backend unit | **5 400 / 5 400** |
| Integration, full suite | **1 944 passed / 0 failed**; 57 skipped (the opt-in crash, rehearsal and Docker-sandbox suites, which need `TWINS_CRASH_TEST`, `TWINS_REHEARSAL` or a sandbox image; not rerun here) |
| Frontend type check / lint | 0 / 0 |
| Frontend unit | **824 / 824** |
| Browser suite (1 240 tests, 52.4 min, one worker) | **1 240 passed / 0 failed / 0 flaky** |

### 3c. Latent defects the step 10–12 runs exposed (27 Nov 2026, fixed at their root causes)

The same suites run on the step 10 worktree failed twice, in code untouched since f3e3b69. Neither failure appeared in the main checkout's run. Both were reproduced on purpose before fixing.

1. **A migration deadlocked by autovacuum** (`migrationUpgrade0058`, `40P01`).
   - **What happened:** the PostgreSQL log named the other session: `autovacuum: ANALYZE public.audit_events`. drizzle applies every pending migration in ONE transaction. That transaction had already GRANTed on `audit_events` (rewriting its catalog row, with no table lock). ANALYZE took its lock and waited for the transaction. The transaction's `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` then waited for ANALYZE.
   - **Reproduced** on plain PostgreSQL 16.15 with GRANT, ANALYZE and ALTER: the same error.
   - **Live impact:** the same could happen on a live `up`. It fails closed (the whole upgrade rolls back), but `up` stops.
   - **Fix:** `migrateWithRetry` (`packages/database/src/migrateRetry.ts`) retries only a deadlock, at most 3 attempts, and logs each retry. This is PostgreSQL's documented remedy, and safe because the abort rolled back every pending migration. It is used by `npm run db:migrate`, the canary and the 19 test files that migrate scratch databases.
   - **Proof:** `migrateDeadlockRetry` builds the deadlock inside a real migration. Plain `migrate` fails with 40P01 and applies nothing; the helper completes it in 2 attempts, exactly once. Unit tests 3/3.
2. **A recovered intake row was not due by the database clock** (`durableIntake`).
   - **The defect:** the claim decides "due" by the DATABASE clock, on purpose. But lease recovery wrote `available_at` from the reconciler's APPLICATION clock.
   - **Measured:** the test database runs 1–2 ms behind this host. So a row recovered "for immediate retry" was unclaimable for that long, and the test's immediate retry found nothing. In production it means a needless delay.
   - **Fix:** a recovered row is due at `least(reconciler time, database now())`.
   - **Proof:** a new case with the reconciler's clock a minute ahead. It fails without the fix (`due: false`) and passes with it. `durableIntake` 21/21.

3. **A unit test without margin for its own work** (`paperPaging`, "a backend older than R2", timed out at 5 s in the step 12 frontend run).
   - **The cause:** it renders a FULL page of 200 rows in jsdom. That takes 0.8–3.2 s on this machine, and 5.6 s with the CPU starved by a parallel regression.
   - **Not caused by step 6's stress section:** the duration is the same without it, on the main checkout.
   - **Fix:** a stated 15 s budget for that one case; the assertions are unchanged. This is the same remedy as the auth hashing test in 5.7.

4. **Two tests walked every account of a growing shared database** (step 11 run: `userRoutes` analytics and `traderDistribution` timed out at 20 s under load).
   - **The cause:** the cost pattern of 5.6, in two places it had not been removed.
     - The position monitor opens one transaction per active user on every tick, and the pipeline's `trade()` helper calls it four times.
     - `traderDistribution` ran the evaluation cycle unscoped.
   - **Fix:** `monitorPositions(deps, { users })`, test isolation only; production leaves it unset, so monitoring every user in one pass stays the Phase 8 scaling item. `trade()` and `finish(p)` pass their trader; the distribution test scopes the cycle to its own five traders.
   - **Measured** on a database holding 377 accounts: analytics 8.2 s → 0.87 s; distribution 5.1 s → 0.44 s.

5. **A browser-test race: a request from the previous page counted against the page under test** (step 10 run: `control` "linked paper activity" and `insights` "URL manipulation").
   - **The cause:** each test signs in (landing on Home), waits for `networkidle`, then records the session reads while it opens its page. Under load, Home's own P&L read fired after the 500 ms idle window and was recorded as the page's.
   - **Fix:** the recorder counts only from the next main-frame navigation; after it commits, the old document can issue nothing. Same helper in `control`, `insights`, `strategies` and `research`; the assertions are unchanged.
   - **Proof:** each case three times in a row: 3/3.
   - The two error-then-retry tests that failed only on repeats 2 and 3 use a stub user that fails each path ONCE per stub process (by design). They pass on every first run (2/2): an artifact of repeating without a reset, not flakiness.

All five fixes are in the main checkout (Phase 5 set) and in the step 10 to 14 worktrees. Every affected file passes on both databases: main 20 files / 352 tests; step 10 21 files / 373 tests.

## 4. Decisions and approvals waiting for the owner (typed in this session)

| # | What | Why it needs you |
|---|---|---|
| A-1 | **D-3, the secret scan.** Option 1: allow-list the three exact synthetic values with reasons (the scanner's own documented process), and exempt frontend test files from the low-confidence patterns, as `tests/` already is. Option 2: keep the scanner as it is, and rewrite those test fixtures so no secret-shaped literal appears in source. | It changes a security gate. |
| A-2 | **Commit** the Phase 5 work (no push). | Commits need your yes. |
| A-3 | **Ship to :3180**, after A-2: backup, restore-check, then (a) `build-frontend` + `restart-frontend` for D-1's screen, D-5 and D-6; (b) `build-backend`, which pins the commit (R-1), then `restart-api` for D-1's API side. Worker, database, Redis and capture are untouched. | Every restart of :3180 needs your yes. |
| A-4 | **D-4 live:** `scheduler on --reason "<why>"`, then `up`. This starts the provider-free scheduler: ops alerts, retention, risk housekeeping. Expect stale PENDING risk decisions to get EXPIRED versions. Alerts stay on screen (no external destination). | It starts a new loop on :3180. |
| U-1 to U-4 | The live checks with your own sign-ins (audit §6). | Only you can sign in. |

## 5. Priority 2 of the owner's programme (27 Nov 2026, after the reboot and the restore)

Repository work in the main checkout only; :3180 stays on the restore (`~/.twins-local/backend-f3e3b69` + build `zcObz6go…`). Nothing is committed (the owner's yes for local commits has not been typed here), and no live data was changed.

| Item | Status | What | Evidence |
|---|---|---|---|
| D-1 graceful shutdown | **TESTED** | `apps/api/src/shutdown.ts` now has its own test. SIGTERM/SIGINT close the server, so the heartbeat's `onClose` hook (`index.ts:931`) writes the final STOPPED beat before exit 0. A failed close exits 1 and records only the error's class. A hang past the grace exits 1, and a second signal exits at once. The grace has a floor. No stored row is ever rewritten: the only write a stop causes is the stopping instance's own final beat, and the ops view (replaced instances) only reads. | `tests/unit/api/shutdown.test.ts` 6/6 (a real Fastify server with an onClose hook) |
| D-3 secret scan | **TESTED** | Owner's option 2. The six synthetic values are assembled at runtime from plainly fake parts, and the test values are unchanged. The demo database's role passwords are random per run. `scripts/ci/secret-scan.mjs` is UNCHANGED. | 3 021 tracked files, no findings; the gate's test and every test using the values pass |
| D-4 provider-free scheduler | **TESTED end to end** | New: the REAL scheduler process is started as the launcher starts it (`TWINS_SCHEDULER_PROVIDER_JOBS=off`), with every cron at every 5 seconds. Risk housekeeping writes an append-only EXPIRED version for a stale PENDING decision; the ops alerts and the breakers run. The provider job never runs and the market queue stays empty. | `tests/integration/ops/schedulerProviderFree.test.ts` 1/1 (102 s) |
| D-5, D-6 | **VERIFIED in the browser** | On the main checkout's own production build (the live copy untouched): every route for every role opens with no console error (no missing icon, no refused playbook request). | `routeAccess`, `strategies`, `operations`, `hubExperience`: 54/54 |
| The 20 pending risk decisions | **RECONCILED (read-only); expiry behaviour TESTED** | Live: 20 effective PENDING (the raw table's 40 includes each one's sized second version). All are past their 30-minute window: 18 from Telegram option claims, 2 from the legacy `telegram-regex-v3` signal path with the bogus symbol `ONLY`. None is approved-for-review, and no approval card exists. The approval already refuses an expired one. NEW: the internal list and summary carry `validUntil` and `expiryDue`, from the database clock and the same settings as housekeeping, so an expired-but-unrecorded decision no longer reads as live. A read changes nothing. Recording EXPIRED on live is an owner action: A-4 (the provider-free scheduler, now proven end to end), or once with `risk-control expiry run` after its `--dry-run`. | `tests/unit/risk/decisionExpiryRead.test.ts` 4/4; `expiryBreakers` + `riskApproval` 62/62 |
| Cycle timeouts on a growing test database | **ROOT-CAUSED and FIXED** | The evaluation and decision cycles evaluate a candidate for EVERY active account. That is right in production, but in a shared test database it means every account earlier tests left behind. Measured at about 10 ms per account per cycle: 605 accounts take 6.4 s for one candidate. New optional `scope.users` (`accountsInScope`), next to the existing `scope.underlyings`; production leaves it unset. `marketFeedScope`, `r5EndToEnd` and the shared `pipeline()` helper are scoped to their own users. The 60 s budget workaround is REMOVED. | On a database holding 600 unrelated accounts: the old unscoped `r5EndToEnd` fails exactly as in the suite; the scoped tests pass (`marketFeedScope` 11.2 s → 0.46 s; `r5EndToEnd` 179 s → 50 s). `tests/unit/planning/cycleScope.test.ts` 3/3 |
| Auth hostile-hash test | **ROOT-CAUSED** | By design every malformed hash costs one FULL scrypt derivation (no timing shortcut), measured at 0.6–1.8 s each; the test runs six. It now has a stated 30 s budget; the assertions are unchanged. | measured per case |
| Position monitor | NOTE (scaling) | `monitorPositions` also lists every active user each management tick. That is correct, and costs about 1–2 ms per user. Recorded for Phase 8 scaling, not changed. | probe |

**Found and left for later phases:**
- **The legacy signal parser.** `telegram-regex-v3` accepted `ONLY` as an NSE symbol. Symbols should be checked against the instrument reference (Phase 6 ingestion data quality).
- **Load after the macOS 27.2 update.** The system's `Siri AI` process used about 130% CPU continuously, with Spotlight re-indexing. Full-suite timeouts at that load were each reproduced alone and passed with ample headroom.
