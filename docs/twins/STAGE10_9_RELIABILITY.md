# Stage 10.9 — Integration Reliability, Security Closure & Operational Readiness

Each verification level is reported separately; a boundary is called verified only where a test crossed it. Decision record: ADR-022. Migration: `0057_integration_doors_and_runner_leases.sql`.

## Row-level security of every Stage 10 table (fresh database through 0057)

| Table | RLS | FORCE | Policies (roles) | Cross-user access (intended, where) |
|---|---|---|---|---|
| news_budget_reservations | yes | **yes (0057)** | owner-only; `news_budget_door` (twins_budget_door) | platform budget sums, inside the budget doors only |
| ai_budget_reservations | yes | **yes (0057)** | owner-only; `ai_budget_door` (twins_budget_door) | platform AI budget sums, inside the budget doors only |
| telegram_connections | yes | **yes (0057)** | owner-only; `telegram_conn_webhook_door` (twins_telegram_door) | webhook lookup by 128-bit public reference |
| telegram_webhook_updates | yes | **yes (0057)** | `telegram_updates_webhook_door` only | replay ledger, written only by the webhook door |
| integration_instances / credentials / events / test_runs | yes | yes | owner-only; instances also `integration_instances_telegram_door` (SELECT, Telegram instances only) | webhook door sees only instances that are Telegram connections |
| news_collection_runs / items / ingest_errors | yes | yes | owner-only | none |
| news_source_approvals | yes | yes | owner + admin | admin decision (guarded) |
| ai_task_runs | yes | yes | owner-only | none |
| ai_usage_records | yes | yes | shared-or-owner; `ai_usage_records_usage_reader` (SELECT) | aggregate breakdown door |
| expert_diagnoses | yes | yes | owner-only; `expert_diagnoses_usage_reader` (SELECT) | admin-only aggregate door |
| marketplace_installations / lifecycle_events | yes | yes | owner-only; installations also usage reader (SELECT) | admin-only aggregate door |
| marketplace_jobs | yes | yes | owner-only; `marketplace_jobs_runner_door`; usage reader (SELECT) | runner claim/heartbeat/recovery doors; admin queue state |
| twins_txn_identity | yes | no (documented, unchanged since 0049) | own transaction only | the bind doors (0049) |
| ai_models, ai_task_routes, expert_agent_settings, marketplace_approvals, marketplace_runtime_reports | no | — | — | platform-wide, no user column; writes admin-guarded by triggers (runtime reports: runner door only, read-only for the app role) |

App role (`app-role.sql`): budget ledgers are in `none_for_runtime` (no privilege); `marketplace_runtime_reports` is read-only; the rest follow the existing loop (SELECT/INSERT/UPDATE, append-only tables SELECT/INSERT). System role: additionally the four runner doors (`system-role.sql`). The `stage02` invariant is unchanged: only `twins_txn_identity` and `user_sessions` are unforced user tables.

## Privileged doors (all: SECURITY DEFINER, `search_path = pg_catalog, pg_temp`, schema-qualified bodies, no PUBLIC EXECUTE)

| Door | Owner role | Identity | Executable by |
|---|---|---|---|
| twins_news_reserve_budget / settle / platform_usage | twins_budget_door | bound user; a run must be the bound user's | app role |
| twins_ai_reserve / settle / budget_usage | twins_budget_door | bound user; a run must be the bound user's | app role |
| twins_ai_platform_breakdown | twins_usage_reader | any bound user (per-model totals, no per-user rows: intentional) | app role |
| twins_expert_usage, twins_marketplace_usage, twins_marketplace_queue_state | twins_usage_reader | **bound active ADMIN only (0057)** | app role |
| twins_telegram_webhook_lookup / record | twins_telegram_door | public reference (32 hex) + webhook secret checked in constant time by the API | app role |
| twins_marketplace_claim_job / heartbeat / record_recovery / report_runtime | twins_marketplace_door | runner id; heartbeat/recovery/finish only by the lease holder | system role only |

## Runner recovery

Claim → lease (default 60 s, heartbeat at a third of it and at every phase) → on a lapsed lease another runner reclaims (attempts + 1, max 3; then `RECOVERY_REQUIRED / ATTEMPTS_EXHAUSTED`) → reconcile before acting:

| Kind | Decision |
|---|---|
| EXECUTE, HEALTH | job containers removed and verified; RETRY (pure computation, result never recorded) |
| ROLLBACK, UNINSTALL | RETRY (idempotent; cleanup is verified) |
| INSTALL, UPDATE | no target volume → RETRY; volume with this installation's labels and exactly the approved files → COMPLETE without re-staging; partial → removed, RETRY; another identity → RECOVERY_REQUIRED |
| any, runtime not inspectable | RECOVERY_REQUIRED (never guess) |

A runner that lost its lease can neither renew it nor finish (`runner_id` checked by the database). Orphan sweeps remove only containers older than 10 minutes. Owners can cancel only QUEUED jobs. A RECOVERY_REQUIRED job is never re-run automatically (database guard).

## Other fixes

* `normaliseQuote` no longer defaults a quote without provenance to LIVE: it is refused (`no_provenance`).
* One failure guide (`frontend/src/lib/failureGuide.ts`) explains every adapter and marketplace code: temporary/blocked/review, whether retry is safe, whether an administrator must act, whether earlier data is still usable. Unknown codes are UNKNOWN.
* Admin Marketplace Review shows runner report, last job heartbeat, container reconciliation, queue, expired leases and held jobs (UNKNOWN where nothing was reported).

## Reviewed, unchanged (already correct)

Apify: only provable non-starts release a reservation; uncertain starts stay reserved at the cap. AI: the worst case of every usable candidate is reserved before any call; uncertain calls count at worst case; each candidate is tried once. Telegram: constant-time secret check, update acknowledged only after durable intake, replays deduplicated. FRED: non-numeric values (".") are MISSING, never invented; the vintage window is kept separately. Integration lifecycle keeps configured / authenticated / connected / receiving / quality separate; an expired credential disables the connection.

## Verification

See the Stage 10.9 report. Not verifiable here: rootless isolation (Docker Desktop is not rootless), real provider connectivity (no credentials), staging database state (no access; staging deploys from commits, which end at 0049).
