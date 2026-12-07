# R2 final closure report: D-R2-1 to D-R2-4

**Scope:** all four owner decisions are resolved or explicitly blocked with evidence.

**Repository:**
- Branch `feat/master-build`, HEAD `ef028ec`, nothing committed.
- Working tree: 513 status entries at the closure baseline, 546 after (33 new, this report included). The full R2 tree was snapshotted beforehand (scratchpad `r2c/pre-closure-*`).
- Protected paths (`.vscode/`, `TWINS_MASTER_SPEC.md`, `TWINS_Planning_Pack/`, `docs/audit-2026-11/`) and `/Users/sara/twins-frontend` are untouched.
- No historical migration was edited. No trading calculation, approval rule, execution behaviour or safety control was changed. PAPER only; no staging or production contact.

## 1. Decisions

| Decision | Status | Migration | Document |
|---|---|---|---|
| D-R2-1 — isolate the legacy operator book behind a dedicated role | **IMPLEMENTED.** Retirement **not yet recommended**: the dependencies and the checklist are documented. | none (role scripts and API wiring) | `R2_DECISION_1_LEGACY_ISOLATION.md` |
| D-R2-2 — `counterfactual_reviews` user-owned through the parent decision | **IMPLEMENTED** | **0061** | `R2_DECISION_2_COUNTERFACTUAL_OWNERSHIP.md` |
| D-R2-3 — backtest ownership | Ownership **IMPLEMENTED**. The template / benchmark / configuration / run separation is **BLOCKED**: the schema can't express it, so backtesting is **kept unavailable** until an approved design. | **0062** | `R2_DECISION_3_BACKTEST_OWNERSHIP.md` |
| D-R2-4 — remove the runtime role's access to password hashes | **IMPLEMENTED** | **0060** | `R2_DECISION_4_LOGIN_DATABASE_BOUNDARY.md` |

## 2. Database roles after the closure

All roles are NOSUPERUSER / NOBYPASSRLS and members of no role.

| Role | Script | Pool / variable | May reach | May never reach |
|---|---|---|---|---|
| `twins_app` | `app-role.sql` | `DATABASE_URL` | trader and admin session data (owner-scoped under RLS); non-secret `users` columns | `users.password_hash`, the credential doors, `user_sessions`, `auth_login_failures`, the 18-table operator book and `risk_decisions_effective`, the legacy doors, `backtests` / `backtest_results` |
| `twins_auth` (new) | `auth-role.sql` | `TWINS_AUTH_DATABASE_URL` | the 3 credential doors (0060), sessions, the failure log, the user doors, `audit_events`, non-secret `users` columns | the hash column directly, the operator book, any RLS table |
| `twins_platform` (new) | `platform-role.sql` | `TWINS_PLATFORM_DATABASE_URL` | reads of the operator book, class-A intake, the historical archive and controls; card INSERT; the approval, research and paper-switch doors; audit rows | any user-owned or RLS table, sessions, credentials, identity binding |
| `twins_system` | `app-role.sql` + `system-role.sql` | worker, scheduler | as before, including the operator book (it runs the legacy cycle) | the hash column, the credential doors, sessions, `backtests` |
| `twins_auth_door` (new, NOLOGIN) | migration 0060 | owner of the 3 credential doors | SELECT (`id`, `email`, `password_hash`, `is_active`), UPDATE (`password_hash`, `updated_at`) on `users` | everything else |

**Start-up enforcement:** outside development the API refuses to start (exit 82, `api.role_boundary.refused`) if either dedicated pool is missing or any role crosses its boundary (`packages/audit-chain/src/roleBoundaries.ts`). On the real demo stack the four real login roles returned **zero** problem codes.

## 3. Test results (actual)

### Consolidated

| Suite | Category | Result |
|---|---|---|
| Root unit | UNIT | **4,540 / 4,540** |
| Typecheck (`tsc -b`) | — | clean |
| Lint on changed files | — | 0 errors |
| Frontend unit | UNIT | **458 / 458** (no frontend file changed during the closure) |
| Integration, brand-new database, all **63** migrations (0000–0062), `TWINS_CRASH_TEST=1`, backup container | REAL PG / REAL ROLE | **1,584 passed, 0 failed, 3 skipped** (the same rehearsal guard as R1 and R2) |
| Upgrade at volume: `twins_perf` (2,002 users, about 1 M rows) 0059 → 0062 with the real migrator, then all role scripts re-run | REAL PG | **0.9 s**; users and decisions md5 identical; privileges exactly as designed |
| Real-stack boundary check: `checkApiRoleBoundary` connecting as the demo's real `twins_app`, `twins_system`, `twins_auth` and `twins_platform` | REAL STACK | **0 problems** for each |
| Real-stack closure check (`scratchpad/walk/r2cwalk.mjs`) | REAL STACK | **8 / 8** — see the detail list below |
| Real-stack walkthrough (`walk.mjs`) | REAL STACK | **49 / 52**, 0 server errors: the same three environment-related misses as R2. The manage flow passes standalone (tighten, refuse a looser stop, exit). |
| API log during the walks | REAL STACK | 0 `permission denied` / 42501 |
| Playwright | STUB | not re-run: no frontend change since R2's **498 / 498** |

