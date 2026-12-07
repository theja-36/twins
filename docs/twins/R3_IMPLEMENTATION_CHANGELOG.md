# R3 implementation changelog

**Repository:**
- Branch `feat/master-build`, HEAD `ef028ec`. **Nothing committed, pushed, merged or deployed.**
- Working tree: 546 status entries at the R3 baseline, 598 after (52 new: 33 code and test files, 12 documents, 7 tracked files first modified in R3).
- The pre-R3 tree was snapshotted first: scratchpad `r3/pre-r3-tracked.patch`, `r3/pre-r3-untracked.tgz`, `r3/baseline-status.txt`.
- Protected paths (`.vscode/`, `TWINS_MASTER_SPEC.md`, `TWINS_Planning_Pack/`, `docs/audit-2026-11/`) and `/Users/sara/twins-frontend` are untouched.
- No historical migration was edited.
- No trading calculation, position sizing, risk rule, approval rule or execution behaviour was changed. PAPER only; `liveTradingEnabled` stays false.
- No staging or production contact; no paid provider call; no new third-party dependency or image.

## 1. New files (33, plus the 12 documents)

| Area | Files |
|---|---|
| Migration | `packages/database/drizzle/0063_operations_and_reconciliation.sql` |
| Shared ops library | `packages/shared/src/ops/{metrics,cron,health,calendar,schedules,alertRules,index}.ts` |
| Database | `packages/database/src/stores/opsStore.ts`, `packages/database/src/opsHeartbeat.ts` |
| Worker | `services/worker/src/reliability.ts` |
| Scheduler | `services/scheduler/src/durable.ts`, `services/scheduler/src/opsAlerts.ts` |
| API | `apps/api/src/opsMetrics.ts`, `apps/api/src/opsApi.ts` |
| Frontend | `frontend/src/bff/schemas.ops.ts`, `frontend/src/api/{opsHooks,opsTypes}.ts`, `frontend/src/components/ops/OperationsCentreScreen.tsx` |
| Tests | `tests/unit/observability/r3{Metrics,Cron,Health}.test.ts`, `tests/unit/worker/r3ScheduledSlots.test.ts`, `tests/integration/ops/r3{OpsDatabase,Scheduler,OpsApi}.test.ts`, `tests/integration/runtime/r3BullmqLocks.test.ts` (+ child `crash/r3LockChild.ts`), `tests/integration/api-contracts/r3OpsShapes.test.ts`, `tests/integration/database/migrationUpgrade0063.test.ts`, `frontend/src/components/ops/ops.test.tsx`, `frontend/e2e/operations.spec.ts`, `frontend/e2e/fixtures/ops.sample.json` |
| Documents | `docs/twins/R3_*.md` (12, this one included) |

## 2. Changed files (36)

