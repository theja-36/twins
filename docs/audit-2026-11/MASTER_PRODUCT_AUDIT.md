# TWINS — Independent Master Product Audit (Stages 00–10)

Audit date: 2026-11-14. Scope: the complete working tree of `/Users/sara/twins` on branch `feat/master-build`, HEAD `ef028ec`, including the uncommitted Stage 09.5–09.9 and Stage 10.0–10.11 changes (453 modified/untracked entries). This phase was strictly read-only for product code: nothing outside `docs/audit-2026-11/` was created or changed, no Git state was altered, no test suite was re-run except read-only inspection commands, no external provider was called, and no image or artifact was downloaded. `.vscode/`, `TWINS_MASTER_SPEC.md` and `TWINS_Planning_Pack/` were not opened for modification.

Companion documents: [FEATURE_COMPLETENESS_MATRIX.md](FEATURE_COMPLETENESS_MATRIX.md) · [ARCHITECTURE_AUDIT.md](ARCHITECTURE_AUDIT.md) · [SECURITY_AUDIT.md](SECURITY_AUDIT.md) · [TRADING_ENGINE_AUDIT.md](TRADING_ENGINE_AUDIT.md) · [INTEGRATION_AUDIT.md](INTEGRATION_AUDIT.md) · [UI_UX_AUDIT.md](UI_UX_AUDIT.md) · [ADVANCED_UPGRADE_ROADMAP.md](ADVANCED_UPGRADE_ROADMAP.md) · [AUDIT_EVIDENCE_REGISTER.md](AUDIT_EVIDENCE_REGISTER.md).

## 1. Executive summary

TWINS is a coherent, unusually well-guarded paper-trading intelligence platform. The deterministic core (stop-loss rule, fixed-point sizing, risk gates, decision engine, paper execution, trade management, outcome learning) is pure, versioned, fail-closed and tested against real PostgreSQL. Multi-user isolation is enforced by the database (forced row-level security, transaction-bound identity, least-privilege roles), not only by the API. Stage 10 adds a provider control plane, AI governance and a sandboxed marketplace with real-Docker isolation evidence. Live trading is disabled by construction, and no broker order path exists.

What the platform cannot yet do is as important as what it can: **it has never traded on real data.** No market-data, news, Telegram, FRED or AI provider has been exercised with credentials through the Stage 10 adapters; instrument specifications and fee schedules are not loaded; the opportunity setups are unbacktested heuristics; every paper outcome is FIXTURE-backed, so calibration, drift and performance analytics are structurally unvalidated. The codebase itself says all of this honestly (GAP_REGISTER G-20, G-21, G-23, G-24, G-30), and this audit confirms it.

Overall maturity: **L3 (integration-tested on real infrastructure) for the core, L2 for Stage 10 external integrations, L1–L2 for anything that depends on a real provider, L0 (by design) for live trading.** No module reaches L4 because none has been verified against production-like external data.

