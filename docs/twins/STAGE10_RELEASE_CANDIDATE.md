# TWINS release candidate — Stages 09.5–10.11 (prepared 2026-11-14, NOT released)

Status: **release candidate prepared; nothing committed, pushed or deployed.** Any commit, merge, deployment or staging change needs separate, explicit owner authorisation. Live trading is disabled and stays disabled (paper only).

Scope. Branch `feat/master-build`, HEAD `ef028ec` (migration 0049, F5). The working tree holds every change after it: the Stage 09.5–09.9 frontend work, all of Stage 10 (10.0–10.11) and migrations 0050–0057. The exact file list is in [STAGE10_RC_INVENTORY.md](STAGE10_RC_INVENTORY.md). Deployment steps are in [STAGE10_STAGING_DEPLOYMENT_PLAN.md](STAGE10_STAGING_DEPLOYMENT_PLAN.md).

## 1. Release notes (what changes for an operator)

| Area | Change | Verification level |
|---|---|---|
| Integration Hub (10.0–10.2) | Per-user provider connections with an encrypted credential store (envelope cipher, key ring from `TWINS_SECRET_KEYS`), connection test, enable/disable, revoke, disconnect, audit | Local + real stack |
| Market data adapters (10.3) | Kite and Dhan hub adapters; quotes routed FRESH / STALE / CONFLICT / UNAVAILABLE; a quote without stated provenance is refused | Local (fake providers) |
| News sources (10.4) | RSS/Atom and Apify collection with licence/actor approvals, hard caps, per-user and platform budgets, admin approvals screen | Local (fake providers) |
| Telegram webhook and FRED (10.5) | Per-user webhook connections (secret header, replay ledger), FRED series collection | Local (fake providers) |
| AI governance (10.6) | OpenAI / Anthropic / OpenRouter, admin model approval and pricing, task routing, reserved worst-case budgets, provenance | Local (fake providers); real stack (refusal path) |
| Integration experts (10.7) | Advisory, read-only specialists reasoning only through the AI router | Local (fake model); real stack (preview + refusal) |
| Marketplace (10.8) | Catalogue, admin approval of exact digests, isolated Docker runtime, separate runner process | Local + real stack + real Docker |
| Reliability and security closure (10.9) | Least-privilege door roles, forced RLS, runner leases and crash recovery, failure guide, admin queue panel | Local (non-bypass roles, real Docker) |
| Defect fixes (10.10, 10.11) | D-01 … D-06 (section 9) | Regression tests that fail without each fix |

Not in this release: live trading, live order placement, any broker order call, third-party marketplace modules (none is installable), Upstox.

## 2. Migration sequence (frozen once applied: rollback is restore-from-backup, D-015)

All are additive except 0057, which corrects 0052–0056 forward-only.

| # | File | Effect |
|---|---|---|
| 0050 | integration_control_plane | 4 tables (instances, credentials, events, test runs), owner-only forced RLS |
| 0051 | news_source_management | 4 tables (runs, items, errors, approvals) |
| 0052 | news_platform_budget | platform Apify budget ledger + 3 definer doors |
| 0053 | telegram_connections | webhook connections + replay ledger + 2 definer doors |
| 0054 | ai_governance | AI models, routes, runs, budget reservations + doors |
| 0055 | integration_experts | expert settings and diagnoses |
| 0056 | marketplace_runtime | approvals, installations, jobs, lifecycle history, runtime reports + runner doors |
| 0057 | integration_doors_and_runner_leases | creates 4 NOLOGIN door roles, forces RLS on 3 tables, moves 16 doors to them, runner leases, recovery, cancellation |

Requirements: the migrating role must be a superuser or hold CREATEROLE (0047 and 0057 create roles). Migrations take seconds on an empty database (58 migrations in 4 s locally). Their duration on staging data is NOT measured.

## 3. Database roles (after migrating, as the owner; order matters)

1. `psql -v app_role=twins_app -f infrastructure/staging/app-role.sql`. Since D-01 this also grants the 12 Stage 10 application doors.
2. `psql -v app_role=twins_system -f infrastructure/staging/app-role.sql`, then `psql -v system_role=twins_system -f infrastructure/staging/system-role.sql`. The system role additionally gets `twins_bind_system_user` and the 4 marketplace runner doors.
3. Nothing else may be granted to the door roles `twins_budget_door`, `twins_telegram_door`, `twins_marketplace_door` or `twins_usage_reader`: they have no login, no members, and no BYPASSRLS.

Verified locally: a runtime role created after migrating operates every Stage 10 feature without superuser rights. This was proven on the real stack (`tools/local-demo.sh`: `twins_app` + `twins_system`) and by `tests/integration/database/definerExecute.test.ts`.

