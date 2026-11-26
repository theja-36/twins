# R2 tenancy audit: architecture, database ownership and performance

**Scope (R2-A … R2-G):**
- the ownership of every table;
- the legacy single-tenant pipeline;
- RLS and privileges under real non-bypass roles;
- the audit's 24 index candidates;
- query, connection and pagination behaviour;
- concurrency and integrity;
- frontend/API tenancy consistency.

**Limits:**
- PAPER mode only; `liveTradingEnabled = false`.
- No change to risk calculations, sizing, capital allocation or approval semantics.
- No staging or production contact, no paid calls, no commit.

**Companion documents (all in `docs/twins/`):**
- `R2_TABLE_OWNERSHIP_MATRIX.md` — all 147 tables;
- `R2_LEGACY_PIPELINE_REMEDIATION.md`;
- `R2_RLS_AND_PRIVILEGE_VERIFICATION.md`;
- `R2_DATABASE_PERFORMANCE.md`;
- `R2_MIGRATION_AND_COMPATIBILITY.md`;
- `R2_TEST_RESULTS.md`;
- `R2_IMPLEMENTATION_CHANGELOG.md`.

## 1. Summary

| Area | Outcome |
|---|---|
| Table ownership | All **147** tables classified with evidence: 47 USER_OWNED, 8 SYSTEM_ONLY, 13 ADMIN_ONLY, 43 PLATFORM_SHARED, 7 PUBLIC_REFERENCE_DATA, 26 LEGACY_SINGLE_TENANT, **3 UNRESOLVED_OWNERSHIP** (dormant; decisions recorded) |
| Legacy pipeline | The 13 tables plus 13 around them: **class A** (platform-global) or **class B** (the single operator's book). None is a TWINS user's (C), and none of the 13 is unresolved (D). The boundary is now enforced by tests. `account_portfolio_facts` is a `security_invoker` view, proven isolated (SEC-09 closed). |
| RLS / privileges | 41 forced owner tables swept under the **real** API role (token-bound) and system role. All 12 scenarios pass. Every non-canonical policy (9) and every non-bound definer door (17) is reviewed. 50 of 52 owner-to-owner FKs pin the owner; the remaining two are covered. |
| Defects found and fixed | **R2-D01, R2-D02** (background monitor blind to positions beyond the oldest 200 / 500, P1). **R2-D03** (API lists returned the oldest rows while every consumer said "latest", P2). |
| Indexes | **6 added** (0058: 4, 0059: 2), each measured. 20 of the 24 candidates need none (reasons per table). 2 of the 6 are on tables outside the list. |
| Performance | Hot trader lists 6–16 ms → 0.10–0.22 ms for a heavy trader. The per-user usage aggregate no longer scans other tenants' rows (14.8 → 0.12 ms light, 22.4 → 1.8 ms heavy). A deep page costs the same as page 1 (0.11 ms against 13 ms by offset). |
| Pagination | Keyset cursors on decisions, orders and positions: API, contract, BFF and Paper Trading screen. Backward compatible both ways. |

## 2. Findings

Severity: P1 can mislead a trader or leave a safety function incomplete; P2 is a product or contract defect; P3 is hygiene or latent.

### R2-D01 — the background monitor processed only the oldest 200 OPEN positions per user (P1, FIXED)

- **Evidence:** `packages/execution/src/monitor.ts:21`, `for (const pos of await listPaperPositions(db, userId, { status: "OPEN", limit: 200 }))`, over an oldest-first list. The working-orders loop (`:86`) did the same. `max_concurrent_positions` has no upper bound and applies per account.
- **Reproduction before the fix:** `tests/integration/trading/r2MonitorPaging.test.ts` loads 201 OPEN positions in a scratch database; the monitor examined **200**.
- **Root cause:** a display-sized list function reused as a complete iteration.
- **Impact:** stops, targets and exits of the newest positions were not managed once a trader held more than 200 open positions. PAPER only, but a safety function.
- **Fix:** `eachPaperPosition` and `eachPaperOrder` iterate every row in bounded keyset pages (200). The per-position logic is unchanged: no risk, sizing or exit rule was touched.
- **Migration impact:** none (0058 serves the pages).
- **Tests:** `r2MonitorPaging` 3/3 after the fix; the `fillRecovery` unit mocks were extended with the same semantics.

### R2-D02 — position look-ups scanned the oldest 500 positions (P1, FIXED)

- **Evidence:** `monitor.ts:68, 92, 117, 133` used `listPaperPositions({ limit: 500 }).find(...)` in `reconcilePosition`, order management, fill healing and the post-fill sync.
- **Reproduction:** `reconcilePosition` returned `null` for a trader's 600th position.
- **Impact:** after 500 lifetime positions (closed ones count), new positions were invisible to reconciliation and syncs.
- **Fix:** the exact indexed look-ups `getPaperPosition` and `getPositionForDecision`, which already existed.
- **Tests:** `r2MonitorPaging` test 3.

### R2-D03 — API lists returned the oldest rows while the contract said "latest" (P2, FIXED)

- **Evidence:** `listPaperPositions` / `listPaperOrders` order ascending with `limit ≤ 200`. Against that:
  - the frontend's contract (`controlHooks.ts`: "a response is 'the latest N'");
  - the Paper Trading, Decision Detail and Alerts text;
  - `docs/frontend/stage09-4-control-review.md` ("Latest N").
- **Impact:** past 200 rows a trader saw their oldest rows labelled as the latest, and could reach no others.
- **Fix:** the API routes are newest first. Keyset `cursor` / `nextCursor` reach older rows. The BFF validates both; Paper Trading gains "Show older …". The response shape is unchanged.
- **Tests:** `r2Pagination` (API ops newest first, full traversal), BFF `pagination.relay.test.ts`, `paperPaging.test.tsx`, Playwright subset.

### P-01 … P-04 — missing indexes and whole-table scans (P2, FIXED)

Six measured indexes: `R2_DATABASE_PERFORMANCE.md` §2 and §4.
- **Root cause:** owner-list orders had no matching `(owner, order, id)` index. Two tables (`accounts`, `integration_test_runs`) were read by owner or instance with no usable index, so their cost grew with other tenants' rows.

### P-05 — positions read one mark price per open position (P3, FIXED)

Now one read per instrument per request.

### P-06 — the news usage aggregate scanned all of a user's runs (P3, FIXED)

The month bound already present in its FILTERs was added to WHERE. The result is identical (2,001 users compared).

### T-04 — `outcome_attributions.supersedes_id` is an id-only self-reference (INFO, NO CHANGE)

It is guarded by `twins_outcome_attribution_guard` (same position, composite-FK-pinned owner), so a cross-user supersede is impossible.

### T-05 — `users` and `user_sessions` have no RLS (P3, DECISION D-R2-4)

The runtime role reads any user row, including the password hash, for the login lookup. This is the documented design. Closing it needs a definer login door, which is an authentication redesign.

### T-06 — two legacy views are not `security_invoker` (P3, latent)

`risk_decisions_effective` and `signal_validation_eligibility` would bypass RLS if it were ever added to the legacy tables beneath them. Recorded in the migration guidance.

### T-07 — the API role holds the class-B operator book (P2, DECISION D-R2-1)

The service-key and session routes share one database role. The options (retire the pipeline, split the role, tenant-scope it) are in `R2_LEGACY_PIPELINE_REMEDIATION.md`.

### T-08 — three dormant tables have unresolved ownership (P3, DECISIONS D-R2-2, D-R2-3)

`counterfactual_reviews`, `backtests` and `backtest_results`. There is no writer or reader, so no exposure while they stay dormant.

### T-09 — `account_portfolio_facts` (SEC-09) (CLOSED, no change)

It is a `security_invoker` view, and isolation is proven.

## 3. Decisions the owner must take (nothing was invented)

> **R2 closure (2026-11-14):** the owner took all four decisions. D-R2-1: IMPLEMENTED (platform role; retirement not yet recommended). D-R2-2: IMPLEMENTED (0061). D-R2-3: ownership IMPLEMENTED (0062), template/run design BLOCKED, backtesting unavailable. D-R2-4: IMPLEMENTED (0060 and the auth role). See `R2_FINAL_CLOSURE_REPORT.md` and `R2_DECISION_1…4_*.md`.

| ID | Decision | Default until decided |
|---|---|---|
| D-R2-1 | Retire the legacy pipeline, split the API's database role, or tenant-scope the B book | The boundary tests keep it behind the service key |
| D-R2-2 | `counterfactual_reviews`: add `user_id` + composite FK + FORCE RLS before its first writer, or drop the decision link | Dormant |
| D-R2-3 | `backtests`: per-user (RLS) or platform research (`created_by` becomes a label) | Dormant |
| D-R2-4 | Move the login look-up behind a definer door, so the runtime role no longer reads `users` broadly | Current design, plus R1 hashing and rate limits |

## 4. Final acceptance

| Area | Status | Evidence |
|---|---|---|
| Table ownership | IMPLEMENTED · REAL POSTGRES VERIFIED · REAL RUNTIME ROLE VERIFIED | Matrix generated from the live catalogue with grants of the real role scripts |
| Legacy pipeline | IMPLEMENTED (boundary + tests) · REAL POSTGRES VERIFIED · **BLOCKED on owner decision D-R2-1** for retirement or role split | `legacyBoundary.test.ts`, sweep [LEGACY BOUNDARY] |
| RLS | REAL POSTGRES VERIFIED · REAL RUNTIME ROLE VERIFIED | `r2TenancySweep.test.ts` 25/25 |
| SECURITY DEFINER | REAL RUNTIME ROLE VERIFIED | Sweep [DEFINER]; R1 `securityRegression` still green |
| Cross-user isolation | REAL RUNTIME ROLE VERIFIED · BROWSER VERIFIED (Playwright 498/498 on the stub backend; real stack: B using A's cursor gets only B's rows, admin gets 404) | Sweep 1–10, `r2Pagination`, `R2_TEST_RESULTS.md` §4 |
| 24 index candidates | IMPLEMENTED · PERFORMANCE IMPROVED (6 indexes; 20 justified "no") | `R2_DATABASE_PERFORMANCE.md` §4 |
| Query performance | PERFORMANCE IMPROVED · REAL POSTGRES VERIFIED | §2 before/after |
| Pagination | IMPLEMENTED · REAL RUNTIME ROLE VERIFIED · BROWSER VERIFIED (real stack: newest first, complete page walks, tampered cursors refused at the BFF) | `r2Pagination`, BFF and UI tests, `r2walk` 8/9 (the 9th is a pre-existing dev-server console condition, §4 of the test results) |
| Concurrency | REAL POSTGRES VERIFIED | Interleaved traversals over one pooled connection; inserts during traversal; index-build locking; existing concurrency suites green |
| Migration safety | REAL POSTGRES VERIFIED (fresh + upgrade with data + pre-built + invalid guard + locking) | `migrationUpgrade0058/0059` |
| Frontend tenancy | IMPLEMENTED · BROWSER VERIFIED (stub backend 498/498; real stack `/paper` text) | Paper Trading paging; copy now matches the API |

The test counts are in `R2_TEST_RESULTS.md`: unit 4,540/4,540; frontend 458/458; integration on a brand-new database 1,546 passed, 0 failed, 3 skipped; Playwright 498/498; real-stack R2 check 8/9 and walkthrough 49/52, with every miss explained there. Remaining risks are in the final report and in §3 above.
