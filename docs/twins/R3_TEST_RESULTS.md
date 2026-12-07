# R3 test results (actual)

**Environment:** local and disposable.
- PostgreSQL 16: `twins-pg-fresh`, a brand-new `twins_ci` database migrated with all **64** migrations.
- Redis 7: the integration Redis, plus the dedicated crash-test Redis `twins-redis-crash` on 127.0.0.1:16379.
- The demo stack (`tools/local-demo.sh`: throwaway Postgres and Redis containers) for the real-stack checks.

**Data and providers:** synthetic data only; no staging, production or paid provider was contacted.

**Categories:**

| Category | Means |
|---|---|
| UNIT | no I/O |
| REAL PG | real PostgreSQL under roles built from the real role scripts |
| REAL REDIS | real Redis |
| REAL DOCKER | a real container was paused |
| REAL STACK | real API, worker, scheduler and frontend processes |
| REAL BROWSER | Chromium through the real frontend and BFF |
| STUB | Playwright against the stub backend serving captured real API output |

## 1. Consolidated

| Suite | Category | Result |
|---|---|---|
| Typecheck (`tsc -b`, all project references) | — | clean |
| Frontend typecheck | — | clean |
| Lint, R3 files (root and frontend) | — | 0 errors |
| Root unit (`tests/unit`) | UNIT | **4,578 / 4,578** |
| Frontend unit | UNIT | **471 / 471** |
| Integration, brand-new database, 64 migrations, `TWINS_CRASH_TEST=1`, Docker Redis pause | REAL PG / REAL REDIS / REAL DOCKER | **1,646 passed, 0 failed, 3 skipped** (`envGuard.test.ts`, the same rehearsal guard as R1 and R2); 134 files |
| Playwright (full suite, including `operations.spec.ts`) | STUB / REAL BROWSER (Chromium) | **517 / 517** (11.6 min, rebuilt production standalone) |
| Upgrade at volume: `twins_perf` (102 002 users, 200 000 decisions; about 1 M rows) 0062 → 0063, real migrator | REAL PG | **1.31 s** including process start-up; users and decisions md5 identical; 4 new tables; 64 migrations recorded |
| Real-stack walk (`scratchpad/walk/r3walk.mjs`) | REAL STACK + REAL BROWSER | **6 / 6** (walk) + **2 / 2** (reconcile) |
| Real-stack crash and recovery (worker SIGKILL; scheduler SIGKILL + restart) | REAL STACK | as in §4 |

## 2. R3 suites

| File | Tests | Category | What it proves |
|---|---|---|---|
| `tests/unit/observability/r3Metrics.test.ts` | 7 | UNIT | counters / histograms / quantile window; the series cap and overflow; credential-shaped and free-text labels refused; overhead bound |
| `tests/unit/observability/r3Cron.test.ts` | 14 | UNIT | next / previous fire for the real schedules; IST; AND day matching as node-cron 4; agreement with `cron.validate`; bounded scans; missed-run detection (unaccounted, open, recovered, inclusive window, future slots ignored, MANUAL_REVIEW, undetectable) |
| `tests/unit/observability/r3Health.test.ts` | 8 | UNIT | heartbeat and queue verdicts (progress, not liveness); every alert rule; subject redaction; exchange-calendar parity with the Kite module for a whole year |
| `tests/unit/worker/r3ScheduledSlots.test.ts` | 10 | UNIT | claim-before-run; already claimed; database down → not run; FAILED with the error class; safety skips recorded; the opportunity job id; the API's hook ordering |
| `tests/integration/ops/r3OpsDatabase.test.ts` | 15 | REAL PG | 0063 catalogue (owners, DEFINER, search_path, no PUBLIC); grants per real role, including negatives; role stamping; the bounded details; 8 concurrent claimants → 1; the alert lifecycle; every reconciliation rule; the ledger-first guard; the append-only ledger; the audit row in the same transaction; the pseudonymous worklist |
| `tests/integration/ops/r3Scheduler.test.ts` | 12 | REAL PG | 2 instances × concurrent fires → 1 run; RECONCILE / RUN_ONCE / SKIP / MANUAL_REVIEW catch-up; the newer-success rule; bounded catch-up over a 3-day outage; abandoned runs; the alert evaluator (FAILED → back-off → DELIVERED only on confirmation, resolution, cooldown re-open without re-delivery, NOT_CONFIGURED, NOT_REQUIRED) |
| `tests/integration/ops/r3OpsApi.test.ts` | 9 | REAL PG (real API) | 13 sections × (401, 403, 200); the reconcile write (confirmation, strict body, refusal codes, RECORDED / DUPLICATE, audit with codes only); `/metrics` hygiene; backup claims from evidence; per-pool and per-role database figures |
| `tests/integration/api-contracts/r3OpsShapes.test.ts` | 14 | REAL PG (real API) | every BFF relay schema accepts the REAL API output; the content is non-trivial |
| `tests/integration/runtime/r3BullmqLocks.test.ts` | 9 | REAL REDIS + REAL DOCKER (child processes) | the lock hypothesis (refuted for async work, confirmed for event-loop blocking); SIGKILL recovery; maxStalledCount; duplicate ids; graceful close; server-side connection kill; container pause; the job-id finding; production settings |
| `tests/integration/database/migrationUpgrade0063.test.ts` | 3 | REAL PG | 0062 → 0063 on a populated scratch database: rows byte-identical, committed spend unchanged, guards intact, role scripts re-run cleanly |
| `frontend/src/components/ops/ops.test.tsx` | 13 | UNIT (jsdom; real-output fixtures through the strict schemas) | the nine states; every section; backup claims; the keyboard tablist; the reconcile dialog (validation, strict body, refusal text, no release for a started run, escalation, pseudonyms only) |
| `frontend/e2e/operations.spec.ts` | 19 | STUB / REAL BROWSER | access (a trader is not offered it); the relay carries no id, e-mail or secret; every section; the keyboard; the reconcile flow and a refusal; **6 widths × 2 themes**: no horizontal scroll, axe 0 violations |

