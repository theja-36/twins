# TWINS production readiness scorecard

*Method: weighted model from the programme brief. Each domain's completion percentage is evidence-based (verified operational capability, not code written). Weighted contribution = weight x completion. Sources: the seven read-only Phase B audits in `docs/twins/audit/` (2 Dec 2026), each with its gap table and evidence.*

## 1. Baseline (Phase B, 2 Dec 2026, repository at 9282a53; live :3180 at 3a7ebea)

| Domain | Weight | Completion | Contribution | Confidence | Main reasons (audit file) |
|---|---:|---:|---:|---|---|
| Trading and execution correctness | 15% | 52% | 7.80 | Medium | MARKET entry unbounded (TR-08 CRITICAL); exits can expire (TR-16); no real-data paper trade ever (AUDIT_TRADING_RISK) |
| Risk and capital protection | 15% | 45% | 6.75 | Medium | sizing at range midpoint (TR-09); kill switch does not hold LIMIT/MARKET entries (TR-13); 0 risk policies and 0 sizing terms live; regime null (AUDIT_TRADING_RISK) |
| Market data and instrument quality | 10% | 38% | 3.80 | Medium-High | no market data since 19 Nov; no second-provider ingestion; no holiday list; 0 sizing terms (AUDIT_MARKET_DATA) |
| Backend and database reliability | 10% | 60% | 6.00 | Medium | strong RLS/tenancy/audit-chain tests; no supervision, manual same-disk backups, synthetic future journal timestamps (AUDIT_BACKEND_DATABASE) |
| Security and access control | 12% | 66% | 7.92 | Medium | no CRITICAL/HIGH code vulnerability; step-45 per-admin fixes not deployed; SE-13 bot door weakens F5; platform tables without DB guards (AUDIT_SECURITY) |
| AI, research and learning reliability | 8% | 42% | 3.36 | Medium | all 15 model routes off; 206/273 live agent runs UNAVAILABLE; 0 outcomes; parser accuracy never measured (AUDIT_INTELLIGENCE_AI) |
| Frontend and user workflows | 7% | 72% | 5.04 | Medium | all 47 routes real; no error boundary; money-path journey never run on the real backend (AUDIT_FRONTEND) |
| Infrastructure and availability | 10% | 20% | 2.00 | High | shared laptop; ~81% uptime last week; two disk-full outages; no supervision; no external alerting (AUDIT_INFRA_RECOVERY_CI) |
| Backup, recovery and disaster readiness | 8% | 30% | 2.40 | High | manual same-disk backups; vault keys single copy; no off-host copy of live data; no full restore rehearsal (AUDIT_INFRA_RECOVERY_CI) |
| Testing, CI/CD and operations | 5% | 55% | 2.75 | Medium | strong local suites; hosted CI not run on the last 62 commits; e2e only against a stub (AUDIT_INFRA_RECOVERY_CI) |
| **Total** | **100%** | | **47.8** | **Medium** | |

**Classification: Advanced development (40-59).**

## 2. Hard production gates (baseline)

| Gate | Status | Evidence |
|---|---|---|
| Critical security vulnerabilities | PASS (none found) | AUDIT_SECURITY: 0 CRITICAL/HIGH; npm audit 0 high/critical |
| Broken authentication or authorization | FAIL on live | per-admin scoping and platform-owner policy writes fixed in repo (step 45), not deployed; SE-13 must be fixed first |
| Broken RLS / cross-user leakage | FAIL on live (admin-to-admin) | any admin reads all traders' notifications and audit trail on 3a7ebea |
| Unverified trading risk controls | FAIL | TR-08, TR-09, TR-13 open; 0 risk policies |
| Unsafe order execution | FAIL | TR-08 (unbounded MARKET fill), TR-16 (lost exits), TR-17 |
| Uncontrolled live-trading access | PASS | four independent locks; live engine has no caller (TR-32) |
| Missing or untested recovery for critical data | FAIL | same-disk manual backups; vault keys single copy |
| Unreliable order/position reconciliation | NOT PROVEN | no live order ever; reconciliation tested on fixtures only |
| No reliable production deployment and monitoring | FAIL | laptop host, no supervision, no external alert destination |
| Unresolved critical data integrity issues | PASS (none found) | audit chain 256 tests; append-only guards |


## 3. After Phase C and D (2 Dec 2026)

Two scores, because nothing from step 45 or Phase C is deployed:
- **Repository score**: capability verified by tests on a real stack (PostgreSQL 16, Redis 7, real processes) in the repository.
- **Live score**: what :3180 (3a7ebea) actually does today. It is unchanged from the baseline (about 48) until the owner approves the deploy.

Neither score credits anything that has never run with real market data (no paper trade has ever happened on real data).

