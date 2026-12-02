# Gate review: migrations 0103-0106 on the live database

- **Date:** 2 Dec 2026. Read-only review.
- **Repository:** worktree p5-step37 at HEAD `ee359f7`.
- **Live database:** `twins_local` (container `twins-pg-local`, PostgreSQL 16), queried only with read-only catalog and count SELECTs.
- **What was not done:** nothing was built, started, migrated, granted or written. No test was run. The test results quoted below come from the repository's own documents.

## Verdict

**CONDITIONAL GO.** Migrations 0103-0106 are safe to apply to the live data:

- No statement can fail on an existing live row.
- No business row is changed.
- No financial risk policy value is touched.
- The new migration guard will accept the plan.

Apply them only under the conditions in §6. The two hard conditions are:

1. **Re-pin the backend first.** The launcher runs the pinned copy `~/.twins-local/backend`, which is still `3a7ebea`. Without `build-backend` at `ee359f7`, `up` applies nothing.
2. **Take a fresh backup immediately before.** `up` does not take one.

Strongly recommended: stop the services before migrating. `up` migrates and re-runs the role scripts while the old `3a7ebea` processes are still running.

**Rollback = restore the backup.** Running `3a7ebea` against a database at 0106 without a restore is not supported: platform-policy approvals would be refused (see §5).

## 1. Facts read from the live database

| Item | Live value |
|---|---|
| `drizzle.__drizzle_migrations` | 103 rows (ids 1-103) |
| Newest `created_at` | `1797419831288` (= journal `when` of 0102) |
| Hashes of 0000-0102 | All 103 recorded hashes equal SHA-256 of the repository files. All 103 `created_at` equal the journal `when` values. 0 mismatches. `git diff 3a7ebea..HEAD` adds only 0103-0106 and 4 journal entries. |
| Journal (repository) | 107 entries, `idx` 0..106, `when` strictly increasing |
| Pending `when` values | 0103 `1797423431288`, 0104 `1797430631288`, 0105 `1797434231288`, 0106 `1797437831288`. All are greater than 1797419831288. |
| Pending file SHA-256 | Full values in §7 |
| `paper_orders` / `paper_fills` | 0 / 0 rows (48 kB / 24 kB) |
| `twins_txn_identity` (UNLOGGED) | 1 row, `via = 'SYSTEM'` |
| `audit_events` | 1,037 rows (904 kB) |
| `trader_notifications` / `…_deliveries` / `distribution_reassignments` | 0 / 0 / 0 |
| `emergency_position_policies` / `management_policies` / `distribution_auto_release_policies` | 0 / 0 / 0 |
| `event_blackout_windows` / `agent_definitions` / `news_sources` / `strategy_playbooks` / `learning_versions` | 0 / 13 / 2 / 0 / 0 |
| `trader_telegram_links` | 0 rows |
| `twins_trader_bot_source()` | 0 rows (no trader bot running) |
| Open `ops_alerts` | 7: `ops.data.feed_stale` ×6, `ops.backup.status_unavailable` ×1. No `security.*` alert is open. |
| Administrators | 1 platform owner (super admin, active); 2 active admins; 2 traders |
| Constraints today | `paper_orders_type_check` validated: MARKET/LIMIT only. `twins_txn_identity_via_check` validated: SESSION/SYSTEM. |
| Objects 0103-0106 create | None exist yet: 0 functions, 0 tables, no `stop_price` column. |
| Every precondition object | Present (§2) |
| Roles | `twins_owner` (superuser, BYPASSRLS, runs migrations). Runtime roles: `twins_app`, `twins_system`, `twins_auth`, `twins_platform`. `twins_trader_bot` does not exist yet. |
| Server settings | `lock_timeout = 0`, `statement_timeout = 0` (server default), `deadlock_timeout = 1s` |
| Sessions at review time | `twins_app` idle 1, `twins_system` idle 3. No idle-in-transaction session, no long transaction. |
| Host disk | 12 GiB free (94% used). Above the launcher's WARN line of 10 GiB, but only just. |

