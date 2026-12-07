-- Master roadmap WS-13 / owner decision D4 (2026-11-19): instrument terms for SIZING entered from the administrator's screen.
-- Until now sizing and paper execution read lot size, tick size and freeze quantity only from a file on the server (TWINS_SPECS_FILE); with no file every candidate is SPEC_UNAVAILABLE.
-- This table holds the same facts the file holds, one row per (exchange, underlying, instrument type) and start date, entered by an ACTIVE ADMINISTRATOR:
--   OFFICIAL        the row names the exchange or regulator circular it was taken from (source_ref is mandatory). Only these count as verified.
--   OPERATOR_FILE   entered without an official reference. Usable, but the risk assessment stays RESTRICTED, exactly as for an operator's file today.
-- A fixture value cannot be stored here at all. The R5 instrument master (quant_instruments) is per CONTRACT and stays what it is: research and backtest reference data; sizing asks per underlying
-- and type, which is what an exchange circular states and what a person can enter.
-- Rows are append-only (the R5 guard): a correction is a new row with a later start date. They belong to no trader; `created_by` records which administrator entered them.
-- Fee schedules are NOT in this table: the platform rows of quant_fee_schedules (0067) already carry a full schedule with its source kind and reference.
-- Purely additive: no existing table, column, policy, function, role or grant changes. Grants come from the role scripts' existing generic rule for append-only tables (SELECT, INSERT).
-- Rollback (forward-only chain): a later migration drops the table; nothing references it.
CREATE TABLE public.quant_sizing_terms (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	created_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	exchange text NOT NULL CONSTRAINT quant_sizing_terms_exchange_check CHECK (exchange ~ '^[A-Z]{2,10}$'),
	underlying text NOT NULL CONSTRAINT quant_sizing_terms_underlying_check CHECK (underlying ~ '^[A-Z0-9&._-]{1,30}$'),
	instrument_type text NOT NULL CONSTRAINT quant_sizing_terms_type_check CHECK (instrument_type IN ('equity', 'future', 'option')),
	segment text NOT NULL CONSTRAINT quant_sizing_terms_segment_check CHECK (segment ~ '^[A-Z][A-Z0-9_]{1,30}$'),
	lot_size integer NOT NULL CONSTRAINT quant_sizing_terms_lot_check CHECK (lot_size BETWEEN 1 AND 1000000),
	tick_size numeric NOT NULL CONSTRAINT quant_sizing_terms_tick_check CHECK (tick_size > 0),
	freeze_quantity integer CONSTRAINT quant_sizing_terms_freeze_check CHECK (freeze_quantity IS NULL OR freeze_quantity >= 1),
	max_lots integer CONSTRAINT quant_sizing_terms_max_lots_check CHECK (max_lots IS NULL OR max_lots >= 1),
	source_kind text NOT NULL CONSTRAINT quant_sizing_terms_source_kind_check CHECK (source_kind IN ('OFFICIAL', 'OPERATOR_FILE')),
	source_ref text CONSTRAINT quant_sizing_terms_source_ref_check CHECK (source_ref IS NULL OR char_length(btrim(source_ref)) BETWEEN 8 AND 300),
	note text NOT NULL CONSTRAINT quant_sizing_terms_note_check CHECK (char_length(btrim(note)) BETWEEN 10 AND 400),
	effective_from date NOT NULL,
	effective_to date,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT quant_sizing_terms_dates_check CHECK (effective_to IS NULL OR effective_to > effective_from),
	CONSTRAINT quant_sizing_terms_official_check CHECK (source_kind <> 'OFFICIAL' OR source_ref IS NOT NULL),
	CONSTRAINT quant_sizing_terms_unique UNIQUE (exchange, underlying, instrument_type, effective_from)
);
--> statement-breakpoint
CREATE INDEX quant_sizing_terms_lookup_idx ON public.quant_sizing_terms (exchange, underlying, instrument_type, effective_from DESC);
--> statement-breakpoint
-- Append-only for every role, the owner included (the R5 guard), and never truncated.
CREATE TRIGGER quant_sizing_terms_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_sizing_terms FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_sizing_terms_no_truncate BEFORE TRUNCATE ON public.quant_sizing_terms FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
-- Row-level security on the transaction-bound identity (0049), forced on the table owner too. With no user bound nothing is visible and nothing can be added.
ALTER TABLE public.quant_sizing_terms ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.quant_sizing_terms FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Read: any bound user (the terms are market reference data, the same for everyone; they carry no trader's information).
CREATE POLICY quant_sizing_terms_read ON public.quant_sizing_terms FOR SELECT USING ((SELECT public.twins_bound_user_id()) IS NOT NULL);
--> statement-breakpoint
-- Add: only while an ACTIVE ADMINISTRATOR is bound, and only under that administrator's own id.
CREATE POLICY quant_sizing_terms_insert_admin ON public.quant_sizing_terms FOR INSERT WITH CHECK (created_by = (SELECT public.twins_bound_user_id()) AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
