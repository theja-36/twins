# R2 table ownership matrix

**Scope:** every one of the 147 tables in `public` on a database at 63 migrations (0000–0062, after the R2 closure).

**Method:**
- The catalogue facts come from one query, `scratchpad/r2/catalogue.sql`. It reads `pg_class`, `pg_index`, `pg_constraint`, `pg_policy` and `has_table_privilege`, run as the owner on the disposable `twins-pg-fresh` database.
- **R2 closure update:** regenerated after migrations 0060–0062 and the new role scripts, with Auth role (`auth-role.sql`) and Platform role (`platform-role.sql`) columns added. The three formerly UNRESOLVED tables are now USER_OWNED (decisions D-R2-2, D-R2-3; `docs/twins/R2_FINAL_CLOSURE_REPORT.md`).
- The final extraction was taken from the disposable `twins_perf` database. It was migrated from the repository and holds only synthetic rows, so its catalogue metadata are identical to a brand-new database's. The first extraction, at 58 migrations on a brand-new `twins_ci`, gave the same classes and grants; only the six R2 indexes differ.
- The runtime-role columns are measured on three NOLOGIN roles built by the **real** role scripts:
  - API role: `infrastructure/staging/app-role.sql`;
  - System role: `app-role.sql`, then `system-role.sql`;
  - Bot role: `approval-bot-role.sql`.
- Consumers are the non-test source files that touch the table. "W" counts files that insert or update it; "R" counts files that only select from it. Both are matched on raw SQL and on drizzle call sites. "drizzle N files" counts files using the table's drizzle identifier, and is omitted for names that are also common words (`signals`, `orders`, `jobs`).
- The generator is `scratchpad/r2/matrix.py`. It fails if any table is unclassified.

**Reading the columns:**
- **RLS / FORCE**: whether row-level security is enabled / forced.
- **Policies**: the number of policies on the table.
- **API role / System role / Auth role / Platform role / Bot**: privileges. S = SELECT, I = INSERT, U = UPDATE, u = column-level UPDATE only, "none" = no privilege at all (door-only). No runtime role holds DELETE or TRUNCATE on any table.
- **Indexes (user-led)**: the index count, and whether one index leads with `user_id` ("user") or `account_id` ("acct").
- **Ownership column**:
  - A `created_by` / `decided_by` / `requested_by` text column is a **process label** (for example `worker`), not an owner. The exceptions are `backtests.created_by` and `marketplace_approvals.decided_by`, which are uuids.
  - `users` is the identity root: its own `id` is the owner.
- **Cross-user access intended**: whether rows of one user are meant to be visible to another principal, and through what.

**Classes:**

| Class | Meaning |
|---|---|
| USER_OWNED | Rows belong to one TWINS user, who is the only principal that reads or writes them. Exceptions are named per table. |
| SYSTEM_ONLY | Written and read by system processes and doors; never a user's data. |
| ADMIN_ONLY | Platform configuration and safety controls. Changed only by an admin route, an audited door or the owner CLI. |
| PLATFORM_SHARED | Intelligence derived from platform inputs, identical for every trader. |
| PUBLIC_REFERENCE_DATA | Reference data (instruments, sources, entities, calendar). |
| LEGACY_SINGLE_TENANT | The pre-multi-user pipeline, classified A or B in `R2_LEGACY_PIPELINE_REMEDIATION.md`. |
| UNRESOLVED_OWNERSHIP | Ownership cannot be decided from code. After the R2 closure no table remains in this class. |

## Summary

| Class | Tables |
|---|---|
| USER_OWNED | 50 |
| SYSTEM_ONLY | 8 |
| ADMIN_ONLY | 13 |
| PLATFORM_SHARED | 43 |
| PUBLIC_REFERENCE_DATA | 7 |
| LEGACY_SINGLE_TENANT | 26 |
| UNRESOLVED_OWNERSHIP | 0 |
| **Total** | **147** |