## 2. Per-migration review

All four run in **one transaction** with every other pending migration: drizzle's migrator wraps the whole pending set in one transaction. `migrateWithRetry` retries only on a deadlock (40P01), and the full rollback makes the retry safe.

Consequences of the single transaction:

- A failure anywhere rolls back all four. A partial state is impossible.
- None of the files is idempotent on its own (`CREATE TABLE` / `CREATE FUNCTION` without `IF NOT EXISTS`). That does not matter, because a migration is never recorded without its DDL.
- Every lock taken is held **until the whole batch commits**, not just until the end of its own statement.

### Migration summary

| | **0103_stop_entry_orders** | **0104_options_contract_master** | **0105_security_review_fixes** | **0106_security_role_and_platform_guards** |
|---|---|---|---|---|
| **Objects** | `paper_orders.stop_price numeric` (nullable, no default). `paper_orders_type_check` dropped and re-added WIDER (MARKET, LIMIT, STOP, STOP_LIMIT; NULL-safe). Functions `twins_paper_order_stop_fixed`, `twins_paper_fill_stop_entry_guard`. Triggers `paper_orders_stop_price_fixed` (BEFORE UPDATE), `paper_fills_stop_entry_guard` (BEFORE INSERT). | Tables `options_contract_master_imports`, `options_contract_master` (FKs to `users`, self, imports). 2 indexes. Function `twins_contract_master_import_guard`. 6 triggers: guard, 2× no_update_delete, 2× no_truncate, sealed. RLS enabled and forced, 4 policies. | `twins_txn_identity_via_check` replaced (adds `TELEGRAM_LINK`). 3 SECURITY DEFINER doors: `twins_bind_telegram_link`, `twins_telegram_active_link_identities`, `twins_trader_bot_credential`, each `REVOKE ALL … FROM PUBLIC`. Policies dropped and recreated with the same names: `trader_notifications_admin_read`, `trader_notification_deliveries_admin_read`, `distribution_reassignments_read`, `audit_events_read`, `audit_events_insert`. `twins_security_rebaseline(...)`. `UPDATE ops_alerts` (see data). | `REVOKE EXECUTE` of the 3 doors from 0105 plus the 3 doors from 0101 (`twins_telegram_link_redeem`, `_link_for_chat`, `_active_links`) FROM `twins_app` (if the role exists). Functions `twins_platform_policy_guard`, `twins_platform_table_guard` (invoker, fixed search_path). 8 BEFORE triggers, each `ENABLE ALWAYS`: 3 policy tables (INSERT), 5 platform tables (INSERT/UPDATE/DELETE). |
| **Depends on** | 0038 (paper tables, type check), 0102 | 0010 `twins_audit_forbid_change`, 0049 `twins_bound_user_id`, 0067 `twins_quant_sealed` (`CREATED_HERE` mode present), `users` | 0049, 0071 `twins_is_super_admin`, 0075 `twins_manages_trader` / `users.owner_admin_id`, 0081 rebaseline, 0086-0088, 0101 links, 0102 `twins_trader_bot_source()`. All verified present, with matching column names and types. | 0049 `twins_bind_system_user`, 0098-0100 policy tables (`approved_by uuid` verified), 0101, 0105 |
| **Locks** (held to batch COMMIT) | ACCESS EXCLUSIVE on `paper_orders` (ADD COLUMN, DROP/ADD CONSTRAINT). SHARE ROW EXCLUSIVE on `paper_fills` (CREATE TRIGGER). | SHARE ROW EXCLUSIVE on `users` (FK creation), so writes to `users` wait (sign-in bookkeeping, account doors). New tables otherwise. | **ACCESS EXCLUSIVE on `twins_txn_identity`**, which every bound transaction reads and writes: all bound work by the running services queues behind it. ACCESS EXCLUSIVE on `audit_events`, `trader_notifications`, `trader_notification_deliveries`, `distribution_reassignments` (DROP/CREATE POLICY). | SHARE ROW EXCLUSIVE on the 8 tables (CREATE TRIGGER), then ACCESS EXCLUSIVE (ALTER TABLE … ENABLE ALWAYS TRIGGER). |
| **Expected duration on live volumes** | Validation scan of 0 rows: milliseconds | Milliseconds | Milliseconds. The rebaseline reads about 74 governed objects. | Milliseconds |
| **Can it fail on existing live rows?** | No. The new CHECK is validated (not NOT VALID) by one scan, and `paper_orders` has 0 rows. The upgrade test proves it also on populated MARKET/LIMIT rows (the engine never writes a LIMIT without a limit). | No (new tables) | No. The new via CHECK is validated against 1 row with `via='SYSTEM'`, which passes. Policies do not validate rows. | No. The triggers do not touch existing rows. `ENABLE ALWAYS` does not scan. |
| **Data changes** | None. No row is rewritten (catalogue-only ADD COLUMN). | None | `security_governed_objects` is deleted and re-inserted by `twins_security_rebaseline` (its intended path, guarded by a setting). `audit_events` gets appended rows: `ddl.*` from the DDL watch, `security.privileged_change` from the event trigger, `security.baseline_updated`. The `ops_alerts` UPDATE resolves only `security.privileged_change` / `security.integrity_failed` alerts with `first_seen_at >= now()`, which means only those raised inside this migration transaction. The 7 open alerts are untouched. | None, apart from `ddl.*` audit rows from the DDL watch (the statements name `event_blackout_windows`) |
| **Risk-policy impact** | None. PAPER only (`paper_orders_mode_check` unchanged). No live table and no broker. | None. Explicitly not `quant_sizing_terms`; nothing feeds sizing. | None | **No value changes.** It adds a guard: a new version of the emergency, management or auto-release policy can be appended only by the platform owner bound to the transaction, with `approved_by` = that owner. All 3 tables have 0 rows today. Existing triggers (`*_consecutive`, `*_no_update_delete`, `*_no_truncate`) are unchanged. |
| **Rollback** | Forward-only. In practice: restore the pre-deploy backup (§5). A down-migration is possible only while no STOP/STOP_LIMIT row exists. | Forward-only. Restore the backup. Nothing references the tables. | Forward-only. Restore the backup. | Forward-only. Restore the backup. Old role scripts would re-grant the 0101 doors to `twins_app`. |

