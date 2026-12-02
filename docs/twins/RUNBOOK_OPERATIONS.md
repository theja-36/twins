# TWINS operations runbook

Paper trading only. This runbook covers the persistent local instance on the Mac (`tools/local-persistent/twins-local.sh`, instance `local`) and the production compose (`infrastructure/production/`). Every command below is run by the owner. Nothing here is run automatically, and nothing installs itself.

Written 2 Dec 2026 (Phase C). The launcher additions described here are in the repository. They are **not yet used on the live instance**: none has been run there, and supervision, the backup timer and the audit timer are **not installed**.

Throughout, `L` means `bash tools/local-persistent/twins-local.sh`. Run it from the repository the live instance uses (the p5-step37 worktree).

---

## 1. Start, stop, status

| Action | Command | Notes |
|---|---|---|
| Start (or restart) everything | `L up` | Disk preflight, containers, migrations (the guarded migrator), role scripts (including `readiness-role.sql`), then API, worker, web app, and the scheduler if it is on. Needs the owner's yes. |
| Stop the services and containers | `L down` | Data stays in the volumes. Supervised services are booted out of launchd first, so launchd does not restart them. |
| What is running | `L status` | Disk, containers, ports, worker and scheduler, API liveness **and readiness**, supervision, database, vault, feeds, builds. |
| Restart the API only | `L restart-api` | Under supervision, launchd restarts it (`kickstart -k`). |
| Restart the web app only | `L restart-frontend` | |

**Liveness and readiness.**
- `GET /health` is liveness: the process answers. It never touches a dependency.
- `GET /health/ready` is readiness. It returns 200 `{"status":"ready"}` only when the database and Redis answer and the applied migrations are exactly this code's journal head (count and newest file hash). Otherwise it returns 503 `{"status":"not_ready"}`.
- Neither route needs credentials, and neither returns details. The API log records which check failed as `health.ready.failed` with fixed codes.
- The migration check needs the grant in `infrastructure/staging/readiness-role.sql`, which `up` applies. Without it, readiness fails closed.

## 2. Supervision (launchd): install only on the owner's decision (OD-5 / IN-04)

The services normally run under `nohup` and nothing restarts a crashed process. That produced the 9 to 23 hour outages of 27 Nov to 2 Dec.

| Command | What it does |
|---|---|
| `L supervise-install` | **Dry run.** Prints each launchd job, its plist path, what it runs and its logs. Nothing is installed. |
| `L supervise-install --yes` | Installs and loads the four service jobs (`com.twins.local.api`, `.worker`, `.scheduler`, `.frontend`) from `tools/local-persistent/launchd/*.plist.template` into `~/Library/LaunchAgents/`. |
| `L supervise-install --yes --at-login` | The same, and the services also start when the owner logs in (RunAtLoad). |
| `L supervise-install --yes backup audit-verify` | Installs the two daily **timers**. Name them explicitly; they are never installed by default. |
| `L supervise-status` | For each job: installed, loaded, state, pid, last exit code and number of runs. |
| `L supervise-uninstall [--yes] [components]` | Dry run without `--yes`. With `--yes` it boots out and removes the jobs, which stops a running supervised service. |

How supervision behaves:
- **Restarts.** Each service job runs `L serve <component>` in the foreground: the same clean environment, Keychain secrets and pinned backend as `up`. `KeepAlive/SuccessfulExit=false` means launchd restarts the service after a crash (a non-zero exit or a signal), at most once every 30 seconds (`ThrottleInterval`). It does not restart after a clean stop, which exits 0.
- **Existing processes.** A copy started earlier by `up` keeps running. The launchd `serve` waits for it and takes over only when it ends. After installation, `up` starts the services through launchd and `down` boots them out.
- **Scheduler.** `serve scheduler` exits 0 (and stays stopped) while `L scheduler` is off.
- **Logs.** Service output goes to `~/.twins-local/local/logs/<component>.log`, which moves aside at 50 MiB (one earlier copy is kept). launchd's own output goes to `launchd-<component>.log`.
- **Docker.** Docker Desktop must be running. `serve` refuses (and launchd retries) while Docker, PostgreSQL or Redis is down.
- **Not verified:** whether `KeepAlive` with `SuccessfulExit=false` starts a job at load when `RunAtLoad` is false, and whether `tsx` passes on a clean exit code on SIGTERM. Check with `supervise-status` after installing.

## 3. Backups

### Local backup
- `L backup` runs `pg_dump -Fc` in the container, proves the dump readable with `pg_restore --list`, writes the dump's `.sha256` and `.keys.txt`, and then writes the **status file** `~/.twins-local/local/status/backup.json`.
- The status file holds `ok`, `ts`, `epoch`, `last_ok_epoch`, `kind`, `step`, `file` and `bytes`. A failed backup writes `ok:false` and keeps `last_ok_epoch`.
- The scheduler's `ops.backup.status_unavailable` alert therefore resolves after the first backup, and `ops.backup.stale` (more than 26 hours, or a failed last attempt) works.