### USER_OWNED (50)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `accounts` | id | user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 3 (user) | 3 | W0 R2 (planningStore.ts, append-0041.py); drizzle 12 files | HIGH (capital, limits) | no |  |
| `ai_budget_reservations` | run_id | user_id | Y / Y | 2 | twins_ci | none | none | - | - | - | 2 (none) | 1 | W0 R0 | MEDIUM (spend) | door only (twins_budget_door computes platform totals) | runtime roles hold NO privilege: door-only |
| `ai_task_runs` | id | user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 4 (user) | 1 | W1 R0 (aiGovernanceStore.ts) | MEDIUM (questions, AI output) | expert_diagnoses: twins_usage_reader aggregate only |  |
| `ai_usage_records` | id | user_id | Y / Y | 2 | twins_ci | SI | SI | - | - | - | 5 (user) | 1 | W0 R1 (aiGovernanceStore.ts); drizzle 1 files | LOW | platform rows (user_id NULL) readable by all; aggregates via twins_usage_reader | shared-or-owner policy |
| `analytics_snapshots` | id | created_by,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 3 (user) | 1 | W1 R0 (outcomeStore.ts) | MEDIUM | no |  |
| `backtest_results` | id | user_id | Y / Y | 1 | twins_ci | none | none | - | - | - | 1 (none) | 2 | W0 R0 | LOW-MEDIUM | no; owner-less historical rows invisible to everyone | R2 closure D-R2-3 (0062): owner-only FORCE RLS; UNAVAILABLE - no runtime role holds any privilege until an approved design |
| `backtests` | id | created_by | Y / Y | 1 | twins_ci | none | none | - | - | - | 2 (none) | 1 | W0 R0 | LOW-MEDIUM | no; owner-less historical rows invisible to everyone | R2 closure D-R2-3 (0062): owner-only FORCE RLS; UNAVAILABLE - no runtime role holds any privilege until an approved design |
| `broker_connections` | id | user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 1 | W0 R0 | HIGH (capital, limits) | no |  |
| `counterfactual_reviews` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 1 (none) | 3 | W0 R0 | MEDIUM (analysis of a private decision) | candidate-only rows (user_id NULL) are platform rows readable by all | R2 closure D-R2-2 (0061): owner from the parent decision, composite key, FORCE RLS; append-only |
| `decision_approvals` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 5 (user) | 3 | W1 R1 (append-0038.py, decisionStore.ts) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `decision_invalidations` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 2 | W1 R2 (append-0038.py, decisionStore.ts +1) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `decision_watches` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 4 (user) | 2 | W1 R0 (decisionStore.ts) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `execution_requests` | id | account_id,user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 4 (user) | 3 | W1 R1 (executionStore.ts, append-0038.py) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `expert_diagnoses` | id | user_id | Y / Y | 2 | twins_ci | SIU | SIU | - | - | - | 3 (user) | 2 | W1 R0 (expertStore.ts) | MEDIUM (questions, AI output) | expert_diagnoses: twins_usage_reader aggregate only |  |
| `fills` | id | - | Y / Y | 1 | twins_ci | S | S | - | - | - | 2 (none) | 1 | W0 R3 (userOps.ts, execute.ts +1) | MEDIUM | no | account-owned (no user_id): policy through accounts.user_id; no runtime writer (0029) |
| `integration_credentials` | id | user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 4 (none) | 1 | W1 R0 (integrationStore.ts) | HIGH (encrypted secret envelopes) | telegram_connections: webhook door by public_ref only | ciphertext only; key ring outside the DB |
| `integration_events` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W1 R0 (integrationStore.ts) | LOW-MEDIUM | no |  |
| `integration_instances` | id | user_id | Y / Y | 2 | twins_ci | SIU | SIU | - | - | - | 3 (user) | 1 | W1 R0 (integrationStore.ts) | MEDIUM | door only: twins_telegram_door reads instances that have a Telegram connection |  |
| `integration_test_runs` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W1 R0 (integrationStore.ts) | LOW-MEDIUM | no |  |
| `learning_insights` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 3 (user) | 1 | W1 R0 (outcomeStore.ts) | MEDIUM | no |  |
| `marketplace_installations` | id | user_id | Y / Y | 2 | twins_ci | SIU | SIU | - | - | - | 3 (user) | 3 | W1 R0 (marketplaceStore.ts) | LOW-MEDIUM | runner door claims any queued job (id + owner only); usage_reader aggregates |  |
| `marketplace_jobs` | id | user_id | Y / Y | 3 | twins_ci | SIU | SIU | - | - | - | 6 (user) | 3 | W1 R0 (marketplaceStore.ts) | LOW-MEDIUM | runner door claims any queued job (id + owner only); usage_reader aggregates |  |
| `marketplace_lifecycle_events` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 2 | W1 R0 (marketplaceStore.ts) | LOW-MEDIUM | runner door claims any queued job (id + owner only); usage_reader aggregates |  |
| `news_budget_reservations` | run_id | user_id | Y / Y | 2 | twins_ci | none | none | - | - | - | 2 (none) | 1 | W0 R0 | MEDIUM (spend) | door only (twins_budget_door computes platform totals) | runtime roles hold NO privilege: door-only |
| `news_collection_items` | run_id,news_evidence_id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 1 (none) | 2 | W1 R0 (newsSourceStore.ts) | LOW-MEDIUM | no |  |
| `news_collection_runs` | id | user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 5 (user) | 1 | W1 R0 (newsSourceStore.ts) | LOW-MEDIUM | no |  |
| `news_ingest_errors` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W1 R0 (newsSourceStore.ts) | LOW-MEDIUM | no |  |
| `news_source_approvals` | id | decided_by,user_id | Y / Y | 2 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 1 | W1 R0 (newsSourceStore.ts) | LOW | YES - an active ADMIN reviews every pending approval (policy news_appr_admin) | intentional admin access, reviewed |
| `orders` | id | account_id | Y / Y | 1 | twins_ci | S | S | - | - | - | 4 (acct) | 3 | W0 R1 (append-0041.py) | MEDIUM | no | account-owned (no user_id): policy through accounts.user_id; no runtime writer (0029) |
| `outcome_attributions` | id | account_id,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 4 (user) | 7 | W1 R1 (outcomeStore.ts, append-0039.py) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `paper_fills` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 2 | W1 R2 (executionStore.ts, outcomeStore.ts +1) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `paper_orders` | id | account_id,user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 5 (user) | 4 | W2 R2 (executionStore.ts, append-0038.py +2) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `paper_position_events` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 2 | W1 R1 (executionStore.ts, outcomeStore.ts) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `paper_positions` | id | account_id,user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 5 (user) | 3 | W1 R3 (executionStore.ts, outcomeStore.ts +2) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `performance_snapshots` | id | user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W0 R0 | MEDIUM | PLATFORM/CHANNEL/STRATEGY/AGENT scopes (user_id NULL) are shared | shared-or-owner policy; no writer today |
| `portfolio_snapshots` | id | account_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 2 (acct) | 1 | W0 R0 | MEDIUM | no | account-owned (no user_id): policy through accounts.user_id; no runtime writer (0029) |
| `positions` | id | account_id | Y / Y | 1 | twins_ci | S | S | - | - | - | 2 (acct) | 2 | W0 R0 | MEDIUM | no | account-owned (no user_id): policy through accounts.user_id; no runtime writer (0029) |
| `risk_assessments` | id | account_id,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 3 (user) | 4 | W0 R4 (outcomeStore.ts, planningStore.ts +2); drizzle 1 files | HIGH (capital, limits) | no |  |
| `risk_control_events` | id | user_id | Y / Y | 1 | twins_ci | S | S | - | - | - | 3 (user) | 1 | W1 R0 (planningStore.ts); drizzle 1 files | MEDIUM | PLATFORM halts visible to all; USER halts owner-only | shared-or-owner policy; USER halts only via twins_set_user_halt |
| `simulations` | id | account_id,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 3 (user) | 4 | W0 R2 (planningStore.ts, append-0041.py); drizzle 4 files | HIGH (capital, limits) | no |  |
| `telegram_connections` | instance_id | user_id | Y / Y | 2 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 1 | W1 R0 (telegramConnectionStore.ts) | HIGH (encrypted secret envelopes) | telegram_connections: webhook door by public_ref only | ciphertext only; key ring outside the DB |
| `trade_monitoring_events` | id | account_id,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 2 (user) | 3 | W1 R0 (executionStore.ts) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `trade_outcomes` | id | account_id,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 4 (user) | 6 | W1 R2 (executionStore.ts, outcomeStore.ts +1) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `user_capital_profiles` | id | account_id,created_by,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 3 (acct) | 2 | W0 R1 (append-0041.py); drizzle 1 files | HIGH (capital, limits) | no |  |
| `user_decision_events` | id | user_id | Y / Y | 1 | twins_ci | S | S | - | - | - | 3 (user) | 2 | W1 R1 (append-0038.py, decisionStore.ts) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `user_decisions` | id | account_id,user_id | Y / Y | 1 | twins_ci | S | S | - | - | - | 5 (user) | 9 | W1 R2 (append-0038.py, decisionStore.ts +1) | MEDIUM (private trading record) | no | user_decisions / user_decision_events change only through owner-acting doors; the rest are owner-scoped writes under RLS |
| `user_execution_permissions` | account_id,mode | account_id,user_id | Y / Y | 1 | twins_ci | SIU | SIU | - | - | - | 1 (acct) | 2 | W0 R2 (decisionStore.ts, append-0038.py) | HIGH (capital, limits) | no |  |
| `user_risk_policies` | id | account_id,created_by,user_id | Y / Y | 1 | twins_ci | SI | SI | - | - | - | 3 (acct) | 2 | W0 R0; drizzle 1 files | HIGH (capital, limits) | no |  |
| `user_sessions` | id | user_id | N / N | 0 | twins_ci | none | none | SIU | - | - | 3 (user) | 1 | W1 R0 (sqlStore.ts) | HIGH (token hashes) | lookup by SHA-256 of a 256-bit token before any identity exists | documented RLS exception (stage02 invariant); R2 closure D-R2-4: authentication role ONLY |
| `users` | id | - | N / N | 0 | twins_ci | S | S | S | - | - | 2 (none) | 0 | W1 R3 (append-0040.py, adminReads.ts +2) | HIGH (e-mail, password hash) | non-secret columns readable by the runtime role (profiles, admin list); password_hash by NO role except through the 0060 doors | identity root; no RLS by design; R2 closure D-R2-4: hash only through twins_auth_credential / _set_password / _rehash (auth role) |

