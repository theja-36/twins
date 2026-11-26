# Migration 0080 rehearsal on a restored copy (21 November 2026)

Migration `0080_web_governance` (website governance, Phase 2, ADR-026) was applied **only to a scratch copy** of the persistent database, in a separate throwaway PostgreSQL container. The rehearsal did **not** change the persistent database or restart `localhost:3300`. The deployment is a separate step: **deployed to `localhost:3300` at 11:38 UTC (section 6).**

## 1. Source

| Item | Value |
|---|---|
| Pending-migrations proof (live, 11:02 UTC) | applied 80 of 81, none different from its repository file, pending exactly `0080_web_governance` |
| File | fresh backup `~/.twins-local/local/backups/twins-local-20261121T110256Z.dump` (1 524 130 bytes), taken with `twins-local.sh backup` |
| Integrity | SHA-256 checked against the `.sha256` beside it: OK |
| Head in the file | 80 migrations, the live head |
| Vault key | not in the backup; no credential was opened |

## 2. Scratch container and runs

`twins-pg-w80-rehearsal`: `postgres:16-alpine` on `127.0.0.1:55494`, with the thirteen other `twins*` roles created with the live attributes (runtime roles LOGIN NOINHERIT; door and helper roles, including `twins_web_door`, NOLOGIN NOINHERIT; none bypasses row-level security). Script: `rehearse.sh` in the session scratchpad (refuses to touch `twins-pg-local`).

| Step | Result |
|---|---|
| `pg_restore --exit-on-error` | exit 0 |
| The repository's drizzle migrator **as `twins_owner`**, in the launcher's environment (`NODE_ENV=production`, `APP_ENV=staging`, paper only) | exit 0 |
| The launcher's role scripts, in its order (app for `twins_app` and `twins_system`, system, auth, platform) | exit 0 |
| Migrator and role scripts **run a second time** (what every later `up` does) | exit 0; fingerprint identical to the first run |
| The instance's own `verify-db`, run against the copy | **45 PASS, 0 FAIL** |

**The first rehearsal found a defect, fixed before this record.** The new guard triggers were created with PostgreSQL's default firing mode (`O`, origin), while 0079 had made `web_rules_guard` fire `ALWAYS` (`A`, also under `session_replication_role = replica`). Replacing it would have weakened that guard. 0080 now ends with `ENABLE ALWAYS` for all eleven of its triggers (the two guards, the two audit triggers and the seven policy / history triggers), `migrationUpgrade0080.test.ts` asserts it, and the rehearsal was run again on the same backup: every 0080 trigger shows `enabled=A`. The recorded hash of the final file is `f2616d1f…` (its SHA-256).

## 3. Before → after (0079 head → 0080)