## 4. Environment variable checklist (Stage 10 additions; existing Stage 00–09 variables unchanged)

| Variable | Process | Required | Purpose / safe default |
|---|---|---|---|
| `TWINS_SECRET_KEYS`, `TWINS_SECRET_ACTIVE_KEY` | api | to store any provider credential | JSON key ring `{ "<id>": "<base64 32 bytes>" }` + active id. Without it the hub says "no secure credential store" and stores nothing. Generate per environment; never reuse the demo key. |
| `TWINS_INTEGRATIONS_TEST_PROVIDER` | api | no | `true` only in demos (SIMULATED test provider). **Leave unset on staging.** |
| `TWINS_APIFY_MAX_RUN_USD`, `TWINS_APIFY_MAX_MONTHLY_USD` | api | no | Apify per-run cap (default 5) and per-user monthly ceiling (default 100) |
| `TWINS_AI_USER_DAILY_USD`, `TWINS_AI_USER_MONTHLY_USD`, `TWINS_AI_PLATFORM_DAILY_USD`, `TWINS_AI_PLATFORM_MONTHLY_USD` | api | no | AI budgets (code defaults apply when unset). Set explicitly before routing any task. |
| `TWINS_TELEGRAM_WEBHOOK_BASE` | api | for Telegram webhook connections | public https base URL Telegram calls |
| `TELEGRAM_SIGNAL_EXCHANGE`, `TELEGRAM_SIGNAL_INSTRUMENT_TYPE` | api | no | defaults `NSE`, `equity` |
| `TWINS_PROVIDERS_DIR`, `TWINS_KITE_RUNTIME_FILE` | api | no | provider-status inputs (existing exporter output) |
| `DATABASE_URL` | runner | yes | **system role** (`twins_system`) connection |
| `REDIS_URL` | runner | yes | required by the shared configuration loader (the runner does not use Redis); a missing value now fails with a message (D-03) |
| `LIVE_TRADING` | all | yes | must be unset or exactly `false` |
| `TWINS_MARKETPLACE_RUNNER_ID` | runner | no | name prefix (each process adds host:pid:random) |
| `TWINS_MARKETPLACE_LEASE_SECONDS` | runner | no | 10–3600, default 60 |
| `TWINS_MARKETPLACE_REQUIRE_ROOTLESS` | runner | no | `1` = refuse to run modules unless the engine is rootless |

**Finding R-01 (BLOCKED, needs an authorised infrastructure change).** `infrastructure/staging/staging.env.example` and `docker-compose.staging.yml` do not yet pass any of these Stage 10 variables to the api service, and compose has no marketplace runner service. They were deliberately not edited in this stage: the runner needs container-runtime access, which is a host-level security decision (Docker socket or a separate host or VM). See the deployment plan, step 0.

**Finding R-02 (BLOCKED, owner decision).** There is no frontend deployment path. Hosting, domain, TLS reverse proxy, cookie attributes and supervision are open owner decisions (`docs/frontend/architecture.md` §12). Until they are decided, a staging release can ship only the backend.

## 5. Runner, Redis and Docker requirements

* The runner (`scripts/ops/marketplace-runner.ts`) is the ONLY component with container-runtime access. The API never needs the Docker socket.
* It needs Docker ≥ 24 with cgroup v2 and the default seccomp profile, and the pinned image `alpine@sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b` present locally. It is never pulled automatically: load it deliberately, with authorisation, before the first run.
* Start: `LIVE_TRADING=false DATABASE_URL=<twins_system> REDIS_URL=<redis> npx tsx scripts/ops/marketplace-runner.ts --preflight`. Exit 0 means READY and 3 means BLOCKED. Then run it without `--preflight` under a supervisor.
* Isolation per container, checked with `docker inspect` before every start:
  * no network; read-only root filesystem; `/tmp` without execute permission;
  * uid 65534; all capabilities dropped; no-new-privileges;
  * process, memory and CPU limits; no host mounts or socket; empty environment;
  * module files read-only; wall-clock and output limits.
* Rootless isolation is NOT verified: Docker Desktop is not rootless. On a Linux host, prefer rootless Docker and set `TWINS_MARKETPLACE_REQUIRE_ROOTLESS=1`.
* Redis: the existing staging Redis (BullMQ for intake, worker and scheduler) is unchanged by Stage 10.

## 6. Provider credential setup (no real call made; each test below is read-only)

Credentials are entered by each user in the Integration Hub. They are stored encrypted and never logged, echoed or written to environment files. "Paid" means the call itself is charged.

