# R4 test results

All runs are local and against disposable infrastructure:
- PostgreSQL 16: the `twins-pg-fresh` container, database `twins_ci`, rebuilt from zero for the full run;
- Redis 7: `twins-redis-int3`, plus `twins-redis-crash` for crash tests;
- the production frontend build: Next standalone, with the stub backend.

**No real provider was contacted** (CREDENTIAL_BLOCKED for every provider), so no test here is REAL PROVIDER VERIFIED.

## 1. Baseline recorded before any change

| Item | Value |
|---|---|
| Branch / HEAD | `feat/master-build` / `ef028ec` |
| Working tree | 598 status entries (`git status --porcelain -uall`); tracked patch + untracked archive saved in the scratchpad `r4/` |
| Migrations | 64 (0000–0063) |
| Database roles | Runtime login roles from the role scripts: `twins_app` (API runtime), `twins_auth`, `twins_platform`, `twins_system` (worker, scheduler, runner). NOLOGIN doors from migrations: `twins_auth_door`, `twins_budget_door`, `twins_control_writer`, `twins_marketplace_door`, `twins_ops_door`, `twins_telegram_door`, `twins_usage_reader` |
| Connection pools | API: three (runtime, auth, platform), each instrumented (R3). Worker, scheduler and marketplace runner: the system role |
| Containers | `twins-redis-crash`, `twins-pg-fresh`, `twins-redis-int3`, `twins-pg-int3`, `twins-redis-int`, `twins-pg-int` (TWINS, disposable); three `github-mcp-server` containers (not TWINS, untouched) |
| Leftover process | one orphaned mock API from an earlier stage of this session (scratchpad script deleted, 127.0.0.1:4999, unused): stopped |
| R3 deployment requirements | read: apply 0063, re-run role scripts, export status files, mount the status directory, configure an alert destination. Nothing applied |
| Provider credentials on this machine | none (checked by variable name only) |

## 2. Results

| Suite | Result | Kind |
|---|---|---|
| Typecheck (`tsc -b`) | clean | — |
| Lint, root | 0 errors (1 300 pre-existing warnings; one pre-existing unused-parameter error in `tests/support/contractHarness.ts` fixed) | — |
| Lint + typecheck, frontend | clean | — |
| Root unit (vitest) | **4 625 / 4 625** (R3: 4 578; +47 R4) | offline fakes |
| Frontend unit | **477 / 477** (R3: 471; +6 R4) | jsdom, fetch doubles |
| Integration (brand-new database, all 65 migrations, crash and Docker suites) | **1 657 passed, 0 failed, 3 skipped** (`envGuard.test.ts`, as in R3), 136 files, 411 s (R3: 1 646; +11 R4) | **real PostgreSQL, real Redis, real Docker** |
| Playwright (production build) | **533 / 533** (R3: 517; +16 R4), 12.0 min | real browser, stub backend over real-output fixtures |

### New R4 tests

| File | Tests | What it proves | Kind |
|---|---|---|---|
| `tests/unit/marketdata/r4CanonicalContract.test.ts` | 18 | Exact decimals; every validation case in the brief; candle series (duplicates, conflicts, order, gaps with and without a configured calendar, grid); reconciliation (AGREE, CONFLICT without a winner, every NOT_COMPARABLE reason); option identity and Greeks labelling | offline |
| `tests/unit/integrations/r4Adapters.test.ts` | 18 | Bounded reading (declared and streaming); Upstox contract (times, identity, inactive and expired accounts, unknown keys, personal fields never returned, candles, instrument master); Dhan IST validity and data plan; Kite `observe`; the OpenRouter `/key` fix; evidence cleaning | offline fake providers |
| `tests/unit/integrations/r4ReadinessAndVerify.test.ts` | 11 | The readiness registry covers 11 providers and every connectable one, claims no real verification and keeps paid operations DISABLED. The runner makes no request in `plan`; it refuses without the exact authorisation, refuses paid operations, reports CREDENTIAL_BLOCKED; writes 0600 evidence without the credential and never overwrites; labels a network failure NO_PROVIDER_RESPONSE | offline |
| `tests/integration/integrations/r4MarketDataChecks.test.ts` | 9 | 0064 grants and RLS for the real roles. Through the service as a REAL runtime role (from `app-role.sql`) bound by real session tokens: enum evidence persisted; AGREE; CONFLICT (102.6071 bps) with both observations; VALID; STALE; NOT_COMPARABLE on a provider error; refusals before any external call; owner isolation; no credential in any row, event or audit; append-only for the owner role too; readiness facts | **real PostgreSQL**; providers offline fakes |
| `tests/integration/database/migrationUpgrade0064.test.ts` | 2 | 0063 → 0064 on a populated database: integration rows byte-identical; new table empty with FORCE RLS and its trigger; **24–46 ms**; role scripts re-run, runtime SELECT, INSERT only | **real PostgreSQL**, real migrator |
| `frontend/src/components/integrations/ProviderReadiness.test.tsx` | 6 | Past evidence labelled as past; "never proven"; capability reasons; credential names only; verification flow, same-provider refusal, server refusal text, history | jsdom |
| `frontend/e2e/r4IntegrationHub.spec.ts` | 16 | Readiness and verification through the real BFF (strict schemas, CSRF write) over the captured real-service fixture; no credential value in any hub response; 6 widths × 2 themes with no page overflow and no axe violations | **real browser** |