### Headline findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| F-A01 | **P0** (release) | API framework **Fastify 4.29.1 is end-of-life (30 June 2025)** and `npm audit --omit=dev` reports 2 HIGH advisories (body-validation bypass via tab in Content-Type, CVE-2026-25223, fixed only in 5.7.2; find-my-way HTTP/2 DDoS). Root CI does not run `npm audit` (frontend CI does). Mitigating: TWINS validates bodies with its own key allow-list, not Fastify schemas; HTTP/2 is not enabled. | CONFIRMED |
| F-S01 | **P1** | Password hashing uses scrypt **N = 2^15** (`packages/auth/src/password.ts`), below the OWASP Password Storage Cheat Sheet minimum of N = 2^17, r = 8, p = 1. Parameters are stored per hash and `needsRehash` already exists, so raising them is a one-line change with transparent re-hash on next login. | CONFIRMED |
| F-A02 | **P1** | **Two pipelines coexist with different tenancy models.** The legacy signal pipeline (`signals`, `risk_decisions`, `risk_approvals`, `paper_trades`, `paper_outcomes`, `telegram_messages`, `options_claims`, `claim_reviews`, `analyses`, `jobs`, `stop_loss_validations`, `signal_validations`, `decisions`) has no `user_id` and no RLS; the approval bot and the worker's legacy paths write to it. The master-build path (`user_decisions`, `paper_positions`, …) is owner-only. In a multi-user deployment legacy data is platform-global. Acknowledged as G-28; it is now the largest architectural debt. | CONFIRMED |
| F-Q01 | **P1** (product value) | Opportunity setups (breakout / reversal / momentum, ATR stops, 1/2/3 R targets) and the rank heuristic have **no backtest or out-of-sample evidence** (G-21). The historical package has leakage-safe evaluation tooling that could be reused. | CONFIRMED |
| F-X01 | **P1** (external) | **No real data anywhere in the decision path**: no live quotes (G-20), no instrument specs/fees loaded (G-23), no regime from real OHLC (G-16), no AI model call, no Telegram/Apify/FRED collection with credentials. Until an operator supplies these, every decision is WAIT/NOT_SIZED or fixture-labelled, which the system reports correctly. | CONFIRMED (blocker, not a defect) |
| F-D01 | P2 | 24 user-scoped tables have **no index led by `user_id`** although every RLS policy filters on it (for example `paper_fills`, `paper_position_events`, `integration_events`, `news_collection_items`, `marketplace_lifecycle_events`). Harmless at demo scale; a sequential-scan-per-request problem as they grow. | CONFIRMED (impact SUSPECTED at scale) |
| F-O01 | P2 | **No metrics or tracing.** Observability is structured logs, admin screens that read the database and BullMQ queues, and the alert relay. No `/metrics`, no OpenTelemetry, no SLOs. | CONFIRMED |
| F-M01 | P2 | **Maintainability**: 1,173 source lines longer than 300 characters (87 longer than 600); `apps/api/src/index.ts` is a 46 KB bootstrap; the generated implementation tracker still lists all 30 UI requirements as NOT_STARTED while 27 screens exist and pass 498 browser tests (documentation drift). | CONFIRMED |
| F-W01 | P2 | BullMQ workers run with default lock/stall settings (lockDuration 30 s, maxStalledCount 1) while the opportunity research cycle can run long; a job exceeding the lock is marked stalled and, after one repeat, failed. | SUSPECTED (not reproduced) |
| F-MP1 | P2 | Marketplace isolation is verified on Docker Desktop (not rootless); the runner supports `TWINS_MARKETPLACE_REQUIRE_ROOTLESS` but no rootless or gVisor (`runsc`) engine has been exercised. | CONFIRMED limitation |
| F-R01 | P3 (today) / P1 (before any live order) | SEBI's retail algorithmic-trading framework (circular of 4 Feb 2025, fully mandatory from 1 Apr 2026 per the Sept 2025 extension) governs API-based order placement by retail clients. TWINS is paper-only and places no orders, so it is not in scope today; any future live path must be designed against it (broker-registered algos, static IP, order tagging, kill switches). | ADVISORY |

### What should remain unchanged

* The deterministic, fail-closed design of stop-loss → sizing → portfolio → decision → approval → paper execution, including the rule that confidence and AI output can only make the engine more conservative.
* Database-enforced tenancy (forced RLS, `twins_bind_session` / `twins_bind_system_user`, NOLOGIN door roles) and the append-only, hash-chained audit trail.
* The provenance discipline (FIXTURE / LIVE / HISTORICAL / SIMULATED / UNAVAILABLE labels end to end; a quote without provenance is refused).
* The BFF relay model (strict zod schemas both ways, write allow-list, CSRF double submit, per-request CSP nonce, `__Host-` cookies).
* The marketplace architecture (runner is the only Docker holder; inspect-before-start policy; leases and reconciliation).
* The honest "NOT AVAILABLE" panels in the UI: they are preferable to inert buttons.

## 2. Discovery coverage (Phase A)