| Object | Before | After | Accounted for by |
|---|---|---|---|
| Migrations | 80 | 81 | 0080; recorded hash `f2616d1f3c5b…` equals the file's SHA-256 |
| Tables | 195 | 197 | `web_governance_policy` (one row) and `web_governance_policy_history` (owner `twins_owner`) |
| Columns | 2 425 | 2 444 | +19: 6 + 5 in the two new tables; `news_source_approvals.revoked_at`, `revoked_by`, `revocation_reason`; `web_source_rule_versions.site_start_url`, `site_allowed_domains`, `invalidated_at`, `invalidated_by`, `invalidation_reason` |
| Constraints | | | new: `news_appr_revoked`, `news_appr_revocation_reason_check`; `web_rules_site_start_check`, `web_rules_site_domains_check`, `web_rules_invalidated_check`, `web_rules_invalidation_reason_check`; the policy tables' keys and checks. Replaced: `web_rules_status_check` (adds `INVALIDATED`) and `web_rules_decided_check` (a draft is undecided; a decided version names who and when) |
| Indexes | 542 | 544 | the two new primary keys |
| Policies | 122 | 128 | policy read / owner update; history read (active administrators) / insert (the trigger's own row); `web_rules_admin_read` and `web_rules_admin_decide` on rule versions (an active administrator, through `twins_web_bound_admin()`) |
| Functions | 192 | 200 | trigger functions `twins_news_approval_guard`, `twins_web_rules_guard`, `twins_web_governance_guard`, `twins_web_governance_history_guard`, `twins_web_governance_record`, `twins_web_governance_audit`; SECURITY DEFINER `twins_web_bound_admin()` (owner `twins_owner`) and the review door `twins_web_review_sites()` (owner `twins_web_door`), both `search_path = pg_catalog, pg_temp`, PUBLIC revoked |
| Triggers | 365 | 373 | `news_approvals_guard` and `web_rules_guard` replaced by stricter ones (still `ALWAYS`); new `news_approvals_audit`, `web_rules_audit`, and five policy / history triggers; all `enabled=A` |
| Roles | 14 | 14 | unchanged |
| Tables with RLS enabled / forced | 88 / 87 | 90 / 89 | the two new tables, enabled and FORCED |
| Event triggers | 1 | 1 | unchanged |

**Removed:** only the two replaced CHECK constraints and the two replaced triggers above. Old guard functions stay in use elsewhere (`twins_news_guard` on 3 triggers, `twins_web_guard` on 6).

**Grants added:**
- New tables: `twins_app` / `twins_system` SELECT, INSERT, UPDATE on the policy, SELECT, INSERT on the history (the role scripts' generic rule; triggers and policies refuse everything except the platform owner's policy change).
- `twins_web_door`: column SELECT on `integration_instances.name` and `.config` (read by the review door only, for active administrators), EXECUTE on `twins_is_active_admin(uuid)` and `twins_web_bound_admin()`.
- EXECUTE on `twins_web_review_sites()` and `twins_web_bound_admin()`: `twins_app`, `twins_system` (role scripts), `twins_web_door`. `twins_auth`, `twins_platform`: none.
- The new trigger functions keep the default PUBLIC EXECUTE every existing guard has (92 functions live); a trigger function cannot be called directly, and none is SECURITY DEFINER.

**Grants on existing tables: unchanged.** As in the 0079 rehearsal, 16 existing tables show explicit owner grants after the role scripts that the restored copy lacked before: a `pg_dump` round-trip artefact. Compared with the live database's own grants (read with a SELECT at 11:08 UTC), the migrated copy has exactly the live grants plus the new ones above. Six CHECK constraints differ from live only by brackets that `pg_dump` adds (`ai_budget_policy_tokens`, `…_pause_reason_check`, `…_override_reason_check`, `market_data_checks_providers_check`, `trader_policies_sources_check`, `web_obs_url_check`; same definitions).

**Rows:** every pre-existing table identical in count and content hash, except:

| Table | Before | After | Why |
|---|---|---|---|
| `drizzle.__drizzle_migrations` | 80 | 81 | 0080 |
| `audit_events` | 685 | 692 | 7 rows from the database's own DDL watch: `ddl.alter_table` ×2, `ddl.create_function` ×2, `ddl.create_trigger` ×3 |
| `audit_chain_heads` | 32 | 32 | the head follows those rows |
| `web_governance_policy` | — | 1 | `require_second_admin = true`, version 1, reason "initial policy (migration 0080)" |
| `web_governance_policy_history` | — | 1 | the same version 1 |
| `news_source_approvals`, `web_source_rule_versions` | 0 / 0 | 0 / 0 | the live data has no approval and no rule version, so the backfills (revoked approvals get `revoked_*` and their approver back from the audit trail; rule versions get their connection's website) touched nothing |

## 4. Behaviour on the copy

| Check | Result |
|---|---|
| Website connections in the live data | 1 (`money control`, off); 0 rule versions; 0 approval requests |
| As `twins_app`, no user bound (rolled back) | sees the 1 policy row; 0 history rows; `twins_web_review_sites()` 0 rows; `twins_web_bound_admin()` false |
| As `twins_app`: change the policy | 0 rows (only the platform owner) |
| As `twins_app`: write a history row | refused: "the website governance history is written only by a policy change" |
| As `twins_auth`: read the policy | permission denied |
| As `twins_platform`: call the review door | permission denied |
| `verify-db` against the copy | 45 PASS: 81 of 81 migrations; each runtime role "holds exactly its boundary"; 89 tables FORCED, the only unforced one being the reviewed `twins_txn_identity` |

## 5. Conclusion

**Applying 0080 to the persistent database adds two small owner-governed tables (the second-administrator policy, ON, and its history), revocation and website-identity columns, stricter guard triggers that fire ALWAYS, database-written audit rows for every approval and rule decision, an administrators' read path for rule versions and a read-only review door; it writes 7 DDL audit rows and the initial policy row. No existing row, grant, policy, function or role is lost.** This matches `tests/integration/database/migrationUpgrade0080.test.ts` on a synthetic 0079 database.

**Not covered:** rows written to the live instance after 11:02 UTC (the structure is identical); the API and worker start-up checks (they run at `up`); the frontend build.

## 6. Deployment (21 November 2026; owner directive "TWINS — PHASE 2", Part H: deploy after successful testing and rehearsal)

**Deployed to `localhost:3300` at 11:38 UTC.** The live change matched the rehearsal exactly.

| Step | Result |
|---|---|
| Pre-deploy gate | all suites green on the final code (integration on a fresh database, root and frontend unit, full Playwright 1 147 / 0, typecheck, lint: `WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md` §8); after them only documents changed |
| `pending-migrations` (11:37 UTC) | applied 80 of 81, none different from its repository file, pending exactly `0080_web_governance`; `web-crawl status`: off |
| Rollback backup | `twins-local-20261121T113722Z.dump`, 1 524 453 bytes, SHA-256 checked |
| Second rehearsal, on that backup | restore, migrator and role scripts exit 0; second run identical; `verify-db` 45 / 45 on the copy; before → after **structurally identical** to the first rehearsal (250 delta lines, same rows changed); container and its volume removed |
| Live data between the two backups (11:02 → 11:37) | only worker activity: `learning_job_runs` 528 → 534, `ops_process_heartbeats`, `twins_txn_identity`, `user_sessions` (last-seen times) |
| `build-frontend`, then `up` | both exit 0; build 11:37:46 → 11:38:05; `up` 11:38:05 → 11:38:14 UTC; **81 of 81 migrations**; API, worker and frontend restarted; scheduler not started; agents and paper pipeline as before (ON) |
| `verify-db` (live) | **ALL CHECKS PASSED** (45) |
| Live fingerprint, before → after | **identical to the rehearsed delta**, line for line, apart from the owner grants that only the restored copy lacked (section 3): tables 195 → 197, columns 2 425 → 2 444, indexes 542 → 544, policies 122 → 128, functions 192 → 200, triggers 365 → 373, roles 14 (unchanged), RLS 88 / 87 → 90 / 89. All eleven 0080 triggers `enabled=A` |
| Live rows, before → after | `drizzle.__drizzle_migrations` 80 → 81; `audit_events` 685 → 692 (in the last 10 minutes only `ddl.alter_table` ×2, `ddl.create_function` ×2, `ddl.create_trigger` ×3, actor `system`); `audit_chain_heads` head follows; `web_governance_policy` 1 row (second administrator required, version 1, no updater); history 1 row. As every `up` does: `ops_process_heartbeats` 59 → 61, `twins_txn_identity`. Every other table identical in count and content hash |
| HTTP smoke, no session | API health ok (staging, paper, live trading off); API `/web/sources`, `/admin/web-governance` (GET and POST), `/admin/web-rules`, `/admin/web-terms/history`, `/admin/news-approvals` 401; BFF `/api/session/admin/web-governance`, `/admin/web-rules`, `/admin/web-terms/history`, `/web/sources` 401, POST policy without a session 403; `/integrations` and `/admin/news-approvals` redirect to sign-in; the live build contains the policy panel, "Extraction rules waiting" and "Website terms decisions" |
| Logs since the restart | API and frontend 0 warnings / errors; worker 1 warning (the standing note that 9 optional data providers are not configured); no key-shaped string in any log |
| Crawling | still **off**: `web-crawl status` off; no crawl worker connected to Redis (only the opportunity, market and signal workers), the crawl queue has no jobs (only its meta key); 0 crawl jobs, 0 fetched pages; the one website connection (`money control`) is DISABLED, with 0 terms requests and 0 rule versions |
| Live trading | off (`liveTradingEnabled: false`, paper mode) |

To return to the state before 0080, restore `twins-local-20261121T113722Z.dump` and run the earlier code (0080 is forward-only, like every migration here). Nothing was committed or pushed.
