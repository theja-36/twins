# TWINS architecture and dependency map (2 Dec 2026)

*Read-only audit of the repository at HEAD `9282a53` (step 45, branch `feat/p5-step37-emergency-policy`, clean), worktree `/Users/sara/twins/.claude/worktrees/p5-step37`. Every fact below was read from the code, the package manifests, the migration files, the launcher or the recorded deploy and test documents named inline. "Live" means the owner's Mac instance (:3180 web, :4100 API), which runs commit `3a7ebea` with 103 of 106 migrations (step 45 = 0103-0105 is not deployed).*

Companion gap table and score: `docs/twins/audit/AUDIT_BACKEND_DATABASE.md` (gap IDs AR-xx and BE-xx).

---

## 1. System at a glance

TWINS is a **paper-only** options and investment intelligence platform for NSE index options (NIFTY, BANKNIFTY). One TypeScript npm-workspaces monorepo (root `package.json` workspaces `apps/*`, `services/*`, `packages/*`, `adapters/*`) plus a standalone Next.js frontend (`frontend/`, own lockfile) and one Python service (`services/telegram-capture`). PostgreSQL 16 is the source of record (row-level security, append-only hash-chained audit tables, SECURITY DEFINER "doors"); Redis 7 carries BullMQ queues and the API rate limiter; nothing in the repository can place a live broker order (`LIVE_TRADING=false`, `TRADING_MODE=paper` are enforced at every process start by `enforceLiveTradingGuard`, and `packages/kite` has a no-order guard test, `tests/unit/kite/allowlist.test.ts`).

```mermaid
flowchart LR
  subgraph Browser
    U[Owner / admin / trader]
  end
  subgraph Mac["Owner's Mac (tools/local-persistent/twins-local.sh)"]
    FE["frontend (Next.js + BFF)<br/>:3180"]
    API["apps/api (Fastify)<br/>:4100, 34 route modules<br/>+ Telegram trader bot"]
    WK["services/worker<br/>BullMQ consumers + 11 interval loops"]
    SC["services/scheduler<br/>node-cron, durable slots<br/>(ON since 28 Nov, provider-free)"]
    LX["ledger-export loop<br/>(scripts/ops/ledger-news-export.ts)"]
    subgraph Docker
      PG[("PostgreSQL 16<br/>106 migrations in repo / 103 live")]
      RD[("Redis 7<br/>AOF everysec")]
      TGC["telegram-capture (Python, TDLib 1.8.68)"]
      EGR["telegram egress proxy (SOCKS5)"]
    end
  end
  subgraph External
    TG[Telegram MTProto]
    TGB[Telegram Bot API]
    OR[OpenRouter]
    KITE[Kite Connect]
    UPS[Upstox / Dhan]
    FRED[FRED / RSS / GDELT / websites]
    APIFY[Apify]
    SMTP[SMTP relay]
  end
  U -->|HTTPS/HTTP session cookie| FE
  FE -->|BFF allowlist, bearer session| API
  API -->|3 pools: twins_app / twins_auth / twins_platform| PG
  API -->|signal_queue, opportunity_queue, web_crawl_queue, rate limit| RD
  WK -->|twins_system role| PG
  WK --> RD
  SC -->|twins_system role| PG
  SC --> RD
  TGC -->|POST /internal/ingest/telegram-user| API
  TGC --> EGR --> TG
  API --> TGB
  API --> OR
  API --> KITE
  API --> UPS
  API --> FRED
  API --> APIFY
  API --> SMTP
  WK --> FRED
```

---

## 2. Workspaces: purpose and internal dependencies

Internal dependencies are the `@twins/*` entries of each `package.json` (dependencies + devDependencies). The workspace graph has **0 cycles** (checked by a DFS over all manifests on 2 Dec). The root `tsconfig.json` has 40 project references (every package, adapter, `apps/api` and the four TS services; `apps/web` and `frontend/` are outside it).

### 2.1 Applications and services

