# Advanced upgrade roadmap (proposed; nothing started)

Each item states: what exists, the verified weakness or missing function, the research basis, the change, its verification and its dependencies. Items are ordered by safety first, then value. "External" marks work that cannot start without credentials, data or owner decisions.

## Phase R1 — Security hygiene (small, low-risk, before staging release)

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R1.1 | Migrate API to Fastify 5; add root `npm audit --omit=dev --audit-level=high` to CI | Fastify v4 EOL 30 Jun 2025; CVE-2026-25223/25224; migration guide | parity, request-rule and integration suites; audit clean | none |
| R1.2 | scrypt default N=2^17 (r=8, p=1) with rehash-on-login | OWASP Password Storage Cheat Sheet | unit + login rehash test | none |
| R1.3 | Redis-backed rate limit for API session/public routes (`@fastify/rate-limit`) and proxy-level per-IP limit | NIST SP 800-63B §3.2.2 (verifier throttling); defence in depth | two-process integration test → 429 | R1.1 |
| R1.4 | Prompt-injection regression corpus and canary test for router + experts | OWASP LLM Top 10 2025, LLM01 | corpus test, zero leaks | none |

## Phase R2 — Tenancy and data-model closure

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R2.1 | ADR: retire or tenant-scope the legacy pipeline (13 tables without owner/RLS); route bot approvals through `user_decisions` doors | ARCH-01 / SEC-03 | `stage02` invariant extended; two-user browser test; bot privilege report | owner decision |
| R2.2 | `(user_id, created_at desc)` indexes where owner-list queries scan (one additive migration) | ARCH-10; PostgreSQL RLS performance guidance (index policy columns; initplan form already used) | `EXPLAIN` before/after on a populated DB | none |
| R2.3 | `account_portfolio_facts` ownership check and, if needed, RLS through account | SEC-09 | catalogue query + test | none |

## Phase R3 — Operability

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R3.1 | `/metrics` (prom-client) for API, worker, scheduler, runner: route latency by catalogue id, queue depth/stalls, cycle durations, provider error classes, budget states, runner heartbeat age | ARCH-07 | scrape test; dashboards on the host | owner's metrics stack |
| R3.2 | BullMQ per-queue `lockDuration` / `stalledInterval` / `maxStalledCount` sized to the opportunity cycle; stall test | BullMQ worker options (defaults 30 s / 30 s / 1) | integration: a slow job completes once | none |
| R3.3 | Generated configuration reference and effective-config start-up log (values redacted) | ARCH-05 | unit over the registry | none |
| R3.4 | Collection scheduler for news/FRED using existing idempotent run keys | INT-06 | integration | R3.1 for visibility |
| R3.5 | Uncertain-spend reconciliation screen (AI, Apify) | INT-03 | integration + browser | none |

## Phase R4 — Real-data enablement (external)

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R4.1 | Staging compose/env with Stage 10 variables; key ring generated on host | R-01 | smoke tests in the deployment plan | authorisation |
| R4.2 | Load versioned instrument specs and fee schedules | G-23 | sizing produces SIZED on a real candidate | operator files |
| R4.3 | One real OHLC provider (Kite hub adapter with daily token) feeding regime and scans; EVALUATION_ONLY month | G-16/G-20 | provider matrix rows turn to "real evidence" | credentials |
| R4.4 | One RSS feed, FRED key, one AI model approved and priced under budget | INT-02…05 | real-stack collection runs | credentials, paid-call authorisation |
| R4.5 | Frontend hosting decision and deployment | R-02 | HTTPS, `__Host-` cookies, CSP in production | owner decision |

## Phase R5 — Quantitative validation

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R5.1 | Labelled Telegram corpus (outside repo) and accuracy floor in CI | TE-01 | `classifierEval` report | annotation effort |
| R5.2 | Backtest the setup detector with purged, embargoed CV; report deflated Sharpe / PBO; keep/drop per setup class | López de Prado 2018 ch. 7, 12; Bailey & López de Prado 2014 | reproducible notebook/script in `packages/historical` | R4.3 history |
| R5.3 | Real-archive leakage protocol (Properties A–E) | HISTORICAL_LEAKAGE_VALIDATION_REPORT | identical run keys across as-of rebuilds | approved archive |
| R5.4 | Calibration embargo between fit and holdout; MAE/MFE and reference price in attribution | TE-15/16 | integrity tests | real outcomes |

## Phase R6 — Sandbox and platform hardening

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R6.1 | Rootless Docker (and evaluate gVisor `runsc`) on the runner host; `TWINS_MARKETPLACE_REQUIRE_ROOTLESS=1` | Docker rootless docs; gVisor docs | hostile suite on that engine | Linux host |
| R6.2 | Second runtime image (pinned Python) only after a native-build policy exists | INT-09 | catalogue validation + hostile suite | authorisation |
| R6.3 | Key re-wrap tool for secret-ring rotation | INT-02 | integration | none |

## Phase R7 — Maintainability and documentation

| # | Change | Basis | Verification | Depends on |
|---|---|---|---|---|
| R7.1 | Split `apps/api/src/index.ts` and worker bootstrap into per-stage composition modules | ARCH-02 | route parity test | after RC merge |
| R7.2 | Formatting-only commit with the existing Prettier config; CI format check | ARCH-03 | no behaviour change (tests green) | after RC merge |
| R7.3 | Regenerate the implementation tracker; archive `apps/web`; drop empty workspaces | UX-05, ARCH-04 | tracker test | none |

## Explicitly not recommended now

* Any live or assisted-live order path. Besides product readiness, SEBI's retail algo framework (fully mandatory from 1 April 2026) requires broker-side registration, static IPs, order tagging and controls that TWINS has not designed; a separate ADR and legal review come first.
* Replacing deterministic agents with LLM reasoning in the decision path. The current separation (LLM advisory only, outside risk/decision/execution) is the platform's strongest safety property.
* A UI redesign. The screens are consistent, accessible and honest; effort belongs in data enablement.

## Suggested sequence and gating

R1 → (release candidate merge, staging per the deployment plan) → R2.2/R2.3 and R3 in parallel → R2.1 after the ADR → R4 as credentials arrive → R5 after a month of real data → R6/R7 opportunistically. Each phase ends with the relevant suites green and a one-page evidence note added to `docs/audit-2026-11/AUDIT_EVIDENCE_REGISTER.md`.
