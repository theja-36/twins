-- REVIEWED WIDENING of trader_trading_mode_selections (0107) to admit LIVE.
-- Owner decision, 5 December 2026 (docs/final-audit/PROGRAMME_2026-12-05.md, "Owner decisions taken today"): "Each trader connects their own broker account: Kite, Dhan, Groww,
-- Upstox and others. Each trader chooses paper or live. TWINS does not restrict the choice." 0107 refused LIVE at the database because no live path existed; one now exists, so the
-- CHECK admits LIVE. Storing LIVE does NOT by itself enable anything: the EFFECTIVE mode is LIVE only when every activation condition holds, computed on the server at each use
-- (packages/brokers/src/activation.ts): the server master switch (LIVE_TRADING exactly "true", off by default), this LIVE selection, a verified broker connection with a valid session,
-- the platform kill switch off, and the trader's live limits configured. Otherwise the trader is PAPER. Selecting PAPER is always allowed and takes effect immediately.
-- A LIVE row must name the broker connection it was made for and carry the confirmation the trader typed (the API re-authenticates the trader with their password first); a PAPER row
-- carries neither requirement. The table stays append-only, versioned and owner-only (0107's triggers and policy are unchanged).
-- PRECONDITIONS. 0107 and 0109 applied. LOCKING. ALTER TABLE on a small table (ACCESS EXCLUSIVE, brief). ROLLBACK (forward-only): a later migration re-adds the PAPER-only CHECK
-- after appending a PAPER version for every trader whose latest is LIVE.
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections DROP CONSTRAINT trader_trading_mode_paper_only_check;
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections ADD CONSTRAINT trader_trading_mode_requested_check CHECK (requested_mode IN ('PAPER', 'LIVE'));
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections ADD COLUMN broker_connection_id uuid NULL;
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections ADD CONSTRAINT trader_trading_mode_connection_owner_fk FOREIGN KEY (broker_connection_id, user_id) REFERENCES public.trader_broker_connections(id, user_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections ADD COLUMN confirmation text NULL CONSTRAINT trader_trading_mode_confirmation_check CHECK (confirmation IS NULL OR char_length(confirmation) BETWEEN 1 AND 80);
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections ADD CONSTRAINT trader_trading_mode_live_requires_confirmation CHECK (requested_mode = 'PAPER' OR (broker_connection_id IS NOT NULL AND confirmation IS NOT NULL));
