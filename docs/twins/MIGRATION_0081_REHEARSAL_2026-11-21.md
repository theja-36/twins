# Migration 0081 rehearsal on a restored copy (21 November 2026)

Migration `0081_governance_evidence_security` (Phase 2.1, ADR-027) was applied **only to a scratch copy** of the persistent database, in a separate throwaway PostgreSQL container that was removed afterwards. The rehearsal did not change the persistent database or restart `localhost:3300`. The deployment is section 6: **deployed to `localhost:3300` at 13:17 UTC.**

## 1. Source

| Item | Value |
|---|---|
| Pending-migrations proof (live, 12:41 UTC) | applied 81 of 82, none different from its repository file, pending exactly `0081_governance_evidence_security` |
| File | fresh backup `~/.twins-local/local/backups/twins-local-20261121T124147Z.dump` (1 556 205 bytes), taken with `twins-local.sh backup` |
| Integrity | SHA-256 checked against the `.sha256` beside it: OK |
| Head in the file | 81 migrations, the live head |
| Vault key | not in the backup; no credential was opened |

## 2. Scratch container and runs

`twins-pg-w81-rehearsal`: `postgres:16-alpine` on `127.0.0.1:55495`, with the thirteen other `twins*` roles created with the live attributes (runtime roles LOGIN NOINHERIT; door and helper roles NOLOGIN NOINHERIT; none bypasses row-level security).

| Step | Result |
|---|---|
| `pg_restore --exit-on-error` | exit 0 |
| The repository's drizzle migrator **as `twins_owner`** (a superuser, so the event triggers are installed), in the launcher's environment | exit 0 |
| The launcher's role scripts, in its order | exit 0 |
| Migrator and role scripts **run a second time** | exit 0; fingerprint identical |
| `verify-db` against the copy | **47 PASS, 0 FAIL**, including the two new checks: "governance and audit protections match the reviewed baseline" (73 checks) and "twins_system sees the same integrity result" (73 checks, 0 failing) |

