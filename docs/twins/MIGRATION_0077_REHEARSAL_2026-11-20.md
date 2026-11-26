# Migration 0077 rehearsal on a restored copy (20 November 2026)

Migration `0077_openrouter_ai_gateway` (D49) was applied **only to a scratch copy** of the persistent database, in a separate throwaway PostgreSQL container that was removed afterwards. It was **not** applied to the persistent database, and `localhost:3300` was not touched at all: no backup was taken from it, nothing was read from its containers, no `up`, `build-frontend` or restart.

## 1. Source

| Item | Value |
|---|---|
| File | `~/.twins-local/local/backups/twins-local-20261120T164407Z.dump` (the rollback backup taken immediately before 0076 was deployed at 16:44 UTC) |
| Integrity | SHA-256 checked against the `.sha256` beside it: OK |
| Why this file | it is the newest existing copy of the instance's data; using it avoids touching the live instance. It holds 76 migrations, so 0076 (already deployed) was applied first to reach the live head, then 0077. Rows written to the live instance after 16:44 UTC are not in it; the structure is identical. |
| Vault key | not in the backup; no credential was opened |

## 2. Scratch container

`twins-pg-d49-rehearsal` (`postgres:16-alpine`) on `127.0.0.1:55492`. The 13 `twins*` roles named in the dump were created by name (door roles NOLOGIN, NOBYPASSRLS, NOINHERIT; `twins_owner` a superuser, as on the instance where it owns the DDL event trigger; throwaway password only in the container). `pg_restore --exit-on-error`: exit 0. The repository's drizzle migrator ran **as `twins_owner`**, then the launcher's role scripts in its order (app for `twins_app` and `twins_system`, system, auth, platform): exit 0, no error.

## 3. Before → after (0076 head → 0077)

| Object | Before | After | Accounted for by |
|---|---|---|---|
| Migrations | 77 | 78 | 0077 |
| Tables | 185 | 187 | `ai_budget_policy`, `ai_gateway_state` |
| Columns | 2 344 | 2 389 | +45: routes 6, runs 5, usage 4, reservations 1, policy 17, gateway state 12 |
| Indexes | 513 | 518 | 2 primary keys, `ai_runs_parent_idx`, `ai_usage_records_model_idx`, `ai_budget_task_idx` |
| Policies | 111 | 113 | the gateway door's SELECT policies on `integration_instances` and `integration_credentials` |
| Functions | 175 | 181 | `twins_ai_reserve_policy`, `twins_ai_spend_summary`, `twins_ai_agent_spend`, `twins_ai_usage_analytics`, `twins_ai_recent_requests`, `twins_ai_gateway` (`twins_ai_guard` replaced in place) |
| Triggers | 344 | 348 | guard + no-truncate on each new table |
| Roles | 14 | 15 | `twins_ai_gateway_door` (NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOINHERIT) |
| Tables with forced RLS | 83 | 83 | the two new tables are platform singletons without user data (guarded by trigger) |
| Table grants | 2 113 | 2 141 | owner on the new tables; `twins_app`/`twins_system` SELECT, INSERT, UPDATE on them (the role script's generic rule; INSERT is refused by the guard); `twins_budget_door` SELECT on `ai_budget_policy`, `ai_task_routes` |
| Function grants | 381 | 400 | EXECUTE on the six new functions for `twins_app`, `twins_system` and their owning door roles; `twins_is_super_admin` for the gateway door |

**Rows:** every table identical (count and content hash) except: `ai_budget_policy` +1 (the directive's policy), `ai_gateway_state` +1 (empty facts), `ai_task_routes` 9 → 15 (six new disabled task rows; the nine existing rows are byte-identical in every pre-existing column), `audit_events` +2 (`ddl.create_trigger` ×2 from the database's own DDL watch) and `audit_chain_heads` (follows those rows). Every existing grant is unchanged.

**On the copy:** seeded policy 10 / 9 / 1 / 2.25 / 0.30 / 0.02 / 0.05, version 1; 0 of 15 routes enabled; the nine directive allowances add up to 9.00. Under the runtime role with the platform owner bound: `twins_ai_gateway()` returns 0 rows (no OpenRouter connection exists yet), `twins_ai_spend_summary()` 0, the policy is readable. The instance has **no AI models, runs, usage or reservations** and **one Anthropic connection** (disabled, no credential, an administrator's): after deployment it is shown as "a provider this server no longer offers" and can be disconnected.

**Applying 0077 to the persistent database would therefore add: two singleton tables with their rows, six disabled task routes, new nullable columns, six doors and one door role, and two DDL audit rows. Nothing else.** Fingerprints (before/after inventories and row hashes) are kept in the session notes folder.

## 4. Deployment (20 November 2026, owner: "Yes, deploy 0077")

| Step | Result |
|---|---|
| Pending-migrations proof | 77 of 78 applied, none changed, pending exactly `0077_openrouter_ai_gateway` |
| Fresh backup (rollback point) | `twins-local-20261120T203731Z.dump` (1 395 903 bytes, SHA-256 checked) |
| Second rehearsal on that fresh backup (throwaway container, removed) | identical to section 3: +2 tables, +45 columns, +5 indexes, +2 policies, +6 functions, +4 triggers, +1 role, 47 grants added, 0 removed; rows changed only in the new singletons, `ai_task_routes` (nine existing rows unchanged), `audit_events` (+2 `ddl.create_trigger`) and `audit_chain_heads` |
| `build-frontend` then `up` | both exit 0 at 20:39 UTC; 78 of 78 migrations; API, worker and frontend restarted; scheduler not started |
| `verify-db` | ALL CHECKS PASSED (45 checks) |
| Live fingerprint, before → after (hashes and ids only, read with SELECT statements) | exactly the rehearsed changes; migration 78's recorded hash `06d6cb1d…` equals the file's SHA-256; containers, volumes and the vault key unchanged; also changed, as every `up` does: `ops_process_heartbeats` (+2), `twins_txn_identity` (the bind door's transient row) |
| Smoke | API health ok; `/admin/ai/overview` 401 without a session (API and BFF); `/admin/ai` redirects to sign-in; 0 error or warning log lines in API, worker and frontend since the restart |

**Found on the live data at deployment (no action taken):** the OpenRouter connection on the instance (created 17:14 UTC, enabled, authenticated, one active key; its catalogue refresh at 17:17 UTC wrote 423 OpenRouter model rows, all unreviewed) belongs to the administrator account that is **not** the platform owner. Under D49 only the platform owner's connection is THE gateway, so `/admin/ai` reports "not connected" and that administrator can read but not change AI settings, until either the platform owner account connects OpenRouter or the owner decides otherwise. No AI run, approval or route existed, so nothing in use changed.