**Governed objects (0081).** Only 0105 touches a governed table (`audit_events` policies). It re-records the baseline inside the same transaction, after 0103 and 0104. 0106 creates triggers and functions on non-governed tables only. Grants are not part of `twins_security_current()`, so the role scripts do not raise a privileged-change alert.

## 3. The migration guard and the hash check (`migrateGuard.ts`)

**`checkMigrationPlan` will pass:**

- `idx` values are 0..106.
- `when` is strictly increasing.
- Every journal entry has a file, and every file has a journal entry (107/107).
- Applied (103) is not more than the journal (107).
- Every pending `when` is greater than the newest applied `created_at` (1797419831288).
- No hash warnings, because all 103 applied hashes match the files.

**`checkMigrationResult` will pass** if the run completes: 107 rows, and the newest recorded hash is the SHA-256 of `0106_…sql`.

The launcher's `pending-migrations` would report: applied 103 of 107; changed: none; pending: 0103, 0104, 0105, 0106. This applies only after re-pinning; against the current pinned copy it reports 103 of 103 and nothing pending.

## 4. Role scripts: what changes for existing roles

`up` → `migrate_and_grant` runs, as the owner, with no single-transaction wrapper:

1. `app-role.sql` for `twins_app`, then for `twins_system`
2. `system-role.sql`
3. `auth-role.sql`
4. `platform-role.sql`
5. **new:** `app-role.sql` for `twins_trader_bot`, then `trader-bot-role.sql`
6. **new:** `readiness-role.sql` for `twins_app`

