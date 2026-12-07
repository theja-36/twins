-- Step 45 (requirement MD-03 in REQUIREMENTS_REVERIFICATION_GR16.md: "instrument-master updates and historical-vs-current resolution"): a STORED, effective-dated options CONTRACT MASTER
-- that an administrator updates by importing a provider's instruments file (the Kite instruments dump, or Dhan's instrument master). Until now such a file could only be turned into one
-- snapshot JSON on the server's disk (TWINS_OPTIONS_PROVIDER_SNAPSHOT), replaced whole, with no history and no record of what changed.
--   options_contract_master_imports   one row per APPLIED file: provider, the file's SHA-256, the DATA DATE (the IST day the file describes), when it was retrieved, WHO imported it, the
--                                     checksum of the diff the administrator confirmed, and the diff's counts (added / changed / unchanged / missing).
--   options_contract_master           one row per contract (provider, exchange, underlying, expiry, strike, CE/PE) and START DATE, holding what the file listed: segment, lot size, the
--                                     provider's tick size verbatim, its token and trading symbol. A row always belongs to one import and starts on that import's data date.
-- AUTHORITY. Every row is PROVIDER_LISTED (the only value the column accepts): what a broker's file listed, NOT an exchange circular. This is NOT the table sizing reads. Official sizing
-- terms stay in quant_sizing_terms (0070), entered by an administrator with their reference; nothing here feeds, replaces or overrides them.
-- APPEND-ONLY AND EFFECTIVE-DATED. Rows are never updated, deleted or truncated (for every role, the owner included). A changed lot or tick size is a NEW row starting on the new file's data
-- date that names the row it supersedes; a contract missing from a later file keeps its rows. A file can be applied only with a data date LATER than the provider's last applied file, and
-- never a future one (twins_contract_master_import_guard, which also serialises imports of one provider and stamps the import time itself), so history cannot be rewritten underneath.
-- Master rows are added only in the transaction that creates their import (the 0067 sealing trigger), under the composite key that pins provider and start date to the import's.
-- WHO. Read: any bound user (market reference data; no trader's information). Add: only while an ACTIVE ADMINISTRATOR is bound, the import only under that administrator's own id.
-- Grants come from the role scripts' existing generic rule for append-only tables (a *_no_update_delete trigger -> SELECT, INSERT).
-- Purely additive: two new tables and one new trigger function; no existing table, column, policy, function, role or grant changes. PRECONDITIONS: 0067 (twins_quant_sealed), 0049
-- (twins_bound_user_id), 0010 (twins_audit_forbid_change). LOCKING: new tables only. ROLLBACK (forward-only chain): a later migration drops both tables and the function; nothing references them.
CREATE TABLE public.options_contract_master_imports (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	imported_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	provider text NOT NULL CONSTRAINT options_contract_master_imports_provider_check CHECK (provider IN ('kite', 'dhan')),
	authority text NOT NULL DEFAULT 'PROVIDER_LISTED' CONSTRAINT options_contract_master_imports_authority_check CHECK (authority = 'PROVIDER_LISTED'),
	source_url text NOT NULL CONSTRAINT options_contract_master_imports_url_check CHECK (source_url ~ '^https://' AND char_length(source_url) <= 300),
	source_format text NOT NULL CONSTRAINT options_contract_master_imports_format_check CHECK (char_length(btrim(source_format)) BETWEEN 1 AND 60),
	importer_version text NOT NULL CONSTRAINT options_contract_master_imports_importer_check CHECK (char_length(btrim(importer_version)) BETWEEN 1 AND 60),
	content_sha256 text NOT NULL CONSTRAINT options_contract_master_imports_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
	data_date date NOT NULL,
	retrieved_at timestamp with time zone NOT NULL,
	retrieval_time_source text NOT NULL CONSTRAINT options_contract_master_imports_time_source_check CHECK (retrieval_time_source IN ('owner_supplied', 'file_mtime_estimate')),
	diff_sha256 text NOT NULL CONSTRAINT options_contract_master_imports_diff_check CHECK (diff_sha256 ~ '^[0-9a-f]{64}$'),
	rows_read integer NOT NULL CONSTRAINT options_contract_master_imports_rows_read_check CHECK (rows_read >= 0),
	rows_kept integer NOT NULL CONSTRAINT options_contract_master_imports_rows_kept_check CHECK (rows_kept BETWEEN 1 AND 500000),
	added integer NOT NULL CONSTRAINT options_contract_master_imports_added_check CHECK (added >= 0),
	changed integer NOT NULL CONSTRAINT options_contract_master_imports_changed_check CHECK (changed >= 0),
	unchanged integer NOT NULL CONSTRAINT options_contract_master_imports_unchanged_check CHECK (unchanged >= 0),
	missing_listed integer NOT NULL CONSTRAINT options_contract_master_imports_missing_listed_check CHECK (missing_listed >= 0),
	missing_expired integer NOT NULL CONSTRAINT options_contract_master_imports_missing_expired_check CHECK (missing_expired >= 0),
	imported_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT options_contract_master_imports_counts_check CHECK (added + changed + unchanged = rows_kept),
	CONSTRAINT options_contract_master_imports_day_unique UNIQUE (provider, data_date),
	CONSTRAINT options_contract_master_imports_content_unique UNIQUE (provider, content_sha256),
	CONSTRAINT options_contract_master_imports_row_key UNIQUE (id, provider, data_date)
);
--> statement-breakpoint
CREATE TABLE public.options_contract_master (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	import_id uuid NOT NULL,
	provider text NOT NULL,
	exchange text NOT NULL CONSTRAINT options_contract_master_exchange_check CHECK (exchange ~ '^[A-Z]{2,10}$'),
	underlying text NOT NULL CONSTRAINT options_contract_master_underlying_check CHECK (underlying ~ '^[A-Z0-9&._-]{1,30}$'),
	expiry date NOT NULL,
	strike integer NOT NULL CONSTRAINT options_contract_master_strike_check CHECK (strike BETWEEN 1 AND 100000000),
	option_type text NOT NULL CONSTRAINT options_contract_master_option_type_check CHECK (option_type IN ('CE', 'PE')),
	segment text NOT NULL CONSTRAINT options_contract_master_segment_check CHECK (char_length(btrim(segment)) BETWEEN 1 AND 40),
	lot_size integer NOT NULL CONSTRAINT options_contract_master_lot_check CHECK (lot_size BETWEEN 1 AND 1000000),
	tick_size_raw text CONSTRAINT options_contract_master_tick_check CHECK (tick_size_raw IS NULL OR char_length(btrim(tick_size_raw)) BETWEEN 1 AND 30),
	provider_token text CONSTRAINT options_contract_master_token_check CHECK (provider_token IS NULL OR char_length(btrim(provider_token)) BETWEEN 1 AND 40),
	trading_symbol text CONSTRAINT options_contract_master_symbol_check CHECK (trading_symbol IS NULL OR char_length(btrim(trading_symbol)) BETWEEN 1 AND 80),
	effective_from date NOT NULL,
	change_kind text NOT NULL CONSTRAINT options_contract_master_kind_check CHECK (change_kind IN ('ADDED', 'CHANGED')),
	changed_fields jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT options_contract_master_fields_check CHECK (jsonb_typeof(changed_fields) = 'array' AND pg_column_size(changed_fields) <= 400),
	supersedes_id uuid REFERENCES public.options_contract_master (id) ON DELETE RESTRICT,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT options_contract_master_import_fk FOREIGN KEY (import_id, provider, effective_from) REFERENCES public.options_contract_master_imports (id, provider, data_date) ON DELETE RESTRICT,
	CONSTRAINT options_contract_master_supersedes_check CHECK ((change_kind = 'CHANGED') = (supersedes_id IS NOT NULL) AND (change_kind = 'CHANGED') = (jsonb_array_length(changed_fields) > 0)),
	CONSTRAINT options_contract_master_not_expired_check CHECK (expiry >= effective_from),
	CONSTRAINT options_contract_master_unique UNIQUE (provider, exchange, underlying, expiry, strike, option_type, effective_from)
);
--> statement-breakpoint
CREATE INDEX options_contract_master_lookup_idx ON public.options_contract_master (underlying, expiry, strike, option_type, effective_from DESC);
--> statement-breakpoint
CREATE INDEX options_contract_master_import_idx ON public.options_contract_master (import_id);
--> statement-breakpoint
-- A file is applied in data-date order, one at a time per provider, and never dated in the future. The import time is the database's, whatever the caller sent.
CREATE FUNCTION public.twins_contract_master_import_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE last_day date;
BEGIN
	PERFORM pg_advisory_xact_lock(1953745, hashtext(NEW.provider));
	NEW.imported_at := now();
	IF NEW.data_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'contract master: the data date % is in the future', NEW.data_date USING ERRCODE = 'check_violation'; END IF;
	IF (NEW.retrieved_at AT TIME ZONE 'Asia/Kolkata')::date < NEW.data_date THEN RAISE EXCEPTION 'contract master: the file was retrieved before the day it is said to describe (%)', NEW.data_date USING ERRCODE = 'check_violation'; END IF;
	SELECT max(i.data_date) INTO last_day FROM public.options_contract_master_imports i WHERE i.provider = NEW.provider;
	IF last_day IS NOT NULL AND NEW.data_date <= last_day THEN RAISE EXCEPTION 'contract master: a % file must be later than the last applied one (%); history is never rewritten underneath', NEW.provider, last_day USING ERRCODE = 'check_violation'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER options_contract_master_imports_guard BEFORE INSERT ON public.options_contract_master_imports FOR EACH ROW EXECUTE FUNCTION public.twins_contract_master_import_guard();
--> statement-breakpoint
-- Append-only for every role, the owner included, and never truncated.
CREATE TRIGGER options_contract_master_imports_no_update_delete BEFORE UPDATE OR DELETE ON public.options_contract_master_imports FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER options_contract_master_imports_no_truncate BEFORE TRUNCATE ON public.options_contract_master_imports FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER options_contract_master_no_update_delete BEFORE UPDATE OR DELETE ON public.options_contract_master FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER options_contract_master_no_truncate BEFORE TRUNCATE ON public.options_contract_master FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
-- Sealed: contract rows are added only in the transaction that creates their import, so nothing can be added to an old import later.
CREATE TRIGGER options_contract_master_sealed AFTER INSERT ON public.options_contract_master REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('CREATED_HERE', 'options_contract_master_imports', 'import_id');
--> statement-breakpoint
-- Row-level security on the transaction-bound identity (0049), forced on the table owner too. With no user bound nothing is visible and nothing can be added.
ALTER TABLE public.options_contract_master_imports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.options_contract_master_imports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.options_contract_master ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.options_contract_master FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Read: any bound user (what a provider's file listed is market reference data, the same for everyone).
CREATE POLICY options_contract_master_imports_read ON public.options_contract_master_imports FOR SELECT USING ((SELECT public.twins_bound_user_id()) IS NOT NULL);
--> statement-breakpoint
CREATE POLICY options_contract_master_read ON public.options_contract_master FOR SELECT USING ((SELECT public.twins_bound_user_id()) IS NOT NULL);
--> statement-breakpoint
-- Add: only while an ACTIVE ADMINISTRATOR is bound; the import only under that administrator's own id.
CREATE POLICY options_contract_master_imports_insert_admin ON public.options_contract_master_imports FOR INSERT WITH CHECK (imported_by = (SELECT public.twins_bound_user_id()) AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE POLICY options_contract_master_insert_admin ON public.options_contract_master FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