### SYSTEM_ONLY (8)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `audit_events` | id | - | N / N | 0 | twins_ci | SI | SI | SI | SI | - | 4 (none) | 0 | W15 R2 (aiService.ts, service.ts +15); drizzle 3 files | MEDIUM | n/a | append-only, hash-chained |
| `auth_login_failures` | id | - | N / N | 0 | twins_ci | none | none | SI | - | - | 2 (none) | 0 | W2 R0 (sqlStore.ts, append-0040.py) | LOW (hashed keys) | n/a | auth throttling bookkeeping; R2 closure D-R2-4: authentication role only |
| `learning_job_runs` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 0 | W1 R0 (outcomeStore.ts) | LOW-MEDIUM | n/a | worker / runner bookkeeping; telegram_intake_outbox holds raw channel payloads |
| `marketplace_runtime_reports` | id | - | N / N | 0 | twins_ci | S | S | - | - | - | 2 (none) | 0 | W0 R1 (marketplaceStore.ts) | LOW-MEDIUM | n/a | worker / runner bookkeeping; telegram_intake_outbox holds raw channel payloads |
| `provider_health` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 0 | W0 R0; drizzle 5 files | LOW-MEDIUM | n/a | worker / runner bookkeeping; telegram_intake_outbox holds raw channel payloads |
| `telegram_intake_outbox` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | S | - | 3 (none) | 0 | W1 R3 (outbox-deadletter.ts, adminObservability.ts +2); drizzle 2 files | LOW-MEDIUM | n/a | worker / runner bookkeeping; telegram_intake_outbox holds raw channel payloads |
| `telegram_webhook_updates` | instance_id,update_id | - | Y / Y | 1 | twins_ci | none | none | - | - | - | 1 (none) | 1 | W0 R0 | LOW | door only | FORCE RLS; only twins_telegram_door |
| `twins_txn_identity` | xid | user_id | Y / N | 1 | twins_ci | S | S | S | S | S | 1 (none) | 0 | W0 R0 | HIGH (identity binding) | RLS: own transaction only | written only by the two bind doors |

