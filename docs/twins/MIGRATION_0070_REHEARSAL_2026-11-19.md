# Migration 0070 rehearsal on a restored copy (19 November 2026)

Migration `0070_platform_sizing_terms` was applied **only to a scratch copy** of the persistent database, in a separate throwaway PostgreSQL container. It was **not** applied to the persistent database, and `localhost:3300` was not restarted, rebuilt or redeployed. The persistent database was only read (one `pg_dump`, one role listing, fingerprints).

## 1. Backup of the persistent database

| Item | Value |
|---|---|
| How | the launcher's own `backup` (`pg_dump -Fc` inside the instance's container: a consistent read-only snapshot) |
| File | `~/.twins-local/local/backups/twins-local-20261119T113248Z.dump`, 1 192 534 bytes, mode `0600` |
| SHA-256 | `97a56f85ae5fc93838fb3b2e02cba17ec3480b2d757626786b6f37559679baf4`, checked against the `.sha256` written beside it: OK |
| Format | PostgreSQL custom archive (`PGDMP`), 1 983 entries, 174 tables with data |
| Vault key | not in the backup (it stays in the Keychain); the rehearsal used a throwaway key, so no stored credential could be opened |

## 2. Isolated scratch database

A new container `twins-pg-rehearsal` (the same image as the instance, `postgres:16-alpine`, server 16.15) on `127.0.0.1:55490`, with its own Redis. Not a scratch database inside the instance's container.

- **Roles:** the 12 `twins*` roles were copied with `pg_dumpall --globals-only --no-role-passwords`. Attributes and memberships are identical to the instance; **no password was copied** (0 of 11).
- **Restore:** `pg_restore --exit-on-error` of the backup: exit 0, no error output.
- **Restored copy vs the live database:** identical in every count and hash compared: 70 migrations (same hash chain), 173 tables, 2 217 columns, 481 indexes, 97 policies, 135 functions, 324 triggers, 1 999 table grants, 293 function grants, 12 roles, and the row count and content hash of all 173 tables. Two expected differences: the live `ops_process_heartbeats` rows (the running services keep updating them), and the printed text of one CHECK constraint (`market_data_checks_providers_check`: PostgreSQL prints `(a AND b) AND c` as `a AND b AND c` after a dump and reload; the condition is the same).

## 3. Migration 0070 applied to the scratch copy only