| Domain | Weight | Baseline | Repository now | Contribution | Confidence | What moved it / what still holds it down |
|---|---:|---:|---:|---:|---|---|
| Trading and execution | 15% | 52% | 66% | 9.90 | Medium | TR-08, TR-16, TR-17, TR-11, TR-27, TR-34 fixed and PG-tested. Still: never run on real data; STOP gap ceiling (R2); TR-23, TR-26, TR-28 |
| Risk and capital | 15% | 45% | 55% | 8.25 | Medium | TR-09 worst-entry sizing, TR-13 kill switch holds all entries, RK-14 ceilings at evaluation. Still: 0 risk policies and sizing terms live; regime null (RK-12); realised-only daily loss (RK-06); weekly limit and breakers legacy-only (RK-07); correlation unused (RK-10) |
| Market data and instruments | 10% | 38% | 44% | 4.40 | Medium-High | second-provider ingestion path, ticker wiring, source preference, special sessions (all OFF). Still: no market data since 19 Nov; no holiday list; no licensed history |
| Backend and database | 10% | 60% | 70% | 7.00 | Medium | outage survival proven (Redis and PG stopped under the real API and worker), migration guard, readiness, queue hygiene, crash suite 20/20. Still: backups and supervision not installed |
| Security and access control | 12% | 66% | 76% | 9.12 | Medium | SE-13 bot role, SE-08 / SE-29 guards, APP_ENV, BFF body bound, AI gateway fence. Still: live admin-to-admin leak until deploy; repository PUBLIC; SE-16; no third-party review |
| AI, research and learning | 8% | 42% | 46% | 3.68 | Medium | gateway fence, reparse report, RSS scheduler (OFF), India event keywords. Still: 0 outcomes, parser accuracy unmeasured (TG-10), research UNAVAILABLE without data |
| Frontend and user workflows | 7% | 72% | 78% | 5.46 | Medium | error boundaries, BFF body bound, stub-schema fidelity test, a11y sweep of all screens, step-45 e2e. Full Playwright 1334 passed + 37 fixed (see 4). Still: money-path never on the real backend |
| Infrastructure and availability | 10% | 20% | 28% | 2.80 | High | disk guard, outage guard, launchd templates, production compose (TLS, secrets, health). Still: laptop host; nothing installed; no external alerting |
| Backup and recovery | 8% | 30% | 38% | 3.04 | High | scheduled backup with status, prune policy, restore rehearsal command, audit-verify. Still: never executed; no off-host copy; vault keys single copy |
| Testing, CI/CD and operations | 5% | 55% | 68% | 3.40 | Medium | all local suites green (see 4); runbook. Still: hosted CI not run on the last 60+ commits; no image scan |
| **Total** | **100%** | **47.8** | | **57.1** | **Medium** | |

**Repository: 57 / 100, Advanced development (40-59).** **Live: about 48 / 100.**

### Hard gates after Phase C/D

| Gate | Repository | Live |
|---|---|---|
| Critical security vulnerabilities | PASS | PASS |
| Authentication / authorization | PASS | **FAIL** (admin isolation fix not deployed) |
| RLS / cross-user leakage | PASS | **FAIL** (admin-to-admin) |
| Unverified trading risk controls | PASS for the fixed defects; **FAIL** overall: no risk policy, sizing terms or regime input exist, and the controls have never run with real data | FAIL |
| Unsafe order execution | PASS | **FAIL** (TR-08, TR-16 live) |
| Uncontrolled live trading | PASS | PASS |
| Recovery of critical data | **FAIL** (no off-host copy; rehearsal never run; single key copy) | FAIL |
| Order / position reconciliation | PASS in tests (crash recovery); never exercised live | not exercised |
| Production deployment and monitoring | **FAIL** (no host, nothing supervised, no external alerts) | FAIL |
| Critical data integrity | PASS | PASS |

**Classification: Advanced development. Not production-ready**: 3 gates fail in the repository and 6 on live.

## 4. Test evidence (coordinator runs, 2 Dec 2026, Phase C tree)

| Suite | Passed | Failed | Skipped | Note |
|---|---:|---:|---:|---|
| Typecheck (root `tsc -b`, frontend `tsc --noEmit`) | clean | 0 | - | |
| Lint (root, frontend) | 0 errors | 0 | - | |
| Unit (root vitest) | 5945 | 0 | 0 | 3 Telegram-capture test pins and 1 safety pin updated for intended changes |
| Frontend unit | 939 | 0 | 0 | |
| Python capture | 135 | 0 | 0 | |
| Integration (fresh PostgreSQL 16 + Redis 7, 107 migrations) | 2113 | 0 | 58 | skipped: 34 Docker module-runner (image absent, I8), 12 crash-gated (run below), 8 BullMQ-lock (run below), 3 rehearsal-only, 1 other |
| Crash recovery (SIGKILL, real processes) | 20 | 0 | 1 | first run 3 failed: the test child had no safety state, so the new fail-closed hold held its order; child fixed |
| Outage survival (Redis, then PostgreSQL stopped under the real API and worker) | 1 | 0 | 0 | |
| Playwright e2e (stub backend, Chrome, 1371 tests) | 1334 + 37 on re-run | 0 after fixes | 0 | the 37 first-run failures were the approval tick-boxes at 16 px (WCAG 2.2 target-size, 4 screens, found by the new axe sweeps) and 1 test reading folded text; fixed, and the affected specs re-run green (943 + 29 passed) |
| Not run | | | | hosted CI; real-backend browser journey; restore rehearsal; launcher end to end; production compose build; 34 module-runner tests |