### ADMIN_ONLY (13)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `agent_engine_state` | id | - | N / N | 0 | twins_ci | S | S | - | S | - | 1 (none) | 0 | W1 R2 (agent-engine-control.ts, researchProbe.ts +1) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `agent_engine_state_events` | id | - | N / N | 0 | twins_ci | none | none | - | - | - | 3 (none) | 0 | W0 R1 (verify-migrations.mjs) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `ai_models` | provider,model_id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 0 | W1 R0 (aiGovernanceStore.ts) | LOW | platform configuration read by all flows | admin-route writes (role checked in the API) |
| `ai_task_routes` | task | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 2 | W1 R0 (aiGovernanceStore.ts) | LOW | platform configuration read by all flows | admin-route writes (role checked in the API) |
| `audit_chain_heads` | chain_name | - | N / N | 0 | twins_ci | none | none | - | - | - | 1 (none) | 0 | W0 R2 (facts.ts, verify-migrations.mjs) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `expert_agent_settings` | agent_id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 0 | W1 R0 (expertStore.ts) | LOW | platform configuration read by all flows | admin-route writes (role checked in the API) |
| `marketplace_approvals` | id | decided_by | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 0 | W1 R0 (marketplaceStore.ts) | LOW | platform configuration read by all flows | admin-route writes (role checked in the API) |
| `paper_switch` | id | - | N / N | 0 | twins_ci | S | S | - | S | - | 1 (none) | 0 | W0 R0; drizzle 1 files | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `paper_switch_events` | id | - | N / N | 0 | twins_ci | S | S | - | S | - | 2 (none) | 0 | W0 R1 (notificationsApi.ts); drizzle 1 files | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `system_control_events` | id | - | N / N | 0 | twins_ci | none | none | - | - | - | 4 (none) | 0 | W0 R2 (admin.ts, verify-migrations.mjs) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `system_controls` | control_name | - | N / N | 0 | twins_ci | S | S | - | S | S | 1 (none) | 0 | W1 R3 (admin.ts, notificationsApi.ts +2) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `telegram_intake_outbox_replays` | id | requested_by | N / N | 0 | twins_ci | S | S | - | - | - | 2 (none) | 1 | W1 R1 (outbox-deadletter.ts, intakeOutbox.ts) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |
| `twins_control_privileged_roles` | role_name | - | N / N | 0 | twins_ci | none | none | - | - | - | 1 (none) | 0 | W0 R1 (verify-migrations.mjs) | MEDIUM (safety controls) | platform-wide by design | owner CLI or audited definer door only |

