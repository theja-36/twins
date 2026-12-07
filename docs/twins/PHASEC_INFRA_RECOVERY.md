# Phase C: infrastructure, backend reliability, backup and recovery, CI

Date: 2 Dec 2026. Scope: the Category A lists of `docs/twins/audit/AUDIT_INFRA_RECOVERY_CI.md` (IN) and `docs/twins/audit/AUDIT_BACKEND_DATABASE.md` (BE), as assigned in the Phase C brief (items 1-11).

Nothing was installed, activated, deployed, committed or pushed. No migration was added. The operations runbook is `docs/twins/RUNBOOK_OPERATIONS.md`.

## Summary

| # | Item | Status | Main evidence |
|---|---|---|---|
| 1 | Outage integration test (real API and worker processes; Redis outage, then PostgreSQL outage) | DONE, run locally twice | `tests/integration/runtime/outageSurvival.test.ts`: 1/1 passed, twice (96 s each) |
| 2 | launchd supervision templates, plus `supervise-install`, `-uninstall`, `-status` and `serve` | DONE, not installed | `tests/unit/ops/launcherPhaseC.test.ts` (dry runs and text checks); rendered plists pass `plutil -lint` |
| 3 | Scheduled local backup, status file, retention, optional off-host step | DONE, not installed or run | `tests/unit/ops/backupLocal.test.ts` (6); `launcherPhaseC.test.ts` |
| 4 | Restore rehearsal in a throwaway container | DONE, NOT RUN | text checks only (the launcher may not be executed) |
| 5 | `migrate.ts` refuses an unsafe journal and checks the result | DONE | `tests/unit/database/migrateGuard.test.ts` (8); a fresh migration of 107 entries passed through the guard on the throwaway database |
| 6 | Queue retention bounds; Redis maxmemory with noeviction; `web_crawl_queue` watched | DONE | `tests/unit/ops/queueRetention.test.ts` (4) |
| 7 | Missing workspace dependency declarations and lockfile | DONE | `npm install --package-lock-only --ignore-scripts --offline` |
| 8 | `/health/ready` readiness, separate from liveness | DONE | `tests/unit/api/readiness.test.ts` (4); exercised by the outage test against a real API process |
| 9 | Scheduled audit-chain verification with alerting | DONE, timer not installed | `tests/unit/ops/auditVerifyAlerts.test.ts` (4); `tests/integration/ops/auditVerifyAlerts.test.ts` (1) |
| 10 | Production compose (web app, TLS edge, secret files, health checks, limits, log rotation) | DONE, not built or deployed | `tests/unit/infrastructure/productionCompose.test.ts` (6); `docker compose config -q` passes |
| 11 | CI: drill skips cleanly; Node 22 main, Node 20 dropped; SHA pins | PARTIAL: SHA pins not done | `tests/unit/ci/workflow.test.ts` (updated) |

## Item by item

### 1. Outage survival (IN Category A 1; STEP45 §8)

**New file:** `tests/integration/runtime/outageSurvival.test.ts`. It is opt-in: it runs only with `TWINS_OUTAGE_TEST=1`, `TWINS_CI=1`, `TWINS_OUTAGE_PG_CONTAINER` and `TWINS_OUTAGE_REDIS_CONTAINER`.

**What it runs.** It starts `node --import tsx apps/api/src/index.ts` and `services/worker/src/index.ts` as real child processes with `NODE_ENV=development`, so the step-45 `installOutageGuard` is active. It then:
1. stops the test's own Redis container for 30 s, then starts it;
2. stops the test's own PostgreSQL container for 30 s, then starts it.

**Safety of the container control.**
- Names are allowlisted: `phc-*`, `twins-outage-*`, or a CI container id. `twins-pg/redis/tg*` names are refused.
- Each container must publish exactly the port of `DATABASE_URL` or `REDIS_URL`, on loopback.

**What it asserts:**
- neither process exits;
- `ops.unhandled_rejection.fatal` is never logged;
- `/health/ready` turns 503 during each outage, while `/health` stays 200;
- readiness returns after each outage;
- the worker's heartbeat row advances after PostgreSQL returns;
- every message the API accepted (3 before, 3 during the Redis outage, 2 after both outages) reaches COMPLETED in the outbox exactly once. The 2 messages sent during the PostgreSQL outage were refused, which is the designed behaviour: Telegram redelivers.