## 3. Existing suites updated (pins extended, never loosened)

| Suite | Change |
|---|---|
| `tests/unit/api-contracts/catalogueParity.test.ts`, `requestRules.test.ts` | the live table includes `registerOpsRoutes`; the admin count is 21 → 35; the 13 reads and 1 write are listed |
| `tests/unit/ingestion/intakeOutbox.test.ts`, `tests/unit/rehearsal/targetConfig.test.ts`, `tests/integration/database/migrationUpgrade005{7,8,9}.test.ts` | 63 → 64 migrations |
| `tests/integration/database/r2TenancySweep.test.ts` | 4 new definer doors added to the reviewed list, each with its reason |
| `frontend/src/bff/allowlist.test.ts`, `frontend/src/nav/registry.test.ts`, `frontend/src/components/Shell.test.tsx`, `frontend/e2e/roles.spec.ts` | the new screen, its reads and its write |
| `frontend/e2e/alerts-observability.spec.ts` | the Workers & Queues screen no longer claims "no heartbeat" (false since R3); the pin asserts the corrected statement |

## 4. Real stack (`tools/local-demo.sh`)

**Setup:**
- The real API with its three pools as `twins_app`, `twins_auth` and `twins_platform`.
- The real worker and scheduler processes as `twins_system`.
- The real Redis, the real frontend and BFF, and Chromium.

**Results:**

| Check | Result |
|---|---|
| A trader through the real BFF | 403 on every Operations Centre route; the screen is not offered |
| Heartbeats | API (`twins_app`), worker and scheduler (`twins_system`) HEALTHY. Worker: 2 queues and the outbox reconciler loop with progress; worst event-loop block 22 ms. |
| Scheduler | 5 published schedules, all HEALTHY; durable RAN rows written by `twins_system`; explicit UTC |
| API / database / Redis sections | real figures (144 requests; p95 46 ms); 3 pools under 3 roles, each pinged; Redis HEALTHY |
| Alerts | evaluated every minute by the real scheduler; `status_unavailable` NOT_REQUIRED; uncertain spend NOT_CONFIGURED; nothing claimed DELIVERED |
| Browser | all 13 sections render without a load error |
| **Worker SIGKILL** | at 01:35:04. At 01:36 the stale heartbeat opened `ops.component.degraded` (WARNING). At 01:37 (beat age 125 s) `ops.component.heartbeat_missing` (CRITICAL) opened and the WARNING resolved. The worker was restarted 01:37:12; the CRITICAL alert resolved at the 01:38 evaluation. Every transition is audited. |
| **Scheduler SIGKILL** | at 01:39:34, restarted 01:43:25. The start-up pass ran ONE catch-up per RECONCILE schedule (slot 01:40, `catch_up = true`). After the newer-success fix, a restart at 01:44:56 recorded the remaining missed slot MISSED / `CAUGHT_UP_BY_LATER_RUN` and ran nothing late. Graceful restart beats: STOPPED, then STARTING, then RUNNING. |
| **Reconciliation in the real browser** | an uncertain AI cost (0.20) settled at 0.07 with a usage-report reference. Ledger row written; `uncertain_usd` 0, `reconciled_usd` 0.07, `actual_usd` untouched; audit `{decision, result: RECORDED, evidenceKind, hasAmount}`. For a started Apify run the dialog offers no release, the real API refuses it (422 `PROVIDER_RUN_EXISTS`, audited), and the BFF refuses a write without the page's CSRF token (403). |

