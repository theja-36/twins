# Audit: infrastructure and availability, backup and recovery, testing / CI / operations

*Production-readiness programme, 2 Dec 2026. Read-only audit of worktree p5-step37 at HEAD 9282a53 (step 45), plus read-only checks of the live instance on the owner's Mac (`docker stats`, `du`, `ps`, `df`, log timestamps only, the database size) and of the GitHub repository's Actions history (`gh run list`, `gh secret list` names only). No code was changed, no service was started or stopped, and nothing was bought.*

Domains and weights: **IN-** infrastructure and availability (10%), **BR-** backup, recovery and disaster readiness (8%), **CI-** testing, CI/CD and operations (5%).

---

## 0. Corrections to the brief (verified, please relay)

1. **Hosted CI has run, but not on recent code.** The brief says hosted CI "has NEVER run". `gh run list` shows otherwise. `ci` and `frontend` were green on `feat/master-build` up to **12 Nov 2026 22:03 UTC** (commit ef028ec, all four `ci` jobs including crash recovery). `ci` was green on `main` on 7 Nov. `offhost-drill` succeeded on 29 Oct (manual) and **2 Nov (scheduled)**. What is true: **the 62 commits after ef028ec (13 Nov to step 45) have never run on a hosted runner**, and `main` (507c6f5, 7 Nov) is 152 commits behind HEAD. The last push to the repository was 23 Nov (a Dependabot branch).
2. **The 2 Dec scheduled restore drill did not run.** The cron is `0 5 2 * *`. As of 20:43 UTC on 2 Dec, no run exists for 2 Dec. The cause is unknown. In any case, the drill only exercises synthetic `drill` data.
3. **The GitHub repository `theja-36/twins` is PUBLIC** (`gh repo view`: `"visibility":"PUBLIC"`). Two consequences:
   - **Security:** the code, the infrastructure layout and the staging domain are world-readable. This needs an owner decision, and the security auditor should know.
   - **CI:** branch protection and GitHub secret scanning are now available free. docs/twins/CI.md still says branch protection "cannot be enforced" because the repository is private.
4. **The second disk outage lasted about 23 hours.** `api.log.prev` begins at 1 Dec 06:41:34Z and ends at 07:49:50Z. The current `api.log` begins at **2 Dec 06:49:30Z**. From 30 Nov 21:44 to 2 Dec 06:49 (about 33 h), the API was up for only about 1 h 08 min (1 Dec 06:41 to 07:49). That is roughly 32 h of downtime in 33 h. Two more outages came from macOS reboots on 27 Nov (11:59 and 18:30 UTC), and there was a reboot outage on 22 Nov.
5. **The old staging VPS is unreachable.** `https://twins.theja.tech/health` did not answer (HTTP 000) on 2 Dec. Whether that host still exists is unknown.

---

## 1. Domain summary

