# Architecture audit

## 1. System shape (as implemented)

```
Telegram channels ──(TDLib capture, py)──► /internal/ingest ──► telegram_intake_outbox ──► worker(signal_queue) ──► signals / options_claims / candidates
Telegram bot webhook (10.5) ──────────────► intake service ───┘
Scheduler (node-cron) ──► market_queue, opportunity cycle, expiry + breaker sweeps
Worker ──► research agents (deterministic) ──► risk decisions ──► decision cycle ──► user_decisions (PENDING)
Browser ──► Next.js BFF (/api/session/*) ──► Fastify API (twins_app, token-bound tx) ──► PostgreSQL (forced RLS, doors)
Approval (web) ──► twins_record_decision_approval door ──► paper execution ──► paper_orders/fills/positions ──► monitor ──► trade_outcomes ──► analytics snapshots
Admin ──► approvals of providers / AI models / marketplace artifacts
Marketplace runner (twins_system) ──► Docker (inspect-before-start) ──► module containers
Exporters (packages/providers, packages/kite) ──► files under TWINS_PROVIDERS_DIR ──► provider status, agents' snapshots
```

Three layers are distinct and, importantly, kept pure: engines (`planning`, `risk`, `decision`, `execution/position`, `outcomes`, `agents`, `opportunity`) perform no I/O; stores (`packages/database/src/stores/*`) wrap every query in `withUser`; services (`apps/api/src/*`, worker cycles) orchestrate. This separation is real, not aspirational: the pure engines have no database imports and a static test enforces "no AI import" in risk.

## 2. Findings

### ARCH-01 — Two coexisting pipelines with different tenancy models (P1, CONFIRMED)

Evidence: catalogue query on the fresh database. The legacy signal pipeline tables `signals`, `signal_validations`, `stop_loss_validations`, `options_claims`, `claim_reviews`, `telegram_messages`, `analyses`, `jobs`, `decisions`, `risk_decisions`, `risk_approvals`, `paper_trades`, `paper_outcomes` have no `user_id` column and no row-level security. The master-build pipeline (`user_decisions`, `decision_approvals`, `paper_positions`, `paper_fills`, `trade_outcomes`, …) is owner-only with forced RLS. The worker runs both (`services/worker/src/index.ts` imports both `@twins/risk` legacy flows and the Stage 07 cycles); the approval bot records approvals into legacy `risk_approvals` through the 0019/0024/0027 door.

Impact: in a multi-user deployment, legacy signals, claims, approvals and paper trades are visible to and shared by all users of the runtime role; two approval surfaces exist (Telegram cards for claims; web approvals for decisions); two P&L arithmetics exist (`packages/paper` floats vs fixed-point `execution/position.ts`). GAP_REGISTER G-28 records the split as deliberate.

Recommendation: an ADR choosing one of (a) retire the legacy pipeline for multi-user deployments (feature-flag off, tables frozen), or (b) add `user_id` + RLS + per-user channel ownership and route bot approvals through the `user_decisions` doors. Verification: `stage02.test.ts` invariant extended to "every table that holds trading state carries an owner", browser walk with two users on the legacy screens.

### ARCH-02 — Bootstrap and module size (P2, CONFIRMED)

`apps/api/src/index.ts` is 46 KB of wiring (registration order, env parsing, dependency construction); `services/worker/src/index.ts` is 1,117 lines. Both are correct but hard to review and are where most "accidental coupling" risk lives (for example the Stage 10 registration block depends on `aiService` constructed a few lines above). Recommendation: composition modules per stage (`wireStage10(app, deps)`), no behaviour change, covered by the existing route-parity test.

### ARCH-03 — Code formatting and reviewability (P2, CONFIRMED)

1,173 non-test source lines exceed 300 characters and 87 exceed 600 (counts in the evidence register). The repository has Prettier configured (`npm run format`) but the style is not enforced in CI. Long single-line functions make diff review and blame unreliable, and were a contributing factor to the Stage 10.5/10.6 RLS omission being missed in review. Recommendation: one formatting-only commit after the release candidate merges, then a CI check. Not before: a reformat now would bury the Stage 10 diff.

### ARCH-04 — Empty and legacy workspaces (P3, CONFIRMED)