| Check | Before | After |
|---|---|---|
| Pending (the launcher's own rule) | 70 of 71 applied, none changed, pending `0070_platform_sizing_terms` | 71 of 71 applied, none changed, none pending |
| Last applied hash | `7fa01e95…` (0069) | `3b59b599…`, equal to the SHA-256 of the repository file |
| Applied with | the repository's migrator (`npm run db:migrate`), as the launcher runs it, then the five role scripts in the launcher's order | exit 0 for both |

**Every difference the migration made** (full before/after inventory):

| Object | Before | After | Accounted for by |
|---|---|---|---|
| Tables | 173 | 174 | `quant_sizing_terms` |
| Columns | 2 217 | 2 233 | its 16 columns |
| Constraints | 1 102 | 1 118 | primary key, foreign key to `users`, unique key, 13 checks |
| Indexes | 481 | 484 | primary key, unique key, lookup index |
| Policies | 97 | 99 | `quant_sizing_terms_read`, `quant_sizing_terms_insert_admin` |
| Triggers | 324 | 326 | `…_no_update_delete`, `…_no_truncate` |
| Tables with forced row-level security | 71 | 72 | the new table |
| Table grants | 1 999 | 2 010 | owner 7, `twins_app` SELECT + INSERT, `twins_system` SELECT + INSERT |
| Functions, function grants, roles | 135 / 293 / 12 | unchanged | — |
| Rows in existing tables | — | unchanged in 171 of 173 | see below |
| `audit_events` | 502 | 504 | two `ddl.create_trigger` rows written by the database's own DDL watch for the two new triggers |
| `audit_chain_heads` | — | head moved | follows the two audit rows |

- **Grants on existing tables:** compared line by line against the live database: identical (1 999 grants).
- **Other roles on the new table:** `twins_auth`, `twins_platform` and every door role have neither SELECT nor INSERT.
- **Integrity checks on the migrated copy:** the launcher's `verify-db` passed all 45 checks (71 of 71 migrations, one superuser only, row-level security forced on 72 tables, audit trail not updatable, deletable or truncatable by the runtime roles). The audit hash chain verified: PASS, 32 chains, `audit_events` 504 rows, protection triggers and DDL watch in place.

**Applying 0070 to the persistent database would therefore add: one empty table with its own objects, and two audit rows recording the creation of its triggers. Nothing else.**

## 4. Application compatibility on the migrated copy

The current API and worker (working tree) were started against the scratch copy on `127.0.0.1:4195`, with the instance's settings mirrored (staging start-up privilege checks, feed owner, research agents on), a throwaway vault key, and every outbound request to a non-loopback host refused.

- **Start-up:** both started; the staging privilege checks and the research start-up probe passed; 0 error lines in either log; 0 outbound requests attempted.
- **Existing rows through the API** (sessions minted in the scratch copy only): the copied trader sees 2 connections (Kite and Telegram intake, both on and authenticated), the Kite history (21 events, including the option-data refresh, 2 credential versions), the one scan (`manual-2026-11-19T06:43Z`, COMPLETED), and the data centre, readiness, alert marker and decisions routes answer 200. The copied administrator sees the user list and the platform data (`sizingSource DATABASE`, 0 sizing terms, 0 fee schedules), and still gets 404 on a trader's connections.

## 5. Sizing terms and fee schedules on the migrated copy

With a rehearsal administrator and a rehearsal trader that exist only in the scratch copy:

| Action | Result |
|---|---|
| Trader reads or adds; no session | 403, 403; 401 |
| Administrator adds terms | `CREATED`, 1 row |
| Same instrument and start date again (lot size 999) | `EXISTS`, nothing changed |
| Official terms from a later date | `CREATED`; the screen's view shows that row as "decides, verified" and the earlier one as "not in force, restricted" |
| Caller claims a source kind | 422 (`bad_field`) |
| Administrator adds a fee schedule; a fixture schedule | `CREATED`; 422 |
| Who entered the rows | recorded by the database: 2 of 2 by the rehearsal administrator |
| Owner tries UPDATE, DELETE, TRUNCATE | all refused by the database |
| What sizing would read (API role, for the rehearsal trader) | lot 65, tick 0.05, freeze quantity 1 800, OFFICIAL, verified |
| The same (worker role, for the copied trader) | the same row |
| Fee schedule for the segment | found, `OPERATOR_FILE` (so sizing would stay restricted for fees) |
| An instrument with no terms; no user named | none; none |

## 6. The persistent database after the rehearsal

A fingerprint taken before the backup and after the whole rehearsal differs in exactly two places: the content of `ops_process_heartbeats` (the running services), and three new files in the backup folder. It still has 70 of 71 migrations applied with 0070 pending, no `quant_sizing_terms` table, and only its own database (no scratch database was created in its container). The API and worker are the processes started at 15:52 IST; the frontend build is unchanged.

## 7. Not covered by this rehearsal

- **The frontend against the migrated copy.** The forms were tested in the browser against the stub backend, not against this copy.
- **Sizing a real candidate.** No account in the copy has a capital profile and no candidate exists, so the full evaluation was not run here; it is proven on fixtures in `tests/integration/planning/stage06.test.ts`.
- **Rollback.** Not rehearsed. The migration is forward-only; undoing it means dropping the empty table in a later migration.

The rehearsal container was removed afterwards. The backup file is kept.

## 8. Afterwards: applied to the persistent database

With the owner's approval ("Yes, apply and restart"), 0070 was applied to the persistent database on 19 November at 12:23 UTC (17:53 IST), after a fresh backup (`twins-local-20261119T122314Z.dump`, checksum verified). The before/after fingerprint differs exactly as section 3 predicted: one empty table with its objects, two `ddl.create_trigger` audit rows (502 to 504), plus the restart's own traces (two process heartbeats, the backup files, the frontend build time). The instance's own integrity checks passed, 46 of 46.

