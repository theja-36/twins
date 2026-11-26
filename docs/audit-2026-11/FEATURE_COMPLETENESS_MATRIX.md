# Feature completeness matrix (Stages 00–10)

Levels: L0 absent · L1 designed/stub · L2 implemented + unit-tested · L3 integration-tested on real PostgreSQL/Docker (fake external providers) · L4 verified on real external data in a production-like environment · L5 production-operated with monitoring history. No module is awarded L4/L5: none has real-provider or production evidence.

Columns: **Impl.** implementation state · **Files** primary sources · **Tests** strongest existing evidence · **Real-world** verification level · **Missing** capabilities absent or blocked · **Next** recommended improvement (priority, dependency).

## Stage 00–01 — Foundation, authentication, safety core

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| LIVE_TRADING guard (literal `false` only) | complete | `packages/config/src/liveGuard.ts` | unit `config.test.ts`, CI guard | L3 | keep |
| Users, roles, sessions, lockout | complete | `packages/auth/src/*`, `apps/api/src/authApi.ts`, migration 0040 | `authApi.test.ts`, `userBinding.test.ts` | L3 | **scrypt N=2^15 < OWASP 2^17 (P1)**; no MFA (P3, owner decision) |
| Privilege doors for role/active changes (0040) | complete | migration 0040, `app-role.sql` | `definerExecute.test.ts` | L3 | — |
| Audit trail, hash chain, ENABLE ALWAYS guards (0010) | complete | `packages/audit-chain`, migrations 0010/0047 | `auditChain` unit + `verify-audit-chain` CLI | L3 | chain verification is scheduled on staging (timer) — not re-verified from this tree |
| Kill switch / system controls (0009) | complete | `packages/runtime-state`, `safety-control.ts` | runtime-state unit + integration | L3 | — |
| Alerting (relay, severities, scrubbing) | complete | `packages/alerting`, `scripts/ops/alert-relay.ts` | unit | L2 | no destination configured anywhere (NOT_CONFIGURED) |

## Stage 02 — Database ownership, RLS, F5 binding, backup

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Owner-only forced RLS on every user table | complete (46 tables) | migrations 0033–0057 | `stage02.test.ts` (invariant: only `twins_txn_identity`, `user_sessions` unforced) | L3 | 24 tables lack a `user_id`-led index (P2) |
| Transaction-bound identity (0049) | complete | `packages/database/src/withUser.ts`, migration 0049 | `userBinding.test.ts` | L3 | — |
| Least-privilege roles (app, system, bot, door roles) | complete | `app-role.sql`, `system-role.sql`, `approval-bot-role.sql`, 0047/0057 | `definerExecute.test.ts`, `integrationDoors.test.ts`, real-stack grant matrix | L3 | staging roles not re-applied since 0049 |
| Backup → encrypt → object store → restore drill | complete | `packages/backup`, `scripts/ops/offhost-backup.ts`, staging timers | `offhostBackup.test.ts` (container mode) | L3 (local store) | off-host provider upload and cross-host drill not run from this tree |
| Legacy single-tenant tables | present | `signals`, `risk_decisions`, `risk_approvals`, `paper_trades`, … (13 tables, no `user_id`, no RLS) | — | — | **tenancy decision needed (P1, F-A02)** |

## Stage 03 — Telegram intake, signal understanding, candidates

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Transactional intake outbox, dead-letter replay (0012/0013) | complete | `packages/ingestion/src/intakeOutbox.ts`, worker | `intakeOutbox.test.ts`, SIGKILL crash suite (12/12) | L3 | — |
| Deterministic regex parser v1–v3 (no LLM) | complete | `packages/signals/src/extract.ts`, `options/parse.ts` | large unit corpus | L2 | **accuracy never measured on a labelled real set** (dataset outside repo; `classifierEval.ts` exists) |
| Classification (type, setup, horizon, risk band) | complete | `packages/signals/src/classification/*` | unit | L2 | wired behind `TWINS_CLASSIFY_ON_INTAKE=false` everywhere (G-04) |
| Telegram claims → research candidates (0042) | complete | `telegramCandidate*.ts` | Stage 03 integration (19) | L3 | — |
| User capture client (TDLib, read-only) | complete | `services/telegram-capture` (Python, 12 files) | python tests | L2 | regulatory/terms review open (F-012); runs only on staging host |
| Approval bot (Telegram cards) | complete | `services/approval-bot` | unit + privilege report | L2 | writes legacy `risk_approvals` (global) — see F-A02; duplicate approval surface with web (UX-03) |

