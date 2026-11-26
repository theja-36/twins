# Staging deployment plan — Stages 09.5–10.11 (PREPARED ONLY, NOT EXECUTED)

Nothing here has been run. Every step needs explicit owner authorisation at the time it is performed: committing and merging this branch, building the image, touching the staging host, migrating, starting services. Follow `infrastructure/staging/README.md` for everything this plan does not change (non-root deploy user, egress allow-lists, Telegram guards). Live trading stays disabled throughout: `LIVE_TRADING=false` is a literal in the compose file.

## 0. Preconditions (decisions and changes that must exist BEFORE the deployment window)

| # | Precondition | Owner | State |
|---|---|---|---|
| P1 | Review and commit the working tree (inventory: `STAGE10_RC_INVENTORY.md`), merge through the normal PR and CI process; the image is built from that commit (`TWINS_IMAGE_TAG=main-<sha>`) | owner | REQUIRES AUTHORISATION |
| P2 | Staging compose/env carry the Stage 10 variables (`TWINS_SECRET_KEYS`, `TWINS_SECRET_ACTIVE_KEY`, AI/Apify budgets, `TWINS_TELEGRAM_WEBHOOK_BASE`) for the api service (R-01) | owner + engineering | BLOCKED (infrastructure change not made) |
| P3 | Marketplace runner placement decided: no runner (the marketplace shows NOT RUNNING and queues nothing — acceptable), or a runner with container-runtime access on a host whose risk is accepted (rootless Docker preferred) (R-01) | owner | REQUIRES DECISION |
| P4 | Frontend hosting decided (domain, TLS reverse proxy, cookie mode, supervision) (R-02). Without it, deploy the backend only | owner | BLOCKED |
| P5 | A fresh key ring generated on the host for `TWINS_SECRET_KEYS` (32 random bytes, base64), stored only in `staging.env` (mode 600), never in the repository | owner | REQUIRES AUTHORISATION |
| P6 | The pinned runtime image `alpine@sha256:28bd5fe8…943f8b` loaded on the runner host (only if P3 = runner) | owner | REQUIRES AUTHORISATION (download) |

## 1. Pre-deployment checks (read-only)

1. On the release commit: `npm ci`, `npx tsc -b`, root and frontend unit suites, the full Playwright suite (stub) and the integration suite on a disposable database with `TWINS_BACKUP_TEST_PG_CONTAINER` set and `TWINS_CRASH_TEST=1`. Expected counts: see the Stage 10.11 report.
2. `node scripts/ci/secret-scan.mjs`: no findings.
3. On staging, read-only:
   * `docker compose … ps`: everything healthy;
   * `twins-backup --status`: the last backup is under 26 h old;
   * the record of the current image tag (the rollback target);
   * the recorded migration count (`select count(*) from drizzle.__drizzle_migrations`; expected 50 = through 0049).
4. Confirm `/health` reports `liveTradingEnabled: false`.

## 2. Database backup (mandatory, immediately before migrating)

1. `twins-backup` (encrypted daily path), or `bash infrastructure/staging/backup-postgres.sh --yes <dir>` (custom-format dump through `docker compose exec postgres pg_dump`). Both dump inside the postgres container, so the host needs no PostgreSQL client tools.
2. Verify the dump before continuing: `bash infrastructure/staging/restore-check-postgres.sh --yes <dump>` restores into the scratch database `twins_restore_check` only and reports table and migration counts.
3. Record the dump's sha256 and the restore-check output in the deployment log. **Do not continue without a verified dump.**

## 3. Migration order

1. Stop the services that write to the database (api, worker, scheduler, approval-bot, capture). The database stays up.
2. Run the one-shot `migrate` service (profile `migrate`) as the owner. It applies 0050 → 0057 in order. 0057 creates the door roles: the owner must be a superuser or hold CREATEROLE.
3. `DATABASE_URL=<owner> node scripts/ci/verify-migrations.mjs` reports 58 migrations and invariants present.

## 4. Application-role setup (as the owner, after migrating, in this order)

1. `psql -v app_role=twins_app -f infrastructure/staging/app-role.sql`
2. `psql -v app_role=twins_system -f infrastructure/staging/app-role.sql`
3. `psql -v system_role=twins_system -f infrastructure/staging/system-role.sql`
4. Check: `select has_function_privilege('twins_app','public.twins_ai_budget_usage()','EXECUTE')` is `true`, `has_function_privilege('twins_app','public.twins_marketplace_claim_job(text,integer)','EXECUTE')` is `false`, and the same claim-door check for `twins_system` is `true`.

## 5. Deployment order

1. api (with the Stage 10 variables from P2), then worker and scheduler, approval-bot and capture, using the existing rolling-restart practice.
2. Frontend: only once P4 is decided; it talks only to the api on the private network.
3. Marketplace runner: only if P3 = runner. Run `--preflight` first: exit 0 means READY. Then start it supervised. It needs `DATABASE_URL` (system role) and `REDIS_URL`.

## 6. Smoke tests

Run `STAGE10_RELEASE_CANDIDATE.md` §7, steps 1–7, with the staging test users (never real user data).

## 7. Two-user isolation tests

Two dedicated staging test traders, A and B, plus the admin:

* B gets 404 when reading A's decision, positions, marketplace installation and job.
* B gets 404 or 422 when approving A's decision; an injected `userId` gets 422.
* A trader gets 403 on `/admin/*`; the admin gets 404 on trader routes.
* As `twins_app`, a direct `select` on another user's rows in `news_budget_reservations`, `ai_budget_reservations` and `telegram_connections` returns nothing.

## 8. Marketplace runtime tests (only if a runner is deployed)

1. Preflight READY, and the admin queue panel shows a fresh heartbeat.
2. Admin approves the reference module 1.0.0. Trader A installs it, enables it, runs `sma` (expected output in RC §7.9), then uninstalls with `cleanup.verified = true`.
3. Afterwards, no container or volume labelled `twins.marketplace` remains on the runner host.

## 9. Rollback

**Conditions** (any one triggers rollback):

* a migration fails or `verify-migrations` does not report 58;
* `/health` is not ok, or reports live trading enabled;
* any smoke test or isolation test fails;
* any 5xx on the pages in RC §7.4–§7.6;
* a door or RLS check in §4 fails.

**Procedure** (D-015: migrations are frozen; there are no down-migrations):

1. Stop api, worker, scheduler, approval-bot, capture and the runner.
2. Restore the §2 dump into the live database: drop and recreate it, then `pg_restore`. **This discards anything written after the backup.** This is why services were stopped before migrating and the window is kept short.
3. Redeploy the previous image tag recorded in §1.3, and re-run `app-role.sql` / `system-role.sql` from that release.
4. Re-run the previous release's smoke checks, and record the incident.
5. The door roles created by 0057 are cluster-wide and harmless without the 0057 functions. Leave them, or drop them as the owner after the restore.

## 10. Backup and restore runbook (local verification done; staging not executed)

* Verified locally on 2026-11-14 with `offhostBackup.test.ts` and `TWINS_BACKUP_TEST_PG_CONTAINER=twins-pg-fresh`:
  * a real `pg_dump` at an exported snapshot;
  * `age` encryption;
  * a directory object store, which is NOT off-host;
  * a real `pg_restore` into a scratch database;
  * exact row counts and chain heads;
  * the audit-chain verifier on the restored copy.
* Not verified: off-host upload to the real provider, the cross-host drill, a restore on staging itself.
* On staging, the host needs no PostgreSQL client tools: `backup-postgres.sh`, `twins-backup.sh` and `restore-check-postgres.sh` run the tools inside the postgres container.
