# R3 deployment requirements (NOT applied)

**Status:** R3 changed no staging configuration and no deployment infrastructure. Nothing here was applied anywhere except the local disposable test databases.

This file lists what a deployment of this branch needs, in order.

## 1. Database

1. **Apply migration 0063** with the real migrator.
   - The migrating role must be a superuser or have CREATEROLE: it creates `twins_ops_door`.
   - **Locking:** new tables; a nullable column added without a default (catalogue-only); short catalogue locks for the new policies and the two replaced function bodies.
   - **Data:** no backfill. One transaction.
2. **Re-run the role scripts after migrating**, exactly as after every migration:
   - `psql -v app_role=twins_app -f app-role.sql`
   - `psql -v app_role=twins_system -f app-role.sql`, then `psql -v system_role=twins_system -f system-role.sql`
   - Without this, the API cannot reach the ops tables or doors (42501), and the scheduler cannot record schedule runs or alerts.
3. No change for `auth-role.sql`, `platform-role.sql` or `approval-bot-role.sql`. Those roles get nothing from R3.

## 2. Environment variables (all optional; defaults shown)

| Variable | Process | Default | Purpose |
|---|---|---|---|
| `TWINS_HEARTBEAT_INTERVAL_MS` | worker | 15000 | heartbeat interval |
| `TWINS_QUEUE_<QUEUE>_LOCK_MS` | worker | 60000 / 60000 / 300000 | lock override per queue, bounded 10 000–1 800 000 |
| `TWINS_SCHEDULER_TIMEZONE` | scheduler | `UTC` | explicit cron zone; only `UTC`, `Etc/UTC`, `GMT`, `Asia/Kolkata`, `Asia/Calcutta` accepted |
| `TWINS_OPS_ALERT_CRON` | scheduler | `* * * * *` | alert evaluation |
| `TWINS_OPS_PRUNE_CRON` | scheduler | `17 21 * * *` | retention |
| `TWINS_OPS_RETENTION_DAYS` | scheduler | 30 | clamped 7–400 |
| `TWINS_OPS_EXPECTED_COMPONENTS` | scheduler | `api,worker,scheduler` | add `marketplace-runner` where the runner is deployed |
| `TWINS_DB_SLOW_QUERY_MS` | api | 500 | slow-query threshold |
| `TWINS_STATUS_DIR` | api (existing), **scheduler (new use)** | — | backup status files, read-only |
| `TWINS_KITE_HOLIDAYS` | scheduler, api (new use) | — | exchange holidays; the same value as for the Kite feed |
| `TWINS_ALERT_RELAY_URL` + `TWINS_ALERT_RELAY_TOKEN`, or `TWINS_ALERT_WEBHOOK_URL` (+ `_SECRET`) | scheduler (existing variables, new use) | — | external delivery of operational alerts; without them alerts are recorded in-app as NOT_CONFIGURED |

## 3. Host and compose changes (for the operator to decide)

1. **Export more status files.** `twins-health-check.sh` copies only `backup.json` and `audit-verify.json` to the monitor directory. Add `backup-verify.json`, `offhost-backup.json`, `offhost-verify.json` and `offhost-drill.json`. Otherwise integrity, encryption, off-host and DR evidence read NOT_EXPORTED (which is truthful).
2. **Mount the monitor directory read-only into the scheduler** and set `TWINS_STATUS_DIR`. Otherwise the backup alert reads `status_unavailable`.
3. **Optional container health checks for the worker and scheduler** based on their heartbeat age (a small CLI reading `ops_process_heartbeats`). Not implemented: it would change the compose file.
4. **Optional Prometheus scrape** of `GET /metrics` with the shared service key.
5. **Telegram capture and approval bot heartbeats:** not implemented. They would need a bot-role grant and Python code.

## 4. Verification after deployment

1. Every process appears in the Operations Centre, Queues & workers, with HEALTHY within one minute, and its database role is the expected one.
2. Scheduler: every enabled schedule shows a last run and a next expected slot; no unaccounted slot after the first 15 minutes.
3. Alerts: with a destination configured, raise a test condition (for example stop the worker for 3 minutes). The alert should open CRITICAL, show DELIVERED only after the relay or webhook confirmed, and resolve when the worker beats again.
4. `/metrics` answers with the service key and 401 without it.