An earlier smoke run on the 11:37 backup found and fixed two defects before this record: the security record function could not write to the audit trail with a restricted search path (the chain trigger resolves its helper through the caller's path), and dropping an RLS policy was recorded but not reported by the integrity check (policies are now part of the baseline).

## 3. Before → after (0080 head → 0081)

| Object | Before | After | Accounted for by |
|---|---|---|---|
| Migrations | 81 | 82 | 0081; recorded hash equals the file's SHA-256 |
| Tables | 197 | 199 | `web_terms_evidence` (RLS enabled and FORCED), `security_governed_objects` (owner `twins_owner`; no user data, no RLS) |
| Columns | 2 444 | 2 460 | +16: 11 in `web_terms_evidence`, 4 in `security_governed_objects`, `news_source_approvals.decided_by_source` |
| Constraints | | | new: the evidence table's checks, its owner-carrying keys to `news_source_approvals (id, user_id)` and `integration_instances (id, user_id)`, `news_appr_id_user_unique`, `news_appr_decided_source_check`, the baseline table's checks. Replaced: `news_appr_decided` (admits NOT_RECORDED) |
| Indexes | 544 | 549 | `news_appr_id_user_unique`, `security_governed_objects_pkey`, `web_terms_evidence_pkey`, `web_terms_evidence_one`, `web_terms_evidence_instance_idx` |
| Policies | 128 | 130 | `web_terms_ev_read` (the connection's owner, or an active administrator through `twins_web_bound_admin()`), `web_terms_ev_insert` (an active administrator, as themselves) |
| Functions | 200 | 210 | evidence guard, baseline guard, `twins_security_governed_tables/functions`, `twins_security_current`, `twins_security_integrity`, `twins_security_rebaseline`, `twins_security_record`, the two watch functions; `twins_news_approval_guard` replaced (evidence + `decided_by_source`) |
| Triggers | 373 | 378 | evidence guard, no-update-delete, no-truncate; baseline guard and no-truncate; all `enabled=A` |
| Event triggers | 1 | 3 | `twins_security_watch` (ddl_command_end), `twins_security_drop_watch` (sql_drop); all three, including 0010's `twins_audit_ddl_watch` (was `O`), `enabled=A` |
| Roles | 14 | 14 | unchanged |
| Tables with RLS enabled / forced | 90 / 89 | 91 / 90 | `web_terms_evidence`, enabled and FORCED |

**Removed or altered, besides the above:** nothing. The only changed lines are the replaced constraint and guard function, the counts, and the rows below.

**Grants added:** `twins_app` and `twins_system`: SELECT, INSERT on `web_terms_evidence` (append-only: the role script's rule, its triggers refuse any change), SELECT only on `security_governed_objects` (read-only list in `app-role.sql`). `twins_auth`, `twins_platform`: none. The new functions are not SECURITY DEFINER; `twins_security_rebaseline` and `twins_security_record` are not executable by PUBLIC. As in the earlier rehearsals, 16 existing tables show owner grants on the copy that live already has (`pg_dump` artefact).

**Rows:**

| Table | Before | After | Why |
|---|---|---|---|
| `drizzle.__drizzle_migrations` | 81 | 82 | 0081 |
| `audit_events` | 692 | 704 | 11 rows from 0010's DDL watch (`ddl.alter_table` ×2, `ddl.create_function` ×6, `ddl.create_trigger` ×3) and 1 `security.baseline_updated` (the reviewed baseline: 72 objects). No `db.approval.history_corrected`: the live data has no approval |
| `audit_chain_heads` | 32 | 32 | the head follows those rows |
| `security_governed_objects` | — | 72 | 11 tables, 27 triggers, 17 policies, 14 functions, 3 event triggers |
| `web_terms_evidence` | — | 0 | created empty |
| `news_source_approvals` | 0 | 0 | no approval exists on live (none ever: section 4) |

## 4. Historical approvals (gap 4), read-only

The live database and **all 20 backups** taken since 16 November 2026 were inspected without restoring them (`pg_restore -a -t` to text, counted; the method checked against tables with known rows: 7 connections, 685 audit rows): every one holds **0 rows in `news_source_approvals` and 0 approval audit rows** (`NEWS_APPROVAL_*`, `db.approval.*`). There is no real historical revocation to correct, and no approver is missing or inconsistent. The correction path (a pre-0080 revocation with and without an approval audit row) is proven on synthetic data by `tests/integration/database/migrationUpgrade0081.test.ts`. `scripts/ops/approval-history-report.sql` (read-only) printed on the test database after the full suite: 37 approvals, 0 inconsistencies, 12 evidence rows, 0 hash mismatches.

## 5. Behaviour on the copy

| Check | Result |
|---|---|
| `twins_security_integrity()` | 73 checks, 0 failing |
| Open `security.*` alerts after the migration | 0 |
| Event triggers | three, all `A` |
| `verify-db` | 47 PASS |

**Tamper checks (smoke run on a copy of the 11:37 backup, every change then rolled back or the container removed):** disabling `news_approvals_guard` under `session_replication_role = replica` was recorded (`security.privileged_change`, `replicationRole: replica`, two integrity failures) and opened `security.privileged_change` (WARNING) and `security.integrity_failed` (CRITICAL); re-enabling ALWAYS restored integrity; replacing `twins_web_bound_admin()` was reported as a changed function source; dropping an evidence policy was recorded by the drop watch and reported missing; disabling an event trigger (not observable by event triggers) was reported by the integrity check; `twins_app` could run the integrity check but neither rebaseline nor edit the baseline (permission denied).

## 6. Deployment (21 November 2026; owner directive "TWINS — PHASE 2.1": "Deploy only after successful verification")

**Deployed to `localhost:3300` at 13:17 UTC.** The live change matched the rehearsal exactly.

| Step | Result |
|---|---|
| Pre-deploy gate | integration 1 841 / 0 / 57 on a clean database (audit chains verified); root unit 5 216 / 0; frontend unit 741 / 0; Playwright 1 144 passed, 1 flaky (an AI-budget timing assertion unrelated to this work; that spec then 6 / 6 alone); typecheck clean; lint 0 errors. After them only documents changed |
| `pending-migrations` (13:16 UTC) | applied 81 of 82, none different from its repository file, pending exactly `0081_governance_evidence_security`; `web-crawl status`: off |
| Rollback backup | `twins-local-20261121T131608Z.dump`, 1 556 522 bytes, SHA-256 checked |
| Second rehearsal, on that backup | exit 0 throughout; second run identical; `verify-db` 47 / 47 on the copy; structural delta identical to the first rehearsal (218 lines); container and volume removed |
| `build-frontend`, then `up` | both exit 0; build 13:16:29 → 13:16:59; `up` 13:16:59 → 13:17:09 UTC; **82 of 82 migrations**; API, worker and frontend restarted; scheduler not started |
| `verify-db` (live) | **ALL CHECKS PASSED (47)**, including the reviewed-baseline check (73 checks) and the same result from `twins_system` |
| Live fingerprint, before → after | **identical to the rehearsed delta**, line for line (apart from the restore-artefact owner grants live already has) |
| Live rows | `drizzle.__drizzle_migrations` 81 → 82; `audit_events` 692 → 704 (`ddl.alter_table` ×2, `ddl.create_function` ×6, `ddl.create_trigger` ×3, `security.baseline_updated` ×1); `security_governed_objects` 72; `web_terms_evidence` 0; as every `up`: `ops_process_heartbeats` 61 → 63, `twins_txn_identity`. Every other table identical |
| Security state | `twins_security_integrity()` 0 failing of 73; event triggers `twins_audit_ddl_watch`, `twins_security_drop_watch`, `twins_security_watch` all `A`; 0 open `security.*` alerts |
| Worker security monitor | running: at 13:17:12 UTC it wrote the newest security audit row (`security.baseline_updated`, chain index 704, its hash) and the audit-trail anchor (chain index 704, hash `c4fdc6a2…`) to the worker log, outside the database |
| Approval history (live, read-only report) | 0 approvals, 0 revoked before 0080, 0 evidence rows, 0 inconsistencies |
| HTTP smoke, no session | API health ok (staging, paper, live trading off); the owner and administrator evidence routes 401 (API and BFF); decide 401 (API), 403 without CSRF/session (BFF); screens redirect to sign-in |
| Logs since the restart | API and frontend 0 warnings / errors; worker: the standing note on 9 unconfigured optional providers, and the security monitor's copy of the newest security row (a WARN by design); no key-shaped string |
| Moneycontrol | unchanged: DISABLED, not disconnected, 0 terms requests, 0 rule versions, 0 crawl jobs, 0 fetched pages. Under 0081 even a test of it is now refused without contacting the site |
| Crawling / live trading | crawling **off** (no crawl worker connected to Redis, no queued crawl, no scheduler); live trading **off** |

To return to the state before 0081, restore `twins-local-20261121T131608Z.dump` and run the earlier code (0081 is forward-only). Nothing was committed or pushed.