| Workspace | Purpose (one line) | Internal dependencies |
|---|---|---|
| `apps/api` (`@twins/api`) | Fastify HTTP API: sessions/auth, trader and admin routes, integration hub, internal ingest, ops, plus the in-process Telegram trader bot and mail delivery | adapter-telegram, agents, alerting, audit-chain, auth, config, confidence, database, dataquality, decision, decision-intelligence, execution, historical, ingestion, kite, opportunity, outcomes, paper, planning, providers, quant, risk, runtime-state, shared, signals, types, webintel (+ **undeclared** `@twins/entities`, AR-02) |
| `frontend` (`twins-frontend-app`) | Next.js Research Desk UI and its BFF (`frontend/src/bff`: allowlist, CSP, throttle, relay handlers); standalone lockfile | none (talks to the API over HTTP only) |
| `services/worker` (`@twins/worker`) | BullMQ consumers (signal, market, opportunity, web crawl) and the interval loops (pipeline, management, learning, quant, snapshots, follow-ups, counterfactuals, Telegram candidates, outbox reconciler, security monitor, paper loop) | stop-loss, audit-chain, runtime-state, adapter-macro, adapter-market, adapter-news, adapter-telegram, config, database, decision-intelligence, ingestion, shared, signals, types, agents, alerting, paper, providers, opportunity, planning, decision, outcomes, quant, execution, risk, webintel (+ **undeclared** `@twins/entities`) |
| `services/scheduler` (`@twins/scheduler`) | node-cron jobs with durable slot claims and catch-up: ops alert evaluation, ops retention prune, risk-decision expiry, circuit-breaker evaluation, (disabled locally) market-bars and opportunity enqueue | runtime-state, adapter-market, config, database, opportunity, risk, alerting, audit-chain, dataquality, shared |
| `services/approval-bot` (`@twins/approval-bot`) | Legacy (T5) Telegram approval-card bot for parsed claims, own DB role `twins_bot`; places no orders; **not run locally** | stop-loss, runtime-state, config |
| `services/telegram-capture` (Python) | Read-only TDLib user client: approved-channel updates -> `POST /internal/ingest/telegram-user`; runs in Docker behind an egress proxy | n/a (stdlib only, pinned TDLib 1.8.68) |
| `apps/web` (`@twins/web`) | Legacy minimal read-only options-result viewer (`npm run options:viewer`); not part of the product runtime | config |

### 2.2 Packages (33) and adapters (5)

| Package | Purpose (one line) | Internal dependencies |
|---|---|---|
| `shared` | Logging, ops health/schedules/alert rules, outage guard, correlation, common utilities | — |
| `types` | Shared domain types | — |
| `config` | Environment loading; `APP_ENV` (required when `NODE_ENV=production` since step 45); live-trading guard | — |
| `api-contracts` | Route catalogue, error and response shapes shared by API and frontend tests (types/constants only) | — |
| `audit-chain` | Hash-chain specs (34 chain tables), verifier, role-privilege and role-boundary checks | — |
| `backup` | Off-host backup pipeline: pg_dump bundle, age encryption, manifest, object store, retention, status | — |
| `stop-loss` | Stop-loss validation rules | — |
| `runtime-state` | Runtime safety state (kill switch, intake/paper switches) read from PostgreSQL, fail-closed | config, shared |
| `alerting` | Alert events, de-duplication, senders (Telegram/webhook), `alerterFromEnv` | shared |
| `database` | Drizzle client, migrator with deadlock retry, `withUser` binding, stores (≈30 store modules), heartbeats | config, alerting (+ undeclared `@twins/types`) |
| `auth` | Sessions, password hashing (bounded concurrency), lockout, account doors | database, types |
| `ingestion` | Normalisation of Telegram/news/market/macro inputs, history import | database, shared, types |
| `dataquality` | Data-quality assessments and stored reconciliation | database, ingestion, shared |
| `entities` | Entity registry and resolution (instruments, mentions) | database |
| `signals` | Signal parsing/classification, options claims, contract master | stop-loss, runtime-state, database, dataquality, entities, ingestion |
| `decision-intelligence` | Signal validation and decision-support engine | stop-loss, runtime-state, database, dataquality, signals |
| `historical` | Historical archive import, outcomes, scorecards, patterns | database, signals, stop-loss |
| `risk` | Risk decisions, sizing, portfolio review, circuit breakers, market gates, approvals | database, historical, runtime-state |
| `agents` | Research agent engine (technical, options, macro, news, challenger agents) | database, historical, ingestion, risk, shared, stop-loss, types |
| `confidence` | Confidence scoring over agent output | agents |
| `kite` | Kite Connect client (data only; no-order guard), snapshot publishing, runtime status | agents |
| `providers` | Provider runners: market data, Dhan option chain, FRED, news, calendar, source health | adapter-news, agents, types |
| `opportunity` | Independent opportunity engine: scan, revalidate, research candidates | agents, database, risk, signals, stop-loss |
| `planning` | Capital profiles, risk policies, evaluation of candidates per account | agents, confidence, database, risk |
| `decision` | Paper decisions, supersede/expire/invalidate, watches | agents, database, planning, runtime-state, stop-loss, types |
| `execution` | Paper execution and trade management (orders, fills incl. stop-entry, positions, emergency/management policy) | confidence, database, decision, kite, planning, runtime-state, stop-loss, types |
| `paper` | Legacy paper-trading loop over approved risk decisions | database, risk, runtime-state, config |
| `outcomes` | Outcome learning, attribution, calibration | agents, confidence, database, historical, planning, types |
| `quant` | Backtests, strategy research and learning | agents, database, historical, opportunity, planning, shared, signals |
| `webintel` | Self-hosted Crawlee web intelligence | ingestion, shared, types |
| `ai` | AI provider registry (legacy; OpenRouter gateway lives in `apps/api/src/ai`) | shared, types |
| `adapters/broker` | Broker/market/data provider ports (interfaces) | runtime-state, shared, types |
| `adapters/market` | Market data adapters (Yahoo) | shared, types |
| `adapters/news` | News adapters (GDELT) | shared, types |
| `adapters/macro` | Macro data adapter registry | shared, types |
| `adapters/telegram` | Telegram Bot API client, intake policy, user-capture payload types | shared, types |