| File | Change |
|---|---|
| `packages/database/drizzle/meta/_journal.json` | entry 63 |
| `infrastructure/staging/app-role.sql` | `budget_reconciliations` → none for the runtime role; `ops_schedule_runs`, `ops_alerts` read-only; the 5 doors granted (conditionally, inside the single DO block) |
| `infrastructure/staging/system-role.sql` | SIU on `ops_schedule_runs`, `ops_alerts`; EXECUTE `twins_ops_prune` (conditionally) |
| `packages/shared/src/index.ts`, `packages/database/src/index.ts`, `packages/database/src/stores/index.ts` | exports |
| `packages/alerting/src/alerter.ts` | `senderFromEnv` and `alertContextFromEnv` extracted; `alerterFromEnv` unchanged in behaviour |
| `services/worker/src/index.ts` | explicit lock options per queue; progress tracker on the three workers and the four loops; heartbeat; DRAINING / STOPPED beats on shutdown |
| `services/worker/src/outbox.ts` | optional tick hook (counting only) |
| `services/scheduler/src/scheduledJob.ts` | the optional durable slot hook; `operations` effect; outcomes recorded |
| `services/scheduler/src/index.ts` | durable registry; explicit time zone; **opportunity job id fix**; alert evaluation and retention schedules; heartbeat; catch-up at start and every 10 min |
| `scripts/ops/marketplace-runner.ts` | heartbeat with claim-loop progress |
| `apps/api/src/index.ts` | HTTP metrics hook; pool and Redis instrumentation; ops routes; `/metrics`; heartbeat (started and hooked before `listen()`: the first version hooked after it and the real stack refused to start, fixed and pinned) |
| `apps/api/src/adminObservability.ts` | docstring corrected (heartbeats now exist) |
| `packages/api-contracts/src/catalogue.ts` | 14 Operations Centre routes; `/metrics` excluded from the browser |
| `frontend/src/bff/{schemas,schemas.approval,allowlist}.ts` | relay schemas; the one write's body and response; write allow-list |
| `frontend/src/nav/registry.ts`, `frontend/src/app/(shell)/[[...slug]]/page.tsx` | screen 28 |
| `frontend/src/styles/desk.css` | 16 lines, tokens only |
| `frontend/src/components/admin/AdminObservabilityScreen.tsx` | text corrected (heartbeats now exist) |
| `frontend/e2e/stubBackend.mjs` | Operations Centre routes over the real-output fixture |
| Pinned lists updated (each pin extended, not loosened) | `tests/unit/api-contracts/{catalogueParity,requestRules}.test.ts`, `tests/unit/ingestion/intakeOutbox.test.ts`, `tests/unit/rehearsal/targetConfig.test.ts` (migration count 63 → 64), `tests/integration/database/migrationUpgrade005{7,8,9}.test.ts` (63 → 64), `tests/integration/database/r2TenancySweep.test.ts` (4 reviewed definer doors), `frontend/src/bff/allowlist.test.ts`, `frontend/src/nav/registry.test.ts`, `frontend/src/components/Shell.test.tsx`, `frontend/e2e/roles.spec.ts`, `frontend/e2e/alerts-observability.spec.ts` (the corrected heartbeat statement) |

## 3. Migration

**0063_operations_and_reconciliation.** Forward-only.
- **New:** 4 tables, 1 column, 1 NOLOGIN role, 8 functions.
- **Replaced in place:** 2 function bodies (`twins_ai_committed` adds the reconciled amount; `twins_ai_guard` gains one narrow exception).
- **New policies:** 5.
- **Fresh install:** all 64 migrations on a brand-new database, in the full integration run.
- **Upgrade:** a populated database at 0062. The upgrade suites `migrationUpgrade0057/58/59` re-run every role script against older schemas; the 0063 grants are conditional, so they pass.

## 4. Dependencies

None added. The metrics registry and the cron evaluator are in-house; BullMQ, ioredis, node-cron, pg and drizzle are the existing versions.

## 5. Role permissions (summary; full table in R3_SECURITY_REVIEW §1)

| Grantee | New privileges |
|---|---|
| `twins_app` | heartbeats SIU; schedule runs and alerts SELECT; 5 door EXECUTEs (3 refuse non-admins) |
| `twins_system` | adds schedule runs and alerts SIU, and `twins_ops_prune` |
| `twins_budget_door` | ledger SI; 2 SELECT policies; 2 admin-only UPDATE policies |
| `twins_usage_reader` | 9 columns of `integration_instances` and its SELECT policy |
| `twins_ops_door` (new) | SELECT, DELETE on the three ops tables |

## 6. Queue configuration changes

The lock and stall settings, explicit for the first time:

| Queue | Lock | Stall check | Max stalled | Concurrency |
|---|---|---|---|---|
| `signal_queue` | 60 s | 30 s | 1 | unchanged |
| `market_queue` | 60 s | 30 s | 1 | unchanged |
| `opportunity_queue` | 300 s | 60 s | 1 | unchanged |

The opportunity job id format changed (no colons). Producers' attempts and backoff are unchanged.

## 7. Environment variables

See `R3_DEPLOYMENT_REQUIREMENTS.md` §2. All are optional with safe defaults. The only new start-up refusal is an unsupported `TWINS_SCHEDULER_TIMEZONE`.