| Area | Inspected | Evidence |
|---|---|---|
| Applications | `apps/api` (34 route/service modules), `apps/web` (legacy loopback options viewer), `frontend/` (Next.js 15.5 BFF + 27 screens), `services/{worker,scheduler,approval-bot,telegram-capture}` | file inventory, entry points, compose commands |
| Packages | 32 workspaces; `packages/analytics` and `packages/market` are empty placeholders | `ls packages/*/src` |
| Database | 147 tables, 4 views, 121 functions (35 SECURITY DEFINER), 288 triggers (164 ENABLE ALWAYS), 57 policies, 46 forced-RLS tables, 199 FKs, 58 migrations (0000–0057) | live catalogue queries on a fresh database |
| API | 101 catalogue routes (72 PRIVATE, 21 ADMIN_ROLE, 3 SESSION, 2 PUBLIC, 1 SHARED) plus non-catalogue internal/intel routes; parity test binds catalogue to live route table | `packages/api-contracts/src/catalogue.ts`, `catalogueParity.test.ts` |
| Workers / queues | BullMQ `signal_queue`, `market_queue`, opportunity queue; node-cron scheduler (market bars, expiry, breakers, opportunity cycle) | `services/worker/src/index.ts`, `services/scheduler/src/index.ts` |
| Integrations | 9 hub adapters (kite, dhan, apify, newsFeed, telegramBot, fred, aiProviders×3, mock), legacy exporters (`packages/providers`, `packages/kite`) | `apps/api/src/integrations/adapters/` |
| AI | deterministic research agents (no LLM) in `packages/agents`; LLM only in Stage 10.6 router + 10.7 experts | source headers |
| Marketplace | catalogue, artifact verifier, Docker driver, runner, leases | `apps/api/src/marketplace/` |
| Frontend | 27 nav screens, 11 component areas, 9 UI primitives, 45 BFF files, 219-line token stylesheet | `frontend/src` |
| Tests | 288 unit files / 3,216 `it`, 117 integration files / 1,197 `it`, 51 frontend files / 389 `it`, 19 Playwright specs / 180 `test` (498 instantiated) | counts |
| CI / infra | 4 GitHub workflows; staging compose with 17 services; app-role / system-role / bot-role SQL; backup scripts and timers | `.github/workflows`, `infrastructure/staging` |
| Prior audits and decisions | `docs/twins/audit/*` (2026-10-24), `GAP_REGISTER.md`, `ARCHITECTURE_DECISIONS.md` (ADR-001…022), stage reports 10.4–10.11 | read, cross-checked against code |

## 3. Baseline (Phase B)

* Branch `feat/master-build`; HEAD `ef028ec` (migration 0049). Everything after it is uncommitted: 75 modified tracked files, 378 untracked files (453 entries; see `docs/twins/STAGE10_RC_INVENTORY.md`, generated earlier in Stage 10.11).
* Existing evidence (Stage 10.11, 2026-11-14, local only): Playwright 498/498 (stub backend, production build); integration 1,479 passed / 3 skipped on a brand-new 58-migration database with crash and backup suites enabled; root unit 4,465/4,465; frontend unit 447/447; real-stack walkthrough 52 steps; D-01…D-06 regression tests fail-without-fix verified.
* Not independently re-run in this audit (deliberately): the expensive suites above. Spot-checked in this audit: live catalogue queries, dependency versions, `npm audit`, long-line and placeholder counts.
* Known environment limits: `pg_dump` absent on the host (container mode used); Docker Desktop not rootless; no provider credentials; staging not inspected (prior deploys end at migration 0049, image `main-7913f3d7` era).

## 4. Stage-by-stage maturity (summary; detail in FEATURE_COMPLETENESS_MATRIX.md)

Levels: L0 absent · L1 designed/stub · L2 implemented + unit-tested · L3 integration-tested on real PostgreSQL/Docker · L4 verified on real external data in a production-like environment · L5 production-operated with monitoring history.

| Stage | Module | Level | Why not higher |
|---|---|---|---|
| 00–01 | Foundation, auth, safety core | L3 | staging state not re-verified since 0049 |
| 02 | DB ownership, RLS, F5 binding, backup | L3 | off-host restore drill not run from this tree |
| 03 | Telegram intake, classification, candidates | L3 (intake) / L2 (classifier) | classifier accuracy never measured on a labelled set (dataset lives outside repo) |
| 04 | Historical import, scorecards, patterns | L3 | real-archive validation protocol not executed |
| 05 | Research agents, synthesis, opportunity engine | L3 (agents) / L2 (opportunity) | setups unbacktested; no live OHLC |
| 06 | Risk, sizing, confidence | L3 | no specs/fees loaded; confidence uncalibrated by construction |
| 07 | Decisions, approval, paper execution, management | L3 | fixture prices only |
| 08 | Outcomes, learning, analytics | L3 | all outcomes FIXTURE-backed (NOT_VALIDATED) |
| 09 | Frontend | L3 | real-stack walk once; no production hosting |
| 10.0–10.2 | Control plane, credentials, provider status | L3 | no real credential ever stored outside tests |
| 10.3 | Kite / Dhan adapters | L2 | fake providers only |
| 10.4 | News / Apify | L2 | no feed or actor ever run |
| 10.5 | Telegram webhook / FRED | L2 | no bot or key |
| 10.6 | AI governance | L2 | no real model call |
| 10.7 | Experts | L2 | real-stack refusal path only |
| 10.8 | Marketplace | L3 | not rootless; first-party module only |
| 10.9 | Reliability / security closure | L3 | — |