What the closure check covered:
- UI sign-in on the auth pool;
- a wrong password refused;
- 6 trader routes on the runtime role, with no book fields;
- 7 service-key routes on the platform role, with trader A's real session token refused (401);
- a refused approval audited;
- the admin legacy feed with every source readable;
- the admin user list without a hash;
- the Paper Trading and Decision History screens.

### Decision-specific suites

| File | Tests | Decision |
|---|---|---|
| `tests/integration/auth/r2LoginBoundary.test.ts` (new) | 13 | D-R2-4 (real API, three real roles) |
| `tests/integration/database/r2LegacyIsolation.test.ts` (new) | 11 | D-R2-1 (real API, real roles; 26 platform routes, 7 session routes) |
| `tests/integration/database/r2OwnershipDecisions.test.ts` (new) | 12 | D-R2-2 and D-R2-3 (real roles, the pipeline's traders, three upgrade scenarios) |
| `riskApproval` (2 rewritten), `switchAndFeeds`, `sourceIntelligence`, `stopLoss`, `optionsClaimsPersistence`, `operations` | all pass | D-R2-1: their service-key routes now run on the **real platform role** |
| `passwordRehash`, `runtimeRole`, `userBinding`, `definerExecute`, `researchEligibility` (one test added: the real probe as the real system and platform roles) | all pass | assertions moved to the role that now holds the capability; the runtime role's side became refusals |
| `r2TenancySweep` | 25 | new policies reviewed; `counterfactual_reviews` is a shared-NULL table; `backtest_results` is door-only; the row-check correction in §5 |

**Unit tests updated** (text pins on role scripts and start-up): `authApi`, `approvalCard`, `auditInfra`, `openapiAndAdmin`, `legacyBoundary`, `passwordHardening`, `targetConfig`, `intakeOutbox`.

## 4. Changed files

| Area | New | Changed |
|---|---|---|
| Migrations | `0060_auth_credential_doors.sql`, `0061_counterfactual_review_ownership.sql`, `0062_backtest_ownership.sql` | `meta/_journal.json` |
| Role scripts and staging configuration (not deployed) | `auth-role.sql`, `platform-role.sql` | `app-role.sql`, `system-role.sql`, `docker-compose.staging.yml`, `staging.env.example`, `README.md` |
| API | `apps/api/src/platformAudit.ts` | `apps/api/src/index.ts`, `riskApi.ts`, `adminApi.ts` |
| Auth | — | `packages/auth/src/sqlStore.ts`, `service.ts`, `memoryStore.ts` |
| Boundary check | `packages/audit-chain/src/roleBoundaries.ts` | `packages/audit-chain/src/index.ts` |
| Demo | — | `tools/local-demo.sh` (creates the two new roles) |
| Test support | `tests/integration/support/rolePools.ts` | — |
| Documentation | the 5 closure documents | `R2_TABLE_OWNERSHIP_MATRIX.md` (regenerated: 50 USER_OWNED, **0 UNRESOLVED**; Auth and Platform columns added), `R2_TENANCY_AUDIT.md`, `R2_LEGACY_PIPELINE_REMEDIATION.md` |

## 5. Corrections to R2

| Item | What R2 said | What is true | Fix |
|---|---|---|---|
| The legacy-boundary test | the operator book is read only by service-key modules | the **admin session** route `/admin/notifications` also read it through `collectNotifications(db)` | moved to the platform pool and pinned by `legacyBoundary.test.ts` |
| `orders.risk_decision_id` | NULL on every row | owner-run legacy-schema fixtures write such rows: the 0014 guard **requires** an approved legacy decision, and R2's check passed only by test order | the sweep now asserts the true invariant: no runtime role can write `orders`. The design coupling is listed as a D-R2-1 dependency. |

## 6. Remaining limitations and risks

1. **Deployment change required.** Staging needs two new LOGIN roles and two connection strings before this branch runs; without them the API **refuses to start**, which is intended. Steps: `infrastructure/staging/README.md` "R2 closure". Nothing was applied to staging.
2. **The legacy pipeline is still active** where Telegram intake runs: the worker creates class-B risk decisions. Retiring it needs the staging evidence and ADR listed in `R2_DECISION_1_LEGACY_ISOLATION.md` §6.
3. **Backtesting is unavailable** until an approved design separates templates, benchmarks, configurations, runs and results. Owner-less historical backtests stay invisible to everyone.
4. **The auth role** can look up the hash of one known, exact e-mail per call: inherent to sign-in. Throttling and lockout apply at the API.
5. **Not audited:** a card request refused for eligibility (it writes nothing), and reads of the operator book.
6. **Corrected before any shared use:** 0060's first draft exceeded PostgreSQL's regex repetition limit. It was fixed in the file before 0060 was applied anywhere except disposable local databases, which were recreated.
7. **Real-stack walkthrough misses:** the same three environment-related steps as R2 (a timing-sensitive manage step that passes standalone, the marketplace runner not started by the demo, the order of an admin-restriction step).

**Not started:** R3. Nothing was committed, pushed, merged or deployed.
