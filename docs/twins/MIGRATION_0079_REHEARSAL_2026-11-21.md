# Migration 0079 rehearsal on a restored copy (21 November 2026)

**Update, 06:29 UTC: deployed to `localhost:3300` (owner: "Yes, deploy 0079"); see section 7. Sections 1 to 6 describe the rehearsal as it was run.**

During this rehearsal (owner: "Yes, rehearse 0079"), migration `0079_web_intelligence` (Web Intelligence, ADR-025) was applied **only to a scratch copy** of the persistent database, in a separate throwaway PostgreSQL container that was removed afterwards. The rehearsal itself did **not** change the persistent database or restart `localhost:3300` (no `up`, `build-frontend` or restart); the deployment that followed is section 7. During the rehearsal the live instance was only **read**: `pending-migrations`, `backup` (`pg_dump`), and SELECT statements on `pg_roles` and the table grants to compare with the copy.

## 1. Source

| Item | Value |
|---|---|
| Pending-migrations proof (live, 04:52 UTC) | applied 79 of 80, none different from its repository file, pending exactly `0079_web_intelligence` |
| File | fresh backup `~/.twins-local/local/backups/twins-local-20261121T045238Z.dump` (1 473 326 bytes), taken for this rehearsal with `twins-local.sh backup` |
| Integrity | SHA-256 checked against the `.sha256` beside it: OK |
| Head in the file | 79 migrations, the live head; nothing had to be applied before 0079 |
| Vault key | not in the backup; no credential was opened |

## 2. Scratch container

`twins-pg-w79-rehearsal`: `postgres:16-alpine`, the same image id as the live container (`sha256:aa6cb33c…`, PostgreSQL 16.15), on `127.0.0.1:55493`. The twelve other `twins*` roles were created with the attributes read from the live `pg_roles`: runtime roles (`twins_app`, `twins_auth`, `twins_platform`, `twins_system`) LOGIN NOINHERIT; door and helper roles NOLOGIN NOINHERIT; none bypasses row security; no role memberships. `twins_owner` is the superuser, as on the instance. Passwords were throwaway and existed only in that container.

| Step | Result |
|---|---|
| `pg_restore --exit-on-error` | exit 0 |
| The repository's drizzle migrator **as `twins_owner`**, in the launcher's environment (`NODE_ENV=production`, `APP_ENV=staging`, paper only) | exit 0, `[database] migrations applied` |
| The launcher's role scripts, in its order (app for `twins_app` and `twins_system`, system, auth, platform) | exit 0 |
| Migrator and role scripts **run a second time** (what every later `up` does) | exit 0; fingerprint identical to the first run |

## 3. Before → after (0078 head → 0079)

| Object | Before | After | Accounted for by |
|---|---|---|---|
| Migrations | 79 | 80 | 0079; its recorded hash `2ea908e4…` equals the file's SHA-256 |
| Tables | 191 | 195 | `web_source_rule_versions`, `web_crawl_jobs`, `web_page_observations`, `web_source_state` (owner `twins_owner`) |
| Columns | 2 350 | 2 425 | +75, all in the four new tables |
| Constraints | 1 278 | 1 339 | keys, owner-carrying composite foreign keys and CHECKs of the new tables |
| Indexes | 526 | 542 | +16: 4 primary keys; `web_rules_one_approved`, `web_rules_one_draft`, `web_rules_version_unique`, `web_rules_id_user_unique`; `web_jobs_one_open`, `web_jobs_idem_unique`, `web_jobs_id_user_unique`, `web_jobs_due_idx`, `web_jobs_lease_idx`, `web_jobs_instance_idx`; `web_obs_job_idx`, `web_obs_url_idx` |
| Policies | 114 | 122 | 4 owner-only policies (`twins_bound_user_id()`), 3 door policies on the new tables, 1 read-only door policy `integration_instances_web_door` on the existing `integration_instances` |
| Functions | 189 | 192 | `twins_web_guard` (trigger function); doors `twins_web_due_sources(integer)` and `twins_web_reconcile(integer, integer)`: SECURITY DEFINER, owned by `twins_web_door`, `search_path = pg_catalog, pg_temp` |
| Triggers | 358 | 365 | guard and no-truncate triggers on the new tables; `web_page_observations_no_update_delete` (append-only) |
| Roles | 13 | 14 | `twins_web_door` (NOLOGIN, NOINHERIT, NOSUPERUSER, NOBYPASSRLS, no CREATEROLE / CREATEDB) |
| Tables with RLS enabled / forced | 84 / 83 | 88 / 87 | the four new tables, enabled and FORCED |
| Event triggers | 1 | 1 | unchanged |