## 5. Findings by priority

**P0** — F-A01 (Fastify EOL + HIGH advisories; add root `npm audit` to CI).

**P1** — F-S01 (scrypt cost), F-A02 (dual tenancy pipelines), F-Q01 (unbacktested setups), F-X01 (no real data; external blocker), SEC-02 (legacy approval-bot writes global `risk_approvals`), DB-02 (`account_portfolio_facts` carries `account_id` without RLS — suspected, verify ownership semantics).

**P2** — F-D01 (user_id indexes), F-O01 (metrics/tracing), F-M01 (maintainability and doc drift), F-W01 (BullMQ lock vs long jobs), F-MP1 (rootless/gVisor), S-02 (no process-independent API rate limiting; per-feature limiters are in-memory per process), UX-02 (no paging on positions/orders beyond 200 rows), CI-01 (root CI lacks dependency audit and does not run the opt-in crash/backup suites), T-02 (no load or soak tests).

**P3** — AI-01 (add a maintained prompt-injection corpus and canary tests to the router/expert path), UX-03 (consolidate the two admin-approval surfaces: Telegram bot cards vs web approvals), DOC-01 (regenerate tracker; retire or archive `apps/web`), F-R01 (SEBI framework design note for any future live path).

Confirmed versus suspected: every P0/P1 item above is CONFIRMED from source or catalogue; F-D01 impact, F-W01 and DB-02 are SUSPECTED pending a targeted test or data-volume measurement.

## 6. External verification blockers

1. Credentials: Kite (API key + daily token, paid Kite Connect), Dhan, Apify, Telegram bot, FRED key, one AI provider key with billing.
2. Owner authorisations: paid Apify actor runs; paid AI calls; loading the pinned runtime image on a Linux host; pulling any new image.
3. Infrastructure: staging compose/env lacks Stage 10 variables and a runner service (R-01); frontend hosting undecided (R-02).
4. Data: an approved historical Telegram archive for the leakage protocol; instrument specification and fee files; a real OHLC source for regime and scans.
5. Governance: regulatory/terms review (F-012 from the October audit) and independent security review F1 (F-007) remain open.

## 7. Proposed implementation sequence (for approval; nothing started)

1. **Security hygiene sprint (small, safe):** Fastify 5 migration + root `npm audit` in CI; scrypt N→2^17 with re-hash on login; API-wide rate limit at the reverse proxy or `@fastify/rate-limit` backed by Redis. (Tests: existing contract suites + 2 new unit tests.)
2. **Tenancy closure:** decide the fate of the legacy pipeline (retire, or scope it per user and bring its tables under RLS; move approval-bot approvals onto `user_decisions` doors). This is the one change that alters data shape and needs an ADR.
3. **Operability:** `user_id`-led indexes (one additive migration), BullMQ `lockDuration`/`maxStalledCount` tuned per queue with a stall test, `/metrics` (prom-client) for API, worker, runner.
4. **Real-data enablement (external):** load specs/fees; wire one real OHLC provider; run the Kite hub adapter with a token in staging; collect one RSS feed and one FRED series; one AI model approval and a priced run under budget.
5. **Quant validation:** backtest the setup detector with purged/embargoed CV and report deflated Sharpe; only then decide whether the rank points deserve calibration.
6. **Hardening the sandbox:** rootless Docker or `runsc` on the runner host; re-run the hostile suite there.
7. **Maintainability:** split `index.ts` bootstrap, reformat to the repository's Prettier config in a no-behaviour-change commit, regenerate the tracker.

Stop point: this audit makes no code change and requests explicit approval before any of the above begins.
