-- Phase 9 step 12 (owner AUTONOMOUS COMPLETION DIRECTIVE, 27 November 2026; GR-10 / B-16 in REQUIREMENTS_GAP_REGISTER.md): the CODE VERSION of every backtest run.
-- A run already records its engine version (quant-backtest-v1) and its result checksum; it did not record WHICH CODE produced it, so a result could not be tied to a build and a rerun could not
-- be shown to match. code_commit is the commit of the pinned build that CLAIMED the run (the worker reads it from TWINS_CODE_COMMIT, which the launcher takes from the pinned build). It is set
-- again on every claim, so a run re-claimed after a crash names the build that actually produced its result. NULL: a run from before this migration, or a worker with no known commit.
-- ADDITIVE: one nullable column, no default (a catalog-only change; no row is rewritten).
-- PRECONDITIONS. 0091 applied. LOCKING. ADD COLUMN takes a brief ACCESS EXCLUSIVE lock on quant_backtest_runs (no rewrite). ROLLBACK (forward-only): a later migration drops the column.
--> statement-breakpoint
ALTER TABLE public.quant_backtest_runs ADD COLUMN code_commit text CONSTRAINT quant_backtest_runs_code_commit_check CHECK (code_commit IS NULL OR code_commit ~ '^[0-9a-f]{7,40}$');
