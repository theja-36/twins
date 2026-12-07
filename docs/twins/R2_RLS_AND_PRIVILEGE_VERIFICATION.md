# R2 RLS and privilege verification

Every result below comes from **real PostgreSQL 16** under **real non-bypass roles**:
- The **API role** is created from the actual `infrastructure/staging/app-role.sql` and binds each transaction itself through `twins_bind_session(<session token>)`, the API's own path.
- The **system role** is created from `app-role.sql` followed by `system-role.sql`, and binds through `twins_bind_system_user`.
- Both are asserted NOSUPERUSER, NOBYPASSRLS, NOCREATEROLE and NOCREATEDB, and members of no door role.

The owner (`twins_ci`, superuser) only seeds data and reads the ground truth.

**Main suite:** `tests/integration/database/r2TenancySweep.test.ts` (25 tests). Two traders, A and B, are seeded through the **real trading pipeline** (scan → research → evaluation → decision → approval → paper execution → close) plus Stage 10 rows. An ADMIN user is also present.

Coverage: the sweep reaches **41 forced owner tables**. **34** of them hold rows for both traders and get every behavioural check. The other **7** are covered by the structural checks:
- `analytics_snapshots`, `broker_connections`, `decision_invalidations`, `learning_insights`, `news_collection_items`, `outcome_attributions`, `risk_control_events`.

## 1. Actors

| Actor | How it is realised | Result |
|---|---|---|
| Trader A, Trader B | Real users with real session tokens; the API role binds by token | Each sees exactly their own rows (scenarios 1–9) |
| Admin | A real ADMIN user, bound by session token | Sees no trader-owned row in any owner table **except** `news_source_approvals`, the reviewed admin-review policy |
| Runtime (API) role | From `app-role.sql`; binds only by token; cannot execute `twins_bind_system_user` (42501) | Unbound, it sees no owner row (only shared platform rows) and can write none |
| System role | `app-role.sql` + `system-role.sql`; binds a named user; cannot execute `twins_bind_session` (42501) | Bound to A it sees exactly A's rows; unbound it sees none |
| Non-bypass role | Both roles above; also the existing `twins_rls_test` session role in 19 older suites | — |
| Door roles | `twins_budget_door`, `twins_telegram_door`, `twins_marketplace_door`, `twins_usage_reader` | Asserted NOLOGIN, NOBYPASSRLS, not superuser, no members. Each policy that names a role names only these. |

## 2. The twelve scenarios

| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | A reads A's own rows | **Pass.** In every seeded table A's visible count equals the owner's ground truth exactly. In the three shared-or-owner tables it is A's rows plus the platform (NULL-owner) rows. | Sweep test 1 |
| 2 | A cannot read B's rows | **Pass.** Filtering by B's user id **and** by B's actual row ids returns 0 in every seeded table. | Sweep test 2 |
| 3 | A cannot update B's rows | **Pass.** Each table either refuses with 42501 (no privilege) or updates 0 rows. An md5 of B's rows is unchanged. | Sweep test 3 |
| 4 | A cannot delete B's rows | **Pass.** DELETE is refused with 42501 on every owner table: neither runtime role holds DELETE or TRUNCATE anywhere (structural check). | Sweep test 4 + structural test |
| 5 | A cannot insert a row claiming B | **Pass, all 32 directly writable seeded tables refused.** The 2 door-only budget ledgers have no INSERT privilege at all; their SELECT, UPDATE and DELETE are refused with 42501 in sweep test 0. The method: as A, clone one of A's own rows twice in one transaction. The **control** clone claims A; the **attack** clone claims B. In **26** tables (16 where the control succeeded, 10 where it failed only on a unique key, 23505) the attack failed with **42501**, the RLS WITH CHECK. In `user_decisions` and `user_decision_events` both clones fail with 42501 (no INSERT privilege: door-only). In `execution_requests`, `paper_orders`, `paper_fills` and `paper_positions` both clones fail with **23514**. Their integrity triggers (0038 lifecycle guards) run as BEFORE ROW triggers, which fire before the WITH CHECK. Their policies are verified canonical by the structural test. B's row count was unchanged everywhere. | Sweep test 5. The per-table codes are printed by the test and recorded in `R2_TEST_RESULTS.md`. |
| 6 | A cannot change ownership on update | **Pass.** `update … set user_id = B where user_id = A` fails in every seeded table: 42501 (RLS or privilege), or P0001/23514/55000 (append-only and integrity triggers). A's row count is unchanged. Account-owned tables (`orders`, `positions`, `fills`): A sees none of B's account's rows and the runtime role has no UPDATE (42501). | Sweep tests 6, 6b |
| 7 | Joins | **Pass.** Decision → order → fill joins return only A's rows. Joining on B's decision id or account id returns 0. | Sweep test 7 |
| 8 | Aggregates | **Pass.** `array_agg(distinct user_id)` over every seeded table is exactly `[A]`. The `security_invoker` views `account_portfolio_facts` and `paper_position_fill_check` return only A's rows. | Sweep test 8 |
| 9 | API filters / pagination | **Pass.** Every keyset page carries `user_id = <bound user>` under RLS. A cursor taken from B's list, used by A, yields only A's rows. Naming B while holding A's token is refused by the bind check. 24 interleaved concurrent traversals by A and B over **one** pooled connection each returned exactly their own complete list. The routes refuse an invalid or foreign cursor (422 VALIDATION). | `r2Pagination.test.ts` (15), `tests/unit/database/keysetCursor.test.ts` (5), `frontend/src/bff/pagination.relay.test.ts` (6) |
| 10 | Background jobs | **Pass.** The system role bound to A sees exactly A's rows and, unbound, none. A bound transaction cannot re-bind to another user. The monitor (system identity) now processes **every** position of each user (R2-D01/R2-D02: before the fix it examined only the oldest 200, which was reproduced). | Sweep tests 10, 10b; `r2MonitorPaging.test.ts` (3) |
| 11 | Exports / reports | **Pass.** The six admin aggregate doors return no `user_id` or `email` column. Analytics snapshots are owner-only (canonical policy, structural). There is no export route in the product. | Sweep [DEFINER] test 2 |
| 12 | Privileged functions | **Pass.** Every SECURITY DEFINER function the API role may execute either reads `twins_bound_user_id()` or is one of **17 reviewed** platform, aggregate or identifier-only doors (list in section 4). The API role cannot execute `twins_bind_system_user`. The existing catalogue-wide invariants still hold (pinned `search_path`, no PUBLIC EXECUTE; R1 `securityRegression.test.ts`). | Sweep [DEFINER] test 1 |

## 3. Policy review: every non-canonical policy

The canonical policy is `user_id = (SELECT twins_bound_user_id())` for both USING and WITH CHECK, permissive, for every command. The structural test fails on any new policy that is neither canonical nor listed here.

| Policy | Why it is intended |
|---|---|
| `ai_usage_records_shared_or_owner`, `performance_snapshots_shared_or_owner`, `risk_control_events_shared_or_owner` | Platform rows (`user_id IS NULL`) are visible to everyone. A NULL row can be written only with no bound user, so a trader cannot create a "platform" row. |
| `news_appr_admin` | An active ADMIN reviews every pending licence or source approval. This is the only intended cross-user read by a person, and it is checked against `users.role = 'ADMIN' AND is_active`. |
| `orders_owner_only`, `positions_owner_only`, `portfolio_snapshots_owner_only` | Account-owned: `EXISTS (accounts a WHERE a.id = account_id AND a.user_id = bound)`. |
| `fills_owner_only` | Order-owned: through `orders` and then `accounts`. |
| `twins_txn_identity_own_transaction` | The caller's own transaction identity only (`xid`, postmaster boot time). |
| Door-role policies (`*_door`, `*_usage_reader`, `*_runner_door`) | Each is scoped to one door role (NOLOGIN, non-bypass, no members), and that role owns only its doors. |

## 4. Definer doors that do not take their scope from the bound user (reviewed)