**Result.** Run locally twice against `phc-infra-pg` (port 55953; container layer, not tmpfs, so data survives the stop) and `phc-infra-redis` (port 56953). Both runs passed: 8 accepted, 2 refused.

**Wired into CI.** Added to the `crash-recovery` job of `.github/workflows/ci.yml`. The test stops and starts only that job's own service containers, by id (`job.services.*.id`). The job timeout went from 15 to 30 minutes.

**Honest limit.** In both runs, neither process logged an `ops.outage.unhandled_rejection` line. No unhandled rejection occurred, so the guard's survive branch was not exercised by this scenario. The test proves the processes survive, report and recover. It does not prove that the guard was what saved them; the guard's unit tests (step 45) cover that branch.

### 2. launchd supervision (IN Category A 2; IN-04 / OD-5)

**New files:**
- `tools/local-persistent/launchd/com.twins.{api,worker,scheduler,frontend}.plist.template`: `KeepAlive/SuccessfulExit=false`, `ThrottleInterval` 30, `ExitTimeOut` 40, `RunAtLoad` false by default, log paths.
- `tools/local-persistent/launchd/com.twins.{backup,audit-verify}.plist.template`: daily `StartCalendarInterval` at 19:05 and 19:35 local time.
- `tools/local-persistent/twins-local-ops.sh`: a new file, sourced by the launcher. It holds the supervision commands, `serve`, the backups, the rehearsal, the audit verification and the Redis cap.

**Changes to `tools/local-persistent/twins-local.sh`:**
- Each service start is split into `start_<svc>` and `<svc>_exec`. `up` still runs `( <svc>_exec nohup ) &`. `serve` runs `<svc>_exec ""` in the foreground with `exec`, so launchd's process is the service itself.
- `start_<svc>` calls `sup_start` first. That does nothing unless the owner installed the plist.
- `stop_services` calls `sup_stop_all`, which boots supervised jobs out of launchd so they are not restarted.
- New commands are dispatched; `status` shows readiness and supervision.

**Behaviour:**
- `supervise-install` and `supervise-uninstall` are dry runs without `--yes`.
- Timers are installed only when named.
- `--at-login` sets `RunAtLoad`.
- `serve` waits for a copy started earlier by `up` and takes over only when that copy stops. It refuses (and launchd retries) while Docker, PostgreSQL or Redis is down, and it exits 0 for the scheduler while the scheduler is off.
- `up` never installs anything.

**Not verified:**
- Nothing was installed or loaded.
- Whether launchd starts a `KeepAlive`-dictionary job at load when `RunAtLoad` is false.
- Whether `tsx` exits 0 on SIGTERM. If it does not, `down` under supervision still boots the job out first, so this matters only for a stray SIGTERM.

### 3. Scheduled local backup (IN 3; BE-26 status part, BE-28)

**What changed:**
- `backup` now runs in a guarded subshell. It proves the dump readable (`pg_restore --list`) and refuses an empty dump.
- It always writes `$STATE/status/backup.json` through `scripts/ops/local-persistent/backup-local.ts`, with `ok`, `ts`, `epoch`, `last_ok_epoch`, `kind`, `step`, `file` and `bytes`. These are the keys `services/scheduler/src/opsAlerts.ts` reads. A failed run keeps `last_ok_epoch`.
- `ops.backup.status_unavailable` therefore resolves after the first backup, and `ops.backup.stale` becomes meaningful.

**Retention (`local-backup-retention-v1`):**
- `backup-prune [--apply]`. **Default: keep everything.**
- Only `TWINS_BACKUP_KEEP_DAYS` (7 to 3650) makes older dumps candidates. The newest `TWINS_BACKUP_KEEP_FLOOR` dumps (default 7, minimum 3) are never candidates.
- Without `--apply` it only lists. Age is read from the time in the file name, not the file's modification time.