| Provider | Credentials (hub fields) | Account / subscription | Authentication | Safe connection test | Paid call? | Real data without trading? |
|---|---|---|---|---|---|---|
| Kite | `api_key`, `access_token` (daily), `plan` | Zerodha account + Kite Connect app (paid subscription on Zerodha's side) | daily browser login (`scripts/ops/kite-login.ts`) produces the access token | one NIFTY 50 `/quote` (read-only) | no per-call charge | yes (read-only market data; no order endpoint exists in TWINS) |
| Dhan | `client_id`, `access_token` | Dhan account with API access; data APIs may need a separate Dhan subscription (confirm with Dhan) | token from the Dhan web console | `GET /v2/profile` | no | yes (read-only) |
| Apify | `api_token` (+ budget fields) | Apify account; actors may be paid per run | token from the Apify console | `GET /users/me` | no (the test); **actor runs are paid** and need admin actor approval + budgets | yes (news evidence only) |
| Telegram | `bot_token`, `chat_ids` | a bot from @BotFather; `TWINS_TELEGRAM_WEBHOOK_BASE` reachable over https | bot token | `getMe`; registering the webhook calls `setWebhook` (changes the bot's webhook: do it only on the bot meant for this environment) | no | yes (approved chats only; intake does not trade) |
| FRED | `api_key`, `series`, `region` | free FRED account | API key | series metadata | no | yes (macro evidence) |
| OpenAI | `api_key` | OpenAI API account with billing | API key | `GET /models` (no tokens) | the test: no. **Any task run is paid** and needs an approved, priced, routed model and budgets | n/a (advisory output, labelled AI_DERIVED) |
| Anthropic | `api_key` | Anthropic API account with billing | API key | `GET /models` | as OpenAI | n/a |
| OpenRouter | `api_key` | OpenRouter account with credit | API key | `GET /models` | as OpenAI | n/a |
| News / RSS | `feed_url`, `source`, `keywords` | none (public feeds); licence approval by an admin when the licence is uncertain | none | fetch of the approved feed under egress rules | no | yes |
| External notifications | `TWINS_ALERT_WEBHOOK_URL` (+ secret) or the alert Telegram bot, only on the `alert-relay` service | destination owner | relay token `TWINS_ALERT_RELAY_TOKEN` | `scripts/ops/alert-test.ts` (sends ONE test alert: authorise first) | no | n/a |

## 7. Smoke-test checklist (staging, after deployment; each step needs the deployment authorisation)

1. `/health`: `tradingMode: paper`, `liveTradingEnabled: false`.
2. `node scripts/ci/verify-migrations.mjs` reports 58 migrations and invariants present.
3. As `twins_app`: every Stage 10 door is executable. As an unrelated role: none is. Use the query in `definerExecute.test.ts`.
4. Sign in as trader A and the admin. Every navigation entry loads with no 5xx.
5. Integration Hub catalogue loads. Without `TWINS_SECRET_KEYS`, the hub states that credential storage is unavailable.
6. AI usage, admin AI, admin experts and admin marketplace pages load. These are the D-01 regressions.
7. Two-user isolation: B gets 404 on A's decision, positions, installations and jobs. An injected `userId` gets 422. A trader gets 403 on admin routes, and an admin gets 404 on trader routes.
8. Paper workflow on a test account with FIXTURE data only: approve, simulated fill, tighten stop, refused looser stop, exit.
9. Marketplace, only if the runner is deployed: `--preflight` READY; admin approves the reference 1.0.0; install, enable, run (`sma` over `100,101,102,103,104` with period 3 gives `–, –, 101, 102, 103`), uninstall with verified cleanup; the admin queue panel shows a heartbeat.

## 8. Known limitations

* No external provider is verified in this release (no credentials). Kite (2026-11-05) and GDELT (2026-11-05) were seen live only through the earlier exporter, not the hub adapters.
* Rootless container isolation is not verified.
* An uncertain AI call cannot be reconciled against the provider's invoice; it stays counted at worst case.
* The frontend has no hosting path yet (R-02).
* Migration duration on staging-sized data is not measured.
* Backup and restore were verified locally into a directory store, not off-host (section 10).

## 9. Defects fixed in this candidate

| ID | Fix | Regression evidence (fails with the fix reverted, passes with it) |
|---|---|---|
| D-01 | `app-role.sql` grants the Stage 10 application doors | `definerExecute.test.ts`: reverted 1 failed / 7, restored 7/7 |
| D-02 | `roles.spec.ts` admin navigation expectation | full Playwright suite (see the 10.11 report) |
| D-03 | runner start-up errors are reported | `tests/unit/marketplace/runnerCli.test.ts` (added 10.11): reverted 1 failed / 3, restored 3/3 |
| D-04 | AI run history relay bound | `ai.relay.test.ts`: reverted 1 failed / 4, restored 4/4 |
| D-05 | module list refresh after runner jobs | `Marketplace.test.tsx`: reverted 1 failed / 7, restored 7/7 |
| D-06 (10.11) | backup test hard-coded 50 migrations | `offhostBackup.test.ts` now derives the count from the journal: 1/1 passes |

## 10. Security acceptance evidence (local)

| Boundary | Evidence | Level |
|---|---|---|
| RLS / FORCE RLS on every Stage 10 user table | `integrationDoors.test.ts`, `stage02.test.ts` | non-bypass roles |
| Door ownership, search_path, no PUBLIC execute, spoofing | `integrationDoors.test.ts`, `definerExecute.test.ts` | non-bypass roles |
| Runner doors system-role only | `definerExecute.test.ts`, `system-role.sql` | non-bypass roles |
| Upgrade 0056 → 0057 with legacy data | `migrationUpgrade0057.test.ts` | real migrator |
| Hostile modules (network, filesystem, privileges, fork bomb, OOM, timeouts, floods, no pull) | `hostileModules.test.ts` | real Docker |
| Runner crash recovery (10 crash points, leases, concurrency) | `runnerRecovery.test.ts` | real Docker + PostgreSQL |
| Process crash recovery (worker, execution, outcome, research) | `tests/integration/runtime/*CrashRecovery.test.ts` with `TWINS_CRASH_TEST=1` | real SIGKILL |
| Two-user isolation, CSRF/origin, admin/trader separation | real-stack walkthrough + `security.spec.ts`, `roles.spec.ts` | real stack + stub |
| Backup → encrypt → restore → audit-chain verification | `offhostBackup.test.ts` with `TWINS_BACKUP_TEST_PG_CONTAINER` | real pg_dump/age (local store) |
| Secret scan | `scripts/ci/secret-scan.mjs` (tracked files) + the same patterns over all 278 modified/untracked text files: 0 findings | static |
| Live trading off | `/health` on the real stack; `LIVE_TRADING` guard; no broker order implementation | real stack |

## 11. Stage 10.11 verification results (2026-11-14, after all final changes)

| Check | Result |
|---|---|
| Full Playwright suite (stub backend, production build) | **498/498 passed** (14.6 min) |
| Integration, brand-new database through 58 migrations, with `TWINS_CRASH_TEST=1` and `TWINS_BACKUP_TEST_PG_CONTAINER` | **1479 passed, 0 failed, 3 skipped** (rehearsal guard; applies only to approved rehearsal databases) (591 s) |
| Root unit / contract | 4465/4465 |
| Frontend unit | 447/447 |
| Typecheck (api, frontend) | clean |
| Secret scan | tracked: 0 findings; modified + untracked text files (same patterns): 0 findings |
| Real stack, roles created after migrating | 50/50 parameterless routes 200; `twins_app` executes 12 of 16 Stage 10 doors (none of the 4 runner doors); `twins_system` all 16; neither is superuser or BYPASSRLS; runner preflight READY as `twins_system`; `/health` paper, live trading off |
| D-01, D-03, D-04, D-05 | each regression test fails with its fix reverted and passes restored (files restored byte-identical) |

## 12. Release gate

| Item | State | Evidence / what is missing |
|---|---|---|
| Full Playwright regression | READY | 498/498 after the final changes (stub backend) |
| Real-stack browser workflow | READY (local) | Stage 10.10 walkthrough (52 steps) + 10.11 route and role sweep |
| Fresh database | READY | 58 migrations; `verify-migrations` passes; upgrade 0056 → 0057 passes |
| Application-role grants | READY | `definerExecute.test.ts`; real-stack grant matrix |
| RLS and privileged doors | READY | `integrationDoors.test.ts`, `stage02.test.ts` (non-bypass roles) |
| Two-user isolation | READY (local) | real-stack walkthrough + integration suites; staging NOT VERIFIED |
| Paper trading safety | READY | `/health`, live guard, no broker order implementation, real-stack fills SIMULATED/FIXTURE |
| Marketplace isolation | READY except rootless | hostile + recovery suites on real Docker; rootless NOT VERIFIED |
| Backup and restore | READY (local pipeline) / NOT VERIFIED (off-host, staging) | `offhostBackup.test.ts` passes in container mode |
| Provider verification | BLOCKED | no credentials; REQUIRES AUTHORISATION for real (and paid) calls |
| Staging configuration (R-01) | BLOCKED | Stage 10 variables and the runner are absent from staging compose/env |
| Frontend hosting (R-02) | BLOCKED | owner decisions open |
| Commit and merge | REQUIRES AUTHORISATION | — |
| Staging deployment | REQUIRES AUTHORISATION (after R-01 and the P-items) | plan prepared, not executed |
| Rollback readiness | READY (procedure) / NOT VERIFIED (on staging) | restore-from-backup procedure; restore verified locally only |
