-- Phase 9 step 15 (owner, 27 November 2026: "Backtesting and live decision evaluation must share the same canonical regime definitions and enforceable strategy rules"): a strategy version may
-- carry an ENFORCED regime rule (definition field `regimeRule`, `quant-regime-rule-v1`, labels of `quant-regime-v1`). The backtest skips an entry the rule refuses; the live strategy gate refuses
-- it too, reading the same canonical regime from live bars at decision time. The gate records two new outcomes on the opportunity link:
--   REGIME_EXCLUDED  the version is validated, and its rule excludes the current regime;
--   REGIME_UNKNOWN   the version is validated and has a rule, but the current regime could not be read (no source, too few or stale bars): fail closed.
-- WIDENING ONLY: the status CHECK is replaced by one that allows the same eight values plus the two new ones. Every existing row satisfies both. Nothing is rewritten; the regime reading itself is
-- stored in the existing jsonb `detail` column.
-- PRECONDITIONS. 0092 applied. LOCKING. DROP/ADD CONSTRAINT takes a brief ACCESS EXCLUSIVE lock on quant_opportunity_links; ADD CONSTRAINT scans the table once to validate it.
-- ROLLBACK (forward-only): a later migration restores the narrower CHECK once no row holds a REGIME_ status.
--> statement-breakpoint
ALTER TABLE public.quant_opportunity_links DROP CONSTRAINT quant_opportunity_links_status_check;
--> statement-breakpoint
ALTER TABLE public.quant_opportunity_links ADD CONSTRAINT quant_opportunity_links_status_check CHECK (status IN ('ELIGIBLE', 'NO_STRATEGY', 'RESEARCH_ONLY', 'REJECTED', 'SUSPENDED', 'RETIRED', 'VALIDATION_EXPIRED', 'NOT_APPLICABLE', 'REGIME_EXCLUDED', 'REGIME_UNKNOWN'));
