-- HAND-WRITTEN (R2 closure, decision D-R2-3: backtest ownership). FORWARD-ONLY. Backtesting stays UNAVAILABLE: this migration only makes the dormant tables owner-safe.
--
-- WHY. backtests / backtest_results (0000) have no reader, writer or route in the code, no row-level security, and the runtime role held SELECT, INSERT, UPDATE on both (R2 finding T-08). backtests.created_by
-- is a nullable uuid -> users (ON DELETE SET NULL). The owner decided that user-created configurations, runs and results belong to their creator and that shared templates stay read-only.
--
-- WHAT THE SCHEMA CAN AND CANNOT SAY. One backtests row is BOTH a configuration (strategy_config, dates) and a run (status, completed_at); there is no marker for a shared template or a platform benchmark.
-- So: a row with created_by is that user's configuration+run; its results are that user's; a row with created_by NULL is AMBIGUOUS (an orphan, a seed, or a template - the data cannot tell) and is given to
-- NOBODY. Separating templates / benchmarks / configurations / runs needs new tables and an approved design (docs/twins/R2_DECISION_3_BACKTEST_OWNERSHIP.md); until then no runtime role holds any privilege on
-- these tables (app-role.sql), so backtesting cannot be used at all.
--   1. backtest_results.user_id, established ONLY from the authoritative parent (backtests.created_by); a result of an owner-less backtest stays owner-less.
--   2. a unique key (id, created_by) on backtests and a composite foreign key (backtest_id, user_id) -> backtests (id, created_by): a result can name only a backtest of its own owner.
--   3. ENABLE + FORCE row-level security, owner-only on both tables (created_by = bound user; user_id = bound user). Owner-less rows match no policy: invisible and unwritable for every non-bypass role.
--
-- PRECONDITIONS. 0061 applied. LOCKING. ACCESS EXCLUSIVE on both tables for the ALTERs and the unique index (normally empty tables). BACKFILL. backtest_results.user_id from its parent only.
-- RECOVERY. One transaction.
--> statement-breakpoint
CREATE UNIQUE INDEX backtests_id_owner_unique ON public.backtests (id, created_by);
--> statement-breakpoint
ALTER TABLE public.backtest_results ADD COLUMN user_id uuid;
--> statement-breakpoint
UPDATE public.backtest_results r SET user_id = b.created_by FROM public.backtests b WHERE b.id = r.backtest_id AND b.created_by IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.backtest_results ADD CONSTRAINT backtest_results_owner_fk FOREIGN KEY (backtest_id, user_id) REFERENCES public.backtests (id, created_by) ON UPDATE CASCADE; -- the existing created_by FK is ON DELETE SET NULL: a deleted user leaves the backtest AND its results owner-less (invisible), never assigned
--> statement-breakpoint
ALTER TABLE public.backtests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.backtests FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY backtests_owner_only ON public.backtests USING (created_by = (SELECT twins_bound_user_id())) WITH CHECK (created_by = (SELECT twins_bound_user_id()));
--> statement-breakpoint
ALTER TABLE public.backtest_results ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.backtest_results FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY backtest_results_owner_only ON public.backtest_results USING (user_id = (SELECT twins_bound_user_id())) WITH CHECK (user_id = (SELECT twins_bound_user_id()));