These doors are expected to work without a bound user, or across users, for the reasons given.

| Door | Why that is safe |
|---|---|
| `twins_bind_session(text)` | It *establishes* the identity, from a live session token. |
| `twins_list_active_accounts()`, `twins_list_active_account_users(integer)` | Identifier-only cross-user listing for the cycles (account id, user id). |
| `twins_clear_login_failures(text)` | Auth throttling bookkeeping, keyed by e-mail hash. |
| `twins_create_user(...)` | Registration and admin creation; role checks are inside. |
| `twins_telegram_webhook_lookup(text)`, `twins_telegram_webhook_record(text, bigint, text)` | The webhook resolves a public reference before any user is known. |
| `twins_news_platform_usage()`, `twins_ai_budget_usage()`, `twins_ai_platform_breakdown()`, `twins_expert_usage()`, `twins_marketplace_usage()`, `twins_marketplace_queue_state()` | Platform or admin aggregates. No per-user row is returned and no identifier column exists. |
| `twins_paper_set_switch(boolean, text, text)` | The platform paper switch; the admin check is inside. |
| `twins_record_risk_approval(...)`, `twins_research_assessment(...)`, `twins_agent_evidence_fp(...)` | The legacy class-B / class-A pipeline, behind the service key (`R2_LEGACY_PIPELINE_REMEDIATION.md`). |

## 5. FK ownership consistency

- **50 of the 52 FKs between two owner tables carry the owner column.** For example `(decision_id, user_id) → user_decisions(id, user_id)`, or `account_id` for the account-owned tables. A child row therefore cannot point at another user's parent.
  - Of the other two, `accounts → broker_connections` is a single-column key (ON DELETE SET NULL) that sits beside a composite `(id, user_id)` key. The composite one pins the owner.
- **The remaining exception:** `outcome_attributions.supersedes_id → outcome_attributions(id)` (id only).
  - It is guarded by the trigger `twins_outcome_attribution_guard`: a new version must name the previous version **of the same position**, and the position is pinned to the owner by the composite FK.
  - A cross-user supersede is therefore impossible, so no change was made (finding T-04).
- **Row-level check:** over every row the whole suite wrote, no child row of an owner table points at a parent of a different user. Every composite-FK pair was checked, more than 30 FKs.

## 6. Findings recorded but not changed

| ID | Finding | Why it was not changed |
|---|---|---|
| T-05 | `users` and `user_sessions` have no RLS. The runtime role can SELECT every user row, including the password hash, because login looks up by e-mail before any identity exists. Role and active-flag changes go only through doors. | This is the documented design (stage02 invariant). R1 raised scrypt to N=2^17 and added rate limiting. Fully closing it means moving login lookup behind a definer door that returns only the matching row: an authentication redesign, which is a decision for the owner (**D-R2-4**). |
| T-06 | `risk_decisions_effective` and `signal_validation_eligibility` are **not** `security_invoker` views, so they run with the owner's rights. | They read only class A/B legacy tables, which have no RLS, so there is no difference today. **If RLS is ever added to those tables, these two views must become `security_invoker` at the same time,** or they would bypass it. This is a latent hazard, recorded in the migration guidance. |
| T-07 | The API role holds SELECT/INSERT on the class-B operator book. | Decision **D-R2-1** (`R2_LEGACY_PIPELINE_REMEDIATION.md`). |
| D-R2-2, D-R2-3 | `counterfactual_reviews`, `backtests` and `backtest_results` have unresolved ownership. | They are dormant: no writer or reader exists. |

## 7. Admin access is intentional and audited

- **At the database layer**, the only owner table an ADMIN can read across users is `news_source_approvals` (sweep [ADMIN] test). Every other admin view is an aggregate door with no identifiers.
- **Admin actions are audited at the API layer**: role and active changes, approvals, the paper switch. The existing `audit_events` suites cover this, and R2 did not change it.
- **The admin UI** never mounts private trader screens. Existing Playwright `roles.spec.ts` is green; see `R2_TEST_RESULTS.md`.