### Scheduled backup
- `L backup-scheduled` is what the `backup` timer runs daily at 19:05 local time. It runs the local backup, then the prune (only if the owner set a window), then the off-host copy (only if configured).
- Exit code: the backup's code if the backup failed; 4 if only the off-host copy failed.

### Retention (`local-backup-retention-v1`)
- **Default: every backup is kept.**
- `L backup-prune` only lists what would be removed (dry run). `L backup-prune --apply` removes dumps older than `TWINS_BACKUP_KEEP_DAYS` days, each with its `.sha256` and `.keys.txt`.
- `TWINS_BACKUP_KEEP_DAYS` must be 7 to 3650 days. The newest `TWINS_BACKUP_KEEP_FLOOR` dumps (default 7, minimum 3) are never removed.
- Age is read from the time in the file name.
- To make the timer prune, set the variables when installing it, for example `TWINS_BACKUP_KEEP_DAYS=30 TWINS_BACKUP_PRUNE_APPLY=yes L supervise-install --yes backup`. They are copied into the plist.

### Off-host copy (owner decision O4): not configured
`L offhost-backup` runs the existing encrypted pipeline (`scripts/ops/offhost-backup.ts`, `packages/backup`): dump, bundle, age-encrypt to a public recipient, upload, then re-download and re-checksum.

It runs **only** when both of these exist:
1. `~/.twins-local/local/offhost.env` (mode 0600) with non-secret settings: `TWINS_BACKUP_S3_ENDPOINT`, `TWINS_BACKUP_S3_BUCKET`, optionally `TWINS_BACKUP_S3_REGION`, `TWINS_BACKUP_AGE_RECIPIENT` (the public key), and optionally `TWINS_BACKUP_ENV_NAME`.
2. The Keychain items `offhost-s3-access-key-id` and `offhost-s3-secret-access-key`, in service `twins-local`.

Otherwise it prints `NOT CONFIGURED` and sends nothing. No destination is assumed. The status file is `offhost-backup.json`.

### Restore check (existing)
`L restore-check <file>` restores into the scratch database `twins_local_restore_check` **on the live server**. Remove it afterwards with `L restore-drop`.

## 4. Restore rehearsal (RTO measure)

`L restore-rehearsal [<file.dump>]` uses the newest backup unless a file is given. It:
1. checks the checksum and the disk;
2. starts a **throwaway** `postgres:16-alpine` container (`twins-rehearsal-local`, tmpfs 2 GiB, random loopback port, random password);
3. creates the `twins_*` roles named on the live server, then runs `pg_restore --exit-on-error`;
4. applies the role scripts as `up` does;
5. runs **verify-db** against the copy;
6. compares **row counts table by table** with the live database. A missing table fails the rehearsal. A table with more rows restored than live is reported. Tables behind live are expected, because the live database has moved on since the dump;
7. runs the **vault check** of the restored credentials with the Keychain key ring;
8. **removes the container**, whatever happened.

The result and the elapsed seconds go to `status/restore-rehearsal.json`. The live database is only read.

`L restore-rehearsal` has not been run yet, so there is no measured RTO.

## 5. Audit-chain verification

`L audit-verify` runs `scripts/ops/verify-audit-chain.ts` read-only, as the owner, with `--require-ddl-watch`, the anchor file `~/.twins-local/local/audit/audit-anchor.json` and the status file `status/audit-verify.json`.

The `audit-verify` timer runs it daily at 19:35 local time.

The scheduler raises two alerts from the status file:
- `ops.audit.verification_failed` (CRITICAL) when the last run failed;
- `ops.audit.verification_stale` (WARNING) when there has been no pass for 26 hours or the file is unreadable.

Neither rule fires until the file exists. Operations already shows the last verification.

## 6. Disk

- `L disk` prints the free space against `host-disk-policy-v1`: WARN below 10 GiB, CRITICAL below 5 GiB.
- `up`, `backup`, `build-*`, `restore-check` and `restore-rehearsal` refuse with exit 3 below CRITICAL. For an emergency restore only, set `TWINS_DISK_GUARD_OVERRIDE=yes`.
- Free space in this order:
  1. old dumps: list them with `L backup-prune` under a window you choose, then `--apply`;
  2. `~/.twins-local/frontend.before-*` and `backend-*` rollback copies older than the last two deploys;
  3. Docker: `docker system df`. Never prune the `twins_local_*` volumes.
- New launcher containers cap their Docker logs (`--log-opt max-size=10m --log-opt max-file=3`). Containers that already exist keep their settings until they are recreated.

## 7. Outages (Redis, PostgreSQL, Docker)

