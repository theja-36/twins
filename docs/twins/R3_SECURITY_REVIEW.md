# R3 security review

**Scope:** every privilege R3 adds or changes, checked against the R3 constraints. Roles were not merged, no pool was combined, and no grant was broadened beyond what each new capability needs.

## 1. Roles and what each may do with R3's objects

| Role | `ops_process_heartbeats` | `ops_schedule_runs`, `ops_alerts` | `budget_reconciliations` | New doors it may EXECUTE |
|---|---|---|---|---|
| `twins_app` (API runtime) | SELECT, INSERT, UPDATE (its own beat; the database stamps `db_role`) | SELECT only | **none** | the 3 admin reconciliation doors (each refuses unless an ACTIVE ADMIN is bound), the uncertain summary, the integration summary |
| `twins_system` (worker, scheduler, runner) | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE (system-role.sql) | **none** | the same as app (app-role.sql), plus `twins_ops_prune` |
| `twins_auth` | none | none | none | none |
| `twins_platform` | none | none | none | none |
| `twins_budget_door` (NOLOGIN, owner of the budget doors) | — | — | SELECT, INSERT | — |
| `twins_usage_reader` (NOLOGIN) | — | — | — | owns `twins_ops_integration_summary`; SELECT on 9 non-secret `integration_instances` columns |
| `twins_ops_door` (**new**, NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOINHERIT, no members) | SELECT, DELETE | SELECT, DELETE | — | owns `twins_ops_prune` (bounded retention of these three tables only) |

**DELETE:** no runtime role holds DELETE on any table. Retention deletes only through `twins_ops_prune`, with a clamped age.

**Verified on real PostgreSQL with roles built from the real scripts:** `tests/integration/ops/r3OpsDatabase.test.ts` [CATALOGUE]. Every row of the table above is asserted with `has_table_privilege` / `has_function_privilege`, including the negatives for the platform and auth roles.

## 2. New SECURITY DEFINER functions

| Function | Owner | search_path | PUBLIC EXECUTE | Admin check |
|---|---|---|---|---|
| `twins_ops_is_admin()` | twins_budget_door | `pg_catalog, pg_temp` | revoked | — (used by the doors) |
| `twins_budget_uncertain_list(int)` | twins_budget_door | `pg_catalog, pg_temp` | revoked | returns nothing unless an active ADMIN is bound |
| `twins_budget_reconcile(…)` | twins_budget_door | `pg_catalog, pg_temp` | revoked | `DENIED` unless an active ADMIN is bound |
| `twins_budget_reconciliation_log(int)` | twins_budget_door | `pg_catalog, pg_temp` | revoked | returns nothing unless an active ADMIN is bound |
| `twins_budget_uncertain_summary()` | twins_budget_door | `pg_catalog, pg_temp` | revoked | none: counts, totals and the oldest age only; no user, no run |
| `twins_ops_integration_summary()` | twins_usage_reader | `pg_catalog, pg_temp` | revoked | none: counts per provider and state; no instance, user or configuration |
| `twins_ops_prune(int)` | twins_ops_door | `pg_catalog, pg_temp` | revoked | none: system role only (grant) |

**Implementation rules:**
- every name is schema-qualified;
- every input is validated in the function;
- no dynamic SQL;
- no identifier is taken from input.

All seven are verified in the catalogue test: owner, SECURITY DEFINER, `proconfig = {search_path=pg_catalog, pg_temp}`, and no PUBLIC EXECUTE.

## 3. Row-level security and guards

**No FORCE RLS was removed.** Three permissive policies were added:

| Policy | Table | For | Condition |
|---|---|---|---|
| `ai_task_runs_budget_door` | ai_task_runs | SELECT, twins_budget_door | true (the door must see the run's provider and attempt outcomes) |
| `news_runs_budget_door` | news_collection_runs | SELECT, twins_budget_door | true (provider run id and status) |
| `ai_budget_admin_reconcile`, `news_budget_admin_reconcile` | the two reservation tables | UPDATE, twins_budget_door | WITH CHECK: an **active ADMIN** is bound |
| `integration_instances_usage_reader` | integration_instances | SELECT, twins_usage_reader | true, but only 9 non-secret columns are granted (no config, no secret, no user id) |

**Guard amendment:**
- `twins_ai_guard` keeps "a settled reservation is final" with **one** exception: the evidenced reconciliation of the uncertain amount, only with the matching ledger row by the bound administrator (R3_BUDGET_RECONCILIATION §3).
- Tested: the door role bound as an admin but without a ledger row is refused (42501), and any other change is still 23514.

**The ledger** (`budget_reconciliations`) is append-only: the existing `twins_audit_forbid_change` triggers refuse UPDATE, DELETE and TRUNCATE (tested, even for the owner).

## 4. The verification list

| Requirement | Evidence |
|---|---|
| Trader ≠ admin | every `/admin/operations/*` route: no session 401, trader 403, admin 200 (real API); the screen is not offered to a trader (e2e); the service key is not an admin session (401) |
| Admin cannot reach trader-private data | the worklist shows the owner only as a 12-hex pseudonym; tested by searching responses for each trader's id and e-mail. No prompt, input, output, message, order or position is read by any ops route. The reconcile door changes only budget rows, through the guards. |
| System jobs do not bypass ownership | the alert evaluator uses aggregates (`twins_budget_uncertain_summary`, heartbeats, schedule rows); it reads no user-owned table. The scheduler's new jobs touch only the ops tables. |
| No secrets in metrics or logs | route templates only; credential-shaped label values become `redacted`. Tested on `/metrics` after requests carrying a session token, a query-string secret, a wrong password and an e-mail. Heartbeat and slot errors log the error class only. Audit rows carry codes, never the reason text. |
| No untrusted SQL identifiers | none. The two array literals (`resolveAlertsExcept`, `abandonStaleRuns`) are bound **parameters** built from values constrained by CHECK patterns. |
| Safe search_path on new definers | `pg_catalog, pg_temp`, verified |
| PUBLIC EXECUTE revoked | verified for all 7 |
| RLS intact | no policy removed; the R2 tenancy sweep (`r2TenancySweep.test.ts`) passes in the full regression. Its reviewed list of definer functions the API role may execute was extended with the four new non-bound-user doors, each with its reason: the two admin-only lists (`twins_ops_is_admin`) and the two aggregates. |
| Tests under real non-superuser roles | every R3 database and API test uses roles built from the real scripts (`roleFromScripts`), bound by real session tokens; the owner only seeds |
| No superuser monitoring | per-role session data comes from `pg_stat_activity` filtered to `current_user`; database-wide figures come from `pg_stat_database`, which any role may read |
| Roles not merged | the API keeps its three pools; each is instrumented under its own label |

## 5. Residual risks (stated)

1. **Heartbeat rows can be written by any role holding INSERT / UPDATE on the table:** the API and system roles. A compromised API process could therefore write a misleading row for another component. The database stamps the writer's role on every row and the screen shows it, so the forgery would be visible; it is not prevented. Per-component row ownership would need environment-specific role names in a policy.
2. **The reconciliation is an administrator's attestation.** The door enforces the evidence kind, a reference, the bound and one decision per reservation. It cannot verify the provider's figure itself, which would take a paid or authenticated provider call that R3 does not make.
3. **`twins_budget_uncertain_summary` and `twins_ops_integration_summary` are callable without an administrator** by the API and system roles. They return only aggregates: no user, run or instance.