`pg_up` first creates `twins_trader_bot` (LOGIN, `NOBYPASSRLS`, password from the new Keychain item `pg-trader_bot` that `kc_ensure_hex` creates). Between `3a7ebea` and HEAD, only `app-role.sql` changed among the existing scripts; `system-`, `auth-` and `platform-role.sql` are unchanged.

| Role | Change |
|---|---|
| `twins_app` | **Loses** EXECUTE on `twins_telegram_link_redeem`, `twins_telegram_link_for_chat`, `twins_telegram_active_links` (today: granted). Never gets the 3 doors from 0105. Gains SELECT, INSERT on the 2 contract-master tables (generic append-only rule). **Gains** USAGE on schema `drizzle` and SELECT on `drizzle.__drizzle_migrations` (readiness). Keeps `twins_trader_bot_source()`, `twins_is_super_admin`, `twins_manages_trader`, `twins_bound_user_id`, SELECT on `users.owner_admin_id`; the new policies need all of these, and all are verified as held today. |
| `twins_system` | `app-role.sql` is also run for it, so it too loses the 3 doors from 0101 (today: granted; the worker does not use them). It gains the 2 new tables. `system-role.sql` re-grants `twins_bind_system_user` (needed by the SE-29 guard's system-class test). |
| `twins_auth`, `twins_platform` | Scripts unchanged. Both have INSERT on `audit_events`. The new `audit_events_insert` check calls `twins_bound_user_id()` (PUBLIC execute, verified) and reads `twins_txn_identity` (PUBLIC SELECT under its own RLS). Neither binds a session, so their inserts take the unbound branch and pass. Neither has SELECT on `audit_events` or the notification and reassignment tables, so the new read policies (which call `twins_is_super_admin` / `twins_manages_trader`) never run for them. |
| `twins_trader_bot` (new) | The runtime grants of `app-role.sql`, then: `twins_bind_session` / `twins_bind_system_user` revoked; `integration_credentials`, `telegram_connections`, `twins_ai_gateway`, webhook doors revoked; the 0101/0102/0105 bot doors granted. `NOINHERIT`, `statement_timeout 30s`. |

### Lock-out windows

`up` migrates and runs the role scripts **before** `stop_services`, so the `3a7ebea` API, worker and scheduler keep running through both steps (seconds).

| Window | Effect on the old processes | Live impact |
|---|---|---|
| During the migration transaction | Bound work blocks on `twins_txn_identity`, `audit_events`, `paper_orders`, `users` (writes) until commit. No errors unless a 30 s `statement_timeout` of `twins_app` is reached. | Negligible at milliseconds of DDL. A long-running or idle-in-transaction session would make the migration wait (no `lock_timeout`), with every new bound query queued behind it. Pre-flight Q6 excludes this. |
| Commit to `stop_services` | The old API's trader bot calls the 0101 doors as `twins_app` and gets 42501. The old API writing to the 5 platform tables unbound, or appending a policy version, is refused. | None in practice: 0 links, no bot source, 0 policy rows, and the platform tables are written only by the worker (system role) and owner CLIs. |
| Inside `app-role.sql` (an old pattern, not new) | `REVOKE ALL ON ALL TABLES` autocommits before the DO block re-grants. For `twins_system`, `twins_bind_system_user` is revoked by `app-role.sql` and re-granted by `system-role.sql` a moment later. **New consequence:** in that gap the SE-29 guard refuses worker writes to `agent_definitions` / `news_sources` / blackout. | Milliseconds. It disappears entirely if the services are stopped first (condition C3). |

No function the **new** code calls is revoked from the role that calls it. The new API's bot uses the separate `twins_trader_bot` pool, which is exported only when the Keychain item exists; `up` creates the item.

## 5. Rollback

**Primary path: restore the pre-deploy backup.** The launcher has no in-place restore command: `restore-check` restores only into the scratch database `twins_local_restore_check`. A live restore is manual, as the owner:

1. Stop the services (the `stop_services` part of `down`; keep PostgreSQL running).
2. Verify the dump: `restore-check <dump>` (checksum, `pg_restore`, counts, vault check).
3. Run `dropdb twins_local` and `createdb -O twins_owner twins_local` inside the container (no other sessions may be connected).
4. Run `pg_restore -U twins_owner -d twins_local --exit-on-error <dump>`.
5. Re-pin the backend to `3a7ebea` (`build-backend` from `3a7ebea`, or put back the previous pinned copy).
6. Run `up`: 0 pending migrations, and the old role scripts re-grant the 0101 doors to `twins_app` / `twins_system`.

Notes on the restore:

- Roles are cluster-wide, so `twins_trader_bot` survives a restore. It has no grants in the restored database, but it keeps LOGIN. Optionally `ALTER ROLE twins_trader_bot NOLOGIN`.
- Every row written between the deploy and the restore is lost (audit rows, any paper activity, any contract-master import).

**Code-only rollback (`3a7ebea` on a database at 0106, no restore).** It starts: the old drizzle migrator sees a newest `created_at` beyond every journal entry, applies nothing and reports no error. The old code has no migration guard, so nothing refuses. The old role scripts re-grant the 0101 doors. What breaks:

1. **SE-08 guard.** The old `approveEmergencyPolicy` / management / auto-release stores insert in a plain transaction. The `withUser` binding was added in HEAD (verified by diff of `emergencyPolicyStore.ts`). **Every policy approval is refused** (`insufficient_privilege`) until the database is restored or the code redeployed.
2. **`audit_events_insert`.** Any old-code insert in a SESSION-bound transaction whose `actor_id` is not the bound user is refused. The finding-9 survey covered HEAD's writers only, so this is **not verified for `3a7ebea`**.
3. **SE-29 guard.** Any old-API write to the 5 platform tables that is unbound, or bound to a trader, is refused. None is known.
4. The old status and verify output would show 107 migrations against a repository of 103.
5. Unaffected: paper orders (the new column is nullable and the CHECK is wider); `twins_txn_identity`; the admin read policies (narrower only for a non-owner administrator, which is the D42 intent).

So a code-only rollback is usable only for a short time, and only if no policy approval is needed.

## 6. Conditions for GO

| # | Condition | Type |
|---|---|---|
| C1 | The owner approves this `up`. Every `up` needs owner approval. | Hard |
| C2 | Run `build-backend` from `ee359f7` (clean tree). Then confirm `pending-migrations` reports `applied 103 of 107`, `changed: none`, `pending: 0103…0106`. | Hard: without it nothing applies |
| C3 | Take a fresh `backup` just before, confirm it with `restore-check`, then `restore-drop`. Disk: 12 GiB free; a dump plus the scratch copy must not push the disk below the 10 GiB WARN line. | Hard |
| C4 | Stop the old services before migrating: `down` and then `up` (or stop the API, worker and scheduler first). This removes both windows in §4. If it is not done, accept seconds of refused old-bot / platform-table calls (no live users of either today). | Strongly recommended |
| C5 | No scheduled backup, `restore-rehearsal`, canary or `pg_dump` runs during `up`. `pg_dump` holds ACCESS SHARE on every table, and the migration would queue behind it with no lock timeout. | Hard (operational) |
| C6 | Pre-flight queries Q1-Q10 below all return the expected values. | Hard |
| C7 | After `up`: check the post-flight queries; `verify-db`; `/health/ready` is 200 at head; the migrate log shows `4 pending migration(s)` and `107 of 107 recorded`. | Hard |
| C8 | Accept that rollback means restoring the database (§5). Code-only rollback breaks policy approvals. | Owner acknowledgement |

### Blockers

There is no blocker in the SQL. These are the procedural blockers that must be cleared first:

- **(B1)** The pinned backend is `3a7ebea` (C2).
- **(B2)** No pre-deploy backup has been taken yet (C3).
- **(B3)** Owner approval (C1).

## 7. Pre-flight queries (run immediately before `up`, read-only)

Each query below runs through:

```
timeout 20 docker exec twins-pg-local psql -U twins_owner -d twins_local -Atc "<query>"
```

```sql
-- Q1 ledger: expect 103|103|1797419831288
SELECT count(*)||'|'||max(id)||'|'||max(created_at) FROM drizzle.__drizzle_migrations;
-- Q2 last hash: expect a5a614185aaf7ae3368eddb05b845b4bf596bb215fa7c1fc781f54e461f4a047 (0102)
SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1;
-- Q3 nothing from 0103-0106 exists yet: expect 0|0|0
SELECT (SELECT count(*) FROM pg_attribute WHERE attrelid='public.paper_orders'::regclass AND attname='stop_price' AND NOT attisdropped)||'|'||(SELECT count(*) FROM pg_class WHERE relname IN ('options_contract_master','options_contract_master_imports'))||'|'||(SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('twins_paper_order_stop_fixed','twins_paper_fill_stop_entry_guard','twins_contract_master_import_guard','twins_bind_telegram_link','twins_telegram_active_link_identities','twins_trader_bot_credential','twins_platform_policy_guard','twins_platform_table_guard'));
-- Q4 rows the new checks validate: expect 0 (any paper_orders row violating the new type CHECK) and 0 (any txn identity outside the new via set)
SELECT (SELECT count(*) FROM paper_orders WHERE NOT ((order_type='MARKET' AND limit_price IS NULL) OR (order_type='LIMIT' AND limit_price IS NOT NULL AND limit_price>0)))||'|'||(SELECT count(*) FROM twins_txn_identity WHERE via NOT IN ('SESSION','SYSTEM','TELEGRAM_LINK'));
-- Q5 policies 0105 drops exist (DROP POLICY has no IF EXISTS): expect 5
SELECT count(*) FROM pg_policies WHERE (tablename,policyname) IN (('trader_notifications','trader_notifications_admin_read'),('trader_notification_deliveries','trader_notification_deliveries_admin_read'),('distribution_reassignments','distribution_reassignments_read'),('audit_events','audit_events_read'),('audit_events','audit_events_insert'));
-- Q6 nothing will hold the migration up: expect 0|0
SELECT (SELECT count(*) FROM pg_stat_activity WHERE datname='twins_local' AND pid<>pg_backend_pid() AND (state LIKE 'idle in transaction%' OR (state='active' AND now()-xact_start > interval '5 seconds')))||'|'||(SELECT count(*) FROM pg_stat_activity WHERE application_name ILIKE '%pg_dump%' OR query ILIKE 'COPY % TO stdout%');
-- Q7 no open security alert that 0105's resolution would not cover: expect 0
SELECT count(*) FROM ops_alerts WHERE state='OPEN' AND rule_id LIKE 'security.%';
-- Q8 policy tables still empty (the guard adds no value change; this confirms nothing is pending approval mid-deploy): expect 0|0|0
SELECT (SELECT count(*) FROM emergency_position_policies)||'|'||(SELECT count(*) FROM management_policies)||'|'||(SELECT count(*) FROM distribution_auto_release_policies);
-- Q9 the system role still holds the system door (SE-29 guard depends on it): expect t
SELECT has_function_privilege('twins_system','public.twins_bind_system_user(uuid)','EXECUTE');
-- Q10 runtime-role prerequisites for the new policies: expect t|t|t|t
SELECT has_function_privilege('twins_app','public.twins_is_super_admin(uuid)','EXECUTE')||'|'||has_function_privilege('twins_app','public.twins_manages_trader(uuid,uuid)','EXECUTE')||'|'||has_column_privilege('twins_app','public.users','owner_admin_id','SELECT')||'|'||has_function_privilege('twins_platform','public.twins_bound_user_id()','EXECUTE');
```

Host checks (not SQL):

- `df -h ~/.twins-local` should show 10 GiB free or more after the backup.
- `cat ~/.twins-local/backend/BUILD_INFO` must name `ee359f7`.
- `bash tools/local-persistent/twins-local.sh pending-migrations` must show `applied 103 of 107`, `changed: none`, `pending: 0103_stop_entry_orders, 0104_options_contract_master, 0105_security_review_fixes, 0106_security_role_and_platform_guards`.

Expected SHA-256 of the pending files (drizzle records exactly these):

| File | SHA-256 |
|---|---|
| 0103 | `3cb05703ab883a89356383fdb9c03e3f10ae9e527385580cccbf5b90b615fa61` |
| 0104 | `bd5c721a7124567d4d599f74407d154b434d3a76c48b4dacb6dbee8b0fc4aee3` |
| 0105 | `2ae1694233bd58d5a0ba86d3ed2848234a63eec3009fed8db707fcd7953eecf2` |
| 0106 | `cae05fa319196adbd88a797aae47770c37a04b95240eefc989bbb59532001035` |

**Post-flight** (read-only):

- Q1 now expects `107|107|1797437831288`; Q2 expects `cae05fa3…001035`.
- `SELECT convalidated FROM pg_constraint WHERE conname='paper_orders_type_check'` expects `t`.
- `SELECT has_function_privilege('twins_app','public.twins_telegram_active_links()','EXECUTE')` expects `f`. For `twins_trader_bot` it expects `t`.
- `SELECT count(*) FROM ops_alerts WHERE state='OPEN' AND rule_id LIKE 'security.%'` expects 0.
- The risk-policy tables still count `0|0|0`.

## 8. Test coverage of the upgrade

| Test | What it covers | Status |
|---|---|---|
| `tests/integration/database/migrationUpgrade0103.test.ts` | Real migrator. Upgrades a database **populated** with users, an account, a decision, an execution request, 5 paper orders and 2 fills from 0102 to 0103: rows byte-identical, CHECK validated, guards unchanged. Then **case 5 runs `run(DRIZZLE)` to the repository head**, so 0104, 0105 and 0106 are applied on that populated database, and `app-role.sql` is applied for a runtime role. | Reported 5/5 in `PHASEC_TRADING_RISK.md` and `COMPLETE_GAP_REGISTER.md` (TR-11). **Not re-run in this review.** |
| `phaseCSecurityGuards.test.ts`, `traderBotRuntimeRole.test.ts` (7/7), `auditTenancy.test.ts`, `r2TenancySweep.test.ts` (25/25), `contractMaster.test.ts`, policy suites | 0104-0106 behaviour under real roles built from the scripts. Run on a **fresh** database at head, not as an upgrade. | Reported passing in the Phase C documents. Not re-run. |

**Gap.** No upgrade test applies 0104-0106 to a database that already holds rows in the tables they guard: `audit_events` (with SESSION-bound history), the three policy tables, `agent_definitions`, `news_sources`, `trader_telegram_links`, `twins_txn_identity`, `security_governed_objects` with a prior baseline, or open `security.*` alerts. On the live data this gap carries no failure risk:

- 0105 and 0106 validate no existing rows. The only validated CHECK (via) is satisfied by the 1 live row.
- The three policy tables and the links table are empty.

The residual risk is behavioural, not migrational: writers that the new guards and insert policy refuse at run time. HEAD's writers were surveyed in `STEP45_SECURITY_FIXES.md` and `PHASEC_SECURITY.md`. A brief post-deploy watch of `api.log` / `worker.log` for `insufficient_privilege` / 42501 is advised.
