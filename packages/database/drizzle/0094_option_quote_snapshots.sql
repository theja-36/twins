-- Phase 9 step 17 (owner, 27 Nov 2026: "Complete the remaining Phase 5–9 and production-readiness requirements"; GR-12 / B-04 in REQUIREMENTS_GAP_REGISTER.md): a HISTORY of the owner feed's
-- option-quote snapshot. The feed overwrites one file; OI buildup needs two observations of a contract and IV rank 60, so neither could ever be calculated. The worker's provider-free snapshot
-- cycle (TWINS_OPTION_SNAPSHOTS_ENABLED, off by default) reads the local file and stores it here once per data time. It calls no provider and never touches the file.
-- PLATFORM market data, like opportunity_candidates: no user_id and no row-level security; the runtime roles get SELECT and INSERT (append-only, by the role script's rule). Rows are never
-- updated, deleted or truncated. A snapshot is stored once: the same content (sha256) or the same data time again is refused by the unique keys.
-- PRECONDITIONS. 0093 applied. LOCKING. A new table: no lock on any existing table. ROLLBACK (forward-only): a later migration drops the table.
--> statement-breakpoint
CREATE TABLE public.market_option_snapshots (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version text NOT NULL CONSTRAINT market_option_snapshots_version_check CHECK (version = 'option-snapshot-v1'),
	feed_file text NOT NULL CONSTRAINT market_option_snapshots_file_check CHECK (feed_file ~ '^owner-feed\.[a-z-]{2,40}\.json$'),
	provider text CONSTRAINT market_option_snapshots_provider_check CHECK (provider IS NULL OR length(provider) <= 60),
	data_as_of timestamptz NOT NULL,
	content_sha256 text NOT NULL CONSTRAINT market_option_snapshots_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
	contracts integer NOT NULL CONSTRAINT market_option_snapshots_contracts_check CHECK (contracts BETWEEN 1 AND 20000),
	rows jsonb NOT NULL CONSTRAINT market_option_snapshots_rows_check CHECK (jsonb_typeof(rows) = 'object' AND pg_column_size(rows) <= 8000000),
	chain_iv jsonb NOT NULL CONSTRAINT market_option_snapshots_chain_iv_check CHECK (jsonb_typeof(chain_iv) = 'object' AND pg_column_size(chain_iv) <= 200000),
	captured_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT market_option_snapshots_content_unique UNIQUE (feed_file, content_sha256),
	CONSTRAINT market_option_snapshots_time_unique UNIQUE (feed_file, data_as_of)
);
--> statement-breakpoint
CREATE TRIGGER market_option_snapshots_no_update_delete BEFORE UPDATE OR DELETE ON public.market_option_snapshots FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER market_option_snapshots_no_truncate BEFORE TRUNCATE ON public.market_option_snapshots FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
