-- Backtest universe provenance (owner directive "TWINS — Phase 2", 26 November 2026, priority 3; closes G-29 in MISSING_CAPABILITIES_ROADMAP.md). ADDITIVE: three columns on quant_datasets.
-- A historical dataset now records HOW its instrument universe was chosen, so the strategy validation can tell a survivor-biased universe from a point-in-time one:
--   SINGLE_SERIES          one instrument's own history (membership cannot bias it)
--   POINT_IN_TIME          each instrument was a member on the dates it is used (delisted and dropped members included)
--   CURRENT_CONSTITUENTS   chosen from today's members (survivor-biased: a multi-instrument run on it FAILS validation)
--   UNSTATED               not declared (every existing row, which stays exactly as it is: no row is rewritten; a multi-instrument run on it cannot pass)
-- universe_note (where the membership came from) and universe_as_of (the membership list's date) are optional evidence. A dataset version is immutable (0066 trigger), so the basis is fixed at import.
-- PRECONDITIONS. 0088 applied. LOCKING. ADD COLUMN with a constant default: no table rewrite (PostgreSQL 11+), a short ACCESS EXCLUSIVE lock.
--> statement-breakpoint
ALTER TABLE public.quant_datasets ADD COLUMN universe_basis text NOT NULL DEFAULT 'UNSTATED' CONSTRAINT quant_datasets_universe_basis_check CHECK (universe_basis IN ('SINGLE_SERIES', 'POINT_IN_TIME', 'CURRENT_CONSTITUENTS', 'UNSTATED'));
--> statement-breakpoint
ALTER TABLE public.quant_datasets ADD COLUMN universe_note text CONSTRAINT quant_datasets_universe_note_check CHECK (universe_note IS NULL OR char_length(universe_note) BETWEEN 1 AND 400);
--> statement-breakpoint
ALTER TABLE public.quant_datasets ADD COLUMN universe_as_of date;
