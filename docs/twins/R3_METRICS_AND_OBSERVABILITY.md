# R3 metrics and observability (R3-B)

**Implementation:** `packages/shared/src/ops/metrics.ts` (registry), `apps/api/src/opsMetrics.ts` (API instrumentation), `packages/database/src/opsHeartbeat.ts` (heartbeats), `services/worker/src/reliability.ts` (worker progress).

**No new dependency.** The registry is written in-house: counters, gauges and fixed-bucket histograms, plus a sliding-window reservoir for p50 / p95 / p99. No observability platform is introduced.

## 1. Bounds and redaction (enforced in code, unit-tested in `tests/unit/observability/r3Metrics.test.ts`)

| Bound | Value |
|---|---|
| Metric names | fixed at registration; must match `^[a-z_][a-z0-9_]{2,80}$` |
| Label names | fixed per metric |
| Label values | `^[A-Za-z0-9_.:/{}*-]{1,80}$`. Anything else is recorded as `invalid`. Anything credential-shaped is recorded as `redacted`: bearer prefixes, the session-token prefix `tws_`, `sk-` / `ghp_` / `xox` keys, JWT-like values, or long opaque runs mixing many letters and digits. |
| Series per metric | 300 in the API (default 200). Further label combinations fold into ONE `__overflow__` series, counted in `twins_metrics_series_overflow_total`. |
| Reservoir | the newest 512 observations per series; quantiles use only those inside the last 5 minutes |
| Memory at full caps | **2.7 MB** for one fully saturated per-route histogram (measured: 300 series + overflow, 512-entry reservoirs) |

**Never recorded:** passwords, API keys, tokens, webhook secrets, session tokens, request bodies, query strings, raw URLs, SQL text, row values, user ids, e-mails.
- HTTP metrics use Fastify's **route template** (`/decisions/:id`), never the URL.
- The real-API test `r3OpsApi.test.ts` sends a session token, a query-string secret, a wrong password and a user e-mail. It then asserts that none of them appears in `/metrics`.

## 2. Catalogue

### API (per process)

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `twins_http_requests_total` | counter | route, method, status_class | requests by route template |
| `twins_http_request_duration_ms` | histogram + quantiles | route | latency; p50/p95/p99 over 5 min |
| `twins_http_auth_failures_total` | counter | route, status (401/403) | authentication and authorisation refusals |
| `twins_http_rate_limited_total` | counter | route | 429 rejections |
| `twins_rate_limit_degraded_total` | counter | code | the Redis limiter falling back (its `onDegraded` codes) |
| `twins_process_uptime_seconds` | gauge | — | process uptime |

### Database (per pool: `runtime`, `auth`, `platform`)

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `twins_db_pool_connections` | gauge | pool, state (total, idle, waiting) | read at collection |
| `twins_db_pool_acquire_ms` | histogram + quantiles | pool | checkout latency |
| `twins_db_pool_acquire_errors_total` | counter | pool, kind (timeout, connect) | exhaustion / connect failures |
| `twins_db_query_duration_ms` | histogram + quantiles | pool | query latency (no SQL text) |
| `twins_db_query_errors_total` | counter | pool, sqlstate_class, kind | failures by SQLSTATE class; named kinds: deadlock 40P01, serialization 40001, lock_timeout 55P03, statement_timeout 57014, too_many_connections 53300, privilege 42501 |
| `twins_db_slow_queries_total` | counter | pool | slower than `TWINS_DB_SLOW_QUERY_MS` (500) |

**Read on demand** (`/admin/operations/database`, under each pool's OWN role; no superuser monitoring):
- ping latency;
- the role's own sessions from `pg_stat_activity`: active, idle in transaction, lock waits, oldest transaction;
- `pg_stat_database` for the current database: deadlocks, conflicts, temporary files, rollbacks.

An ordinary role sees full detail of its own sessions only, and the screen says so. Pool exhaustion is flagged when total = max and clients are waiting.

### Redis (per client: `queue`, `rate_limit`)

| Metric | Type | Labels |
|---|---|---|
| `twins_redis_events_total` | counter | client, event (error, reconnecting, ready, end, close) |

**On demand:**
- PING latency per client;
- `INFO memory` (used, peak, max, eviction policy), or UNAVAILABLE where the Redis user may not run INFO.

### Worker, scheduler and runner (heartbeat details, not Prometheus)

Each process upserts its own `ops_process_heartbeats` row every 15 s (`TWINS_HEARTBEAT_INTERVAL_MS`). The database stamps `db_role`, so the reader sees which role wrote the row.

| Field | Worker | Scheduler | Runner |
|---|---|---|---|
| queues | per queue: concurrency, active, completed, failed (final), retried, stalled, last started / completed / failed, last failure class, max duration, lock duration | — | — |
| loops | per loop: interval, ticks, failures, last tick, last success, failure class, running | — | claim loop |
| schedules | — | the published schedule list: cron, time zone, policy, effect, enabled, detectable | — |
| other | worst event-loop block since the previous beat; `LOCK_RENEWAL_AT_RISK:<queue>` notes | time zone, Redis status | processed, abandoned, runtime status |

### Providers

Integration states are counted per provider (`twins_ops_integration_summary`). Each count has its own state columns: `auth_state`, `connectivity_state`, `ingestion_state`, `admin_state`, plus last-test results.
- **Authentication and ingestion are separate states.**
- No instance, user or configuration is returned.

Provider timeouts and errors come from the existing `twins_ai_platform_breakdown` outcomes for the UTC month.

## 3. Endpoints

| Endpoint | Auth | Content |
|---|---|---|
| `GET /metrics` | shared service key only (an admin session is refused) | Prometheus text 0.0.4: counters, gauges, histogram buckets / sum / count |
| `GET /admin/operations/{overview, api, database, redis, workers, scheduler, providers, budgets, reservations, reconciliations, alerts, backups, audit}` | ADMIN session | JSON; every section read independently with a bounded wait; an unreadable one is UNAVAILABLE, never guessed healthy |

## 4. Measured overhead (local disposable stack, medians of 7 interleaved rounds)

| What | Before | After | Note |
|---|---|---|---|
| HTTP request (in-process inject, trivial route) | 13.6 µs | 17.0 µs | +3.4 µs per request, against millisecond-scale real requests |
| `select 1` through a pool (real PostgreSQL) | 183 µs | 169 µs | no measurable overhead (inside run-to-run noise) |
| Heartbeat upsert | — | 0.31 ms | every 15 s per process |
| Schedule slot claim + finish | — | 0.54 ms | once per scheduled fire |
| Metrics registry, 200 k observations over 150 routes | — | < 1.5 s total, bounded series | unit test |

Script: scratchpad `r3/perf.mts` (not committed; it measures only).
