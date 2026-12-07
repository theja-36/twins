# R3 operational architecture (R3-A discovery and what changed)

**Scope:** every long-running TWINS component, as found in the code before R3 and as it is after. Facts here come from the source; each claim names its file.

**Rule applied throughout:** a process ID, a Redis connection or a reachable queue is **not** health. After R3, health is judged from recorded **progress**: a process's own heartbeat, job and loop progress, and the schedule history (`packages/shared/src/ops/health.ts`).

## 1. Dependency graph

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js frontend + BFF]
  end
  UI -->|session cookie, strict schemas| API
  API[API - Fastify] -->|runtime pool: twins_app| PG[(PostgreSQL 16)]
  API -->|auth pool: twins_auth| PG
  API -->|platform pool: twins_platform| PG
  API -->|signal_queue producer| R[(Redis 7)]
  API -->|rate limiter, dedicated client| R
  W[Worker - BullMQ consumers + interval loops] -->|twins_system| PG
  W -->|signal_queue, market_queue, opportunity_queue| R
  S[Scheduler - node-cron + durable history] -->|twins_system| PG
  S -->|market_queue, opportunity_queue producer| R
  S -->|AlertSender: relay or webhook| AL[Alert relay / webhook]
  MR[Marketplace runner] -->|twins_system, job leases| PG
  MR -->|container runtime| D[(Docker engine)]
  C[Telegram capture] -->|internal ingest token| API
  B[Approval bot] -->|twins_bot| PG
  H[Host cron: backup, verify, health-check] -->|status files| SD[/status dir/]
  SD -->|read-only mount| API
  SD -.->|not mounted today| S