**Off-host copy:**
- `offhost-backup` runs the existing `scripts/ops/offhost-backup.ts backup` only if `$STATE/offhost.env` (0600) and two Keychain items exist. Otherwise it prints `NOT CONFIGURED (O4)`.
- No destination is assumed.

**`backup-scheduled`** (what the `backup` timer runs): backup, then the prune per the owner's settings, then off-host if configured.

**Tests:** `tests/unit/ops/backupLocal.test.ts`, 6/6 passed. It covers the status format and mode 0600, a failure keeping the last good time, keep-everything by default, the window and floor, rejected values, the dry run, and `--apply` removing only dumps and their sidecars.

**Not verified:** the launcher's `backup`, `backup-scheduled` and `offhost-backup` were not executed (rule: the launcher is checked with `bash -n` only).

### 4. Restore rehearsal (IN 7 partly; extends `restore-check`)

`restore-rehearsal [<file>]` does the following:
1. takes the newest dump; checks its checksum and the disk;
2. starts a throwaway `postgres:16-alpine` container (tmpfs 2 GiB, random loopback port, random password);
3. creates the live server's `twins_*` role names (NOLOGIN), runs `pg_restore --exit-on-error`, and applies the same role scripts as `up` (including `trader-bot-role.sql` when that role exists, and `readiness-role.sql`);
4. runs `verify-db` against the copy;
5. compares row counts table by table with live. A missing table fails;
6. runs `vault-check` with the Keychain key ring;
7. removes the container (trap plus an explicit removal);
8. writes `status/restore-rehearsal.json` with the elapsed seconds (the RTO measure).

`restore-check` itself is unchanged. It restores into a scratch database on the live server; the rehearsal does not touch that server beyond reading.

**NOT RUN, so there is no RTO figure yet.** Running it is a read-only operation on live data and is the owner's call. The `dr-rehearsal` from scratch for `verify*` instances (IN 7: destroy, then restore) is not done.

### 5. Migration guard (BE finding 5 / AR-12; BE Category A 3)

**New file:** `packages/database/src/migrateGuard.ts`, used by `migrate.ts`, which now opens its own pool.

**Before migrating, it refuses (exit 1, nothing applied) when:**
- the journal's `idx` values are not 0..n-1, or `when` is not strictly increasing;
- a journal entry has no file, or a `.sql` file has no journal entry;
- the database records more migrations than the journal;
- a pending entry's `when` is not greater than the newest applied `created_at`. That is the silent skip.

A hash mismatch on an applied file is a **warning only**, so it does not block deploys of an already-edited history.

**After migrating,** it requires exactly one row per journal entry, with the newest row's hash equal to the last journal file. A refusal raises the existing `migration.failed` CRITICAL alert, with code `migration_guard_refused`.

`readMigrationsFolder` and `migrationHead` are also exported from `@twins/database`, one added line in the package's `src/index.ts`.

**Tests:**
- `tests/unit/database/migrateGuard.test.ts`, 8/8 passed. This includes the repository's own journal, both fresh and fully applied.
- A real fresh migration through the guard (107 entries, including 0106 from the security agent) printed `107 of 107 recorded`.

### 6. Queue hygiene (BE-15, BE-19)

**Retention (`queue-retention-v1`):**
- `OUTBOX_JOB_RETENTION = { removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 } }` in `packages/ingestion/src/intakeOutbox.ts`. It is used by the API's outbox enqueue (`apps/api/src/index.ts`) and the worker's reconciler re-enqueue (`services/worker/src/outbox.ts`).
- `MARKET_JOB_RETENTION`, with the same counts, on the scheduler's `market_queue` producer.
- The other producers were already bounded (opportunity 500/500, web crawl 1000/1000).
- Safety: the PostgreSQL outbox row, not the Redis job, is the durable record (see the comment on the constant).

**Alert coverage:** the scheduler's ops alert now watches `OPS_ALERT_QUEUES`, which adds `web_crawl_queue`.

