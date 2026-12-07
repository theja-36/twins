-- R5 (continued): the remaining quantitative-intelligence storage. Additive and forward-only: nine new, empty tables, five admin-only INSERT policies, and six sealing triggers (three of them on
-- 0066 tables: bars, trades and statistics). No existing column, policy, function, role or role script is changed; every new table inherits the generic runtime grants of the role scripts (append-only: SELECT, INSERT) and reuses the 0066 guard function (which refuses every UPDATE and
-- DELETE on a table it does not name). Only brief catalogue locks; safe to apply online.
--
--   quant_signal_sets        one user's imported signal history (a Telegram export or a structured file): PRIVATE, immutable, with the user's statement of their right to use it.
--   quant_signals            one row per source message: the preserved text, the deterministic parse, an explicit state, a confidence, and its relationship to the original signal it belongs to.
--   quant_signal_outcomes    what happened to one reconstructed signal in one replay run (a backtest run of the SIGNAL_REPLAY family): the outcome class with its method and evidence.
--   quant_instruments        DATED instrument and contract terms (lot size, tick size, segment; for derivatives the underlying, expiry, strike and option type), each with its source.
--   quant_fee_schedules      DATED transaction-charge schedules, each with its source.
--   quant_option_snapshots   historical option-chain observations of a dataset version: bid, ask, last, volume, open interest, implied volatility and Greeks, each Greek set labelled
--                            PROVIDER_REPORTED or MODEL_DERIVED (with the model and inputs) or absent. A current chain is never stored as history: every row carries its own observation time.
--   quant_opportunity_links  for each (user, opportunity candidate) the decision cycle examined: the strategy family, the exact strategy version and validation report that made it eligible for
--                            the paper path, or the reason it stayed research-only.
--   quant_learning_findings  evidence-based findings about a strategy version from its paper outcomes (rolling performance, degradation, per-trade analysis) and the proposals that follow
--                            (suspend, research an improvement). A proposal changes nothing by itself.
--   quant_learning_reviews   a person's decision on a proposal (ACCEPTED / DISMISSED) with the reason.
--
-- OWNERSHIP: as in 0066. Private rows are their owner's (FORCE row-level security on the transaction-bound user). Datasets, bars, option snapshots, instrument terms and fee schedules may also be
-- PLATFORM (owner_key = the nil UUID): readable by every bound user and insertable ONLY while the bound user is an ACTIVE ADMIN. No runtime role can update or delete any of them.
-- SEALING (found while verifying the R5 tenancy-sweep exceptions): the insert policies let a bound owner INSERT into their own dataset or run at any later time, so the rows under a
-- content-hashed dataset version, a signal history or a finished run could have been ADDED TO after the fact (never changed or removed: the guard already refuses that), leaving the stored hash
-- or checksum describing less than the table holds. Six statement-level triggers close it for every role, the owner included: bars, option observations and signals are accepted only in the
-- transaction that creates their dataset / signal set (the parent row's xmin is this transaction); trades, statistics and signal outcomes only while their run is RUNNING (the completing
-- transaction inserts them and then marks the run COMPLETED, after which the run is immutable). The function is SECURITY INVOKER and reads only rows its caller may already read.
CREATE TABLE public.quant_signal_sets (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	name text NOT NULL CONSTRAINT quant_signal_sets_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
	source_kind text NOT NULL CONSTRAINT quant_signal_sets_kind_check CHECK (source_kind IN ('TELEGRAM_EXPORT', 'STRUCTURED')),
	source_label text NOT NULL CONSTRAINT quant_signal_sets_label_check CHECK (char_length(source_label) BETWEEN 1 AND 120),
	provenance text NOT NULL CONSTRAINT quant_signal_sets_provenance_check CHECK (provenance IN ('REAL', 'FIXTURE', 'SIMULATED')),
	permission_note text NOT NULL CONSTRAINT quant_signal_sets_permission_check CHECK (char_length(permission_note) BETWEEN 10 AND 400),
	content_sha256 text NOT NULL CONSTRAINT quant_signal_sets_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
	algorithm_version text NOT NULL CONSTRAINT quant_signal_sets_algo_check CHECK (char_length(algorithm_version) BETWEEN 1 AND 80),
	message_count integer NOT NULL CONSTRAINT quant_signal_sets_count_check CHECK (message_count >= 0),
	stats jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT quant_signal_sets_stats_check CHECK (jsonb_typeof(stats) = 'object' AND pg_column_size(stats) <= 8192),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_signal_sets_content_unique UNIQUE (user_id, content_sha256, algorithm_version),
	CONSTRAINT quant_signal_sets_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.quant_signals (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	set_id uuid NOT NULL,
	user_id uuid NOT NULL,
	seq integer NOT NULL CONSTRAINT quant_signals_seq_check CHECK (seq >= 0),
	source_ref text NOT NULL CONSTRAINT quant_signals_ref_check CHECK (char_length(source_ref) BETWEEN 1 AND 120),
	message_at timestamptz NOT NULL,
	edited_at timestamptz,
	root_ref text CONSTRAINT quant_signals_root_check CHECK (root_ref IS NULL OR char_length(root_ref) BETWEEN 1 AND 120),
	relation text NOT NULL CONSTRAINT quant_signals_relation_check CHECK (relation IN ('ORIGINAL', 'ENTRY_UPDATE', 'STOP_UPDATE', 'TARGET_UPDATE', 'PARTIAL_BOOKING', 'EXIT', 'CANCELLATION', 'OUTCOME_CLAIM', 'NONE')),
	state text NOT NULL CONSTRAINT quant_signals_state_check CHECK (state IN ('PARSED', 'PARTIALLY_PARSED', 'NEEDS_REVIEW', 'INVALID', 'DUPLICATE', 'CANCELLED', 'RECONSTRUCTED', 'NOT_A_SIGNAL')),
	confidence numeric NOT NULL CONSTRAINT quant_signals_confidence_check CHECK (confidence >= 0 AND confidence <= 1),
	record jsonb NOT NULL CONSTRAINT quant_signals_record_check CHECK (jsonb_typeof(record) = 'object' AND pg_column_size(record) <= 8192),
	raw_text text NOT NULL CONSTRAINT quant_signals_text_check CHECK (char_length(raw_text) <= 4096),
	text_sha256 text NOT NULL CONSTRAINT quant_signals_text_sha_check CHECK (text_sha256 ~ '^[0-9a-f]{64}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_signals_set_fk FOREIGN KEY (set_id, user_id) REFERENCES public.quant_signal_sets (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_signals_seq_unique UNIQUE (set_id, seq),
	CONSTRAINT quant_signals_ref_unique UNIQUE (set_id, source_ref),
	CONSTRAINT quant_signals_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX quant_signals_set_state_idx ON public.quant_signals (set_id, state, message_at);
--> statement-breakpoint
CREATE TABLE public.quant_signal_outcomes (
	run_id uuid NOT NULL,
	user_id uuid NOT NULL,
	signal_id uuid NOT NULL,
	source_ref text NOT NULL,
	outcome text NOT NULL CONSTRAINT quant_signal_outcomes_outcome_check CHECK (outcome IN ('TARGET_1_HIT', 'TARGET_2_HIT', 'TARGET_3_HIT', 'STOPLOSS_HIT', 'PARTIAL_PROFIT', 'BREAKEVEN', 'TIME_EXIT', 'EXPIRED', 'CANCELLED', 'UNVERIFIABLE', 'AMBIGUOUS')),
	reason text CONSTRAINT quant_signal_outcomes_reason_check CHECK (reason IS NULL OR reason ~ '^[A-Z0-9_]{2,60}$'),
	net_pnl numeric,
	evidence jsonb NOT NULL CONSTRAINT quant_signal_outcomes_evidence_check CHECK (jsonb_typeof(evidence) = 'object' AND pg_column_size(evidence) <= 8192),
	CONSTRAINT quant_signal_outcomes_pk PRIMARY KEY (run_id, signal_id),
	CONSTRAINT quant_signal_outcomes_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.quant_backtest_runs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_signal_outcomes_signal_fk FOREIGN KEY (signal_id, user_id) REFERENCES public.quant_signals (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE public.quant_instruments (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
	owner_key uuid GENERATED ALWAYS AS (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED,
	instrument text NOT NULL CONSTRAINT quant_instruments_instrument_check CHECK (instrument ~ '^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$'),
	kind text NOT NULL CONSTRAINT quant_instruments_kind_check CHECK (kind IN ('INDEX', 'EQUITY', 'FUTURE', 'OPTION')),
	underlying text CONSTRAINT quant_instruments_underlying_check CHECK (underlying IS NULL OR underlying ~ '^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$'),
	expiry date,
	strike numeric CONSTRAINT quant_instruments_strike_check CHECK (strike IS NULL OR strike > 0),
	option_type text CONSTRAINT quant_instruments_option_type_check CHECK (option_type IS NULL OR option_type IN ('CE', 'PE')),
	lot_size integer NOT NULL CONSTRAINT quant_instruments_lot_check CHECK (lot_size >= 1),
	tick_size numeric NOT NULL CONSTRAINT quant_instruments_tick_check CHECK (tick_size > 0),
	segment text NOT NULL CONSTRAINT quant_instruments_segment_check CHECK (segment ~ '^[A-Z][A-Z0-9_]{1,30}$'),
	effective_from date NOT NULL,
	effective_to date,
	source text NOT NULL CONSTRAINT quant_instruments_source_check CHECK (char_length(source) BETWEEN 1 AND 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_instruments_dates_check CHECK (effective_to IS NULL OR effective_to > effective_from),
	CONSTRAINT quant_instruments_derivative_check CHECK ((kind = 'OPTION') = (strike IS NOT NULL AND option_type IS NOT NULL) AND (kind IN ('OPTION', 'FUTURE')) = (expiry IS NOT NULL AND underlying IS NOT NULL)),
	CONSTRAINT quant_instruments_unique UNIQUE (owner_key, instrument, effective_from)
);
--> statement-breakpoint
CREATE TABLE public.quant_fee_schedules (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
	owner_key uuid GENERATED ALWAYS AS (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED,
	fee_version text NOT NULL CONSTRAINT quant_fee_schedules_version_check CHECK (char_length(fee_version) BETWEEN 1 AND 60),
	segment text NOT NULL CONSTRAINT quant_fee_schedules_segment_check CHECK (segment ~ '^[A-Z][A-Z0-9_]{1,30}$'),
	source_kind text NOT NULL CONSTRAINT quant_fee_schedules_source_check CHECK (source_kind IN ('OFFICIAL', 'OPERATOR_FILE', 'FIXTURE')),
	effective_from timestamptz NOT NULL,
	effective_to timestamptz,
	schedule jsonb NOT NULL CONSTRAINT quant_fee_schedules_schedule_check CHECK (jsonb_typeof(schedule) = 'object' AND pg_column_size(schedule) <= 4096),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_fee_schedules_dates_check CHECK (effective_to IS NULL OR effective_to > effective_from),
	CONSTRAINT quant_fee_schedules_unique UNIQUE (owner_key, fee_version, segment, effective_from)
);
--> statement-breakpoint
CREATE TABLE public.quant_option_snapshots (
	dataset_id uuid NOT NULL,
	owner_key uuid NOT NULL,
	instrument text NOT NULL CONSTRAINT quant_option_snapshots_instrument_check CHECK (instrument ~ '^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$'),
	ts timestamptz NOT NULL,
	bid numeric, ask numeric, ltp numeric, volume numeric, open_interest numeric, oi_change numeric, implied_volatility numeric,
	delta numeric, gamma numeric, theta numeric, vega numeric, rho numeric, underlying_price numeric,
	greeks_basis text NOT NULL CONSTRAINT quant_option_snapshots_basis_check CHECK (greeks_basis IN ('PROVIDER_REPORTED', 'MODEL_DERIVED', 'NONE')),
	greeks_model jsonb CONSTRAINT quant_option_snapshots_model_check CHECK (greeks_model IS NULL OR (jsonb_typeof(greeks_model) = 'object' AND pg_column_size(greeks_model) <= 1024)),
	CONSTRAINT quant_option_snapshots_pk PRIMARY KEY (dataset_id, instrument, ts),
	CONSTRAINT quant_option_snapshots_dataset_fk FOREIGN KEY (dataset_id, owner_key) REFERENCES public.quant_datasets (id, owner_key) ON DELETE RESTRICT,
	CONSTRAINT quant_option_snapshots_values_check CHECK ((bid IS NULL OR bid >= 0) AND (ask IS NULL OR ask >= 0) AND (ltp IS NULL OR ltp >= 0) AND (volume IS NULL OR volume >= 0) AND (open_interest IS NULL OR open_interest >= 0) AND (implied_volatility IS NULL OR implied_volatility >= 0) AND (bid IS NULL OR ask IS NULL OR ask >= bid)),
	CONSTRAINT quant_option_snapshots_greeks_check CHECK ((greeks_basis = 'NONE') = (delta IS NULL AND gamma IS NULL AND theta IS NULL AND vega IS NULL AND rho IS NULL) AND (greeks_basis = 'MODEL_DERIVED') = (greeks_model IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE public.quant_opportunity_links (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	candidate_id uuid NOT NULL REFERENCES public.opportunity_candidates(id) ON DELETE RESTRICT,
	family text NOT NULL CONSTRAINT quant_opportunity_links_family_check CHECK (family ~ '^[A-Z][A-Z0-9_]{1,40}$'),
	mode text NOT NULL CONSTRAINT quant_opportunity_links_mode_check CHECK (mode IN ('ENFORCE', 'ANNOTATE')),
	status text NOT NULL CONSTRAINT quant_opportunity_links_status_check CHECK (status IN ('ELIGIBLE', 'NO_STRATEGY', 'RESEARCH_ONLY', 'REJECTED', 'SUSPENDED', 'RETIRED', 'VALIDATION_EXPIRED', 'NOT_APPLICABLE')),
	strategy_id uuid,
	strategy_version_id uuid,
	validation_report_id uuid,
	detail jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT quant_opportunity_links_detail_check CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) <= 2048),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_opportunity_links_version_fk FOREIGN KEY (strategy_version_id, user_id) REFERENCES public.quant_strategy_versions (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_opportunity_links_report_fk FOREIGN KEY (validation_report_id, user_id) REFERENCES public.quant_validation_reports (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_opportunity_links_strategy_fk FOREIGN KEY (strategy_id, user_id) REFERENCES public.quant_strategies (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_opportunity_links_eligible_check CHECK (status <> 'ELIGIBLE' OR (strategy_version_id IS NOT NULL AND validation_report_id IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX quant_opportunity_links_lookup_idx ON public.quant_opportunity_links (user_id, candidate_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE public.quant_learning_findings (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	strategy_id uuid NOT NULL,
	strategy_version_id uuid NOT NULL,
	kind text NOT NULL CONSTRAINT quant_learning_findings_kind_check CHECK (kind IN ('ROLLING_PERFORMANCE', 'DEGRADATION', 'TRADE_ANALYSIS', 'SUSPENSION_PROPOSAL', 'IMPROVEMENT_PROPOSAL')),
	severity text NOT NULL CONSTRAINT quant_learning_findings_severity_check CHECK (severity IN ('INFO', 'WATCH', 'ALERT')),
	dedupe_key text NOT NULL CONSTRAINT quant_learning_findings_dedupe_check CHECK (dedupe_key ~ '^[A-Za-z0-9_.:-]{4,160}$'),
	policy_version text NOT NULL CONSTRAINT quant_learning_findings_policy_check CHECK (char_length(policy_version) BETWEEN 1 AND 60),
	summary text NOT NULL CONSTRAINT quant_learning_findings_summary_check CHECK (char_length(summary) BETWEEN 1 AND 400),
	evidence jsonb NOT NULL CONSTRAINT quant_learning_findings_evidence_check CHECK (jsonb_typeof(evidence) = 'object' AND pg_column_size(evidence) <= 16384),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_learning_findings_strategy_fk FOREIGN KEY (strategy_id, user_id) REFERENCES public.quant_strategies (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_learning_findings_version_fk FOREIGN KEY (strategy_version_id, user_id) REFERENCES public.quant_strategy_versions (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_learning_findings_dedupe_unique UNIQUE (user_id, dedupe_key),
	CONSTRAINT quant_learning_findings_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.quant_learning_reviews (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	finding_id uuid NOT NULL,
	decision text NOT NULL CONSTRAINT quant_learning_reviews_decision_check CHECK (decision IN ('ACCEPTED', 'DISMISSED')),
	reason text NOT NULL CONSTRAINT quant_learning_reviews_reason_check CHECK (char_length(reason) BETWEEN 5 AND 400),
	actor text NOT NULL CONSTRAINT quant_learning_reviews_actor_check CHECK (actor ~ '^user:[A-Za-z0-9_.-]{1,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_learning_reviews_finding_fk FOREIGN KEY (finding_id, user_id) REFERENCES public.quant_learning_findings (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_learning_reviews_once UNIQUE (finding_id)
);
--> statement-breakpoint
DO $$
DECLARE t text; adm text := 'EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = ''ADMIN'' AND u.is_active)'; nil text := '''00000000-0000-0000-0000-000000000000''::uuid';
BEGIN
	FOREACH t IN ARRAY ARRAY['quant_signal_sets', 'quant_signals', 'quant_signal_outcomes', 'quant_instruments', 'quant_fee_schedules', 'quant_option_snapshots', 'quant_opportunity_links', 'quant_learning_findings', 'quant_learning_reviews'] LOOP
		EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard()', t || '_no_update_delete', t);
		EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
	END LOOP;
	FOREACH t IN ARRAY ARRAY['quant_signal_sets', 'quant_signals', 'quant_signal_outcomes', 'quant_opportunity_links', 'quant_learning_findings', 'quant_learning_reviews'] LOOP
		EXECUTE format('CREATE POLICY %I ON public.%I USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()))', t || '_owner_only', t);
	END LOOP;
	-- private-or-platform reference data: read your own and the platform's; insert your own; a PLATFORM row only while an ACTIVE ADMIN is bound
	FOREACH t IN ARRAY ARRAY['quant_instruments', 'quant_fee_schedules', 'quant_option_snapshots'] LOOP
		EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING ((SELECT public.twins_bound_user_id()) IS NOT NULL AND (owner_key = %s OR owner_key = (SELECT public.twins_bound_user_id())))', t || '_read', t, nil);
		EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (owner_key = (SELECT public.twins_bound_user_id()))', t || '_insert_private', t);
		EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (owner_key = %s AND %s)', t || '_insert_platform_admin', t, nil, adm);
	END LOOP;
	EXECUTE format('CREATE POLICY quant_datasets_insert_platform_admin ON public.quant_datasets FOR INSERT WITH CHECK (visibility = ''PLATFORM'' AND user_id IS NULL AND %s)', adm);
	EXECUTE format('CREATE POLICY quant_bars_insert_platform_admin ON public.quant_bars FOR INSERT WITH CHECK (owner_key = %s AND %s)', nil, adm);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_quant_sealed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bad boolean;
BEGIN
	IF TG_ARGV[0] = 'CREATED_HERE' THEN
		EXECUTE format('SELECT EXISTS (SELECT 1 FROM added a WHERE NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.id = a.%I AND p.xmin = pg_current_xact_id()::xid))', TG_ARGV[1], TG_ARGV[2]) INTO bad;
		IF bad THEN RAISE EXCEPTION 'sealed: % rows are added only in the transaction that creates their parent row', TG_TABLE_NAME USING ERRCODE = 'check_violation'; END IF;
	ELSE
		SELECT EXISTS (SELECT 1 FROM added a WHERE NOT EXISTS (SELECT 1 FROM public.quant_backtest_runs p WHERE p.id = a.run_id AND p.status = 'RUNNING')) INTO bad;
		IF bad THEN RAISE EXCEPTION 'sealed: % rows are added only while their run is RUNNING', TG_TABLE_NAME USING ERRCODE = 'check_violation'; END IF;
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER quant_bars_sealed AFTER INSERT ON public.quant_bars REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('CREATED_HERE', 'quant_datasets', 'dataset_id');
--> statement-breakpoint
CREATE TRIGGER quant_option_snapshots_sealed AFTER INSERT ON public.quant_option_snapshots REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('CREATED_HERE', 'quant_datasets', 'dataset_id');
--> statement-breakpoint
CREATE TRIGGER quant_signals_sealed AFTER INSERT ON public.quant_signals REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('CREATED_HERE', 'quant_signal_sets', 'set_id');
--> statement-breakpoint
CREATE TRIGGER quant_backtest_trades_sealed AFTER INSERT ON public.quant_backtest_trades REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('RUNNING');
--> statement-breakpoint
CREATE TRIGGER quant_backtest_metrics_sealed AFTER INSERT ON public.quant_backtest_metrics REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('RUNNING');
--> statement-breakpoint
CREATE TRIGGER quant_signal_outcomes_sealed AFTER INSERT ON public.quant_signal_outcomes REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.twins_quant_sealed('RUNNING');
--> statement-breakpoint
-- OWNERSHIP OF A CONFIGURATION'S DATASET, AT THE KEY (found while verifying the R5 tenancy-sweep exceptions). 0066 pointed a configuration at its dataset by id alone and relied on the INSERT
-- policy's visibility sub-select to stop one user naming another's private dataset: correct under row-level security, but nothing in the KEY said so. The configuration now carries the owner key
-- of the dataset it names; the composite key proves that dataset has exactly that owner, and the CHECK allows only the configuration's own user or PLATFORM (the nil UUID). A configuration
-- that names another user's private dataset is now impossible for EVERY role, including one that bypasses row-level security. The policy check stays as a second line.
-- Existing rows (none outside test databases: 0066 is unreleased) are filled from their dataset with the guard and FORCE lifted for that one statement.
ALTER TABLE public.quant_backtest_configs ADD COLUMN dataset_owner_key uuid;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs DISABLE TRIGGER quant_backtest_configs_no_update_delete;
--> statement-breakpoint
ALTER TABLE public.quant_datasets NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE public.quant_backtest_configs c SET dataset_owner_key = d.owner_key FROM public.quant_datasets d WHERE d.id = c.dataset_id;
--> statement-breakpoint
ALTER TABLE public.quant_datasets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs ENABLE TRIGGER quant_backtest_configs_no_update_delete;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs ALTER COLUMN dataset_owner_key SET NOT NULL;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs ADD CONSTRAINT quant_backtest_configs_dataset_owner_fk FOREIGN KEY (dataset_id, dataset_owner_key) REFERENCES public.quant_datasets (id, owner_key) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs ADD CONSTRAINT quant_backtest_configs_dataset_owner_check CHECK (dataset_owner_key = user_id OR dataset_owner_key = '00000000-0000-0000-0000-000000000000'::uuid);
--> statement-breakpoint
ALTER TABLE public.quant_backtest_configs DROP CONSTRAINT quant_backtest_configs_dataset_id_fkey;
