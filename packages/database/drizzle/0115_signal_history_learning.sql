-- 5 Dec 2026 (owner: "Import 1 year / 2 years of data from the Telegram signal channels, decode those signals, learn how successful trades are generated, find independent opportunities, and send
-- signals to traders"). Five new tables for the SIGNAL HISTORY and LEARNING track. Research storage only: no row here is read by execution, and no row can create an order, a fill, a position,
-- a risk decision or an options claim. Imported history is stored in the EXISTING historical_* tables (0020, hash-chained, append-only) and NEVER in telegram_messages, so it can never
-- reach the live candidacy, risk or paper path (contrast the registry backfill of 0083, final-audit T-4).
--
--   telegram_archive_jobs        an administrator's RESUMABLE history import of ONE followed channel for a chosen range (at most 730 days, 100,000 messages). The capture client (the only Telegram
--                                client) carries it out page by page through the internal capture endpoints; the job keeps its cursor (the oldest message id reached), its counts, its last error code
--                                and the end of any Telegram flood-wait, so it resumes exactly where it stopped. One active job per channel.
--   signal_history_series        a price series the evaluation reads (an index / equity price, or one option contract's PREMIUM), with where it came from: the administrator's read-only Kite
--   signal_history_bars          (KITE_READONLY), an uploaded file (FILE_UPLOAD) or a test (SYNTHETIC_TEST). Bars are never repaired, interpolated or overwritten: a repeated bar is ignored.
--   signal_history_evaluations   ONE row per decoded historical call and evaluation version: EVALUATED (outcome, realised R, holding time, the pattern features), WAITING_MARKET_DATA (the series it
--                                needs is named; it is evaluated when that series arrives, never with invented prices) or NOT_EVALUABLE (the call itself cannot be scored, with the reason).
--                                Only a WAITING row may be completed later; an EVALUATED or NOT_EVALUABLE row never changes.
--   signal_rule_sets             a VERSIONED, hashed set of learned rules with the exact method (minimum samples, the chronological holdout, thresholds). PROPOSED until an administrator
--   signal_learned_rules         activates it (only a set with at least one VALIDATED rule can be activated; activating one retires the previous). Rules are append-only. The opportunity scanner
--                                uses only VALIDATED rules of the ACTIVE set; a REJECTED rule is kept, with its reasons, for inspection and never used.
-- GRANTS. None here: the role scripts' generic rule applies (append-only tables, triggers ending in _no_update_delete: SELECT, INSERT; the three lifecycle tables: SELECT, INSERT, UPDATE).
-- PRECONDITIONS. 0083 (telegram_channels) and 0020 (historical_import_batches, historical_normalized_records) applied. LOCKING. New tables only.
-- ROLLBACK (forward-only): a later migration drops them; with no rows nothing behaves differently from before.
CREATE TABLE public.telegram_archive_jobs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	channel_id uuid NOT NULL REFERENCES public.telegram_channels(id) ON DELETE RESTRICT,
	chat_id text NOT NULL CONSTRAINT telegram_archive_jobs_chat_check CHECK (chat_id ~ '^-100[0-9]{9,13}$'),
	range_from timestamptz NOT NULL,
	range_to timestamptz NOT NULL,
	max_messages integer NOT NULL CONSTRAINT telegram_archive_jobs_max_check CHECK (max_messages BETWEEN 1 AND 100000),
	state text NOT NULL DEFAULT 'REQUESTED' CONSTRAINT telegram_archive_jobs_state_check CHECK (state IN ('REQUESTED', 'RUNNING', 'WAITING_FLOOD', 'DONE', 'FAILED', 'CANCELLED')),
	cursor_message_id bigint NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_cursor_check CHECK (cursor_message_id >= 0),
	pages integer NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_pages_check CHECK (pages >= 0),
	messages_read integer NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_read_check CHECK (messages_read >= 0),
	messages_imported integer NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_imported_check CHECK (messages_imported >= 0),
	duplicates integer NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_dup_check CHECK (duplicates >= 0),
	revisions integer NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_rev_check CHECK (revisions >= 0),
	skipped_no_text integer NOT NULL DEFAULT 0 CONSTRAINT telegram_archive_jobs_skipped_check CHECK (skipped_no_text >= 0),
	oldest_reached_at timestamptz,
	newest_seen_at timestamptz,
	flood_wait_until timestamptz,
	last_error_code text CONSTRAINT telegram_archive_jobs_error_check CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{2,60}$'),
	errors jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT telegram_archive_jobs_errors_check CHECK (jsonb_typeof(errors) = 'array' AND pg_column_size(errors) <= 8192),
	import_batch_id uuid REFERENCES public.historical_import_batches(id) ON DELETE RESTRICT,
	requested_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	requested_at timestamptz NOT NULL DEFAULT now(),
	started_at timestamptz,
	last_page_at timestamptz,
	finished_at timestamptz,
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT telegram_archive_jobs_range_check CHECK (range_to > range_from AND range_to - range_from <= interval '731 days')
);
--> statement-breakpoint
CREATE UNIQUE INDEX telegram_archive_jobs_one_active ON public.telegram_archive_jobs (channel_id) WHERE state IN ('REQUESTED', 'RUNNING', 'WAITING_FLOOD');
--> statement-breakpoint
CREATE INDEX telegram_archive_jobs_channel_idx ON public.telegram_archive_jobs (channel_id, requested_at DESC);
--> statement-breakpoint
CREATE FUNCTION public.twins_archive_job_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'archive jobs are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.id <> OLD.id OR NEW.channel_id <> OLD.channel_id OR NEW.chat_id <> OLD.chat_id OR NEW.range_from <> OLD.range_from OR NEW.range_to <> OLD.range_to OR NEW.requested_by <> OLD.requested_by OR NEW.requested_at <> OLD.requested_at THEN
		RAISE EXCEPTION 'an archive job keeps its channel, range and requester' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.state IN ('DONE', 'FAILED', 'CANCELLED') THEN RAISE EXCEPTION 'a finished archive job is immutable' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.messages_read < OLD.messages_read OR NEW.messages_imported < OLD.messages_imported OR NEW.duplicates < OLD.duplicates OR NEW.pages < OLD.pages THEN
		RAISE EXCEPTION 'archive job counts never go back' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.import_batch_id IS NOT NULL AND NEW.import_batch_id IS DISTINCT FROM OLD.import_batch_id THEN RAISE EXCEPTION 'an archive job keeps its import batch' USING ERRCODE = 'check_violation'; END IF;
	NEW.updated_at := now();
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER telegram_archive_jobs_guard BEFORE UPDATE OR DELETE ON public.telegram_archive_jobs FOR EACH ROW EXECUTE FUNCTION public.twins_archive_job_guard();
--> statement-breakpoint
CREATE TABLE public.signal_history_series (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	series_key text NOT NULL CONSTRAINT signal_history_series_key_check CHECK (series_key ~ '^[a-z_]{5,20}\|[A-Z0-9&._-]{1,30}\|[A-Z0-9]{0,20}\|[0-9.]{0,12}\|(CE|PE)?\|([0-9]{4}-[0-9]{2}-[0-9]{2})?\|[0-9]{2,6}$'),
	kind text NOT NULL CONSTRAINT signal_history_series_kind_check CHECK (kind IN ('equity_price', 'underlying_price', 'option_premium')),
	symbol text NOT NULL CONSTRAINT signal_history_series_symbol_check CHECK (symbol ~ '^[A-Z0-9&._-]{1,30}$'),
	market text CONSTRAINT signal_history_series_market_check CHECK (market IS NULL OR market ~ '^[A-Z0-9]{2,20}$'),
	strike numeric CONSTRAINT signal_history_series_strike_check CHECK (strike IS NULL OR strike > 0),
	option_type text CONSTRAINT signal_history_series_option_check CHECK (option_type IS NULL OR option_type IN ('CE', 'PE')),
	expiry date,
	interval_seconds integer NOT NULL CONSTRAINT signal_history_series_interval_check CHECK (interval_seconds IN (60, 180, 300, 600, 900, 1800, 3600, 86400)),
	allowed_gap_seconds integer NOT NULL CONSTRAINT signal_history_series_gap_check CHECK (allowed_gap_seconds BETWEEN 60 AND 2592000),
	source text NOT NULL CONSTRAINT signal_history_series_source_check CHECK (source IN ('KITE_READONLY', 'FILE_UPLOAD', 'SYNTHETIC_TEST')),
	created_by text NOT NULL CONSTRAINT signal_history_series_actor_check CHECK (created_by ~ '^(service|operator):[a-z0-9][a-z0-9._-]{1,40}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT signal_history_series_option_fields_check CHECK ((kind = 'option_premium') = (strike IS NOT NULL AND option_type IS NOT NULL AND expiry IS NOT NULL)),
	CONSTRAINT signal_history_series_key_unique UNIQUE (series_key)
);
--> statement-breakpoint
CREATE TRIGGER signal_history_series_no_update_delete BEFORE UPDATE OR DELETE ON public.signal_history_series FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER signal_history_series_no_truncate BEFORE TRUNCATE ON public.signal_history_series FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TABLE public.signal_history_bars (
	series_id uuid NOT NULL REFERENCES public.signal_history_series(id) ON DELETE RESTRICT,
	ts timestamptz NOT NULL,
	open numeric NOT NULL,
	high numeric NOT NULL,
	low numeric NOT NULL,
	close numeric NOT NULL,
	volume numeric,
	open_interest numeric,
	fetched_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT signal_history_bars_pk PRIMARY KEY (series_id, ts),
	CONSTRAINT signal_history_bars_ohlc_check CHECK (low >= 0 AND high >= low AND open BETWEEN low AND high AND close BETWEEN low AND high),
	CONSTRAINT signal_history_bars_volume_check CHECK ((volume IS NULL OR volume >= 0) AND (open_interest IS NULL OR open_interest >= 0))
);
--> statement-breakpoint
CREATE TRIGGER signal_history_bars_no_update_delete BEFORE UPDATE OR DELETE ON public.signal_history_bars FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER signal_history_bars_no_truncate BEFORE TRUNCATE ON public.signal_history_bars FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TABLE public.signal_history_evaluations (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	normalized_record_id uuid NOT NULL REFERENCES public.historical_normalized_records(id) ON DELETE RESTRICT,
	source_record_id uuid NOT NULL REFERENCES public.historical_source_records(id) ON DELETE RESTRICT,
	channel_label text NOT NULL CONSTRAINT signal_history_evaluations_channel_check CHECK (channel_label ~ '^[A-Za-z0-9_.:@ -]{1,80}$'),
	message_at timestamptz NOT NULL,
	signal_at timestamptz NOT NULL,
	evaluation_version text NOT NULL CONSTRAINT signal_history_evaluations_version_check CHECK (evaluation_version ~ '^[a-z0-9.+-]{3,80}$'),
	state text NOT NULL CONSTRAINT signal_history_evaluations_state_check CHECK (state IN ('EVALUATED', 'WAITING_MARKET_DATA', 'NOT_EVALUABLE')),
	outcome text CONSTRAINT signal_history_evaluations_outcome_check CHECK (outcome IS NULL OR outcome IN ('WIN_T1', 'WIN_T2', 'WIN_T3', 'LOSS_SL', 'NO_ENTRY', 'EXPIRED_NO_ENTRY', 'EXPIRED_AFTER_ENTRY', 'INVALID_SIGNAL', 'UNVERIFIABLE', 'CANCELLED_BEFORE_ENTRY')),
	reason text CONSTRAINT signal_history_evaluations_reason_check CHECK (reason IS NULL OR reason ~ '^[A-Z0-9_]{2,80}$'),
	r_multiple numeric,
	holding_minutes integer CONSTRAINT signal_history_evaluations_holding_check CHECK (holding_minutes IS NULL OR holding_minutes >= 0),
	resolved_at timestamptz,
	features jsonb NOT NULL CONSTRAINT signal_history_evaluations_features_check CHECK (jsonb_typeof(features) = 'object' AND pg_column_size(features) <= 4096),
	data_needed jsonb CONSTRAINT signal_history_evaluations_needed_check CHECK (data_needed IS NULL OR (jsonb_typeof(data_needed) = 'object' AND pg_column_size(data_needed) <= 2048)),
	series_id uuid REFERENCES public.signal_history_series(id) ON DELETE RESTRICT,
	detail jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT signal_history_evaluations_detail_check CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) <= 8192),
	evaluated_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT signal_history_evaluations_unique UNIQUE (normalized_record_id, evaluation_version),
	CONSTRAINT signal_history_evaluations_state_shape CHECK (state <> 'EVALUATED' OR (outcome IS NOT NULL AND outcome NOT IN ('INVALID_SIGNAL', 'UNVERIFIABLE'))),
	CONSTRAINT signal_history_evaluations_waiting_shape CHECK (state <> 'WAITING_MARKET_DATA' OR (data_needed IS NOT NULL AND outcome IS NULL))
);
--> statement-breakpoint
CREATE INDEX signal_history_evaluations_state_idx ON public.signal_history_evaluations (evaluation_version, state);
--> statement-breakpoint
CREATE INDEX signal_history_evaluations_channel_idx ON public.signal_history_evaluations (channel_label, signal_at);
--> statement-breakpoint
CREATE FUNCTION public.twins_signal_evaluation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'signal evaluations are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.state <> 'WAITING_MARKET_DATA' THEN RAISE EXCEPTION 'only an evaluation waiting for market data may be completed' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.id <> OLD.id OR NEW.normalized_record_id <> OLD.normalized_record_id OR NEW.source_record_id <> OLD.source_record_id OR NEW.evaluation_version <> OLD.evaluation_version OR NEW.signal_at <> OLD.signal_at THEN
		RAISE EXCEPTION 'an evaluation keeps its call and version' USING ERRCODE = 'check_violation';
	END IF;
	NEW.updated_at := now();
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER signal_history_evaluations_guard BEFORE UPDATE OR DELETE ON public.signal_history_evaluations FOR EACH ROW EXECUTE FUNCTION public.twins_signal_evaluation_guard();
--> statement-breakpoint
CREATE TABLE public.signal_rule_sets (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version integer NOT NULL CONSTRAINT signal_rule_sets_version_check CHECK (version >= 1),
	algorithm_version text NOT NULL CONSTRAINT signal_rule_sets_algorithm_check CHECK (algorithm_version ~ '^[a-z0-9.+-]{3,80}$'),
	method jsonb NOT NULL CONSTRAINT signal_rule_sets_method_check CHECK (jsonb_typeof(method) = 'object' AND pg_column_size(method) <= 4096),
	summary jsonb NOT NULL CONSTRAINT signal_rule_sets_summary_check CHECK (jsonb_typeof(summary) = 'object' AND pg_column_size(summary) <= 8192),
	content_sha256 text NOT NULL CONSTRAINT signal_rule_sets_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
	samples integer NOT NULL CONSTRAINT signal_rule_sets_samples_check CHECK (samples >= 0),
	validated_rules integer NOT NULL CONSTRAINT signal_rule_sets_validated_check CHECK (validated_rules >= 0),
	train_from timestamptz,
	train_to timestamptz,
	holdout_from timestamptz,
	holdout_to timestamptz,
	state text NOT NULL DEFAULT 'PROPOSED' CONSTRAINT signal_rule_sets_state_check CHECK (state IN ('PROPOSED', 'ACTIVE', 'RETIRED')),
	activated_at timestamptz,
	activated_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
	retired_at timestamptz,
	created_by text NOT NULL CONSTRAINT signal_rule_sets_actor_check CHECK (created_by ~ '^(service|operator|user):[a-z0-9][a-z0-9._-]{1,40}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT signal_rule_sets_version_unique UNIQUE (version),
	CONSTRAINT signal_rule_sets_active_shape CHECK (state <> 'ACTIVE' OR (activated_at IS NOT NULL AND activated_by IS NOT NULL AND validated_rules >= 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX signal_rule_sets_one_active ON public.signal_rule_sets ((true)) WHERE state = 'ACTIVE';
--> statement-breakpoint
CREATE FUNCTION public.twins_signal_rule_set_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'rule sets are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF TG_OP = 'INSERT' THEN
		PERFORM pg_advisory_xact_lock(hashtextextended('signal_rule_sets', 0));
		IF NEW.version <> coalesce((SELECT max(version) FROM public.signal_rule_sets), 0) + 1 THEN RAISE EXCEPTION 'rule set version % is not the next version', NEW.version USING ERRCODE = 'check_violation'; END IF;
		IF NEW.state <> 'PROPOSED' THEN RAISE EXCEPTION 'a rule set starts PROPOSED' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.version <> OLD.version OR NEW.method <> OLD.method OR NEW.summary <> OLD.summary OR NEW.content_sha256 <> OLD.content_sha256 OR NEW.samples <> OLD.samples OR NEW.validated_rules <> OLD.validated_rules OR NEW.created_at <> OLD.created_at THEN
		RAISE EXCEPTION 'a rule set''s content is immutable' USING ERRCODE = 'check_violation';
	END IF;
	IF NOT ((OLD.state = 'PROPOSED' AND NEW.state IN ('PROPOSED', 'ACTIVE', 'RETIRED')) OR (OLD.state = 'ACTIVE' AND NEW.state IN ('ACTIVE', 'RETIRED')) OR (OLD.state = 'RETIRED' AND NEW.state = 'RETIRED')) THEN
		RAISE EXCEPTION 'illegal rule set state change' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER signal_rule_sets_guard BEFORE INSERT OR UPDATE OR DELETE ON public.signal_rule_sets FOR EACH ROW EXECUTE FUNCTION public.twins_signal_rule_set_guard();
--> statement-breakpoint
CREATE TABLE public.signal_learned_rules (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	rule_set_id uuid NOT NULL REFERENCES public.signal_rule_sets(id) ON DELETE RESTRICT,
	rule_key text NOT NULL CONSTRAINT signal_learned_rules_key_check CHECK (char_length(rule_key) BETWEEN 3 AND 300),
	conditions jsonb NOT NULL CONSTRAINT signal_learned_rules_conditions_check CHECK (jsonb_typeof(conditions) = 'object' AND pg_column_size(conditions) <= 1024),
	status text NOT NULL CONSTRAINT signal_learned_rules_status_check CHECK (status IN ('VALIDATED', 'REJECTED')),
	reasons jsonb NOT NULL CONSTRAINT signal_learned_rules_reasons_check CHECK (jsonb_typeof(reasons) = 'array' AND pg_column_size(reasons) <= 1024),
	train jsonb NOT NULL CONSTRAINT signal_learned_rules_train_check CHECK (jsonb_typeof(train) = 'object' AND pg_column_size(train) <= 2048),
	holdout jsonb NOT NULL CONSTRAINT signal_learned_rules_holdout_check CHECK (jsonb_typeof(holdout) = 'object' AND pg_column_size(holdout) <= 2048),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT signal_learned_rules_unique UNIQUE (rule_set_id, rule_key)
);
--> statement-breakpoint
CREATE INDEX signal_learned_rules_status_idx ON public.signal_learned_rules (rule_set_id, status);
--> statement-breakpoint
CREATE TRIGGER signal_learned_rules_no_update_delete BEFORE UPDATE OR DELETE ON public.signal_learned_rules FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER signal_learned_rules_no_truncate BEFORE TRUNCATE ON public.signal_learned_rules FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