`packages/analytics` and `packages/market` contain no source (the October audit's placeholders; their functions now live in `outcomes` and `agents/regime`). `apps/web` is a loopback-only options viewer predating `frontend/`. Recommendation: remove the empty packages from the workspace list and archive `apps/web` or document it as a maintenance tool.

### ARCH-05 — Configuration surface (P2, CONFIRMED)

About 300 `TWINS_*` environment variables are read across packages (agent thresholds, sizing tiers, paper rules, provider settings). Every parser is strict (malformed values throw), which is good, but there is no single schema or generated reference. Staging's `staging.env.example` is missing every Stage 10 variable (R-01). Recommendation: a generated `docs/CONFIG_REFERENCE.md` from a typed registry, and a start-up "effective configuration" log line per process (values redacted).

### ARCH-06 — Background job robustness (P2, SUSPECTED)

Workers use BullMQ 6.3.11 with default `lockDuration` (30 s) and `maxStalledCount` (1); concurrency 2/4/1. The opportunity cycle (scan → revalidate → research for each candidate, with provider calls) can exceed 30 s. BullMQ then marks the job stalled, re-queues it once and fails it the second time. Recovery is idempotent (slot-keyed job ids), so the risk is lost cycles rather than duplicates. Recommendation: per-queue `lockDuration` sized to the cycle, a stall test in `tests/integration/runtime`, and queue-depth/stall counters exported as metrics.

### ARCH-07 — Observability (P2, CONFIRMED)

Structured pino logs with allow-listed fields; admin screens read health from the database and BullMQ; alerts go through the relay. There is no metrics endpoint, no tracing, no SLO. The Stage 10.9 queue/heartbeat panel is the only runner telemetry. Recommendation: `prom-client` counters/histograms (request latency by route id, queue depth and stall count, cycle duration, provider error class, budget reservations by state, runner heartbeat age), scraped by whatever the owner runs on the host.

### ARCH-08 — Dependency currency (P0 for Fastify; P3 otherwise, CONFIRMED)

| Package | Version | Status |
|---|---|---|
| fastify | 4.29.1 | **EOL 30 June 2025**; 2 HIGH advisories outstanding (CVE-2026-25223 body-validation bypass fixed in 5.7.2; find-my-way 8.2.2 HTTP/2 DDoS) |
| next | 15.5.29 | supported line; Next 16 available |
| react | 19.3 | current |
| bullmq | 6.3.11 | current |
| drizzle-orm | 0.45 | current |
| node | ≥20 engines; CI 20/22; dev 26 | fine |

Mitigations already present: TWINS validates request bodies with an explicit key allow-list (`body()` in `userApi.ts`) rather than Fastify JSON schemas, so the Content-Type tab bypass does not disable TWINS's own validation; `trustProxy` is not set on the API (the BFF handles client IP), so the X-Forwarded spoofing advisory is not reachable; HTTP/2 is not enabled. The framework is still unsupported, and the root CI runs no dependency audit.

### ARCH-09 — Data model strengths worth preserving

147 tables, every one with a primary key; 199 foreign keys; 164 ENABLE ALWAYS triggers (immune to `session_replication_role = replica`); 191 jsonb columns, each bounded by `pg_column_size` checks; evidence and history tables append-only by trigger; identity bound per transaction. Policies use the `(SELECT twins_bound_user_id())` initplan form, which is the recommended pattern for RLS performance.

### ARCH-10 — Index coverage under RLS (P2, impact SUSPECTED)

24 tables with `user_id` have no index whose leading column is `user_id`: `ai_budget_reservations, paper_position_events, paper_positions, paper_position_fill_check, account_portfolio_facts, news_budget_reservations, telegram_connections, twins_txn_identity, user_capital_profiles, paper_fills, performance_snapshots, decision_invalidations, user_execution_permissions, integration_credentials, news_source_approvals, news_ingest_errors, marketplace_lifecycle_events, news_collection_runs, accounts, broker_connections, integration_test_runs, integration_events, user_risk_policies, news_collection_items`. Many are small or always accessed by another indexed key, but `paper_fills`, `paper_position_events`, `integration_events` and `news_collection_items` grow with use and are listed per owner. Recommendation: `EXPLAIN` the owner-list queries on a populated database; add `(user_id, created_at desc)` indexes where a sequential scan appears (one additive migration).

## 3. Workflow traces verified in this audit

* **Decision → approval → fill → position → outcome:** `decision/cycle.ts` creates PENDING decisions from stored evidence; `userApi.ts` approve calls `twins_record_decision_approval` (door re-checks eligibility in the database); `execution/execute.ts` re-runs ownership, permission, gate, approval, revalidation, duplicates, then creates request/order/fill; `monitor.ts` derives position from fills and applies `position.ts` rules; close and outcome commit together (0046). Confirmed on the real stack in Stage 10.10 (approve, simulated fill, stop tightened, looser stop refused by the database, exit).
* **Telegram → outbox → worker:** acknowledged only after durable intake; replays deduplicated; dead-letter replay through an owner CLI; SIGKILL recovery proven.
* **Marketplace install:** API writes a job; runner claims with lease; verifies digest, inspects archive, stages via no-network container, re-verifies files, records; crash at ten points reconciled.

## 4. Decisions required from the owner

1. Legacy pipeline tenancy (ARCH-01).
2. Framework upgrade window (ARCH-08).
3. Metrics stack on the host (ARCH-07).
4. Formatting commit timing (ARCH-03).