**What exists and runs (live, the owner's Mac):**
- `tools/local-persistent/twins-local.sh` (761 lines) starts PostgreSQL 16 and Redis 7 as Docker containers. They have `--restart unless-stopped` and healthchecks, and listen on loopback only. The secrets are in the login Keychain.
- The launcher then starts the API, worker, scheduler (provider-free, ON since 28 Nov) and the Next.js frontend with `nohup … &`. Nothing supervises these four processes, they do not start at boot, and they do not survive a Docker or VM stop.
- The services run from a pinned backend copy: `~/.twins-local/backend`, `built 2026-11-29T06:12:06Z from 3a7ebea (committed)`. The previous copy is `backend-fb0e576`. The frontend copy has two `frontend.before-*` rollback copies.
- Host Node is **v26.13.0**. CI tests Node 20/22, and the staging image pins Node 22.

**Measured footprint (2 Dec 2026, about 20:42 UTC, read-only):**

| Item | Value |
|---|---|
| `twins-pg-local` | 98.6 MiB RAM, 0.5% CPU |
| `twins-redis-local` | 21.6 MiB |
| `twins-tg-capture-local` | 61.9 MiB |
| `twins-tg-egress-local` | 11.6 MiB |
| Database `twins_local` | **40 MB** |
| Newest dump | 2.63 MB (custom format) |
| `~/.twins-local/local/backups` | **204 MB**: 50 dumps (16 Nov to 2 Dec, never pruned), plus two raw volume tars from 1 Dec 03:07 (the container re-creation) |
| Process RSS (tsx parent + node child) | API 9 + 32 MB, worker 10 + 48 MB, scheduler 9 + 28 MB, next-server 23 MB |
| Logs | 2.0 MB |
| Backend copy / frontend copy | 590 MB / 70 MB |
| Docker (all projects on the Mac, not only TWINS) | images 12.2 GB, volumes 6.0 GB (3.4 GB reclaimable) |
| Free disk | 16 GiB of 228 GiB (92% used) |

The RSS figures are **under-stated**: the Mac is swapping 13 to 17 GB and macOS compresses idle pages. On a Linux host, plan for about 150 to 300 MB per Node service.

**Staging stack (`infrastructure/staging`), prepared and partly deployed in October:**
- **Compose services:** postgres, redis, migrate, safety-control, risk-control, audit-verify, alert-relay, outbox-deadletter, api, worker, scheduler, capture, approval-bot, kite-login, kite-ticker, provider-exporter, channel-news-writer.
- **Hardening:** read-only containers, `cap_drop: ALL`, non-root, resource limits, json-file log caps of 10 MB × 3.
- **systemd units:** backup, backup-verify, offhost backup/verify/drill, audit-verify, health check, capture gap check, alert-on-failure.
- **Missing pieces (also noted by the first security review):**
  - There is **no frontend service**.
  - Traefik routes **only `GET /health`**.
  - There is no `TWINS_SECRET_KEYS` key ring.
  - The worker and scheduler have no health check.
  - The API does not check the schema version at startup.
- **Deployment history:** staging was deployed on a shared Hostinger/Coolify VPS on 29 Oct (commit a0120d7, 13 migrations). It is far behind 0105 and is now unreachable.

**Backups:**
- **Local:** `twins-local.sh backup` writes `pg_dump -Fc`, a `.sha256` and `.keys.txt` (vault key fingerprints) to the same disk. It runs only by hand. Gaps: 22 Nov and 30 Nov have no dump, and 29 Nov to 1 Dec has one.
- **Restore check:** `restore-check` restores into a fixed scratch database on the **same server**, compares counts and opens every credential with the Keychain ring. It was run on 27 Nov twice, with equal counts and 9 of 9 credentials.
- **Off-host (`packages/backup`, `scripts/ops/offhost-backup.ts`):** age-encrypted, S3/R2, manifests, retention, a cross-host drill. **Proven on synthetic data only** (29 Oct and 2 Nov, Cloudflare R2 bucket `twins-backups`, drill secrets present in GitHub). **No live-instance backup has ever left the Mac** (owner item O4/D6).

**Monitoring and alerting:**
- The scheduler evaluates rules including `ops.component.heartbeat_missing`, `ops.redis.unreachable`, `ops.backup.stale`, `ops.queue.not_progressing` and (step 45, not deployed) `ops.host.disk_low`.
- The alerts are rows in PostgreSQL. With no destination configured (O3), they are visible only in the Operations screen.
- When the disk fills, PostgreSQL, the API and the scheduler all stop together, so **no component can raise or deliver the alert**. There is no external dead-man's switch.

**Tests (coordinator's local run, 2 Dec):** unit 5802/5802, integration 2084 passed and 57 skipped, frontend unit 920/920, tsc and lint clean. Playwright e2e was **not run**. My own run on 2 Dec of `tests/unit/ops/hostDisk.test.ts`, `tests/unit/ops/outageGuard.test.ts`, `tests/unit/backup/*` and `tests/unit/ci/*` gave **84/84 passed**. `npm audit --omit=dev --audit-level=high`: root 0 high/critical (8 moderate); frontend 0.

---

## 2. Gap table

| Gap ID | Feature / requirement | Current implementation | Expected behaviour | Evidence | Severity | Status | Cat | Remaining blocker |
|---|---|---|---|---|---|---|---|---|
| IN-01 | Production host | Owner's MacBook Air, 16 GB, shared with ~26 Claude sessions and other projects; swap 13-17 GB | Dedicated host with reserved resources | Brief facts; `docker system df` shows 12 GB of images from all projects | CRITICAL | NOT_IMPLEMENTED | D | Owner chooses and pays for a VPS (section 7) |
| IN-02 | Availability over the last 7 days | none | ≥99% for a monitoring service | api.log timestamps: ~32 h down 30 Nov 21:44 to 2 Dec 06:49; reboots 27 Nov ×2 | CRITICAL | NOT_IMPLEMENTED | D | IN-01, IN-03, IN-05 |
| IN-03 | Process supervision of API / worker / scheduler / frontend | `nohup … &` in `twins-local.sh` `start_api/start_worker/start_scheduler/start_frontend` | Restart on exit, with backoff; start at boot | STEP45_HOST_DISK_GUARD.md §7 ("not supervised") | CRITICAL | NOT_IMPLEMENTED | A (Mac launchd agent) / D (systemd/compose on VPS) | none for a launchd plist; a VPS needs O-decision |
| IN-04 | Auto-start after reboot / Docker restart | Containers `--restart unless-stopped`; services only via `up` (needs the owner's yes) | Whole stack returns unattended | RESTORE_AFTER_REBOOT_2026-11-27.md; SIGNIN_INCIDENT 22 Nov | HIGH | NOT_IMPLEMENTED | B | Owner policy "every `up` needs owner approval" conflicts with auto-restart; needs a decision |
| IN-05 | Survive a Redis/PG connection loss without the process dying | `installOutageGuard` (packages/shared/src/ops/outageGuard.ts) and missing `error` listeners added in step 45 | A process logs the loss and recovers | unit `tests/unit/ops/outageGuard.test.ts` (passed 2 Dec); **no real Redis-kill test against running services**; floating promise not identified | HIGH | IMPLEMENTED_NOT_VERIFIED | A | Integration test that stops Redis under a live API/worker; step 45 deploy (owner yes) |
| IN-06 | Disk-space guard and alert | Launcher `disk_preflight` (refuses below 5 GiB); `hostDisk.ts`; `ops.host.disk_low` | Early warning plus refusal | unit hostDisk tests pass; integration `tests/integration/ops/hostDiskAlerts.test.ts` in the coordinator's run; **not deployed** | HIGH | IMPLEMENTED_NOT_VERIFIED | A (deploy needs owner yes) | step 45 `build-backend` + `up` |
| IN-07 | External (off-host) uptime/dead-man alert | none | A heartbeat to an external service that alerts when it stops | none; alerts live in the same PostgreSQL that dies | CRITICAL | NOT_IMPLEMENTED | C | Alert destination O3 (Telegram chat or webhook) and an external pinger |
| IN-08 | Alert delivery destination | `scripts/ops/alert-relay.ts`, `twins-alert.sh`, Telegram plus webhook sender (tested `tests/integration/alerting/telegram.test.ts`, mocked API) | CRITICAL alerts reach a person | Delivery `NOT_CONFIGURED` locally (STEP45 §7) | CRITICAL | BLOCKED_USER_DECISION | B | O3: owner names a destination |
| IN-09 | Health endpoints | API `GET /health` (liveness only: status, mode); pg/redis healthchecks | Liveness plus readiness (DB, Redis, migrations at expected level) | apps/api/src/index.ts:589; staging README "worker/scheduler no health check", "no schema version check" | MEDIUM | PARTIALLY_IMPLEMENTED | A | none |
| IN-10 | Mac sleep / power | `caffeinate` by hand (memory) | Host that never sleeps | STEP45 §7 "A sleeping Mac runs nothing" | HIGH | NOT_IMPLEMENTED | D | IN-01 |
| IN-11 | Docker Desktop VM robustness | Docker Desktop; it hung once and needed `kill -9` | A native Docker engine on Linux | brief facts | HIGH | NOT_IMPLEMENTED | D | IN-01 |
| IN-12 | Runtime parity | Host Node v26.13.0; CI Node 20/22; staging image Node 22 (digest-pinned) | Production runs the version CI tests | `ps` output; `.nvmrc` = 22 | MEDIUM | PARTIALLY_IMPLEMENTED | A | Pin the launcher to Node 22 (nvm) or add 26 to the matrix; Node 20 is past EOL (Apr 2026) |
| IN-13 | Log rotation and retention | `rotate_log` keeps one `.prev` per restart, no size cap; launcher containers use Docker's default unbounded json-file | Size- or time-capped rotation | `ls ~/.twins-local/local/logs` (2 MB; ~1.5 MB/day API) | LOW | PARTIALLY_IMPLEMENTED | A | none (add `--log-opt max-size` and size-based rotation) |
| IN-14 | Memory monitoring | none (only the disk is measured) | Alert on memory pressure / OOM / swap | no `ops.host.memory*` rule | MEDIUM | NOT_IMPLEMENTED | A | none |
| IN-15 | Production compose: frontend, TLS, key ring | staging compose has no frontend service, routes only `/health`, no `TWINS_SECRET_KEYS` | Full stack behind TLS with the vault key ring | docker-compose.staging.yml lines 281-290; security review 1 | HIGH | PARTIALLY_IMPLEMENTED | A (compose/Dockerfile work) / D (domain, TLS) | none for the code; domain/DNS is an owner choice |
| IN-16 | Staging environment current | VPS at commit a0120d7 (29 Oct, 13 migrations); unreachable 2 Dec | Staging tracks HEAD and is reachable | curl HTTP 000; STAGING_DEPLOYMENT_VERIFICATION.md | HIGH | NOT_IMPLEMENTED | D | Host decision (IN-01) |
| IN-17 | Image build and provenance | Dockerfile (tsx runtime, devDependencies included, base digest-pinned); built on the host, no registry, no scan | A reproducible image with a registry digest and a vulnerability scan | infrastructure/staging/Dockerfile; CI.md "no Docker image build/scan" | MEDIUM | PARTIALLY_IMPLEMENTED | A | none |
| IN-18 | Container hardening on the live Mac | Launcher containers run with default capabilities, no resource limits | The same hardening as the staging compose | twins-local.sh `pg_up/redis_up` | LOW | PARTIALLY_IMPLEMENTED | A | none |
| BR-01 | Scheduled backups | `backup` only by hand (50 dumps over 17 days, irregular; no crontab/launchd) | Automatic daily (or more frequent) backups | `ls backups` dates; `crontab -l` empty | CRITICAL | NOT_IMPLEMENTED | A (launchd/systemd timer) | none for a local timer |
| BR-02 | Off-host copy of LIVE backups | `packages/backup` + `scripts/ops/offhost-backup.ts` exist; R2 bucket and drill secrets exist; never pointed at the live DB | A daily encrypted copy off the Mac | OFF_HOST_BACKUP_AND_RECOVERY.md §13 (synthetic only); FINAL_OWNER_ACTIONS D6 | CRITICAL | BLOCKED_USER_DECISION | B/C | O4: owner approves a destination (R2 exists) and generates a production age key |
| BR-03 | Off-host pipeline correctness | encrypt → upload → re-download → re-hash; manifests; retention; conditional writes | proven | unit `tests/unit/backup/*` (passed 2 Dec), integration `tests/integration/backup/offhostBackup.test.ts`; real R2 run 29 Oct | — | VERIFIED | — | (synthetic data, dir store in CI) |
| BR-04 | Cross-host restore drill | `offhost-drill.yml` (GitHub runner = recovery host) | Monthly proof on real-shaped data | runs 29 Oct / 2 Nov success (`crossHost: true`); **2 Dec run missing**; synthetic only | HIGH | PARTIALLY_IMPLEMENTED | A (investigate the missing run) / B (real data) | BR-02 |
| BR-05 | Same-server restore check | `restore-check` → scratch DB, counts, `vault-check` of every credential | Restore proves data plus credentials | RESTORE_AFTER_REBOOT_2026-11-27.md (×2: equal counts, 9/9 credentials) | — | VERIFIED | — | same disk and server only |
| BR-06 | Full disaster rehearsal (new host from nothing) | Runbook §11 (VPS-shaped); none for the Mac | A timed restore of live data plus secrets on a clean machine | never done for the live instance | CRITICAL | NOT_IMPLEMENTED | A (write and rehearse on a throwaway instance) / D | BR-02, BR-07 |
| BR-07 | Vault key ring disaster recovery | Keys only in the macOS login Keychain (`twins-local`); `.keys.txt` holds fingerprints only | Escrowed copy (password manager / offline) with a tested recovery | twins-local.sh `vault_init`, `backup` line 686 | CRITICAL | NOT_IMPLEMENTED | B | Owner chooses the escrow; losing the Mac makes stored provider credentials unreadable (users would re-enter them) |
| BR-08 | Other Keychain secrets (DB role passwords, Redis, service key, Telegram session key) | Keychain only | Documented regeneration or escrow | twins-local.sh `kc_ensure_hex` | HIGH | PARTIALLY_IMPLEMENTED | A (document the regeneration path) | DB role passwords can be reset by the owner role; the Telegram session needs a re-login |
| BR-09 | Backup retention / pruning | none locally (50 dumps kept); off-host 7/4/6 is designed | A bounded local history | `ls backups` | LOW | NOT_IMPLEMENTED | A | Deletion is the owner's decision (STEP45 §5) |
| BR-10 | Backup freshness alert | `ops.backup.stale` reads `$STATE/status/backup.json`; the launcher's `backup` writes no status file; the status dir does not exist | The alert reflects real backups | services/scheduler/src/opsAlerts.ts:29-32; `ls ~/.twins-local/local/status` → missing | MEDIUM | PARTIALLY_IMPLEMENTED | A | none |
| BR-11 | Redis persistence | AOF `everysec` in the volume; not backed up (by design, the outbox is in PG) | Queue rebuilt from PG | DURABLE_INTAKE_OUTBOX design; reconciler | LOW | IMPLEMENTED_NOT_VERIFIED | A | No test restores PG and drops Redis on the live layout |
| BR-12 | Rollback of code | Pinned `backend` + `backend-fb0e576` (no `backend.prev` now), `frontend.before-p42/p44` | One-step rollback with the matching schema | `ls ~/.twins-local` | MEDIUM | PARTIALLY_IMPLEMENTED | A | Migrations are forward-only: rolling back past 0103-0105 means restoring a dump; no test proves the old code runs on the new schema |
| BR-13 | Point-in-time recovery | none (daily-at-best dumps) | WAL archiving or a ≤1 h RPO | — | MEDIUM | NOT_IMPLEMENTED | D | IN-01 |
| BR-14 | Volume-loss recovery | 1 Dec: pg/redis containers lost and recreated from intact volumes by a person (raw tars taken first) | Scripted, rehearsed | backups dir `*-raw-before-recreate-20261201T030759Z.tar` | HIGH | PARTIALLY_IMPLEMENTED | A | none |
| CI-01 | Hosted CI on current code | ci.yml (static, unit 20/22, integration 20/22 on PG16/Redis7, crash-recovery, ci-gate) | Every commit runs on a hosted runner | gh: last green 12 Nov (ef028ec); 62 commits since never run; main 152 behind | HIGH | BLOCKED_USER_DECISION | B | The owner has not authorised a push |
| CI-02 | Will ci.yml pass on a hosted runner today? | needs no secrets; installs postgresql-client; audit gate | green | Local equivalents green 2 Dec (coordinator); `npm audit` high/critical = 0 on 2 Dec; **Node 20 leg not run locally** | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | A push (CI-01); Node 20 may need dropping (EOL) |
| CI-03 | Frontend workflow | frontend.yml (typecheck, lint, unit, build, Playwright against `stubBackend.mjs`) | green | last green 12 Nov; frontend `npm audit` 0 high | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | e2e not run since 12 Nov |
| CI-04 | Playwright e2e (52 entries in frontend/e2e, stub API) | exists | Run before each deploy | Not run on 2 Dec; the stub backend means no real-API e2e | HIGH | IMPLEMENTED_NOT_VERIFIED | A | none (needs a free port and a disk check) |
| CI-05 | Real-stack e2e (browser → BFF → API → PG) | canary (`scripts/ops/canary.ts`, API-level, throwaway DB); no browser e2e on the real API | One browser flow against the real API | `$STATE/status` absent → canary never run on the live launcher | MEDIUM | PARTIALLY_IMPLEMENTED | A | none |
| CI-06 | Crash-recovery tests (SIGKILL) | 4 files in tests/integration/runtime | green | Hosted green 12 Nov; opt-in `TWINS_CRASH_TEST=1`, probably among the 57 local skips on 2 Dec (not confirmed) | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | Re-run with the flag |
| CI-07 | Backup/restore tests | unit + `tests/integration/backup/offhostBackup.test.ts` (same-server pg_dump/pg_restore) | green | in the integration suite; CI installs pg client tools | — | VERIFIED | — | dir store only, not off-host |
| CI-08 | Launcher tests | `bash -n` only; disk functions exercised in a scratch copy | Tests for `up/backup/restore-check` on a `verify*` instance | STEP45 §8 | MEDIUM | NOT_IMPLEMENTED | A | none |
| CI-09 | CI failure alert | ci-failure-alert.yml (main only) | Alert reaches a person | runs on 7 Nov **skipped** (no failure); no `TWINS_ALERT_WEBHOOK_URL` secret (`gh secret list` shows drill secrets only) | LOW | BLOCKED_USER_DECISION | B | O3 |
| CI-10 | Branch protection / required ci-gate | Policy only (CI.md) | Enforced | The repository is now public, so protection is free | MEDIUM | NOT_IMPLEMENTED | B | Owner setting (also decide public vs private) |
| CI-11 | Action pinning / supply chain | `actions/*@v4` tags, not SHAs; Dependabot active | SHA-pinned actions | workflow files | LOW | PARTIALLY_IMPLEMENTED | A | none |
| CI-12 | Deployment pipeline | Manual launcher `build-backend` + `up`; deploy docs per step | Repeatable CD with a pre-deploy backup, a smoke test and automatic rollback | DEPLOY_P44_2026-11-29.md | MEDIUM | PARTIALLY_IMPLEMENTED | A/D | IN-01 |
| CI-13 | Coverage threshold | none | Coverage floor in CI | CI.md "no coverage threshold" | LOW | NOT_IMPLEMENTED | A | none |
| CI-14 | Ops runbooks | STEP45_HOST_DISK_GUARD, RESTORE_AFTER_REBOOT, OFF_HOST_BACKUP_AND_RECOVERY §11, OPERATIONAL_ALERTING | Runbooks for the live (Mac or VPS) layout, including disk-full and volume loss | docs exist; volume-loss procedure of 1 Dec not written up as a runbook | LOW | PARTIALLY_IMPLEMENTED | A | none |

**Counts per status (46 rows: IN 18, BR 14, CI 14):**

| Status | Rows |
|---|---|
| VERIFIED | 3 (BR-03, BR-05, CI-07) |
| IMPLEMENTED_NOT_VERIFIED | 7 (IN-05, IN-06, BR-11, CI-02, CI-03, CI-04, CI-06) |
| PARTIALLY_IMPLEMENTED | 15 |
| NOT_IMPLEMENTED | 17 |
| BLOCKED_USER_DECISION | 4 (IN-08, BR-02, CI-01, CI-09) |
| BLOCKED_EXTERNAL / BLOCKED_INFRASTRUCTURE | 0 (the host dependency is marked Category D instead) |

---

## 3. Domain score

| Domain | Score | Why |
|---|---|---|
| Infrastructure and availability (10%) | **20%** | Containers have healthchecks and restart policies, the disk and outage guards are written, and a hardened staging compose exists. But: a shared laptop host, no supervision, no boot start, no external alerting, about 32 h downtime in the last week, and step 45 not deployed. |
| Backup, recovery and disaster readiness (8%) | **30%** | Same-server restore with credential check is rehearsed, and the off-host pipeline is proven on synthetic data. But no live backup leaves the Mac, backups are manual, the vault keys are not escrowed, and no full DR rehearsal has been done. |
| Testing, CI/CD and operations (5%) | **55%** | Strong suites (5802 unit, 2084 integration, crash-recovery SIGKILL tests, audit verify in CI), all green locally on 2 Dec, and workflows that are known to run hosted. But nothing has run hosted for 62 commits, e2e was not run, there is no branch protection and no launcher tests. |
| **Weighted combined** | **≈31%** | (20×10 + 30×8 + 55×5) / 23 |

**Confidence: High** for the infrastructure and backup scores (measured on the live host and in GitHub). **Medium** for CI (whether a hosted run passes today is inferred, not run).

**Missing for production:** a dedicated host, supervision and boot start, an external alert destination plus dead-man's switch, scheduled and off-host live backups, vault key escrow, one full DR rehearsal on a clean host, hosted CI on HEAD, and an e2e run.

---

## 4. Category A work list (no owner policy, no external credential)

| # | Task | Files | Size |
|---|---|---|---|
| 1 | **Real outage integration test.** Start the API and worker against test PG/Redis, stop Redis (and then PG) for 30 s, assert that the processes are still alive and recover (heartbeat resumes, a queued job completes). This closes the gap STEP45 §8 names. | `tests/integration/runtime/outageSurvival.test.ts` (new, opt-in like `TWINS_CRASH_TEST`), add to the `crash-recovery` job in `.github/workflows/ci.yml` | M |
| 2 | **Supervision template for the Mac.** launchd plists (`KeepAlive`, `ThrottleInterval`) that run a new launcher sub-command `serve <component>` in the foreground, so launchd restarts each service. Shipped as `.example`, like `com.twins.canary.plist.example`; installing it is the owner's yes (IN-04). | `tools/local-persistent/com.twins.*.plist.example`, `twins-local.sh` | M |
| 3 | **Scheduled local backup plus status file.** `backup` writes `$STATE/status/backup.json` (the format `opsAlerts.ts` already reads) so `ops.backup.stale` works. Add a launchd timer example. | `twins-local.sh` `backup()`, `tools/local-persistent/*.plist.example`, unit test for the status format | S |
| 4 | **Production compose completion.** Add a `frontend` service (Next standalone), route `/` and `/api` through Traefik/Caddy with TLS, pass the vault key ring from a root-only env file, add worker/scheduler healthchecks (heartbeat file or `/health` on a side port), and add a startup schema-version check. | `infrastructure/staging/docker-compose.staging.yml`, `Dockerfile`, new `Dockerfile.frontend`, `apps/api/src/index.ts` | L |
| 5 | **Readiness endpoint.** `GET /health/ready` checks the PG ping, Redis ping and applied-migrations count against the journal; the launcher `wait_for` uses it. | `apps/api/src/index.ts`, integration test | S |
| 6 | **Investigate the missing 2 Dec drill run** and make the drill alert when it has not run in 35 days (it already has `status drill` max age). | `.github/workflows/offhost-drill.yml` | S |
| 7 | **Disaster-recovery rehearsal script for a `verify*` instance.** Take a dump plus an exported key ring into a temp dir, `destroy` the verify instance, restore from scratch, `verify-db` and `vault-check`, and time it. Document the RTO. | `tools/local-persistent/twins-local.sh` (new `dr-rehearsal`, verify instances only), `docs/twins/` runbook | M |
| 8 | **Runtime parity.** Pin the launcher to Node 22 (`.nvmrc`), or add Node 24/26 to the CI matrix and drop EOL Node 20. | `twins-local.sh`, `ci.yml`, `frontend.yml` | S |
| 9 | **Log hygiene.** `--log-opt max-size=10m --log-opt max-file=3` on launcher containers; size-based rotation of service logs. | `twins-local.sh` | S |
| 10 | **Memory/swap probe and alert** (`ops.host.memory_pressure`) next to the disk probe. | `packages/shared/src/ops/`, `services/scheduler/src/opsAlerts.ts`, tests | M |
| 11 | **Launcher tests.** Run `up/status/backup/restore-check/down/destroy` on a `verifyci` instance in a Docker-capable job (macOS Keychain calls behind an adapter). | `tests/integration/launcher/`, `twins-local.sh` | L |
| 12 | **SHA-pin GitHub actions; add an image build and scan job** (no push). | `.github/workflows/*.yml` | S |
| 13 | **Run Playwright e2e and the crash-recovery suite locally now** (check free disk ≥ 10 GiB first) and record the result. | none | S |

---

## 5. Owner decisions

| ID | Decision | Options | Recommendation | Consequence |
|---|---|---|---|---|
| OD-1 | Production host (IN-01) | (a) stay on the Mac; (b) dedicated VPS in or near India; (c) a dedicated always-on spare Mac mini | **(b)** DigitalOcean Bangalore 4 vCPU / 8 GB, or Lightsail Mumbai 8 GB (section 7) | (a) keeps repeating the 30 Nov to 2 Dec outages; (b) about US$45-65/month; (c) has no laptop sleep, but the same single disk and power |
| OD-2 | Alert destination (O3) | Telegram alert chat via the existing relay; webhook; e-mail | **Telegram chat plus an external dead-man ping** (healthchecks.io free tier) | Without it, every outage is found by a person by chance |
| OD-3 | Off-host backup (O4/D6) | Cloudflare R2 (bucket `twins-backups` already exists); Backblaze B2; provider snapshots | **R2**, with a new **production** age key held in the password manager plus an offline copy | Until then, losing the Mac loses all data since 16 Nov |
| OD-4 | Vault key escrow (BR-07) | Password manager item; printed/offline copy; both | **Both**, with a fingerprint check during each monthly drill | Without escrow, a Mac loss makes every stored provider credential unreadable |
| OD-5 | Auto-restart vs "every `up` needs the owner's yes" (IN-04) | Keep manual; allow supervised restart of the SAME pinned build (no code change); allow boot start | **Allow supervised restart and boot start of the already-approved pinned build**; new code still needs a yes | Manual restarts produced 9-23 h outages |
| OD-6 | Push to GitHub / run hosted CI (CI-01) | Push the branch (CI runs, no deploy); keep local | **Push** (CI has no secrets and no deploy) | 62 commits currently have no independent CI evidence |
| OD-7 | Repository visibility (finding 3) | Keep public; make private | **Make private unless public is intended.** Note: private loses free branch protection; GitHub Pro is about $4/month | The code, infrastructure and domain are now public |
| OD-8 | Deploy step 45 (disk and outage guard) | yes / no | **Yes, after a backup** | Without it the live host still has no disk warning and still dies on a Redis rejection |

---

## 6. Hard-gate findings

1. **Untested recovery (FAIL).** No live-data restore on a different machine has ever been done. The only live backups are on the same disk as the database, and the vault keys exist only in one login Keychain. A single SSD failure, theft or loss of the Mac loses everything since 16 Nov, including all audit chains.
2. **Availability (FAIL).** About 32 h of downtime between 30 Nov 21:44 and 2 Dec 06:49 UTC. Nothing supervises the services, and no external party alerts on any outage. The alert system lives inside the database that fails.
3. **Code running without CI evidence.** The live code 3a7ebea and HEAD 9282a53 have never run on hosted CI. The last hosted green is 12 Nov (ef028ec).
4. **Undeployed protective fixes.** The disk and outage guards are not on the live host, so the exact failure of 30 Nov and 1 Dec can recur unchanged.
5. **Public repository** (relay to the security auditor). It contains infrastructure layout, role scripts, egress design and the staging domain.
6. **Host contention.** Swap at 13-17 GB on a 16 GB machine with ~26 concurrent agent sessions. A production trading-intelligence service cannot share that host, even on paper.

---

## 7. Production hosting recommendation

**Is the Mac suitable for production? No.** It is a shared, swapping laptop that sleeps, reboots for macOS updates, and runs Docker inside a VM that stops when the disk fills. The services are unsupervised, and its only backups are on its own disk. It went down four times in six days (27 Nov ×2, 30 Nov, 1 Dec), the last time for about 23 h. It is acceptable as a development or preview machine only.

**Sizing from the measured footprint.** The data is tiny: 40 MB DB, 2.6 MB dumps. Containers use about 200 MB. Node services, once honestly measured, need about 1-1.5 GB. Builds need more: the Next.js production build and the TDLib image build are the peak (Next builds commonly need 2-4 GB). Recommended:

- **4 vCPU, 8 GB RAM, ≥80 GB SSD**, Ubuntu 24.04 LTS, Docker Engine (not Desktop)
- The staging compose with the Category A item 4 additions, Caddy/Traefik TLS, systemd timers for backup, verify and drill
- Swap 2 GB, unattended security upgrades, and Docker log caps (already in the compose)

A 4 GB plan will run the stack, but builds should then happen in CI or on another machine and be shipped as images. Build on the server only with 8 GB.

**Options (prices checked 2 Dec 2026, excluding tax/GST; confirm at checkout):**

| Option | Plan | Price | Notes | Source |
|---|---|---|---|---|
| **DigitalOcean, Bangalore** | Basic 4 vCPU / 8 GiB / 160 GiB | **$48/mo**; +30% daily backups = **$62.40/mo** | India region; the page does not show regional price differences | https://www.digitalocean.com/pricing/droplets |
| **AWS Lightsail, Mumbai (ap-south-1)** | 2 vCPU / 8 GB / 160 GB | **$44/mo** (with IPv4); snapshots $0.05/GB-mo (~$1-3/mo here) | Mumbai bundles include half the transfer allowance; the page does not state a separate Mumbai price | https://aws.amazon.com/lightsail/pricing/ |
| **Hetzner, Singapore** | CPX32, 4 vCPU / 8 GB / 160 GB NVMe | **€49.49/mo** (Helsinki €30.49) | No India location; Singapore is the nearest; backups "from €1.098/mo" | https://www.hetzner.com/cloud/regular-performance/ |
| **Hostinger VPS** | KVM 2, 2 vCPU / 8 GB / 100 GB | **₹779/mo** first 24-month term, renews ₹1,199/mo | KVM 4 (4 vCPU/16 GB) ₹1,099 → ₹2,399. Weekly backups included. The pricing page does not list India as a location. The owner already has a shared Hostinger/Coolify VPS (staging); the README records root-only SSH and an exposed Ollama port there, so a **new dedicated** VPS is advised, not reuse. | https://www.hostinger.com/in/pricing/vps-hosting |

**Off-host backup store:**
- **Cloudflare R2:** $0.015/GB-month, the first 10 GB-month free, egress free (https://developers.cloudflare.com/r2/pricing/). At about 3 MB per dump with 7/4/6 retention, this is **$0/month** for the foreseeable future. The bucket and code already exist.
- **Backblaze B2:** $6.95/TB-month, the first 10 GB free (https://www.backblaze.com/cloud-storage/pricing). Object Lock is not stated on the pricing page.

**Alert relay:**
- The existing `alert-relay` with Telegram delivery costs **$0** (it uses a bot and a private alert chat).
- Add an external dead-man's switch: healthchecks.io Hobbyist is **free for 20 checks**, and its next tier is $5/mo (https://healthchecks.io/pricing/). Its free-plan notification channels are not stated on the pricing page. The scheduler or a systemd timer pings it every minute, and silence raises the alert even when the host is dead.

**Estimated monthly total:**

| Choice | Total |
|---|---|
| DigitalOcean BLR 8 GB with daily backups | **≈ $62** |
| Lightsail Mumbai 8 GB plus snapshots | **≈ $46** |
| Hetzner SIN CPX32 plus backups | **≈ €51-59** |
| Hostinger KVM 2 | **≈ ₹779 (first term) / ₹1,199 (renewal)** |

R2 and Telegram/healthchecks add $0 at this size.

**Data residency / SEBI.** SEBI's "Framework for Adoption of Cloud Services by SEBI Regulated Entities" (6 Mar 2023, SEBI/HO/ITD/ITD_VAPT/P/CIR/2023/033, https://www.sebi.gov.in/legal/circulars/mar-2023/framework-for-adoption-of-cloud-services-by-sebi-regulated-entities-res-_68740.html) applies to **SEBI-regulated entities**. Secondary summaries say the data-localisation provision of the later CSCRF (31 Dec 2024) is in abeyance. I did not read the primary circular text. Whether TWINS, a paper-only private tool, falls under any of this is **unknown** and is a legal question for the owner. An India region (DigitalOcean Bangalore, AWS Mumbai) avoids the question if it ever matters.