Layering (simplified; arrows = "depends on"):

```mermaid
flowchart TB
  subgraph L4[Processes]
    api[apps/api]; worker[services/worker]; sched[services/scheduler]; bot[services/approval-bot]
  end
  subgraph L3[Trading pipeline]
    opportunity; planning; decision; execution; outcomes; quant; paper
  end
  subgraph L2[Intelligence]
    agents; confidence; risk; signals; decisionIntel[decision-intelligence]; historical; webintel; providers; kite
  end
  subgraph L1[Data + platform]
    database; auth; ingestion; dataquality; entities; runtimeState[runtime-state]; alerting
  end
  subgraph L0[Leaves]
    config; shared; types; auditChain[audit-chain]; backup; stopLoss[stop-loss]; apiContracts[api-contracts]
  end
  L4 --> L3 --> L2 --> L1 --> L0
```

---

## 3. Runtime processes

### 3.1 API (`apps/api/src/index.ts`, 990 lines; 122 source files, ≈13.7k lines)

- **Start-up:** `enforceLiveTradingGuard`, outage guard (step 45: a lost Redis/PostgreSQL connection rejection is logged and survived), runtime state from PostgreSQL (fail-closed), outside `APP_ENV=development` the role checks `enforceRuntimeRoleSeparation` + `enforceApiRoleBoundaries` (exit 82), research-eligibility probe, heartbeat (`ops_process_heartbeats`, 15 s), graceful shutdown on SIGTERM/SIGINT. Binds `HOST` (default `127.0.0.1` since step 45).
- **Three PostgreSQL pools:** runtime `DATABASE_URL` (`twins_app`) for every session route; `TWINS_AUTH_DATABASE_URL` (`twins_auth`) for the AuthService store only; `TWINS_PLATFORM_DATABASE_URL` (`twins_platform`) for shared-service-key/admin-key routes.
- **One error boundary** (`setErrorHandler`): logs status, code and error class only; 5xx bodies are generic.
- **Route groups (34 `register*Routes` modules):** auth, user (capital, risk policy, decisions, approvals, paper execution, analytics), trader (admin trader management, distribution, groups, invitations), opportunity, research, scan-now, contract choice, admin idea, admin review, auto-release, emergency policy, management policy, message labels, Telegram intel, history intel, Telegram channels, news sources, web intel, integrations (hub, connections, broker account, FRED, Telegram links), experts, marketplace, AI (OpenRouter gateway, budgets), quant, provider panels, provider status, ops (`/health`, `/health/status`, `/metrics`, admin operations), legacy bearer routes (risk, agents, notifications, system, live, paper, openapi, admin paper switch), internal ingest (`/internal/ingest/*`, own tokens) and the legacy `/webhooks/telegram`. Route auth coverage is swept from the contract catalogue (`tests/unit/security/hostileApi.test.ts`, `tests/unit/api-contracts/catalogueParity.test.ts`).
- **In-process components:** Telegram trader bot supervisor (`traderBot.ts`, migration 0101/0102), integration callback receiver, mail reliable delivery layer (`mail/delivery.ts`; off unless `TWINS_MAIL_TRANSPORT`), Redis rate limiter with degraded mode.

