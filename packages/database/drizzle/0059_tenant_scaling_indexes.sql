-- HAND-WRITTEN (R2-D, second pass: two of the audit's 24 candidates whose need only shows at volume). FORWARD-ONLY and ADDITIVE: two b-tree indexes, nothing dropped, no data, privilege or policy changed.
--
-- WHY (evidence: docs/twins/R2_DATABASE_PERFORMANCE.md section 4). Two per-user reads scan the WHOLE table under the row-level-security predicate, so their cost grows with every other tenant's rows:
--   accounts             `where user_id = $1 order by created_at, id` (listUserAccounts: the account picker on most screens; the planning store).  Only (id) and (id, user_id) existed.
--   integration_test_runs `where instance_id = $1 and user_id = $2 order by created_at desc limit N` (integration detail).  Only the primary key existed.
-- Measured on a disposable database as the real runtime role with row-level security in force, EXPLAIN (ANALYZE, BUFFERS), median of 7:
--   accounts of a user, 102,001 accounts            3.58 ms Seq Scan  (1,365 buffers) -> 0.04 ms Index Scan (6 buffers)      [at 2,001 accounts: 0.07 ms either way - the gain is scale-driven]
--   test runs of an instance, 200,000 test runs     5.2-8.2 ms Seq Scan + Sort (2,276 buffers) -> 0.06-0.10 ms Index Scan (26-96 buffers)
-- Both tables are written rarely (an account is created once; a test run is a manual "Test connection"), so the write cost is negligible.
--
-- PRECONDITIONS. Migration 0058 applied (journal order). No data precondition.
-- LOCKING. Plain CREATE INDEX inside the migrator's transaction (CREATE INDEX CONCURRENTLY is not allowed there): a SHARE lock on each table for the build - reads continue, writes to that table wait
--   (measured build times on the disposable database: 94 ms for 102,001 accounts, 127 ms for 200,000 test runs). The operator may pre-build either index outside the migrator, without blocking writes,
--   with the same name and columns (CREATE INDEX CONCURRENTLY IF NOT EXISTS ...); this migration then finds it and does nothing. An INVALID leftover of a failed concurrent build is refused below.
-- BACKFILL. None. CONSTRAINTS. None. RECOVERY. One transaction: a failure leaves nothing. To reverse (not expected): DROP INDEX CONCURRENTLY on the two names; nothing depends on them.
--> statement-breakpoint
DO $$
DECLARE n text;
BEGIN
	FOREACH n IN ARRAY ARRAY['accounts_user_created_idx', 'integration_test_runs_instance_created_idx'] LOOP
		IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = n AND c.relnamespace = 'public'::regnamespace AND NOT (i.indisvalid AND i.indisready)) THEN
			RAISE EXCEPTION '0059: index % exists but is INVALID (a failed CREATE INDEX CONCURRENTLY); drop it (DROP INDEX CONCURRENTLY public.%) and run the migration again', n, n;
		END IF;
	END LOOP;
END
$$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "accounts_user_created_idx" ON "accounts" USING btree ("user_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "integration_test_runs_instance_created_idx" ON "integration_test_runs" USING btree ("instance_id", "created_at" DESC);