**Removed or altered: nothing**, in every category compared: migrations, roles, tables, columns, constraints, indexes, policies, functions (definition hashes), triggers, table / column / function / schema grants, role memberships.

**Grants added:**
- On the four new tables only: `twins_app` and `twins_system` SELECT, INSERT, UPDATE on rule versions, jobs and source state, and SELECT, INSERT on observations (no UPDATE: they are append-only); `twins_web_door` SELECT, UPDATE on jobs and SELECT on source state. (The role scripts' generic rule; the guard triggers refuse what the grants alone would allow.)
- Column SELECT for `twins_web_door` on six columns of `integration_instances` (`id`, `user_id`, `provider_id`, `admin_state`, `config_state`, `disconnected_at`; no credential, configuration or name) and four columns of `web_source_rule_versions`; USAGE on schema `public`.
- EXECUTE on the two doors: only `twins_web_door` (owner) and `twins_system` (granted by the role script). `twins_app`, `twins_auth`, `twins_platform` and `twins_usage_reader`: none; PUBLIC revoked. `twins_web_guard` keeps the default PUBLIC EXECUTE that every existing guard has (`twins_ai_guard`, `twins_telegram_guard`): a trigger function cannot be called directly.

**Grants on existing tables: unchanged.** The first comparison showed 16 existing tables (for example `users`, `account_requests`, `audit_chain_heads`) gaining explicit owner grants. That is a restore artefact, not 0079: `pg_dump` leaves out an ACL that equals the owner's default, and the role scripts then write it out again. Compared with the live database's own grants (read with a SELECT), the copy after 0079 is **identical on every pre-existing table** (2 176 grant lines).

**Rows:** every pre-existing table identical in count and content hash, except:

| Table | Before | After | Why |
|---|---|---|---|
| `drizzle.__drizzle_migrations` | 79 | 80 | 0079 |
| `audit_events` | 662 | 669 | the 662 earlier rows are byte-identical (re-hashed on their own); 7 new rows written by the database's own DDL watch (actor `system`): `ddl.create_trigger` ×4 and `ddl.alter_table` ×3, each naming only a new `web_*` table |
| `audit_chain_heads` | 32 | 32 | the head follows those 7 rows |
| the four new tables | — | 0 | created empty |

## 4. Behaviour on the copy

| Check | Result |
|---|---|
| `web-crawler` connections in the live data | 0: after deployment nothing crawls until an administrator adds a website (and crawling is switched on) |
| As `twins_system` (rolled back): `twins_web_due_sources(50)` / `twins_web_reconcile(300, 50)` | 0 rows / 0 actions |
| As `twins_app`: calling `twins_web_due_sources` | permission denied |
| As `twins_system`: TRUNCATE `web_page_observations` | permission denied |
| As `twins_app` with no user bound: rows visible in the four tables | 0, 0, 0, 0 |
| The instance's own `verify-db` suite, run against the copy | **45 PASS, ALL CHECKS PASSED**: 80 of 80 migrations; each of the four runtime roles "holds exactly its boundary"; 87 tables FORCED, the only unforced one being the reviewed `twins_txn_identity` |

## 5. Conclusion

**Applying 0079 to the persistent database would add four empty owner-only tables, one door role, two worker-only doors and a guard function with their grants, policies and triggers, a read-only door policy and column grants on `integration_instances`, and seven DDL audit rows. No existing row, grant, policy, function or role changes.** This matches `tests/integration/database/migrationUpgrade0079.test.ts` on synthetic data. Fingerprints (before/after inventories, grant lists and per-table row hashes: names and hashes only, no row content) and the `verify-db` output are in the session notes folder as `r79-before.tsv`, `r79-after.tsv` and `r79-verify-db.txt`.

**Not covered by this rehearsal:** rows written to the live instance after 04:52 UTC (the structure is identical); the API and worker start-up checks (they use the same checkers as `verify-db` and run at `up`); the frontend build; `playwright` for browser mode (a separate approval).

## 6. Deployment plan (carried out in section 7)

1. `twins-local.sh pending-migrations` → exactly `0079_web_intelligence`.
2. `twins-local.sh backup` immediately before (the rollback point); optionally a second rehearsal on that file, as for 0077 and 0078.
3. `twins-local.sh build-frontend`, then `up` (applies 0079, re-applies the role scripts; the crawl worker stays OFF unless `twins-local.sh web-crawl on --reason "…"` was run).
4. `twins-local.sh verify-db`; live fingerprint before → after, expected to differ exactly as section 3 plus what every `up` changes (`ops_process_heartbeats`, `twins_txn_identity`).

## 7. Deployment (21 November 2026, owner: "Yes, deploy 0079")

**Deployed to `localhost:3300` at 06:29 UTC.** The live change matched the rehearsal exactly.

| Step | Result |
|---|---|
| Pre-deploy gate | `npm run typecheck` exit 0; no code changed in the working tree since 01:02 UTC (only these documents) |
| `pending-migrations` (06:27 UTC) | applied 79 of 80, none different from its repository file, pending exactly `0079_web_intelligence`; `web-crawl status`: off |
| Rollback backup | `twins-local-20261121T062732Z.dump`, 1 474 198 bytes, SHA-256 checked |
| Second rehearsal, on that backup | restore, migrator and role scripts exit 0; before → after **structurally identical** to the first rehearsal (378 delta lines, same rows changed: migrations 79 → 80, `audit_events` 662 → 669, chain head); container and its volume removed |
| Live data between the two backups (04:52 → 06:27) | only worker activity: `learning_job_runs` 453 → 472, `ops_process_heartbeats`, `twins_txn_identity` |
| Live fingerprint before (read-only) vs the rehearsed copy | structure identical except two `pg_dump` round-trip artefacts on the copy: the owner grants of section 3, and five CHECK constraints written with `BETWEEN` (`ai_budget_policy_tokens`, `ai_budget_policy_pause_reason_check`, `ai_budget_policy_override_reason_check`, `market_data_checks_providers_check`, `trader_policies_sources_check`) whose re-parsed text has different brackets; same meaning |
| `build-frontend`, then `up` | both exit 0; build 06:28:50 → 06:29:12; `up` 06:29:22 → 06:29:29 UTC; **80 of 80 migrations**; API, worker and frontend restarted; scheduler not started; agents and paper pipeline as before (ON) |
| `verify-db` (live) | **ALL CHECKS PASSED** (45) |
| Live fingerprint, before → after | **identical to the rehearsed delta** (tables 191 → 195, columns 2 350 → 2 425, indexes 526 → 542, policies 114 → 122, functions 189 → 192, triggers 358 → 365, roles 13 → 14, RLS 84 / 83 → 88 / 87); the only other line is the fingerprint script's own temporary function, which sits in a different `pg_temp` schema per session. Nothing removed or altered. Migration 80's recorded hash = the file's SHA-256 `2ea908e4…2d791127` |
| Live rows, before → after | `drizzle.__drizzle_migrations` 79 → 80; `audit_events` 662 → 669 (in the last 30 minutes only `ddl.alter_table` ×3 and `ddl.create_trigger` ×4, each naming a new `web_*` table or trigger); `audit_chain_heads` head follows; the four new tables 0 rows. As every `up` does: `ops_process_heartbeats` 55 → 57, `twins_txn_identity`, one `learning_job_runs` row from the restarted worker, and `user_sessions` (one signed-in session's last-seen time; the 22 session ids identical) |
| HTTP smoke, no session | API `/web/sources` and `/web/queue` 401; BFF `/api/session/web/sources` and `/web/queue` 401; `/integrations` redirects to sign-in; API health ok (staging, paper, live trading off) |
| Logs since the restart | API and frontend 0 warnings / errors; worker 1 warning, the standing note that 9 optional data providers are not configured; no key-shaped string in any log. The worker created no crawl queue, worker or loop (crawling off) |

**After deployment:**
- Crawling stays **off**: an administrator can add a website, preview it and approve its rules, and "Crawl now" queues a job that waits. Nothing is fetched from the internet until `twins-local.sh web-crawl on --reason "…"` and an `up`.
- Browser-mode rules: `playwright@1.65.0` was added to `packages/webintel` after this deployment (owner: "Yes, add Playwright"; no browser downloaded). It is imported when first needed, so no restart was required.
- To return to the pre-0079 state, restore `twins-local-20261121T062732Z.dump` (0079 is forward-only, like every migration here).