## Stage 04 — Evidence ledger and historical intelligence

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Idempotent, resumable archive import | complete | `packages/historical/src/importer.ts` | unit + integration | L3 | real archive never imported from this tree |
| Outcome labelling, source scorecards v2, trust tiers | complete | `historical/outcomes`, `scorecards` | `temporalIntegrity.test.ts` and others | L3 | legacy v1 runs are not point-in-time (documented) |
| Pattern training with embargo ≥ label horizon | complete | `historical/patterns` | `patterns.test.ts` | L3 | archive import time ignored (documented) |
| Leakage validation protocol (Properties A–E) | designed | `HISTORICAL_LEAKAGE_VALIDATION_REPORT.md` | — | L1 | needs an approved archive to execute |

## Stage 05 — Research agents, synthesis, opportunity engine

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| 14 deterministic agents, dependency graph, isolation, timeouts | complete | `packages/agents/src/agents/*`, `orchestrator.ts` | unit + integration (research run records 0044) | L3 | no agent uses a live provider; regime from fixtures (G-16) |
| Synthesis v2 (blocking > incomplete > adverse > weighted) | complete | `synthesis.ts` | unit | L3 | weights are configuration, not learned (by design) |
| Market regime (5m/15m/1h) | complete | `agents/src/regime/market.ts` | unit | L2 | no live OHLC |
| Opportunity scan, setups, rank, lifecycle | complete | `packages/opportunity/*` | unit + worker cycle integration | L2 | **unbacktested heuristics (G-21, P1)**; universe from config |

## Stage 06 — Risk, capital, sizing, confidence

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Mandatory stop-loss rule (versioned) | complete | `packages/stop-loss` | unit + DB invariant (0011) | L3 | — |
| Fixed-point sizing v2 with costs/slippage inside the loss | complete | `packages/planning/src/sizing.ts`, `costs.ts` | unit | L3 | **no spec/fee files loaded (G-23)**; no margin model for short derivatives (documented) |
| Portfolio open-risk engine, correlation groups | complete | `packages/risk/src/portfolio` | unit + integration | L3 | — |
| Loss breakers (2%/5%), drawdown governor, expiry, blackout | complete | `risk/src/breakers`, `drawdown`, `expiry`, `market` | unit + scheduler integration | L3 | PAPER equity curve only; LIVE half of G-22 open |
| Advisory: liquidity guard, stress scenarios, correlation matrix | complete | `risk/src/liquidity`, `stress`, `correlation` | unit | L2 | advisory only; no quote depth source |
| Confidence strength (uncalibrated) + calibration procedure | complete | `packages/confidence`, `outcomes/calibration.ts` | unit + integrity tests | L3 | cannot calibrate without ≥200 real OOS outcomes (by design) |

## Stage 07 — Decisions, approval, paper execution, trade management

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Decision engine v1 (NO_TRADE > REJECT > EVALUATION_ONLY > WAIT > QUALIFIED) | complete | `packages/decision/src/engine.ts` | unit (exhaustive outcome tests) | L3 | — |
| Decision cycle: expiry, revalidation, supersession | complete | `cycle.ts`, `revalidate.ts` | integration | L3 | — |
| Human approval doors (`twins_create_user_decision`, …) | complete | migrations 0038/0045, `userApi.ts` | integration + real-stack walkthrough | L3 | — |
| Paper execution (independent re-checks, DB-enforced order rules) | complete | `packages/execution/src/execute.ts` | integration + execution crash suite | L3 | fixture prices only |
| Trade management (ladder, breakeven, trail, time/expiry exits, stop tightening) | complete | `execution/src/position.ts`, `monitor.ts` | unit + integration + browser | L3 | — |
| Legacy paper loop (`packages/paper`) | present | float arithmetic, `paper_trades` | unit | L2 | second paper system (G-28) |

