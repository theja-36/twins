-- HAND-WRITTEN (R2-D: tenancy-aware list indexes). FORWARD-ONLY and ADDITIVE: four b-tree indexes, nothing dropped, no data changed, no privilege or policy changed.
--
-- WHY (evidence: docs/twins/R2_DATABASE_PERFORMANCE.md). The trader lists are "the caller's rows, oldest/newest first, bounded": paper positions and paper orders by (user_id, opened_at|created_at, id),
-- decisions by (user_id, created_at DESC, id), and the per-user news usage aggregate by (user_id, started_at). No index led with user_id AND supported the order, so each list sorted every row the user owns
-- (or, for positions and the usage aggregate, scanned the whole table under the row-level-security predicate - a cost that grows with OTHER tenants' data). Measured on a disposable database
-- (200,000 positions / orders / decisions, 300,000 collection runs, one trader holding 10 %), as the real runtime role with row-level security in force, EXPLAIN (ANALYZE, BUFFERS), median of 7:
--   positions list (heavy trader)   16.2 ms Seq Scan + Sort      -> 0.19 ms Index Scan
--   orders list (heavy trader)       7.1 ms Bitmap + Sort        -> 0.12 ms Index Scan
--   decisions list (heavy trader)    6.2 ms Bitmap + Sort        -> 0.11 ms Index Scan
--   news usage aggregate (light)    14.8 ms Seq Scan            -> 0.36 ms Bitmap Index Scan
-- The same indexes serve the keyset (cursor) pagination added in R2-E: each cursor is exactly the index order (ordering column, id).
--
-- PRECONDITIONS. Migration 0057 applied (journal order guarantees it). No data precondition: an index is valid for any existing rows.
-- LOCKING. Plain CREATE INDEX (drizzle runs each migration inside a transaction, where CREATE INDEX CONCURRENTLY is not allowed): it holds a SHARE lock on the table for the build - READS CONTINUE,
--   WRITES TO THAT TABLE WAIT until the transaction commits. Measured build times on the disposable database (200,000-300,000 rows): 0.41-0.69 s each. On a table large enough for that to matter, the operator
--   pre-builds the same indexes OUTSIDE the migrator, without blocking writes, and this migration then finds them and does nothing:
--       CREATE INDEX CONCURRENTLY IF NOT EXISTS paper_positions_user_opened_idx ON public.paper_positions (user_id, opened_at, id);   -- and likewise for the other three, same names and columns
--   A failed concurrent build leaves an INVALID index with the name; the guard below refuses to continue over one (IF NOT EXISTS would otherwise accept it and the planner would never use it).
-- BACKFILL. None. CONSTRAINTS. None added. WRITE COST. One more b-tree entry per insert into the four tables (measured +5-18 microseconds per row in a bulk insert; single-row application inserts are
--   dominated by their triggers and transaction).
-- RECOVERY. The migration is one transaction: a failure leaves nothing behind. To reverse it (not expected): DROP INDEX CONCURRENTLY on the four names below; no other object depends on them.
--> statement-breakpoint
DO $$
DECLARE n text;
BEGIN
	FOREACH n IN ARRAY ARRAY['paper_positions_user_opened_idx', 'paper_orders_user_created_idx', 'user_decisions_user_created_idx', 'news_runs_user_started_idx'] LOOP
		IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = n AND c.relnamespace = 'public'::regnamespace AND NOT (i.indisvalid AND i.indisready)) THEN
			RAISE EXCEPTION '0058: index % exists but is INVALID (a failed CREATE INDEX CONCURRENTLY); drop it (DROP INDEX CONCURRENTLY public.%) and run the migration again', n, n;
		END IF;
	END LOOP;
END
$$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paper_positions_user_opened_idx" ON "paper_positions" USING btree ("user_id", "opened_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paper_orders_user_created_idx" ON "paper_orders" USING btree ("user_id", "created_at", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_decisions_user_created_idx" ON "user_decisions" USING btree ("user_id", "created_at" DESC, "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "news_runs_user_started_idx" ON "news_collection_runs" USING btree ("user_id", "started_at");
