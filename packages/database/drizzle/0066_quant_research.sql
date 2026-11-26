-- R5 (quantitative intelligence): the QUANT RESEARCH domain. It resolves R2 decision D-R2-3: the legacy `backtests` / `backtest_results` tables fused a configuration with its run and had no notion of a
-- shared template, a platform benchmark or a dataset version, so backtesting was kept unavailable. This migration does NOT touch those two tables (they stay closed to every runtime role, and their
-- owner-less legacy rows stay invisible). It adds a separate, properly owned model in which every concept is its own table:
--
--   quant_datasets            a DATASET SNAPSHOT: one immutable, content-hashed version of historical bars with provider, provenance and licence. PRIVATE (one user's) or PLATFORM (shared, read-only).
--   quant_bars                the canonical candles of a dataset: exact decimals, the exchange bar-start time, never repaired or interpolated. Immutable.
--   quant_strategies          a user's research strategy and its lifecycle state (RESEARCH ... RETIRED).
--   quant_strategy_versions   the immutable, hashed definition of one version; a change is always a new version.
--   quant_strategy_events     the append-only lifecycle history (who moved it, why, on which validation report).
--   quant_backtest_configs    a CONFIGURATION: strategy version + dataset + universe + range + execution, cost and split assumptions. Immutable and hashed.
--   quant_backtest_runs       a RUN of one configuration: the status lifecycle, engine version, progress and result checksum. Many runs may share one configuration.
--   quant_backtest_trades     the simulated trades of a run (orders, fills, charges and outcome folded into one row per round trip). Immutable.
--   quant_backtest_metrics    performance metrics of a run per scope (ALL, IN_SAMPLE, OUT_OF_SAMPLE, a fold, a regime, an instrument, the benchmark). Immutable.
--   quant_validation_reports  the objective validation verdict for a strategy version from one run, criterion by criterion. Immutable.
--
-- OWNERSHIP. Every row carries its owner. `owner_key` is the user id for private data and the nil UUID for PLATFORM datasets, so child rows can carry a NOT NULL composite owner key to their parent
-- (a nullable owner would let the key go unenforced). FORCE row-level security on every table, bound to the TRANSACTION identity (twins_bound_user_id(), migration 0049):
--   * private rows: visible and writable only by their owner;
--   * PLATFORM datasets and their bars: readable by any bound user, WRITABLE BY NO RUNTIME ROLE (no policy allows it): they are loaded by the database owner through an owner-run tool.
-- A configuration may name only a dataset its owner can see; a run, trade, metric or report may name only a parent of its own owner (composite keys).
--
-- GRANTS. None here. The role scripts' existing generic rule applies unchanged: an append-only table (a *_no_update_delete trigger) gets SELECT, INSERT; the two lifecycle tables get SELECT, INSERT,
-- UPDATE; nothing gets DELETE. No role, door or SECURITY DEFINER function is created. Forward-only; ten new, empty tables: only brief catalogue locks, safe to apply online.
-- Research storage only: nothing here is read by execution, and no row can create an order, a fill or a position.
CREATE FUNCTION public.twins_quant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'quant research rows are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF TG_TABLE_NAME = 'quant_strategies' THEN
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.created_at <> OLD.created_at OR NEW.category <> OLD.category THEN RAISE EXCEPTION 'a strategy keeps its owner and category' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.current_version < OLD.current_version THEN RAISE EXCEPTION 'a strategy version number never goes back' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'quant_backtest_runs' THEN
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.config_id <> OLD.config_id OR NEW.queued_at <> OLD.queued_at THEN RAISE EXCEPTION 'a backtest run keeps its owner and configuration' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.status IN ('COMPLETED', 'FAILED', 'CANCELLED') THEN RAISE EXCEPTION 'a finished backtest run is immutable' USING ERRCODE = 'check_violation'; END IF;
		IF NOT ((OLD.status = 'QUEUED' AND NEW.status IN ('QUEUED', 'RUNNING', 'CANCELLED')) OR (OLD.status = 'RUNNING' AND NEW.status IN ('RUNNING', 'QUEUED', 'COMPLETED', 'FAILED', 'CANCELLED'))) THEN RAISE EXCEPTION 'illegal backtest run status change' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.status = 'COMPLETED' AND (NEW.result_checksum IS NULL OR NEW.completed_at IS NULL) THEN RAISE EXCEPTION 'a completed run needs its checksum and completion time' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'append-only table: rows are never changed or deleted' USING ERRCODE = 'check_violation';
END
$$;
--> statement-breakpoint
CREATE TABLE public.quant_datasets (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	visibility text NOT NULL CONSTRAINT quant_datasets_visibility_check CHECK (visibility IN ('PRIVATE', 'PLATFORM')),
	user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
	owner_key uuid GENERATED ALWAYS AS (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED,
	dataset_key text NOT NULL CONSTRAINT quant_datasets_key_check CHECK (dataset_key ~ '^[a-z0-9][a-z0-9._-]{1,60}$'),
	version text NOT NULL CONSTRAINT quant_datasets_version_check CHECK (version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$'),
	provider text NOT NULL CONSTRAINT quant_datasets_provider_check CHECK (provider ~ '^[a-z0-9][a-z0-9._-]{1,40}$'),
	provenance text NOT NULL CONSTRAINT quant_datasets_provenance_check CHECK (provenance IN ('REAL', 'DELAYED', 'FIXTURE', 'SIMULATED')),
	licence_note text NOT NULL CONSTRAINT quant_datasets_licence_check CHECK (char_length(licence_note) BETWEEN 1 AND 400),
	retrieved_at timestamptz,
	content_sha256 text NOT NULL CONSTRAINT quant_datasets_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
	bar_count integer NOT NULL CONSTRAINT quant_datasets_bar_count_check CHECK (bar_count >= 0),
	series jsonb NOT NULL CONSTRAINT quant_datasets_series_check CHECK (jsonb_typeof(series) = 'array' AND pg_column_size(series) <= 65536),
	quality text NOT NULL CONSTRAINT quant_datasets_quality_check CHECK (quality IN ('OK', 'WARNINGS')),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_datasets_owner_check CHECK ((visibility = 'PRIVATE') = (user_id IS NOT NULL)),
	CONSTRAINT quant_datasets_version_unique UNIQUE (owner_key, dataset_key, version),
	CONSTRAINT quant_datasets_id_owner_unique UNIQUE (id, owner_key)
);
--> statement-breakpoint
CREATE TABLE public.quant_bars (
	dataset_id uuid NOT NULL,
	owner_key uuid NOT NULL,
	instrument text NOT NULL CONSTRAINT quant_bars_instrument_check CHECK (instrument ~ '^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$'),
	interval_seconds integer NOT NULL CONSTRAINT quant_bars_interval_check CHECK (interval_seconds IN (60, 180, 300, 600, 900, 1800, 3600, 86400)),
	ts timestamptz NOT NULL,
	open numeric NOT NULL,
	high numeric NOT NULL,
	low numeric NOT NULL,
	close numeric NOT NULL,
	volume numeric,
	open_interest numeric,
	CONSTRAINT quant_bars_pk PRIMARY KEY (dataset_id, instrument, interval_seconds, ts),
	CONSTRAINT quant_bars_dataset_fk FOREIGN KEY (dataset_id, owner_key) REFERENCES public.quant_datasets (id, owner_key) ON DELETE RESTRICT,
	CONSTRAINT quant_bars_ohlc_check CHECK (low > 0 AND high >= low AND open BETWEEN low AND high AND close BETWEEN low AND high),
	CONSTRAINT quant_bars_volume_check CHECK ((volume IS NULL OR volume >= 0) AND (open_interest IS NULL OR open_interest >= 0))
);
--> statement-breakpoint
CREATE TABLE public.quant_strategies (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	name text NOT NULL CONSTRAINT quant_strategies_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
	category text NOT NULL CONSTRAINT quant_strategies_category_check CHECK (category IN ('TREND_FOLLOWING', 'MOMENTUM', 'MEAN_REVERSION', 'BREAKOUT', 'PULLBACK', 'SUPPORT_RESISTANCE', 'VOLATILITY_EXPANSION', 'VOLATILITY_CONTRACTION', 'OPENING_RANGE', 'INTRADAY_STRUCTURE', 'SWING', 'OPTIONS_DIRECTIONAL', 'OPTIONS_VOLATILITY', 'PRICE_ACTION', 'VOLUME', 'OPEN_INTEREST', 'REGIME_DEPENDENT', 'EVENT_DRIVEN', 'SIGNAL_REPLAY')),
	hypothesis text NOT NULL CONSTRAINT quant_strategies_hypothesis_check CHECK (char_length(hypothesis) BETWEEN 1 AND 1000),
	state text NOT NULL DEFAULT 'RESEARCH' CONSTRAINT quant_strategies_state_check CHECK (state IN ('RESEARCH', 'CANDIDATE', 'VALIDATION_PENDING', 'VALIDATED', 'REJECTED', 'APPROVED_FOR_PAPER', 'SUSPENDED', 'RETIRED')),
	current_version integer NOT NULL DEFAULT 0 CONSTRAINT quant_strategies_version_check CHECK (current_version >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_strategies_name_unique UNIQUE (user_id, name),
	CONSTRAINT quant_strategies_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.quant_strategy_versions (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	strategy_id uuid NOT NULL,
	user_id uuid NOT NULL,
	version integer NOT NULL CONSTRAINT quant_strategy_versions_version_check CHECK (version >= 1),
	family text NOT NULL CONSTRAINT quant_strategy_versions_family_check CHECK (family ~ '^[A-Z][A-Z0-9_]{1,40}$'),
	definition jsonb NOT NULL CONSTRAINT quant_strategy_versions_definition_check CHECK (jsonb_typeof(definition) = 'object' AND pg_column_size(definition) <= 16384),
	definition_sha256 text NOT NULL CONSTRAINT quant_strategy_versions_sha_check CHECK (definition_sha256 ~ '^[0-9a-f]{64}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_strategy_versions_strategy_fk FOREIGN KEY (strategy_id, user_id) REFERENCES public.quant_strategies (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_strategy_versions_unique UNIQUE (strategy_id, version),
	CONSTRAINT quant_strategy_versions_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.quant_backtest_configs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	strategy_version_id uuid NOT NULL,
	dataset_id uuid NOT NULL REFERENCES public.quant_datasets(id) ON DELETE RESTRICT,
	name text NOT NULL CONSTRAINT quant_backtest_configs_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
	spec jsonb NOT NULL CONSTRAINT quant_backtest_configs_spec_check CHECK (jsonb_typeof(spec) = 'object' AND pg_column_size(spec) <= 32768),
	spec_sha256 text NOT NULL CONSTRAINT quant_backtest_configs_sha_check CHECK (spec_sha256 ~ '^[0-9a-f]{64}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_backtest_configs_version_fk FOREIGN KEY (strategy_version_id, user_id) REFERENCES public.quant_strategy_versions (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_backtest_configs_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX quant_backtest_configs_user_idx ON public.quant_backtest_configs (user_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE public.quant_backtest_runs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	config_id uuid NOT NULL,
	status text NOT NULL DEFAULT 'QUEUED' CONSTRAINT quant_backtest_runs_status_check CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
	cancel_requested boolean NOT NULL DEFAULT false,
	progress integer NOT NULL DEFAULT 0 CONSTRAINT quant_backtest_runs_progress_check CHECK (progress BETWEEN 0 AND 100),
	attempts integer NOT NULL DEFAULT 0 CONSTRAINT quant_backtest_runs_attempts_check CHECK (attempts BETWEEN 0 AND 20),
	lease_until timestamptz,
	engine_version text CONSTRAINT quant_backtest_runs_engine_check CHECK (engine_version IS NULL OR char_length(engine_version) BETWEEN 1 AND 60),
	error_code text CONSTRAINT quant_backtest_runs_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{2,60}$'),
	result_checksum text CONSTRAINT quant_backtest_runs_checksum_check CHECK (result_checksum IS NULL OR result_checksum ~ '^[0-9a-f]{64}$'),
	summary jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT quant_backtest_runs_summary_check CHECK (jsonb_typeof(summary) = 'object' AND pg_column_size(summary) <= 8192),
	queued_at timestamptz NOT NULL DEFAULT now(),
	started_at timestamptz,
	completed_at timestamptz,
	CONSTRAINT quant_backtest_runs_config_fk FOREIGN KEY (config_id, user_id) REFERENCES public.quant_backtest_configs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_backtest_runs_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX quant_backtest_runs_user_idx ON public.quant_backtest_runs (user_id, queued_at DESC);
--> statement-breakpoint
CREATE INDEX quant_backtest_runs_open_idx ON public.quant_backtest_runs (status, queued_at) WHERE status IN ('QUEUED', 'RUNNING');
--> statement-breakpoint
CREATE TABLE public.quant_backtest_trades (
	run_id uuid NOT NULL,
	user_id uuid NOT NULL,
	seq integer NOT NULL CONSTRAINT quant_backtest_trades_seq_check CHECK (seq >= 0),
	segment text NOT NULL CONSTRAINT quant_backtest_trades_segment_check CHECK (segment ~ '^[A-Z][A-Z0-9_:]{1,40}$'),
	instrument text NOT NULL,
	side text NOT NULL CONSTRAINT quant_backtest_trades_side_check CHECK (side IN ('BUY', 'SELL')),
	signal_at timestamptz NOT NULL,
	entry_at timestamptz NOT NULL,
	exit_at timestamptz NOT NULL,
	entry_price numeric NOT NULL,
	exit_price numeric NOT NULL,
	quantity numeric NOT NULL CONSTRAINT quant_backtest_trades_quantity_check CHECK (quantity > 0),
	exit_reason text NOT NULL CONSTRAINT quant_backtest_trades_reason_check CHECK (exit_reason IN ('STOP', 'TARGET', 'TIME_EXIT', 'SESSION_END', 'DATA_END', 'GAP_STOP', 'GAP_TARGET')),
	ambiguous boolean NOT NULL,
	gross_pnl numeric NOT NULL,
	total_costs numeric NOT NULL CONSTRAINT quant_backtest_trades_costs_check CHECK (total_costs >= 0),
	net_pnl numeric NOT NULL,
	detail jsonb NOT NULL CONSTRAINT quant_backtest_trades_detail_check CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) <= 4096),
	CONSTRAINT quant_backtest_trades_pk PRIMARY KEY (run_id, seq),
	CONSTRAINT quant_backtest_trades_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.quant_backtest_runs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_backtest_trades_time_check CHECK (entry_at > signal_at AND exit_at >= entry_at)
);
--> statement-breakpoint
CREATE TABLE public.quant_backtest_metrics (
	run_id uuid NOT NULL,
	user_id uuid NOT NULL,
	scope text NOT NULL CONSTRAINT quant_backtest_metrics_scope_check CHECK (scope ~ '^[A-Z][A-Za-z0-9_:. &-]{1,80}$'),
	metrics jsonb NOT NULL CONSTRAINT quant_backtest_metrics_metrics_check CHECK (jsonb_typeof(metrics) = 'object' AND pg_column_size(metrics) <= 16384),
	CONSTRAINT quant_backtest_metrics_pk PRIMARY KEY (run_id, scope),
	CONSTRAINT quant_backtest_metrics_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.quant_backtest_runs (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE public.quant_validation_reports (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	strategy_version_id uuid NOT NULL,
	run_id uuid NOT NULL,
	policy_version text NOT NULL CONSTRAINT quant_validation_reports_policy_check CHECK (char_length(policy_version) BETWEEN 1 AND 60),
	verdict text NOT NULL CONSTRAINT quant_validation_reports_verdict_check CHECK (verdict IN ('PASS', 'FAIL', 'INSUFFICIENT_EVIDENCE')),
	criteria jsonb NOT NULL CONSTRAINT quant_validation_reports_criteria_check CHECK (jsonb_typeof(criteria) = 'array' AND pg_column_size(criteria) <= 16384),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_validation_reports_version_fk FOREIGN KEY (strategy_version_id, user_id) REFERENCES public.quant_strategy_versions (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_validation_reports_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.quant_backtest_runs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_validation_reports_once UNIQUE (run_id, policy_version),
	CONSTRAINT quant_validation_reports_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.quant_strategy_events (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	strategy_id uuid NOT NULL,
	user_id uuid NOT NULL,
	from_state text,
	to_state text NOT NULL,
	reason text NOT NULL CONSTRAINT quant_strategy_events_reason_check CHECK (char_length(reason) BETWEEN 1 AND 400),
	validation_report_id uuid,
	actor text NOT NULL CONSTRAINT quant_strategy_events_actor_check CHECK (actor ~ '^(user|system):[A-Za-z0-9_.-]{1,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_strategy_events_strategy_fk FOREIGN KEY (strategy_id, user_id) REFERENCES public.quant_strategies (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_strategy_events_report_fk FOREIGN KEY (validation_report_id, user_id) REFERENCES public.quant_validation_reports (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX quant_strategy_events_strategy_idx ON public.quant_strategy_events (strategy_id, created_at DESC);
--> statement-breakpoint
CREATE TRIGGER quant_datasets_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_datasets FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_bars_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_bars FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_strategies_guard BEFORE UPDATE OR DELETE ON public.quant_strategies FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_strategy_versions_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_strategy_versions FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_strategy_events_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_strategy_events FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_backtest_configs_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_backtest_configs FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_backtest_runs_guard BEFORE UPDATE OR DELETE ON public.quant_backtest_runs FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_backtest_trades_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_backtest_trades FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_backtest_metrics_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_backtest_metrics FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_validation_reports_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_validation_reports FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['quant_datasets', 'quant_bars', 'quant_strategies', 'quant_strategy_versions', 'quant_strategy_events', 'quant_backtest_configs', 'quant_backtest_runs', 'quant_backtest_trades', 'quant_backtest_metrics', 'quant_validation_reports'] LOOP
		EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
	END LOOP;
	-- owner-only tables
	FOREACH t IN ARRAY ARRAY['quant_strategies', 'quant_strategy_versions', 'quant_strategy_events', 'quant_backtest_runs', 'quant_backtest_trades', 'quant_backtest_metrics', 'quant_validation_reports'] LOOP
		EXECUTE format('CREATE POLICY %I ON public.%I USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()))', t || '_owner_only', t);
	END LOOP;
END
$$;
--> statement-breakpoint
-- Datasets: a bound user reads their own PRIVATE datasets and every PLATFORM dataset; the runtime role can INSERT only its bound user's PRIVATE dataset. No policy lets a runtime role write a PLATFORM row.
CREATE POLICY quant_datasets_read ON public.quant_datasets FOR SELECT USING ((SELECT public.twins_bound_user_id()) IS NOT NULL AND (visibility = 'PLATFORM' OR user_id = (SELECT public.twins_bound_user_id())));
--> statement-breakpoint
CREATE POLICY quant_datasets_insert_private ON public.quant_datasets FOR INSERT WITH CHECK (visibility = 'PRIVATE' AND user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY quant_bars_read ON public.quant_bars FOR SELECT USING ((SELECT public.twins_bound_user_id()) IS NOT NULL AND (owner_key = '00000000-0000-0000-0000-000000000000'::uuid OR owner_key = (SELECT public.twins_bound_user_id())));
--> statement-breakpoint
CREATE POLICY quant_bars_insert_private ON public.quant_bars FOR INSERT WITH CHECK (owner_key = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- A configuration is its owner's, and may name only a dataset that owner can see (the sub-select runs under the caller's own row-level security on quant_datasets).
CREATE POLICY quant_backtest_configs_owner_only ON public.quant_backtest_configs USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()) AND EXISTS (SELECT 1 FROM public.quant_datasets d WHERE d.id = dataset_id));