**Defects found on the real stack and fixed:**
1. The API registered its heartbeat's `onClose` hook after `listen()`, which Fastify refuses, so the process exited at start-up. Now registered before `listen()`, and pinned by a unit test.
2. The catch-up refinement (§ R3_SCHEDULER_RELIABILITY §2, "a newer success covers older misses").

## 5. Measured overhead

See `R3_METRICS_AND_OBSERVABILITY.md` §4:

| What | Measured |
|---|---|
| HTTP hook | +3.4 µs per request |
| Pool instrumentation | no measurable overhead |
| Heartbeat write | 0.31 ms |
| Slot claim + finish | 0.54 ms |
| Metrics memory | 2.7 MB at full caps |
| 0063 upgrade at volume | 1.31 s |

## 6. Not verified

| Item | Why |
|---|---|
| External alert delivery to a real destination | no relay or webhook may be contacted in R3. Delivery is proved with a confirming / failing `AlertSender` double in the real-PG evaluator test; the production senders are the existing, already-tested ones. |
| Apify / AI provider usage APIs | not called (paid / authenticated) |
| Staging deployment | not touched |
| Telegram capture and approval bot heartbeats | not implemented in R3 |

## 7. Final acceptance

| Area | Status | Evidence |
|---|---|---|
| API metrics | IMPLEMENTED · TESTED LOCALLY · REAL POSTGRES VERIFIED · REAL BROWSER VERIFIED | `r3Metrics`, `r3OpsApi` (`/metrics` hygiene), real-stack API section |
| DB metrics | IMPLEMENTED · REAL POSTGRES VERIFIED | per-pool figures under 3 real roles (`r3OpsApi`, real stack) |
| Redis metrics | IMPLEMENTED · REAL REDIS VERIFIED | real-stack Redis section (ping, memory, events) |
| Worker health | IMPLEMENTED · REAL POSTGRES VERIFIED · REAL REDIS VERIFIED · REAL BROWSER VERIFIED | heartbeat verdicts; real worker SIGKILL → FAILED → CRITICAL alert → recovery |
| BullMQ lock reliability | IMPLEMENTED · REAL REDIS VERIFIED · REAL DOCKER VERIFIED | hypothesis refuted (async) / confirmed (event-loop block); SIGKILL, stall bound, pause, connection kill |
| Retry safety | IMPLEMENTED · TESTED LOCALLY · REAL REDIS VERIFIED | no queue job makes a paid call; bounded re-delivery; idempotency per job type (existing crash suites + R3) |
| Scheduler reliability | IMPLEMENTED · REAL POSTGRES VERIFIED · REAL BROWSER VERIFIED | slot claims, every policy, bounded catch-up; real scheduler SIGKILL + restart catch-up; the opportunity job-id defect fixed (real Redis) |
| AI budget reconciliation | IMPLEMENTED · REAL POSTGRES VERIFIED · REAL BROWSER VERIFIED | door rules, ledger-first guard, real-browser settlement |
| Apify budget reconciliation | IMPLEMENTED · REAL POSTGRES VERIFIED · REAL BROWSER VERIFIED | no "not started" release once a run id exists (DB, API, UI); provider-usage settlement. EXTERNAL PROVIDER: NOT VERIFIED (no provider call allowed). |
| Operational alerts | IMPLEMENTED · REAL POSTGRES VERIFIED (real-stack lifecycle) | dedupe, cooldown, resolution, audit. External delivery: NOT VERIFIED against a real destination (sender double only). |
| Operations Centre | IMPLEMENTED · TESTED LOCALLY · REAL BROWSER VERIFIED | 13 sections; 9 states; 6 widths × 2 themes, axe 0; real-stack walk |
| Backup observability | IMPLEMENTED · TESTED LOCALLY · REAL POSTGRES VERIFIED (real API) | evidence-only claims. On staging most files are NOT_EXPORTED until the deployment change (R3_DEPLOYMENT_REQUIREMENTS §3). |
| Role / RLS security | IMPLEMENTED · REAL POSTGRES VERIFIED | catalogue and grant tests under real roles; R2 tenancy sweep; 0063 upgrade |
| Performance overhead | TESTED LOCALLY · REAL POSTGRES VERIFIED | +3.4 µs per request; pool overhead not measurable; 0.31 ms / 0.54 ms writes; 2.7 MB at full caps; upgrade 1.31 s at volume |
| Full regression | TESTED LOCALLY · REAL POSTGRES · REAL REDIS · REAL DOCKER · REAL BROWSER | unit 4,578; frontend 471; integration 1,646 + 3 skipped; Playwright 517 |