**Redis memory:**
- New launcher Redis containers get `--maxmemory $REDIS_MAXMEMORY --maxmemory-policy noeviction`. The default is 512mb; `TWINS_REDIS_MAXMEMORY` overrides it.
- An existing container gets the same at each `up` through `CONFIG SET` (`redis_tune`), but only while Redis uses less than half the cap. A cap below the data would refuse every write.
- BullMQ requires `noeviction`: an evicting policy drops jobs and locks silently.
- The production compose uses 256mb with noeviction.
- New launcher containers also get Docker log caps (`--log-opt max-size=10m --log-opt max-file=3`, IN 9).

**Tests:** `tests/unit/ops/queueRetention.test.ts`, 4/4 passed (constant plus source checks).

**Not verified:** `redis_tune` was not run against the live Redis.

### 7. Dependency declarations (AR-02, BE 12)

- `@twins/entities` added to `apps/api` and `services/worker`.
- `@twins/types` added to `packages/database`. There is no cycle: `@twins/types` has no dependencies.
- The root `engines` is now `>=22` (item 11).
- `package-lock.json` was regenerated with `npm install --package-lock-only --ignore-scripts --offline`: 3 dependency lines plus the engines line changed.

### 8. Readiness endpoint (IN 5)

**New file:** `apps/api/src/readiness.ts`, registered in `apps/api/src/index.ts`. `GET /health/ready`:
- returns 200 `{"status":"ready"}` or 503 `{"status":"not_ready"}`, unauthenticated, with `cache-control: no-store`;
- checks the database ping, the Redis ping, and that the migration count and newest hash equal this code's journal head;
- bounds each check to 2 s and caches the verdict for 3 s;
- logs which check failed as fixed codes (`health.ready.failed`), never in the response.

`GET /health` is unchanged and remains pure liveness.

**Grant needed:** `infrastructure/staging/readiness-role.sql` grants the runtime role USAGE on schema `drizzle` and SELECT on `drizzle.__drizzle_migrations` only. The launcher applies it after the role scripts, as does the restore rehearsal. Without it, readiness fails closed. Verified on the throwaway database: a probe role could read the count (107) and had no INSERT.

**Documentation updated:**
- the OpenAPI document (`docs/api/openapi.json` regenerated with `scripts/ops/export-openapi.ts`);
- `EXCLUDED_PLATFORM_ROUTES` in `packages/api-contracts`;
- `tests/unit/api/openapiAndAdmin.test.ts`, which exempts `/health/ready` from bearer security like `/health`.

**Tests:**
- `tests/unit/api/readiness.test.ts`, 4/4 passed;
- the openapi, catalogue parity and BFF allowlist tests passed;
- the outage test drove the real endpoint through both outages.

**Not done:** the launcher's `wait_for` still uses `/health` (liveness), so a start is not blocked by readiness. `status` prints readiness.

### 9. Scheduled audit-chain verification (BE-25)

- Launcher `audit-verify` runs `scripts/ops/verify-audit-chain.ts`, read-only as the owner, with `--require-ddl-watch`, the anchor file `$STATE/audit/audit-anchor.json` and the status file `$STATE/status/audit-verify.json`.
- The `com.twins.audit-verify.plist.template` timer runs it daily.
- New alert rules in `packages/shared/src/ops/alertRules.ts`, an additive edit outside my area:
  - `ops.audit.verification_failed` (CRITICAL) when the last run failed;
  - `ops.audit.verification_stale` (WARNING) when there has been no pass for 26 h or the file is unreadable.
  - Neither rule fires until the file exists, like the canary.
- `services/scheduler/src/opsAlerts.ts` reads the file (`readAuditVerify`).

**Bug found and fixed during the work:** my first version named a local variable `audit`, which shadowed the module's `audit()` writer. The existing integration suites (`r3Scheduler`, `hostDiskAlerts`, `canaryFeedAlerts`) caught it, and all pass after the rename.

**Tests:**
- `tests/unit/ops/auditVerifyAlerts.test.ts`, 4/4 passed;
- `tests/integration/ops/auditVerifyAlerts.test.ts`, 1/1 passed (real PostgreSQL, system role): FAILED opens a CRITICAL alert, a PASS resolves it, and a stale pass opens a WARNING;
- the ops integration suites `r3Scheduler`, `canaryFeedAlerts`, `hostDiskAlerts`, `captureCoverage` and `storedReconciliation`: 27/27 passed.