### 3.2 Worker (`services/worker/src/index.ts`)

| Kind | Name | What it runs |
|---|---|---|
| BullMQ consumer | `signal_queue` (lock 60 s, stall 30 s, concurrency 2) | Durable Telegram intake: claim outbox row, ingest, signal pipeline |
| BullMQ consumer | `market_queue` (concurrency 4) | Daily bars for one symbol (only when the scheduler's provider job is on; off locally) |
| BullMQ consumer | `opportunity_queue` (lock 300 s, concurrency 1) | Opportunity cycle: scan, revalidate, research, then the pipeline stages |
| BullMQ consumer | `web_crawl_queue` (lock 120 s, concurrency 1) | One bounded Crawlee crawl (crawling OFF live) |
| Interval loop | `outbox_reconciler` (10 s) | Re-enqueue due outbox rows from PostgreSQL (DB is the source of truth) |
| Interval loop | `pipeline` (60 s) | Research, evaluation, decisions, auto-execution for existing candidates |
| Interval loop | `management` | Advance open paper orders, monitor positions (stops, targets, exits) |
| Interval loop | `outcome_learning`, `quant_backtests`, `quant_learning` | Learning cycle, queued backtests, strategy learning |
| Interval loop | `option_snapshots`, `telegram_follow_ups`, `counterfactuals`, `telegram_candidates` | Provider-free snapshot store, follow-up withdrawal, counterfactual records, Telegram candidate creation |
| Interval loop | security monitor, `web_crawl_loop`, legacy paper loop | Security events, crawl offering, legacy paper simulation |

Per-queue lock/stall/idempotency policy: `services/worker/src/reliability.ts` (`QUEUE_POLICIES`); progress per queue and loop is published in the worker heartbeat. The pipeline lock (`withPipelineLock`) is an **in-process promise chain**: correct for one worker process only (AR-08).

### 3.3 Scheduler (`services/scheduler/src/index.ts`, ON locally since 28 Nov 16:53 UTC)

Schedules from `packages/shared/src/ops/schedules.ts`, each through `runScheduledJob` (safety gate + durable slot claim, catch-up policy, explicit time zone):

| Job | Default cron | Locally |
|---|---|---|
| `ops_alert_evaluation` | every minute | ON (dead worker, stuck queue, missed schedule, stale backup, stale feed, canary, host disk, provider reconciliation) |
| `ops_retention_prune` | 21:17 daily | ON (ops runs, alerts, heartbeats older than `TWINS_OPS_RETENTION_DAYS`, default 30) |
| `risk_decision_expiry` | every minute | ON (append-only EXPIRED versions) |
| `circuit_breaker_evaluation` | every minute | ON |
| `market_bars_enqueue` | `0 4 * * 1-5` | OFF (`TWINS_SCHEDULER_PROVIDER_JOBS=off`, empty watchlist) |
| `opportunity_cycle_enqueue` | configured | OFF (`TWINS_OPPORTUNITY_ENABLED=false`) |

### 3.4 Other processes

- **Telegram capture** (Docker: capture client + `telegram_egress_proxy.py`), managed by the launcher's `tg` commands; ~118 real messages captured live.
- **Telegram trader bot**: inside the API process (step 44, hub connection).
- **Ledger export loop** (`scripts/ops/ledger-news-export.ts --every-minutes 15`), started by the launcher.
- **Approval bot** (`services/approval-bot`): legacy, not started locally; compose profile `bot` in staging.
- **Marketplace runner** (`scripts/ops/marketplace-runner.ts`, `apps/api/src/marketplace/runner/dockerDriver.ts`): separate process under the system role with Docker access; not started locally (D20).
- **Kite feed** (`scripts/ops/kite-ticker.ts`, `provider-exporter.ts`): staging profiles `kite`/`providers`; locally the owner feed is file-based (`reload:` files written by the hub's "Refresh option data"); Kite token expired since 20 Nov.
- **Ops CLIs** (`scripts/ops/*`): safety/risk/decision control, audit verify, outbox dead-letter replay, off-host backup, canary, historical import, etc.

---

## 4. Data stores

### 4.1 PostgreSQL 16

- **Schemas:** `public` (all application tables) and `drizzle` (`__drizzle_migrations`). ≈125 distinct tables, ≈246 functions (190 `SECURITY DEFINER` occurrences), ≈138 `CREATE POLICY` statements in the migration files (the live database reported 144 row-security policies at 102 migrations, `DEPLOY_P44_2026-11-29.md`), ≈162 triggers.
- **Migrations:** 106 files `0000`-`0105` in `packages/database/drizzle`, journal 106 entries, applied by drizzle `migrate` in one transaction with deadlock retry (`migrateRetry.ts`). Drizzle snapshots stop at `0049` (later migrations are hand-written SQL). Forward-only: rollback = restore the pre-deploy `pg_dump`.

| Range | Table groups |
|---|---|
| 0000-0009 | Core: users, telegram sources/messages/revisions/events, signals, validations, options claims, capture provenance, approval-bot review log, system controls (kill switch) |
| 0010-0019 | Audit immutability + hash chain (`audit_chain_heads`), stop-loss validations, Telegram intake outbox + dead letter/replay, risk decisions/sizing/portfolio review, circuit breakers, market gates, risk approvals |
| 0020-0029 | Historical import/outcomes/scorecards/patterns, source intelligence, agent engine, research eligibility, P0/P1 hardening (revoke runtime execution writes) |
| 0030-0039 | Paper trading + switch, shadow observations, master build platform (accounts, capital, playbooks), AI usage, opportunity engine, capital/risk/confidence, decision/execution/trade management, outcome learning |
| 0040-0049 | Auth security (sessions, login failures), domain integrity, Telegram candidates, playbook integrity, research runs, decision watches, outcome analytics, risk control door, definer hardening, authenticated user binding (`twins_bind_session`, `twins_bind_system_user`) |
| 0050-0059 | Integration control plane, news sources + platform budget, Telegram connections, AI governance, experts, marketplace runtime + runner leases, tenant indexes |
| 0060-0069 | Auth credential doors, counterfactual/backtest ownership, operations + reconciliation (ops heartbeats, schedule runs, alerts), market data checks, credential metadata, quant research/intelligence, alert read markers, signal reviews |
| 0070-0079 | Sizing terms, trader management/distribution, groups/invitations, signal knowledge models, onboarding, account requests/access codes, OpenRouter gateway, internal AI budget, web intelligence |
| 0080-0089 | Web governance, evidence security/immutability, Telegram channels, news run facts, trader management completion, trader inbox, audit tenancy (G-19), inbox retry/reassignment, dataset universe |
| 0090-0099 | Admin idea origin, candidate admin review, run code commit, regime rules, option quote snapshots, exit intended price, message labels, follow-up links, emergency + management policy |
| 0100-0105 | Auto-release + auto-execution, trader Telegram bot (+ hub source), **stop-entry orders, options contract master, security review fixes (not deployed)** |

### 4.2 Database roles (`infrastructure/staging/*-role.sql`; all `NOSUPERUSER NOBYPASSRLS`)

| Role | Used by | May do |
|---|---|---|
| Owner (`twins` / instance owner) | migrations, role scripts, `verify-db`, audit verify, backup/restore | Owns schema and doors; the only role that sees whole audit chains without binding |
| `twins_app` (app-role.sql) | API runtime pool (session routes) | Read + append; binds a transaction only via `twins_bind_session(token)`; no DELETE anywhere; cannot UPDATE/DELETE/TRUNCATE protected audit tables, change safety controls or own/alter objects; `statement_timeout 30s` |
| `twins_system` (app-role.sql + system-role.sql) | worker, scheduler, marketplace runner | `twins_app` grants + `twins_bind_system_user(uuid)` (act for a named user in background cycles); runner lease doors; cannot bind by token |
| `twins_auth` (auth-role.sql) | API auth pool | Only role for credential doors (0060), `user_sessions`, `auth_login_failures`; reads no trading table; `statement_timeout 15s` |
| `twins_platform` (platform-role.sql) | API service-key/admin-key routes | Read legacy operator book + platform intake; write only approval cards, approve/reject door, paper switch door |
| `twins_bot` (approval-bot-role.sql) | approval bot | Read parsed claims (never raw text); write its four tables; `statement_timeout 10s`, 5 connections |
| `twins_canary` | GR-11 canary on a throwaway database | Throwaway only |

Live (launcher `db_url`): owner, app, auth, platform, system; `verify-db` checks them (59/59 at the step 44 deploy).

### 4.3 Redis 7 / BullMQ

Local: `redis:7-alpine --appendonly yes --appendfsync everysec`, ACL file, **no maxmemory**. Staging: AOF, `maxmemory 128mb`, `noeviction`. Queues: `signal_queue` (producer: API intake + outbox reconciler), `market_queue` (scheduler), `opportunity_queue` (scheduler + API scan-now), `web_crawl_queue` (API web intel + worker loop). Producers for `signal_queue` and `market_queue` set no `removeOnComplete/removeOnFail` (BE-15). The rate limiter uses its own Redis client. PostgreSQL remains the source of truth (outbox and job tables re-enqueue after Redis loss).

### 4.4 Files

Owner feed files (`TWINS_OWNER_FEED_DIR`), agent snapshots (`TWINS_AGENT_SNAPSHOT_DIR`), status files (`TWINS_STATUS_DIR`, canary), ledger exports, backups (`~/.twins-local/local/backups`, ≈51 dumps, 204 MB), logs (`~/.twins-local/local/logs`, one rotated generation per start).

---

## 5. External integrations

| Integration | Code | Direction | Live state (2 Dec) |
|---|---|---|---|
| Telegram MTProto (user capture) | `services/telegram-capture`, `apps/api/src/internalCapture.ts` | inbound via TDLib | Running; ~118 messages |
| Telegram Bot API | `adapters/telegram/src/botApi.ts`, `apps/api/src/traderBot.ts`, `packages/alerting` | outbound | Trader bot connected (step 44); alert destination NOT_CONFIGURED |
| Kite Connect | `packages/kite`, `apps/api/src/integrations/adapters/kite.ts`, `scripts/ops/kite-*.ts` | data only | Token expired since 20 Nov; owner feed stale since 19 Nov |
| Upstox, Dhan | `apps/api/src/integrations/adapters/{upstox,dhan}.ts`, `packages/providers/src/dhanOptionChain.ts` | data only | Adapters built; not verified with real credentials |
| OpenRouter | `apps/api/src/ai/*` (sole AI gateway, D49/D50 budget) | outbound | Connected; AI routes OFF |
| SMTP | `apps/api/src/mail/*` | outbound | Delivery layer built; transport not configured by default |
| RSS / websites / GDELT | `apps/api/src/news/*`, `packages/webintel`, `adapters/news` | outbound fetch | Crawling OFF; Fed RSS only on test DB |
| Apify | `apps/api/src/integrations/adapters/apify.ts` | outbound | Discovery only |
| FRED | `apps/api/src/fred/fredService.ts`, `packages/providers/src/fred.ts` | outbound | Connection type built |
| Yahoo Finance | `adapters/market/src/yahoo.ts` | outbound | Disabled (provider-free scheduler) |

---

## 6. Build, deployment and CI

```mermaid
flowchart LR
  repo["worktree p5-step37<br/>HEAD 9282a53"] -->|build-backend: committed state only| pinned["~/.twins-local/backend<br/>(BUILD_INFO = 3a7ebea)"]
  repo -->|build-frontend| febuild["~/.twins-local/frontend"]
  pinned -->|up / restart-api: tsx, nohup| procs["api, worker, scheduler"]
  febuild --> web["Next.js :3180"]
  pinned -->|migrate as owner, then role scripts| pg[(PostgreSQL)]
  pg -->|backup: pg_dump -Fc, sha256, keys.txt| bk["~/.twins-local/local/backups (same disk)"]
  bk -->|restore-check: scratch DB, counts, vault| ok["deploy record DEPLOY_*.md"]
  repo -.->|not pushed: 152 commits ahead of origin/main| gh["GitHub Actions: ci.yml, frontend.yml, offhost-drill.yml, ci-failure-alert.yml"]
  gh -.-> staging["infrastructure/staging compose<br/>(last deployed 29 Oct, a0120d7)"]
```

- **Launcher** `tools/local-persistent/twins-local.sh` (760 lines): `up/down/status`, `build-backend` (pins one commit; refuses uncommitted runtime changes), `build-frontend`, `backup`, `restore-check`, `verify-db`, `vault-check`, `pending-migrations`, `scheduler`, `agents`, `canary`, Telegram capture commands, disk guard pre-flight (step 45). Processes run under `nohup` with `tsx` (no supervisor). `APP_ENV=staging` turns the role-separation checks on. Secrets come from the macOS Keychain.
- **Staging** `infrastructure/staging/docker-compose.staging.yml`: postgres, redis, api, worker, profiles migrate/ops/scheduler/capture/bot/kite/providers/news, systemd timers for backup, off-host backup/verify/drill, audit verify, capture gap check, Kite token check, egress firewalls. No frontend/BFF service. Last recorded staging deploy: `a0120d7`, 29 Oct (`STAGING_DEPLOYMENT_VERIFICATION.md`).
- **Test infrastructure** `infrastructure/docker/docker-compose.test.yml`: throwaway postgres + redis.
- **CI** `.github/workflows/ci.yml`: static (secret scan, `npm audit`, lint, typecheck, build), unit (Node matrix; includes Python capture tests), integration (CI guard, fresh migrate, `verify-migrations.mjs`, integration suite, `audit:verify --require-ddl-watch`), crash-recovery job (dedicated Redis on 16379); `frontend.yml` (typecheck, lint, unit, build, Playwright); `offhost-drill.yml` (monthly synthetic drill); `ci-failure-alert.yml`. **None of these has run on the current branch: it is not on the remote.**

---

## 7. Technical debt and missing architectural capabilities

| # | Item | Why it matters | Gap ID |
|---|---|---|---|
| 1 | Single host, single disk, no process supervisor (nohup + tsx); outages on 30 Nov and 1 Dec (disk full) stopped the stack | No automatic restart; the database, backups and logs share one nearly full disk | AR-03, BE-22, BE-26 |
| 2 | No off-site copy of anything: off-host pipeline built and tested for staging only, not wired locally; destination is the owner's (O4) | One disk failure loses everything since 16 Nov | BE-27 |
| 3 | CI never ran on 152 local commits; staging last deployed 29 Oct | No independent build/test record for the code that is live | AR-07, AR-06 |
| 4 | Hosted architecture incomplete: staging compose lacks the frontend/BFF and a vault key ring | No path from the Mac to a real server | AR-06 |
| 5 | In-process pipeline lock; one worker process assumed | Scaling the worker would run pipeline stages concurrently (DB advisory locks protect per-entity writes, not stage order) | AR-08 |
| 6 | Migration tooling: hand-written SQL after 0049 (no drizzle snapshots); journal `when` values synthetic and future-dated (last = 16 Dec 2026 15:17 UTC) while drizzle 0.45.2 applies a migration only if its `when` is greater than the last applied | A drizzle-kit-generated migration before 16 Dec would be skipped silently by `migrate`; the TS schema can drift from SQL | AR-11, AR-12 |
| 7 | Forward-only migrations; rollback = restore a dump (loses writes after the backup) | Acceptable for one owner with low write volume; not for multi-user production | BE-07 |
| 8 | No data retention for messages/personal data (GR-13); Redis completed jobs retained forever; local backups never pruned | Unbounded growth on a full disk | BE-29, BE-15, BE-28 |
| 9 | Alerts reach the app only (no destination, O3) | A dead worker at night is noticed only when someone opens Operations | BE-20 |
| 10 | Audit chain verified in CI and at old deploys, never on a schedule locally | Tampering or corruption is found only at the next manual check | BE-25 |
| 11 | Legacy surfaces still in the tree: `apps/web` viewer, approval bot, legacy bearer routes and `paper` loop beside the new execution package | Two paper systems and two approval paths to reason about | AR-10 |
| 12 | Marketplace module runner depends on Docker on the API host's side; its 34 tests cannot run here (image absent; D20 process-limit issue) | Sandboxing is unverified on this machine | BE-31 |
| 13 | Undeclared workspace dependencies (`@twins/entities` in api and worker, `@twins/types` in database) work only through npm hoisting | A stricter installer (pnpm, isolated build) breaks | AR-02 |