**First full integration run: 3 failures, fixed.**
- `aiGovernance.test.ts` (the suite failed in `beforeAll`) and `integrationExperts.test.ts` (3 tests) failed.
- Their fake OpenRouter answered every GET with the model list, imitating the defective connection test that R4 fixed. The fakes now answer the documented `/api/v1/key` too; no assertion changed.
- Both suites then passed (20/20), and the clean full run above followed.

## 3. Measurements

| What | Result |
|---|---|
| Build and validate one canonical quote | 1.46 µs |
| Reconcile two observations | 0.68 µs |
| Validate a 375-candle session (gaps, grid) | 0.53 ms |
| Read a 1 MB body: `res.text()` / `readBoundedText` | 0.65 ms / 0.26 ms (the bounded reader is not slower) |
| Endless body with an 8 MB cap | refused after 123 chunks in 0.59 ms (`res.text()` never returns) |
| Migration 0063 → 0064, populated scratch database | 24–46 ms over three runs |

## 4. Final acceptance (provider by provider)

Legend:
- IMPLEMENTED: offline contract tests pass.
- CREDENTIAL_BLOCKED: no credential on this machine.
- PAID_CALL_BLOCKED: the operation costs money and needs separate approval.
- NOT VERIFIED: an external action was not authorised, or no destination exists.

"Consumed by TWINS" means the existing engine path that would consume the provider's data.

| Provider | Adapter | Auth | Connection | Real data | Persisted | Consumed by TWINS | Status |
|---|---|---|---|---|---|---|---|
| Kite | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | NOT VERIFIED (past evidence 2026-10-31 only, stale, not current) | NOT VERIFIED | IMPLEMENTED (snapshot path to the agents; the feed process is OFF) | **CREDENTIAL_BLOCKED** |
| Dhan | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | NOT VERIFIED (freshness unmeasurable by design) | NOT VERIFIED | IMPLEMENTED (option-chain file import) | **CREDENTIAL_BLOCKED** |
| Upstox | IMPLEMENTED (R4) | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | NOT VERIFIED | NOT VERIFIED | NOT CONSUMED (verification only, deliberately) | **CREDENTIAL_BLOCKED** |
| Apify | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | PAID_CALL_BLOCKED | NOT VERIFIED | IMPLEMENTED (news pipeline) | **CREDENTIAL_BLOCKED · PAID_CALL_BLOCKED** |
| News/RSS | IMPLEMENTED | n/a (no authentication) | NOT VERIFIED | NOT VERIFIED | NOT VERIFIED | IMPLEMENTED (news pipeline) | **NOT VERIFIED** |
| Telegram | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | NOT VERIFIED (needs an approved test chat and an HTTPS webhook) | NOT VERIFIED | IMPLEMENTED (intake outbox → evidence) | **CREDENTIAL_BLOCKED** |
| FRED | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | NOT VERIFIED | NOT VERIFIED | IMPLEMENTED (macro evidence) | **CREDENTIAL_BLOCKED** |
| OpenAI | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | PAID_CALL_BLOCKED | NOT VERIFIED | IMPLEMENTED (AI governance, AI-DERIVED) | **CREDENTIAL_BLOCKED · PAID_CALL_BLOCKED** |
| Anthropic | IMPLEMENTED | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | PAID_CALL_BLOCKED | NOT VERIFIED | IMPLEMENTED | **CREDENTIAL_BLOCKED · PAID_CALL_BLOCKED** |
| OpenRouter | IMPLEMENTED (test fixed) | CREDENTIAL_BLOCKED | CREDENTIAL_BLOCKED | PAID_CALL_BLOCKED | NOT VERIFIED | IMPLEMENTED | **CREDENTIAL_BLOCKED · PAID_CALL_BLOCKED** |
| Notifications | IMPLEMENTED | NOT VERIFIED (no destination configured) | NOT VERIFIED | n/a | in-app alerts persisted (R3) | IMPLEMENTED (Operations Centre) | **NOT VERIFIED** |

**What the R4 tests DO establish, by kind:**

| Kind | Established |
|---|---|
| Offline fake | Every adapter contract above, the canonical contract, reconciliation, the runner's refusals |
| Real infrastructure | Migration 0064 (fresh and upgrade), RLS and grants under real roles, the verification service end to end with real encryption, persistence, events and audit |
| Real authentication | none |
| Real data received | none |
| Real data persisted | none (the check rows persisted in tests hold synthetic values from offline fakes, labelled so) |
| Real data consumed by TWINS | none |
