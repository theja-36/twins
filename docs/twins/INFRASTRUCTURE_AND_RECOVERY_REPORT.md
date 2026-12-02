# TWINS infrastructure and recovery report

*2 Dec 2026. Evidence: `audit/AUDIT_INFRA_RECOVERY_CI.md`, `audit/AUDIT_BACKEND_DATABASE.md` (Phase B), `PHASEC_INFRA_RECOVERY.md`, `STEP45_HOST_DISK_GUARD.md`, `RUNBOOK_OPERATIONS.md`, coordinator's regression. Plan: `PRODUCTION_DEPLOYMENT_PLAN.md`.*

## Incidents that define the gap

- 30 Nov 21:44 UTC and 1 Dec 07:49 UTC: the host disk filled; Docker's VM stopped; PostgreSQL and Redis stopped (the first time their containers were lost and recreated from intact volumes); the API, worker and scheduler died on an unhandled Redis `ECONNREFUSED` rejection; nothing alerted; about 32 hours down in 33 at the worst; a person restored it each time. Docker Desktop once hung and needed `kill -9`.
- Availability over the last week: about 81%.

## Current state vs production need

| Area | Today (live) | Built in repository (not installed/deployed) | Evidence | Remaining |
|---|---|---|---|---|
| Host | shared MacBook Air, heavy swap, sleeps, macOS updates | production compose with Caddy TLS, web/BFF service, secret files, health checks, limits, log rotation (`infrastructure/production/`) | `docker compose config -q` only | **dedicated VPS (owner, I1)**; build + run never done |
| Process supervision | nohup; no restart; no start at boot | launchd templates + `supervise-install/-uninstall/-status` (dry run unless `--yes`) | `bash -n`, stubbed dry runs | owner installs (I5) |
| Outage survival | processes died on Redis loss | outage guard + error listeners (step 45); **outage-survival test: Redis then PostgreSQL stopped under the real API and worker, both survive and recover, no message lost** | `outageSurvival.test.ts` 1/1 (coordinator run) | deploy |
| Disk | nothing measured disk | `ops.host.disk_low` (WARN < 10 GiB, CRITICAL < 5 GiB), launcher preflight refuses below 5 GiB | `hostDisk` unit 17/17, `hostDiskAlerts` integration | deploy |
| Health | /health liveness | `/health/ready` (DB, Redis, migrations at head; no detail) | unit + readiness role script | deploy |
| Alerting | in-app only, same PostgreSQL | relay to webhook/Telegram exists | — | **destination (owner, I2)**; external dead-man check |
| Backups | manual, same disk, ~51 dumps, never pruned | `backup` proves the dump readable and writes `status/backup.json`; `backup-scheduled` + daily timer; prune only when `TWINS_BACKUP_KEEP_DAYS` is set; off-host step when configured | unit; not executed | install timer; **off-host destination (owner, I3)** |
| Restore | `restore-check` (keys open) | `restore-rehearsal`: restore into a throwaway container, verify-db, per-table row counts, vault check, timing (RTO) | not executed | run it (no RTO figure yet) |
| Vault keys | login Keychain only | — | — | **second encrypted copy (owner, I4)** |
| Audit chain | last verified 21 Nov | `audit-verify` + timer; alerts `ops.audit.verification_failed/stale` | `auditVerifyAlerts` integration | install timer |
| Migrations | journal timestamps synthetic/future-dated: a migration could be skipped silently | `migrateGuard` refuses non-increasing timestamps, gaps, journal/file mismatch, DB ahead, silent skip | fresh migrate 107/107 through the guard | — |
| Queues / Redis | no job pruning, no memory cap | job retention bounds; `maxmemory 512mb noeviction`; web-crawl queue watched | unit `queueRetention` | deploy |
| CI | green to 12 Nov; last 62+ commits never run | Node 22/26 matrix; offhost drill skips cleanly; outage test in the crash job | `tests/unit/ci/workflow.test.ts` | **push (owner, I6)**; SHA pinning; image build/scan job |

## Recovery gates

| Gate | Status | Why |
|---|---|---|
| Recovery of critical data tested | **FAIL** | no off-host copy of live data has ever existed; restore rehearsal never executed; vault keys single copy |
| Reliable production deployment and monitoring | **FAIL** | laptop host; supervision not installed; no external alert destination |
| Service restart after crash | PASS in tests (outage survival, crash recovery); not installed live | |

## Test evidence (coordinator, 2 Dec, after Phase C)

Typecheck and lint clean; unit 5945 (after fixing 3 Telegram-capture pins); frontend 939/939; Python capture 135/135; integration 2113 passed / 0 failed / 58 skipped (fresh PostgreSQL 16 + Redis 7, 107 migrations); crash recovery 20 passed / 1 skipped (after giving the execution crash child an explicit safety state: the new fail-closed hold correctly held its order without one); outage survival 1/1. Skipped: 34 Docker module-runner tests (runner image not present, owner decision I8), crash-gated and rehearsal-gated tests run separately as above.