**Not verified:** whether the live database has the DDL watch that `--require-ddl-watch` demands. CI and staging use it, but it was not run on live.

### 10. Production compose (IN 4)

**New directory `infrastructure/production/`:**
- `docker-compose.production.yml`;
- `Caddyfile`: ACME, `{$TWINS_HOSTNAME}`, admin off; everything goes to the web app, and the API is never routed publicly;
- `Dockerfile.frontend`: a two-stage Next standalone build on the same digest-pinned Node 22 base;
- `with-secrets.sh`: reads `/run/secrets/<name>` into the env of the one process it execs; exit 78 if a secret is missing or empty;
- `heartbeat-check.mjs`: healthy means this container's own fresh heartbeat row, less than 90 s old;
- `production.env.example`: non-secret settings only.

`.dockerignore` gained `frontend/.next*`, `frontend/test-results` and `infrastructure/production/*.env`.

**The compose file:**
- **Secrets:** every credential comes from a Docker secret file, including the vault key ring (`vault_keys`, `vault_active_key`) and the database and Redis URLs. PostgreSQL uses `POSTGRES_PASSWORD_FILE`.
- **Health checks:** API readiness, worker and scheduler heartbeats, the web app's `/login`, PostgreSQL, Redis, the relay and the edge.
- **Limits and logs:** `mem_limit` and `cpus` on every service; json-file logs at 10 MB × 3.
- **Hardening:** read-only root file systems, all capabilities dropped, `no-new-privileges`, internal networks. Ports are published only by the edge (80 and 443).
- **Scheduler:** behind a profile, with `TWINS_SCHEDULER_PROVIDER_JOBS: "off"` as a literal.

**Tests:** `tests/unit/infrastructure/productionCompose.test.ts`, 6/6 passed. It includes running `with-secrets.sh` against a scratch secrets directory. `docker compose ... config -q` passed with placeholder values. The staging packaging tests are still 24/24.

**Not done or not verified:**
- Nothing was built or started.
- The `caddy:2.8.4-alpine` digest is not pinned (it cannot be resolved offline).
- Role scripts in production are applied by hand (runbook step 5).
- The startup schema-version check is covered by readiness, not by a start refusal.
- The API's new optional trader-bot pool (`TWINS_TRADER_BOT_DATABASE_URL`, added by the security agent) is not wired in the production compose.

### 11. CI (IN 6, 8, 12)

**`offhost-drill.yml`:**
- A new `preflight` job reports only whether the five drill secrets are set.
- `drill` needs it and runs only when they are set.
- The monthly schedule skips with a notice. A manual run without the secrets fails with a clear error.

**Node:**
- The matrix is now `[22, 26]` in `ci.yml` (unit, integration) and `frontend.yml`: 22 is the image and `.nvmrc`; 26 is the owner's Mac (`node --version` is v26.13.0).
- Node 20 reached end of life on 30 Apr 2026 and was dropped. The root `engines` is now `>=22`.
- `tests/unit/ci/workflow.test.ts` was updated; it also checks the outage step.
- `frontend/package.json` engines is left at `>=20` (another area).

**Not done:**
- **SHA pinning of actions.** `actions/checkout@v4`, `actions/setup-node@v4` and `actions/upload-artifact@v4` cannot be resolved to commit SHAs offline, so they stay on version tags. To pin them on a machine with network access, run `git ls-remote https://github.com/actions/checkout refs/tags/v4` (and the same for the others) and replace `@v4` with `@<sha> # v4`.
- The image build and scan job (IN 12).
- Investigating the missing 2 Dec drill run (no network; likely the missing secrets or the unpushed branch).
- A 35-day "drill has not run" alert.

## Files changed or added

**New files:**
- `packages/database/src/migrateGuard.ts`
- `apps/api/src/readiness.ts`
- `scripts/ops/local-persistent/backup-local.ts`
- `tools/local-persistent/twins-local-ops.sh`
- `tools/local-persistent/launchd/*.plist.template` (6)
- `infrastructure/staging/readiness-role.sql`
- `infrastructure/production/*` (7)
- `docs/twins/RUNBOOK_OPERATIONS.md`
- this document

