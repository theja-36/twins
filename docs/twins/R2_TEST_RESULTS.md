# R2 test results

All runs are local and on 2026-11-14. Nothing touched staging or production, and no paid or live provider was called.

**Categories:**
- **UNIT**: no database.
- **REAL PG**: real PostgreSQL 16 in Docker.
- **REAL ROLE**: under the API or system role created by the real role scripts (NOBYPASSRLS).
- **STUB**: Playwright against the production frontend build and the stub backend.
- **REAL STACK**: the real API as the least-privilege runtime role, plus the real frontend/BFF, on a disposable demo database with synthetic data.

## 1. Consolidated suites (final code, after migrations 0058 and 0059)

| Suite | Category | Result |
|---|---|---|
| Root unit (`npx vitest run tests/unit`) | UNIT | **4,540 / 4,540** passed (R1 ended at 4,530; +5 keyset, +5 legacy boundary) |
| Typecheck (`tsc -b`) | — | clean |
| `npm audit --omit=dev --audit-level=high` | — | 0 vulnerabilities |
| Frontend unit (`frontend`: `npx vitest run`) | UNIT | **458 / 458** (R1: 449; +6 relay pagination, +3 Paper Trading paging) |
| Frontend lint and typecheck | — | clean |
| Integration, brand-new database (all 60 migrations by the real migrator), `TWINS_CRASH_TEST=1`, `TWINS_BACKUP_TEST_PG_CONTAINER` | REAL PG / REAL ROLE | **1,546 passed, 0 failed, 3 skipped**: the existing rehearsal guard, the same 3 as in R1 (R1 ended at 1,496 passed) |
| Playwright, full suite | STUB | **498 / 498** (11.0 min) |

## 2. R2 suites, by area

| File | Category | Tests | Result |
|---|---|---|---|
| `tests/integration/database/r2TenancySweep.test.ts` | REAL ROLE | 25 | pass |
| `tests/integration/database/r2Pagination.test.ts` | REAL ROLE (session-token binding) | 15 | pass |
| `tests/integration/trading/r2MonitorPaging.test.ts` | REAL PG (scratch database) | 3 | pass. **2 failed before the fix** (200 ≠ 201; `null` for the 600th position) |
| `tests/integration/database/migrationUpgrade0058.test.ts` | REAL PG (scratch databases) | 4 | pass |
| `tests/integration/database/migrationUpgrade0059.test.ts` | REAL PG (scratch databases) | 3 | pass |
| `tests/unit/database/keysetCursor.test.ts` | UNIT | 5 | pass |
| `tests/unit/security/legacyBoundary.test.ts` | UNIT | 5 | pass |
| `frontend/src/bff/pagination.relay.test.ts` | UNIT (real BFF handlers) | 6 | pass |
| `frontend/src/components/control/paperPaging.test.tsx` | UNIT (jsdom, strict relay schemas) | 3 | pass |

### Sweep, insert-claiming-B: per-table refusal codes (scenario 5)

The method is described in `R2_RLS_AND_PRIVILEGE_VERIFICATION.md` §2.

| Codes (control clone / attack clone) | Tables |
|---|---|
| control **ok** / attack **42501** (16) | accounts, ai_task_runs, ai_usage_records, decision_watches, expert_diagnoses, integration_events, integration_test_runs, marketplace_jobs, marketplace_lifecycle_events, news_collection_runs, news_ingest_errors, paper_position_events, performance_snapshots, risk_assessments, simulations, trade_monitoring_events |
| control 23505 (unique key) / attack **42501** (10) | decision_approvals, integration_credentials, integration_instances, marketplace_installations, news_source_approvals, telegram_connections, trade_outcomes, user_capital_profiles, user_execution_permissions, user_risk_policies |
| both 42501: no INSERT privilege, door-only (2) | user_decisions, user_decision_events |
| both 23514: BEFORE-ROW integrity trigger, which fires before WITH CHECK (4) | execution_requests, paper_fills, paper_orders, paper_positions |

The 2 no-privilege budget ledgers (`ai_budget_reservations`, `news_budget_reservations`) refuse every direct access with 42501 (sweep test 0).

## 3. Performance (disposable `twins_perf`, runtime role, RLS in force)

Full tables are in `R2_DATABASE_PERFORMANCE.md` §2; raw JSON is in the scratchpad. The headline figures:

| Query | Before | After |
|---|---|---|
| Positions list, heavy trader | 16.22 ms | 0.13 ms |
| Orders list, heavy | 7.08 ms | 0.10 ms |
| Decisions list, heavy | 6.23 ms | 0.10 ms |
| Usage aggregate, light / heavy | 14.77 / 22.35 ms | 0.12 / 1.77 ms |
| Accounts at 102k | 3.58 ms | 0.04 ms |
| Test runs at 200k | 5.2–8.2 ms | 0.06–0.10 ms |
| Deep page (row 15,000) | 13.07 ms by OFFSET | 0.11 ms by keyset |

Migration time at volume: 0058 in 1.7 s (about 1 M rows), 0059 in 1.2 s. The runtime grants' md5 was identical before and after each.

## 4. Real stack (disposable demo, `TWINS_DEMO_CLOCK=2026-11-16T05:30:00Z`)

### R2 check (`scratchpad/walk/r2walk.mjs`): 8 of 9

| Check | Result |
|---|---|
| A's positions (3) and orders (6), walked at `limit=1` | Newest first; every row exactly once; identical to the single 200-row page |
| A's decisions, walked at `limit=2` | Complete and disjoint (3 rows, 2 pages) |
| Tampered, foreign-list or malformed cursors | Refused by the BFF (4xx) for both lists |
| B using A's cursor | Receives only B's rows (1 row in each list, none of A's) |
| Admin | 404 on the three private lists, with or without a cursor |
| `/paper` scope text | Shows "Showing the latest … first, up to 200 at a time; there is no total" and a completeness statement. The old "not reachable" wording is gone. |
| **Not passed: the console-error assertion on `/paper`** | 17 console errors (CSP inline-style messages and one hydration-attribute notice). They are **identical on `/portfolio`, `/decisions`, `/integrations` and `/capital-risk`**, which R2 did not change, so they are a pre-existing condition of the demo's `next dev` server, **not an R2 regression**. The production build (Playwright) is unaffected. |

### Existing walkthrough (`walk.mjs`): 49 of 52, 0 server errors

1. **Manage the open position: timed out inside the walk.** The same flow passed when run alone (`manage.mjs` against the same stack): stop tightened 98 → 99.75; a looser stop refused with 422 (expected); exit filled; the position closed.
2. **Marketplace install … uninstall:** needs the real isolated runner process, which the demo script does not start. R2 changed no marketplace code.
3. **B is blocked by the operator restriction:** depends on the admin restriction set earlier in the walk. R2 changed no control or restriction code.

R1's run of the same walkthrough was 51 of 52. The difference is the walkthrough environment (runner, ordering of admin steps), not the R2 changes. **This is recorded rather than claimed as a clean walk.** The first attempt without the demo clock (47 of 52) failed the session-bound approval steps, as expected outside the NSE session.

## 5. Environment notes

- The first consolidated integration attempt failed 5 tests:
  - 4 were contract assertions pinning the pre-R2 envelope. They were updated to the exact new envelope, with stronger cursor checks.
  - 1 was the crash suite. The run script inherited `REDIS_URL` on port 56459, and the crash children accept only the dedicated test Redis on 16379. This was an environment error; it was corrected and the full run repeated.
- After the demo walk, the frontend standalone build was rebuilt, because `next dev` overwrites `.next`.