## Stage 08 — Outcomes, learning, analytics

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Outcome in the same transaction as the close (0046) | complete | `packages/outcomes` | `stage08`, G-49 tests | L3 | — |
| Attribution, funnel, decision quality, insights | complete | `outcomes/src/*` | unit + integration | L3 | all FIXTURE-backed → NOT_VALIDATED (G-30) |
| Drift (two-proportion z) and calibration (200 OOS floor) | complete | `drift.ts`, `calibration.ts` | unit | L3 | no embargo between fit and holdout lifetimes (documented) |
| Immutable analytics snapshots | complete | 0046 | integration | L3 | — |

## Stage 09 — Frontend

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| BFF relay (strict schemas, write allow-list, CSRF, CSP nonce, cookies) | complete | `frontend/src/bff/*` | 45 relay/security unit files + `security.spec.ts` | L3 | — |
| 27 screens (16 trader, 10 admin, account) | complete | `frontend/src/components/*` | 498 Playwright (stub), 447 unit, real-stack walk | L3 | tracker lists UI as NOT_STARTED (drift); 17 components carry NOT AVAILABLE panels; 200-row caps without paging |
| Design system (tokens, dark mode, role accent, a11y) | complete | `styles/desk.css` (23 tokens), `ui/*` | axe on 35 screen/viewport combos | L3 | — |
| Hosting / deployment | absent | — | — | L0 | owner decisions open (R-02) |

## Stage 10 — Integrations, AI governance, marketplace

| Feature | Impl. | Files | Tests | Level | Missing / next |
|---|---|---|---|---|---|
| Control plane (instances, encrypted credentials, lifecycle dimensions) | complete | `apps/api/src/integrations/*`, 0050 | `integrationControlPlane` (15) + browser | L3 | real credential never stored outside tests |
| Kite / Dhan adapters, quote routing with provenance | complete | `adapters/kite.ts`, `dhan.ts`, `marketData.ts` | unit (fake) | L2 | credentials; Kite daily token workflow exists in `packages/kite` |
| News / Apify (licences, approvals, caps, budgets) | complete | `apps/api/src/news/*`, 0051/0052 | `newsSourceManager` (18), `platformBudget` (12) | L2 | no feed approved or actor run |
| Telegram webhook connections, FRED | complete | `telegram/connectionService.ts`, `fred/fredService.ts`, 0053 | `telegramFredConnections` (14) | L2 | — |
| AI governance (approval, pricing, routing, reserved budgets, provenance) | complete | `apps/api/src/ai/*`, 0054 | `aiGovernance` (11) | L2 | no real model call or billing check |
| Integration experts (read-only tools, redaction, validated output) | complete | `apps/api/src/experts/*`, 0055 | `integrationExperts` (9) | L2 | — |
| Marketplace (catalogue, verifier, sandbox, leases, recovery) | complete | `apps/api/src/marketplace/*`, 0056/0057 | lifecycle 9, hostile 12, recovery 13 (real Docker) + real-stack walk | L3 | rootless unverified; one first-party module |
| Reliability closure (door roles, forced RLS, failure guide, queue panel) | complete | 0057, `failureGuide.ts` | `integrationDoors` (7), `migrationUpgrade0057` (2) | L3 | — |

## Capabilities that do not exist (by design or not yet)

| Capability | Status | Note |
|---|---|---|
| Live or assisted-live order placement, broker reconciliation | L0, by design | `BrokerProvider.placeOrder` is an interface type only; no implementation |
| Margin model for short options/futures | L0 | documented NOT_SIZED |
| Calibrated probability from confidence | L0 until data | 200 OOS real outcomes floor |
| Real-time quote feed into decisions | L0 | G-20 |
| MFA, SSO | L0 | owner decision |
| Metrics / tracing | L0 | F-O01 |
| Third-party marketplace modules | L0 | all candidates BLOCKED/REJECTED on licence or runtime grounds |