**New tests:**
- `tests/unit/database/migrateGuard.test.ts`
- `tests/unit/api/readiness.test.ts`
- `tests/unit/ops/{queueRetention,backupLocal,auditVerifyAlerts,launcherPhaseC}.test.ts`
- `tests/unit/infrastructure/productionCompose.test.ts`
- `tests/integration/runtime/outageSurvival.test.ts`
- `tests/integration/ops/auditVerifyAlerts.test.ts`

**Edited, my area:**
- `packages/database/src/migrate.ts`
- `services/scheduler/src/index.ts`, `services/scheduler/src/opsAlerts.ts`
- `services/worker/src/outbox.ts`
- `tools/local-persistent/twins-local.sh`
- `.github/workflows/{ci,frontend,offhost-drill}.yml`
- `package.json` (engines), `apps/api/package.json`, `services/worker/package.json`, `packages/database/package.json`, `package-lock.json`
- `.dockerignore`

**Edited, shared or outside my area (small additive edits, each file re-read first):**
- `apps/api/src/index.ts` (readiness registration, retention spread)
- `apps/api/src/openapi.ts`
- `docs/api/openapi.json` (regenerated)
- `packages/ingestion/src/intakeOutbox.ts` (constant)
- `packages/database/src/index.ts` (one export line)
- `packages/shared/src/ops/alertRules.ts` (two rules, one input type)
- `packages/api-contracts/src/catalogue.ts` (`/health/ready` excluded)
- `tests/unit/api/openapiAndAdmin.test.ts`, `tests/unit/ci/workflow.test.ts`

## Owner decisions created or used

| ID | Decision | Default in code |
|---|---|---|
| OD-5 / IN-04 | Install launchd supervision (`supervise-install --yes`), and whether services start at login (`--at-login`) | Not installed; `RunAtLoad` false |
| BE scheduled backup | Install the daily `backup` timer | Not installed |
| BE-28 retention | `TWINS_BACKUP_KEEP_DAYS` (7-3650), `TWINS_BACKUP_KEEP_FLOOR` (≥3, default 7), `TWINS_BACKUP_PRUNE_APPLY=yes` | Keep every backup; dry run |
| O4 / OD-3 | Off-host destination: `offhost.env` plus 2 Keychain items | Not configured; nothing sent |
| BE-25 | Install the daily `audit-verify` timer | Not installed |
| Redis cap | `TWINS_REDIS_MAXMEMORY` | 512mb, applied at the next `up` only if usage is under half |
| OD-1 | Production host for `infrastructure/production/` | Nothing deployed |
| OD-6 | Push and run hosted CI (the outage test and the drill preflight only run there) | Not pushed |

## What is NOT verified

- Nothing in the launcher was executed: `supervise-*`, `serve`, `backup`, `backup-scheduled`, `backup-prune`, `offhost-backup`, `restore-rehearsal`, `audit-verify` and `redis_tune`. `bash -n` passes, and only the dry-run paths of the ops library ran, under stubs.
- launchd behaviour (start at load, restart semantics, Keychain access from a LaunchAgent).
- The restore rehearsal against a real dump: no RTO measured.
- The production compose beyond `config -q`: no build, no TLS issuance, no run.
- Hosted CI: none of the workflow changes has run on GitHub.
- The outage test exercised survival, but not the outage guard's survive branch (no unhandled rejection occurred).
- The live Redis memory usage against the 512mb cap.

## Pins and counts

- No migration was added and no migration-count pin moved by me. The security agent's `0106` is present (journal 107 entries).
- OpenAPI document regenerated (+1 path).
- `EXCLUDED_PLATFORM_ROUTES` +1 (`/health/ready`).
- The workflow test now expects matrix `[22, 26]` and engines `>=22`.

**Other agents' work affecting a test:** `tests/unit/safety/runtimeStateCoverage.test.ts` ("read-only routes are not gated") fails, expecting 3 `evaluateSafety(` calls and finding 4. The fourth comes from another agent's NW-02 news feed schedule in `apps/api/src/index.ts`, not from this work.