```

## 2. Component map

| Component | Start-up | Depends on | Health signal BEFORE R3 | Health signal AFTER R3 | Failure / restart | Shutdown |
|---|---|---|---|---|---|---|
| **API** (`apps/api/src/index.ts`) | live-trading guard; role-boundary check (exit 82); research probe; `buildApp` | PG ×3 pools, Redis ×2 clients | `/health` (liveness only); `/health/status` (pings, safety state, outbox, backup age) | + own heartbeat (component `api`); request metrics by route template; per-pool DB metrics; Redis client events; `/metrics` | compose `restart` + healthcheck on `/health` | Fastify `onClose`: Redis clients, final STOPPED heartbeat |
| **Worker** (`services/worker/src/index.ts`) | live-trading guard; role separation; runtime-state source; restart-loop counter | PG (system role), Redis | none (only "workers connected" in `/admin/observability`) | own heartbeat: per-queue active / completed / failed / retried / stalled / last times / max duration, per-loop ticks and failures, worst event-loop block | compose `restart`; BullMQ stall recovery | `shutdown()`: DRAINING beat, loops stopped, workers `close()` (waits for active jobs), Redis quit, STOPPED beat |
| **Scheduler** (`services/scheduler/src/index.ts`) | live-trading guard; role separation; cron validation | PG (system role), Redis | none ("newest job" on the queues it feeds) | own heartbeat with the **published schedule list**; durable `ops_schedule_runs`; catch-up at start and every 10 min; alert evaluation every minute | compose `restart`; missed slots recorded and handled by policy | queues closed, Redis quit, STOPPED beat |
| **Marketplace runner** (`scripts/ops/marketplace-runner.ts`) | preflight; orphan sweep | PG (system role), Docker | job leases (0057) | + own heartbeat with claim-loop ticks, processed / abandoned counts and the runtime status | lease expiry reclaims a crashed runner's job | SIGTERM ends the loop; STOPPED beat |
| **Telegram capture** (`services/telegram-capture`, Python) | own config | API internal ingest | capture-gap check (`twins-capture-gap-check.sh`) | unchanged (not instrumented in R3) | compose `restart` | — |
| **Approval bot** (`services/approval-bot`) | own config | PG (bot role), Telegram | none | unchanged (not instrumented in R3) | compose `restart` | — |
| **Backups** (host cron: `twins-backup.sh`, `twins-backup-verify.sh`, off-host pipeline) | host cron | PG, storage | status JSON files | the same files, interpreted by `/admin/operations/backups` with evidence-only claims (§ R3_BACKUP_OBSERVABILITY) | alert on failure (existing) | — |

## 3. Queues, ownership, retry, concurrency

| Queue | Producer | Consumer | Concurrency | Attempts / backoff | Lock / stall (after R3) |
|---|---|---|---|---|---|
| `signal_queue` | API webhook, outbox reconciler (worker) | worker | 2 | 3, exponential 1 s (outbox reconciler) | lock 60 s, stall check 30 s, max stalled 1 |
| `market_queue` | scheduler (`market_bars_enqueue`) | worker | 4 | 3, exponential 2 s | lock 60 s, stall check 30 s, max stalled 1 |
| `opportunity_queue` | scheduler (`opportunity_cycle_enqueue`) | worker (when enabled) | 1 | 3, exponential 5 s | lock 300 s, stall check 60 s, max stalled 1 |

Before R3 every worker used BullMQ's defaults (lock 30 s, stall check 30 s, max stalled 1), with no stated reason. Details and the measured lock behaviour: `R3_WORKER_RELIABILITY.md`.

## 4. Interval loops (worker)

| Loop | Interval | Re-entrancy | Reported after R3 |
|---|---|---|---|
| Trade management | `TWINS_MANAGEMENT_INTERVAL_MS` (15 s) | skip while running | ticks, failures, last tick, last success, failure class |
| Outcome learning | config | skip while running | same |
| Telegram candidates | config | skip while running | same |
| Outbox reconciler | `TWINS_OUTBOX_RECONCILE_INTERVAL_MS` (10 s) | skip while running | same |
| Paper loop | 30 s | its own guard | not wrapped (it reports through its own log events) |

## 5. Gaps found in discovery and their resolution

| Gap (before R3) | Resolution |
|---|---|
| No process heartbeat anywhere; `adminObservability.ts` said so | `ops_process_heartbeats` (0063) and `startHeartbeat` (`packages/database/src/opsHeartbeat.ts`) in API, worker, scheduler and runner |
| Worker health = "a worker is connected" | Progress-based verdicts (`heartbeatVerdict`, `queueVerdict`) |
| No scheduler history; a restart silently skipped slots | `ops_schedule_runs` with a unique slot claim, missed-slot recording and bounded catch-up per policy |
| Scheduler time zone implicit (host local time) | explicit `TWINS_SCHEDULER_TIMEZONE`, default `UTC`, only exactly-evaluable zones accepted |
| **Defect:** the opportunity job id `opportunity-<YYYY-MM-DDTHH:MMZ>` is refused by BullMQ 6 (`Custom Id cannot contain :`), so every scheduled opportunity enqueue failed | id without colons (`opportunityJobId`); reproduced on real Redis |
| No request, DB-pool or Redis metrics | in-house bounded registry (`packages/shared/src/ops/metrics.ts`), API hooks and pool / Redis instrumentation |
| Uncertain AI / Apify spend had no resolution path except staying reserved forever | admin-only evidenced reconciliation door (0063) with an append-only ledger |
| Operational alerts: fire-and-forget only; no record of what was raised, resolved or delivered | `ops_alerts` lifecycle, delivery recorded only on the sender's confirmation, audit rows |
| BullMQ lock settings unstated | explicit per-queue settings with reasons, and event-loop block measurement |

## 6. Not instrumented in R3 (stated, not hidden)

- **Telegram capture** and **approval bot**: no heartbeat. The existing capture-gap check stays their signal. Adding a heartbeat needs the bot role and the Python service to write `ops_process_heartbeats`: a role-script change for the bot plus Python code. Listed in `R3_DEPLOYMENT_REQUIREMENTS.md`.
- **Container-level health checks for the worker and scheduler** (Docker `healthcheck`): would need a compose change, and R3 does not modify staging configuration. The heartbeat makes such a check possible; it is documented as a deployment requirement.