**Expected behaviour** (proved by `tests/integration/runtime/outageSurvival.test.ts` on throwaway stores):
- The API and worker processes stay up through a Redis outage and through a PostgreSQL outage.
- `/health` stays 200 and `/health/ready` turns 503.
- A Telegram update accepted during a Redis outage is kept in the PostgreSQL outbox and completed after Redis returns. During a PostgreSQL outage the API refuses updates (5xx), and Telegram redelivers them.
- After the store returns: readiness is 200, the worker's heartbeat advances, and new work flows.

**What to do:**
1. `L status`: are the containers up?
2. If Docker stopped (for example, the disk filled), free disk space (section 6), start Docker Desktop, then `L up`. The containers use `--restart unless-stopped`.
3. If the processes are gone: without supervision, run `L up`. With supervision, launchd restarts a crashed process, and `L supervise-status` shows the last exit.
4. Redis memory: the launcher's Redis runs with `maxmemory 512mb` and `maxmemory-policy noeviction`, which BullMQ requires. A full Redis refuses new jobs; it does not drop existing ones. Raise the cap with `TWINS_REDIS_MAXMEMORY=768mb` at `up`. Finished jobs are bounded on every producer (`removeOnComplete` 1000, `removeOnFail` 5000).

## 8. Migrations

- `L pending-migrations` is read-only and shows what `up` would apply.
- `packages/database/src/migrate.ts` refuses (exit 1, nothing applied) when:
  - the journal's `when` values are not strictly increasing;
  - a journal entry has no file, or a file has no journal entry;
  - the database records more migrations than the journal;
  - a pending entry's `when` is not greater than the newest applied one. drizzle would otherwise skip that entry silently.
- After migrating, it checks that exactly one row per journal entry is recorded and that the newest row is the last journal file.
- An applied file that was edited later produces a warning only.

## 9. Rollback

Before every deploy, run `L backup` and note the dump name.

| Situation | Steps |
|---|---|
| Code only | `mv ~/.twins-local/backend ~/.twins-local/backend.bad && mv ~/.twins-local/backend.prev ~/.twins-local/backend`, then `L up` (owner's yes). The web app works the same way with the `frontend.before-*` copy. |
| Code and a migration | Migrations are forward-only. Rehearse the restore first with `L restore-rehearsal <dump>`. Then `L down`, recreate the database from the dump (by hand, following the deploy record of that step), and `L up` with the earlier backend. |
| Supervision | `L supervise-uninstall --yes`, then `L up`. |

## 10. Production compose (`infrastructure/production/`): not deployed

Files:
- `docker-compose.production.yml`
- `Caddyfile`: TLS with ACME, host name from `TWINS_HOSTNAME`
- `Dockerfile.frontend`: the Next.js standalone web app and its BFF
- `with-secrets.sh`: secret files to process environment
- `heartbeat-check.mjs`: health check for the worker and scheduler
- `production.env.example`: non-secret settings

Steps on the host (OD-1 chooses the host):
1. Build the images on the build host: `docker build -f infrastructure/staging/Dockerfile -t twins-app:<tag> .` and `docker build -f infrastructure/production/Dockerfile.frontend -t twins-frontend:<tag> .`
2. Create the secret files in `/etc/twins/secrets` (directory root 0700; files 0400). Ownership: uid 1000 for the app secrets, uid 999 for `redis_password`, root for `postgres_password`. The files are:
   - `postgres_password`, `redis_password`
   - `db_url_owner|app|auth|platform|system`: full connection strings
   - `redis_url`, `api_key`, `webhook_secret`
   - `vault_keys` (JSON key ring) and `vault_active_key`

   Escrow the key ring (OD-4).
3. Copy `production.env.example` to `/etc/twins/production.env` (0600) and fill it in. Validate with `docker compose -f infrastructure/production/docker-compose.production.yml --env-file /etc/twins/production.env config -q`.
4. `docker compose ... up -d postgres redis`, then `... --profile migrate run --rm migrate`.
5. Apply the role scripts as the owner with psql, in this order: `app-role.sql` for `twins_app` and `twins_system`, `system-role.sql`, `auth-role.sql`, `platform-role.sql`, `readiness-role.sql`, and `trader-bot-role.sql` if present. Same order as `apply_role_scripts`.
6. `docker compose ... up -d`. The API is healthy only when ready, and the web app and the edge wait for it. Add `--profile scheduler` once the owner turns the scheduler on.
7. Timers on the host: daily backup, audit verification (`--profile ops run --rm audit-verify`) and the monthly drill, as in the staging systemd units.

Not done or not verified:
- The image digests of `caddy:2.8.4-alpine` cannot be resolved offline.
- Nothing has been built or started.
- The API's optional trader-bot pool (`TWINS_TRADER_BOT_DATABASE_URL`) is not wired in the production compose.