### PLATFORM_SHARED (43)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `agent_definitions` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 0 | W0 R0; drizzle 1 files | LOW | yes (shared intelligence) |  |
| `confidence_assessments` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W0 R1 (outcomeStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `confidence_calibration_runs` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 1 (none) | 0 | W0 R0; drizzle 1 files | LOW | yes (shared intelligence) |  |
| `historical_confidence_estimates` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 4 (none) | 3 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_confidence_runs` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 3 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_datasets` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 0 | W0 R0; drizzle 4 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_evaluation_events` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 1 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_evaluation_runs` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 2 | W0 R0; drizzle 4 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_import_batches` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 2 (none) | 0 | W0 R1 (report.ts); drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_import_checkpoints` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | - | 2 (none) | 1 | W0 R1 (report.ts); drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_import_issues` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | - | 2 (none) | 2 | W0 R1 (report.ts); drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_normalized_records` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 1 | W0 R2 (strategyReadStore.ts, report.ts); drizzle 5 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_outcome_labels` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 5 (none) | 4 | W0 R1 (strategyReadStore.ts); drizzle 4 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_pattern_definitions` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 0 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_pattern_runs` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 4 (none) | 0 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_pattern_snapshots` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 4 (none) | 2 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_scorecard_events` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 1 | W0 R0; drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_scorecard_metrics` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_scorecard_runs` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 4 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 2 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_source_records` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 7 (none) | 2 | W0 R2 (strategyReadStore.ts, report.ts); drizzle 6 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_source_registry` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 3 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `historical_trust_tiers` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 4 (none) | 2 | W0 R1 (strategyReadStore.ts); drizzle 3 files | LOW-MEDIUM (archived channel data) | yes (shared archive intelligence) | append-only archive |
| `learning_version_events` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `learning_versions` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 0 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `macro_observations` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 0 | W0 R3 (aiService.ts, tools.ts +1); drizzle 5 files | LOW | yes (shared intelligence) |  |
| `market_observations` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 1 | W0 R0; drizzle 3 files | LOW | yes (shared intelligence) |  |
| `market_regimes` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 3 (none) | 0 | W0 R1 (outcomeStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `news_event_instruments` | news_event_id,instrument_id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 2 | W0 R0 | LOW | yes (shared intelligence) |  |
| `news_events` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 0 | W0 R0; drizzle 2 files | LOW | yes (shared intelligence) |  |
| `news_evidence` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 2 | W0 R1 (aiService.ts); drizzle 9 files | LOW | yes (shared intelligence) |  |
| `opportunity_candidate_events` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W1 R0 (append-0036.py); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `opportunity_candidates` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 5 (none) | 3 | W2 R4 (opportunityStore.ts, telegramCandidateStore.ts +4); drizzle 2 files | LOW | yes (shared intelligence) |  |
| `opportunity_scans` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 0 | W1 R2 (opportunityStore.ts, adminObservability.ts +1); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `playbook_versions` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `quality_assessments` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 0 | W0 R0; drizzle 1 files | LOW | yes (shared intelligence) |  |
| `research_agent_runs` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 3 (none) | 1 | W0 R0; drizzle 1 files | LOW | yes (shared intelligence) |  |
| `research_packages` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 3 (none) | 1 | W0 R1 (outcomeStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `signal_classifications` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W0 R1 (telegramCandidateStore.ts); drizzle 2 files | LOW | yes (shared intelligence) |  |
| `signal_evidence` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 5 (none) | 4 | W0 R0; drizzle 1 files | LOW | yes (shared intelligence) |  |
| `strategy_drift_events` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 2 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `strategy_playbooks` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 1 | W0 R1 (strategyReadStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `telegram_claim_candidacy` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 3 (none) | 2 | W0 R2 (strategyReadStore.ts, telegramCandidateStore.ts); drizzle 1 files | LOW | yes (shared intelligence) |  |
| `telegram_message_events` | id | - | N / N | 0 | twins_ci | SI | SI | - | - | - | 3 (none) | 2 | W0 R0; drizzle 1 files | LOW | yes (shared intelligence) |  |

### PUBLIC_REFERENCE_DATA (7)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `entities` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 0 | W0 R0; drizzle 13 files | LOW | yes (reference data) |  |
| `entity_aliases` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 3 (none) | 1 | W0 R0; drizzle 2 files | LOW | yes (reference data) |  |
| `entity_relationships` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 4 (none) | 1 | W0 R0; drizzle 4 files | LOW | yes (reference data) |  |
| `event_blackout_windows` | id | created_by | N / N | 0 | twins_ci | SI | SI | - | S | - | 5 (none) | 1 | W0 R1 (windows.ts); drizzle 1 files | LOW | yes (reference data) |  |
| `instruments` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | S | - | 2 (none) | 0 | W0 R0 | LOW | yes (reference data) |  |
| `news_sources` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 0 | W0 R1 (aiService.ts); drizzle 3 files | LOW | yes (reference data) |  |
| `telegram_sources` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | S | S | 3 (none) | 0 | W0 R5 (liveApi.ts, outcomeStore.ts +3); drizzle 5 files | LOW | yes (reference data) |  |

### LEGACY_SINGLE_TENANT (26)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `agent_evidence_references` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 3 (none) | 1 | W0 R0; drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `agent_findings` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 3 (none) | 1 | W0 R0; drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `agent_orchestrator_runs` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 4 (none) | 1 | W0 R2 (agentsApi.ts, researchEligibility.ts); drizzle 2 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `agent_orchestrator_syntheses` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 3 (none) | 1 | W0 R0; drizzle 2 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `agent_runs` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 4 (none) | 2 | W0 R1 (agentsApi.ts); drizzle 4 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `analyses` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 1 | W0 R0; drizzle 2 files | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `approval_bot_events` | id | - | N / N | 0 | twins_ci | none | none | - | - | SI | 2 (none) | 1 | W1 R0 (db.ts) | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `approval_bot_state` | id | - | N / N | 0 | twins_ci | none | none | - | - | SIU | 1 (none) | 0 | W1 R0 (db.ts) | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `circuit_breaker_events` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 5 (none) | 1 | W0 R2 (notificationsApi.ts, record.ts); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `claim_review_cards` | id | - | N / N | 0 | twins_ci | none | none | - | - | SIU | 3 (none) | 1 | W1 R0 (db.ts) | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `claim_reviews` | id | - | N / N | 0 | twins_ci | none | none | - | - | SI | 3 (none) | 2 | W1 R0 (db.ts) | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `decisions` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 1 (none) | 2 | W0 R0 | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `jobs` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | - | - | 2 (none) | 0 | W0 R0 | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `loss_events` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 5 (none) | 1 | W0 R1 (record.ts); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `options_claims` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | S | 4 (none) | 1 | W0 R7 (liveApi.ts, outcomeStore.ts +5); drizzle 8 files | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `paper_outcomes` | id | - | N / N | 0 | twins_ci | none | SI | - | S | - | 2 (none) | 1 | W0 R1 (liveApi.ts); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `paper_trade_events` | id | - | N / N | 0 | twins_ci | none | SI | - | S | - | 2 (none) | 1 | W0 R2 (notificationsApi.ts, service.ts); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `paper_trades` | id | - | N / N | 0 | twins_ci | none | SIU | - | S | - | 3 (none) | 1 | W0 R3 (liveApi.ts, notificationsApi.ts +1); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `risk_approval_cards` | id | created_by | N / N | 0 | twins_ci | none | SI | - | SI | S | 3 (none) | 2 | W0 R1 (db.ts); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `risk_approvals` | id | - | N / N | 0 | twins_ci | none | S | - | S | - | 3 (none) | 2 | W0 R3 (liveApi.ts, notificationsApi.ts +1); drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `risk_decisions` | id | created_by | N / N | 0 | twins_ci | none | SI | - | S | - | 9 (none) | 5 | W0 R0; drizzle 14 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `shadow_observations` | id | - | N / N | 0 | twins_ci | none | SI | - | S | - | 2 (none) | 0 | W0 R0; drizzle 1 files | MEDIUM (operator capital, approvals) | service-key / approval-bot only (class B) | class B - single operator book; R2 closure D-R2-1: platform role (read) + system role (legacy cycle); the session runtime role holds NONE |
| `signal_validations` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | - | 4 (none) | 1 | W0 R0; drizzle 4 files | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `signals` | id | - | N / N | 0 | twins_ci | SIU | SIU | - | S | - | 4 (none) | 2 | W0 R0 | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `stop_loss_validations` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | - | 5 (none) | 2 | W0 R1 (riskDecisions.ts); drizzle 8 files | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |
| `telegram_messages` | id | - | N / N | 0 | twins_ci | SI | SI | - | S | S | 4 (none) | 1 | W0 R8 (adminObservability.ts, index.ts +6); drizzle 15 files | LOW-MEDIUM (raw channel text in telegram_messages) | platform-global (class A) | class A |

### UNRESOLVED_OWNERSHIP (0)

| Table | PK | Ownership column | RLS / FORCE | Policies | Owner | API role | System role | Auth role | Platform role | Bot | Indexes (user-led) | FKs | Consumers (non-test source) | Sensitivity | Cross-user access intended | Note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|


## Invariants this matrix relies on (all tested)

| Invariant | Test |
|---|---|
| Every table with `user_id` is FORCE RLS, except `user_sessions` and `twins_txn_identity`. | `tests/integration/database/stage02.test.ts` (existing) |
| Every account-owned table without `user_id` is protected through its account. | `stage02.test.ts` (existing) |
| Every policy on a forced table is canonical or is one of 9 reviewed exceptions. Door-role policies name only NOLOGIN, non-bypass roles with no members. | `r2TenancySweep.test.ts` [STRUCTURAL] |
| Every FK between two owner tables carries the owner column, except the trigger-guarded `outcome_attributions.supersedes_id`. | `r2TenancySweep.test.ts` [FK OWNERSHIP] |
| No runtime role holds DELETE or TRUNCATE on any owner table. | `r2TenancySweep.test.ts` |
| The operator-book tables (class B) are referenced only by the 3 service-key modules and no database store; those modules and the admin feed run on the platform pool; the session runtime role holds none of the book (R2 closure D-R2-1). | `tests/unit/security/legacyBoundary.test.ts`, `r2LegacyIsolation.test.ts` |
| `user_decisions.risk_decision_id` and `trade_outcomes.paper_trade_id` are NULL on every row, the decision door cannot set them, and no runtime role can write `orders` (R2 closure correction: owner-run legacy fixtures do write `orders` citing a legacy decision). | `r2TenancySweep.test.ts` [LEGACY BOUNDARY] |
