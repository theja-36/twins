-- HAND-WRITTEN (Stage 10.6: AI provider integration and governance). Additive: three columns on the existing AI usage ledger, four new tables, guards and SECURITY DEFINER budget functions.
--
-- ai_usage_records (EXTENDED, 0035)  cost_class (ACTUAL = provider-reported, ESTIMATED = tokens x a verified price, UNKNOWN, NONE) and provider_cost_usd: an estimate is never stored as an actual. run_id links a usage row to the task run.
-- ai_models               the PLATFORM model catalogue: what a provider LISTS (with only the capabilities, context window and prices the provider itself exposes), separately from what an administrator APPROVED and what was SEEN WORKING.
-- ai_task_routes          per task category: enabled flag, primary and optional fallback model, token and time bounds. Administrator-owned.
-- ai_task_runs            one row per user task request: idempotency, provenance (provider, model, prompt id/version/hash, evidence references, request and response times), the AI-DERIVED output (labelled), usage and cost class.
-- ai_budget_reservations  per-run reservation of the worst-case cost BEFORE any paid call; per-user and platform daily/monthly limits enforced under one global advisory lock.
--> statement-breakpoint
ALTER TABLE public.ai_usage_records ADD COLUMN cost_class text NOT NULL DEFAULT 'ESTIMATED' CONSTRAINT ai_usage_records_cost_class_check CHECK (cost_class IN ('ACTUAL', 'ESTIMATED', 'UNKNOWN', 'NONE'));
--> statement-breakpoint
ALTER TABLE public.ai_usage_records ADD COLUMN provider_cost_usd numeric(16, 8) CONSTRAINT ai_usage_records_provider_cost_check CHECK (provider_cost_usd IS NULL OR provider_cost_usd >= 0);
--> statement-breakpoint
ALTER TABLE public.ai_usage_records ADD COLUMN run_id uuid;
--> statement-breakpoint
CREATE INDEX ai_usage_records_run_idx ON public.ai_usage_records (run_id);
--> statement-breakpoint
CREATE TABLE public.ai_models (
	provider text NOT NULL CONSTRAINT ai_models_provider_check CHECK (provider IN ('openai', 'anthropic', 'openrouter')),
	model_id text NOT NULL CONSTRAINT ai_models_id_check CHECK (model_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$'),
	display_name text NOT NULL CONSTRAINT ai_models_name_check CHECK (char_length(display_name) BETWEEN 1 AND 200),
	listed boolean NOT NULL DEFAULT true,
	lifecycle text CONSTRAINT ai_models_lifecycle_check CHECK (lifecycle IS NULL OR lifecycle ~ '^[a-z_]{1,30}$'),
	context_window integer CONSTRAINT ai_models_ctx_check CHECK (context_window IS NULL OR context_window > 0),
	max_output_tokens integer CONSTRAINT ai_models_maxout_check CHECK (max_output_tokens IS NULL OR max_output_tokens > 0),
	input_modalities text[] NOT NULL DEFAULT '{}',
	output_modalities text[] NOT NULL DEFAULT '{}',
	capabilities jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT ai_models_caps_check CHECK (jsonb_typeof(capabilities) = 'object' AND pg_column_size(capabilities) <= 4096),
	input_price_per_mtok numeric(14, 6) CONSTRAINT ai_models_in_price_check CHECK (input_price_per_mtok IS NULL OR input_price_per_mtok >= 0),
	output_price_per_mtok numeric(14, 6) CONSTRAINT ai_models_out_price_check CHECK (output_price_per_mtok IS NULL OR output_price_per_mtok >= 0),
	price_source text CONSTRAINT ai_models_price_source_check CHECK (price_source IS NULL OR price_source IN ('PROVIDER_API', 'ADMIN_ENTERED')),
	price_reference text CONSTRAINT ai_models_price_ref_check CHECK (price_reference IS NULL OR price_reference ~ '^https://[^\s]{4,250}$'),
	price_verified_at timestamptz,
	catalogue_seen_at timestamptz NOT NULL DEFAULT now(),
	approval text NOT NULL DEFAULT 'UNREVIEWED' CONSTRAINT ai_models_approval_check CHECK (approval IN ('UNREVIEWED', 'APPROVED', 'DISABLED')),
	approval_by uuid,
	approval_at timestamptz,
	approval_note text CONSTRAINT ai_models_note_check CHECK (approval_note IS NULL OR char_length(approval_note) <= 500),
	last_success_at timestamptz,
	CONSTRAINT ai_models_pk PRIMARY KEY (provider, model_id),
	CONSTRAINT ai_models_price_complete CHECK ((input_price_per_mtok IS NULL) = (output_price_per_mtok IS NULL) AND (input_price_per_mtok IS NULL) = (price_source IS NULL) AND (price_source IS NULL) = (price_verified_at IS NULL)),
	CONSTRAINT ai_models_admin_price_ref CHECK (price_source IS DISTINCT FROM 'ADMIN_ENTERED' OR price_reference IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE public.ai_task_routes (
	task text PRIMARY KEY CONSTRAINT ai_task_routes_task_check CHECK (task IN ('RESEARCH_SUMMARY', 'NEWS_CLASSIFICATION', 'SENTIMENT', 'EVENT_EXTRACTION', 'MARKET_COMMENTARY', 'STRATEGY_EXPLANATION', 'DECISION_EXPLANATION', 'GENERAL_ASSISTANT')),
	enabled boolean NOT NULL DEFAULT false,
	primary_provider text, primary_model text,
	fallback_provider text, fallback_model text,
	max_output_tokens integer NOT NULL DEFAULT 400 CONSTRAINT ai_task_routes_tokens_check CHECK (max_output_tokens BETWEEN 16 AND 4000),
	timeout_ms integer NOT NULL DEFAULT 30000 CONSTRAINT ai_task_routes_timeout_check CHECK (timeout_ms BETWEEN 1000 AND 120000),
	updated_by uuid,
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT ai_task_routes_primary_fk FOREIGN KEY (primary_provider, primary_model) REFERENCES public.ai_models (provider, model_id) ON DELETE RESTRICT,
	CONSTRAINT ai_task_routes_fallback_fk FOREIGN KEY (fallback_provider, fallback_model) REFERENCES public.ai_models (provider, model_id) ON DELETE RESTRICT,
	CONSTRAINT ai_task_routes_enabled_needs_primary CHECK (NOT enabled OR (primary_provider IS NOT NULL AND primary_model IS NOT NULL)),
	CONSTRAINT ai_task_routes_pairs CHECK ((primary_provider IS NULL) = (primary_model IS NULL) AND (fallback_provider IS NULL) = (fallback_model IS NULL)),
	CONSTRAINT ai_task_routes_fallback_differs CHECK (fallback_model IS NULL OR fallback_provider <> primary_provider OR fallback_model <> primary_model)
);
--> statement-breakpoint
INSERT INTO public.ai_task_routes (task) VALUES ('RESEARCH_SUMMARY'), ('NEWS_CLASSIFICATION'), ('SENTIMENT'), ('EVENT_EXTRACTION'), ('MARKET_COMMENTARY'), ('STRATEGY_EXPLANATION'), ('DECISION_EXPLANATION'), ('GENERAL_ASSISTANT');
--> statement-breakpoint
CREATE TABLE public.ai_task_runs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	task text NOT NULL CONSTRAINT ai_runs_task_check CHECK (task ~ '^[A-Z_]{3,40}$'),
	idempotency_key text NOT NULL CONSTRAINT ai_runs_idem_check CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	status text NOT NULL DEFAULT 'RUNNING' CONSTRAINT ai_runs_status_check CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'UNCERTAIN')),
	requested_at timestamptz NOT NULL DEFAULT now(),
	responded_at timestamptz,
	provider text, model text,
	attempts jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT ai_runs_attempts_check CHECK (jsonb_typeof(attempts) = 'array' AND pg_column_size(attempts) <= 4096),
	prompt_id text, prompt_version text,
	prompt_sha256 text CONSTRAINT ai_runs_prompt_sha_check CHECK (prompt_sha256 IS NULL OR prompt_sha256 ~ '^[0-9a-f]{64}$'),
	input_sha256 text NOT NULL CONSTRAINT ai_runs_input_sha_check CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
	input_chars integer NOT NULL CONSTRAINT ai_runs_input_chars_check CHECK (input_chars >= 0),
	evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT ai_runs_evidence_check CHECK (jsonb_typeof(evidence_refs) = 'array' AND pg_column_size(evidence_refs) <= 4096),
	label text NOT NULL DEFAULT 'AI_DERIVED' CONSTRAINT ai_runs_label_check CHECK (label = 'AI_DERIVED'),
	output jsonb CONSTRAINT ai_runs_output_check CHECK (output IS NULL OR (jsonb_typeof(output) = 'object' AND pg_column_size(output) <= 16384)),
	input_tokens integer CONSTRAINT ai_runs_in_tok_check CHECK (input_tokens IS NULL OR input_tokens >= 0),
	output_tokens integer CONSTRAINT ai_runs_out_tok_check CHECK (output_tokens IS NULL OR output_tokens >= 0),
	cost_class text CONSTRAINT ai_runs_cost_class_check CHECK (cost_class IS NULL OR cost_class IN ('ACTUAL', 'ESTIMATED', 'UNKNOWN', 'NONE')),
	actual_cost_usd numeric(16, 8) CONSTRAINT ai_runs_actual_check CHECK (actual_cost_usd IS NULL OR actual_cost_usd >= 0),
	estimated_cost_usd numeric(16, 8) CONSTRAINT ai_runs_est_check CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
	error_code text CONSTRAINT ai_runs_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{2,60}$'),
	CONSTRAINT ai_runs_idem_unique UNIQUE (user_id, idempotency_key),
	CONSTRAINT ai_runs_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX ai_runs_user_idx ON public.ai_task_runs (user_id, requested_at DESC);
--> statement-breakpoint
CREATE TABLE public.ai_budget_reservations (
	run_id uuid PRIMARY KEY,
	user_id uuid NOT NULL,
	reserved_usd numeric(16, 8) NOT NULL CONSTRAINT ai_budget_reserved_check CHECK (reserved_usd >= 0),
	state text NOT NULL DEFAULT 'RESERVED' CONSTRAINT ai_budget_state_check CHECK (state IN ('RESERVED', 'SETTLED', 'RELEASED')),
	actual_usd numeric(16, 8) CONSTRAINT ai_budget_actual_check CHECK (actual_usd IS NULL OR actual_usd >= 0),
	estimated_usd numeric(16, 8) CONSTRAINT ai_budget_est_check CHECK (estimated_usd IS NULL OR estimated_usd >= 0),
	uncertain_usd numeric(16, 8) NOT NULL DEFAULT 0 CONSTRAINT ai_budget_uncertain_check CHECK (uncertain_usd >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	settled_at timestamptz,
	CONSTRAINT ai_budget_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.ai_task_runs (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX ai_budget_created_idx ON public.ai_budget_reservations (created_at);
--> statement-breakpoint
-- GUARDS: catalogue approval and administrator-entered prices change only for an active ADMIN bound to the transaction; task routes are administrator-owned; a finished run is immutable; reservations keep their identity and a final state is final.
CREATE FUNCTION public.twins_ai_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE adm boolean;
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'AI governance rows are never deleted' USING ERRCODE = 'check_violation'; END IF;
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) INTO adm;
	IF TG_TABLE_NAME = 'ai_models' THEN
		IF TG_OP = 'INSERT' THEN
			IF NEW.approval <> 'UNREVIEWED' OR NEW.price_source = 'ADMIN_ENTERED' OR NEW.last_success_at IS NOT NULL THEN RAISE EXCEPTION 'a catalogue entry starts unreviewed, without an administrator price' USING ERRCODE = 'insufficient_privilege'; END IF;
			RETURN NEW;
		END IF;
		IF (NEW.approval IS DISTINCT FROM OLD.approval OR NEW.approval_note IS DISTINCT FROM OLD.approval_note) AND NOT adm THEN RAISE EXCEPTION 'only an administrator approves or disables a model' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.approval IS DISTINCT FROM OLD.approval THEN NEW.approval_by := public.twins_bound_user_id(); NEW.approval_at := now(); END IF;
		IF (NEW.price_source = 'ADMIN_ENTERED' OR OLD.price_source = 'ADMIN_ENTERED') AND (NEW.input_price_per_mtok IS DISTINCT FROM OLD.input_price_per_mtok OR NEW.output_price_per_mtok IS DISTINCT FROM OLD.output_price_per_mtok OR NEW.price_source IS DISTINCT FROM OLD.price_source OR NEW.price_reference IS DISTINCT FROM OLD.price_reference) AND NOT adm THEN
			RAISE EXCEPTION 'an administrator-entered price changes only by an administrator' USING ERRCODE = 'insufficient_privilege'; END IF;
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_task_routes' THEN
		IF TG_OP = 'INSERT' OR NOT adm THEN RAISE EXCEPTION 'only an administrator changes task routing' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.task <> OLD.task THEN RAISE EXCEPTION 'a task route keeps its task' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_by := public.twins_bound_user_id(); NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_task_runs' THEN
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.task <> OLD.task OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.requested_at <> OLD.requested_at OR NEW.input_sha256 <> OLD.input_sha256 OR NEW.evidence_refs <> OLD.evidence_refs THEN RAISE EXCEPTION 'a task run keeps its identity, input and evidence' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.status <> 'RUNNING' THEN RAISE EXCEPTION 'a finished task run is immutable' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_budget_reservations' THEN
		IF NEW.run_id <> OLD.run_id OR NEW.user_id <> OLD.user_id OR NEW.reserved_usd <> OLD.reserved_usd OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'a reservation keeps its run, owner, amount and time' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.state <> 'RESERVED' THEN RAISE EXCEPTION 'a settled or released reservation is final' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_models_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ai_models FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
CREATE TRIGGER ai_task_routes_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ai_task_routes FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
CREATE TRIGGER ai_task_runs_guard BEFORE UPDATE OR DELETE ON public.ai_task_runs FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
CREATE TRIGGER ai_budget_guard BEFORE UPDATE OR DELETE ON public.ai_budget_reservations FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
ALTER TABLE public.ai_task_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_task_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_task_runs_owner_only ON public.ai_task_runs USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- Committed spend of one reservation: what the provider reported if it did, else the estimate from reported tokens x a verified price, plus anything left UNCERTAIN (a timed-out call that may have been billed); a RESERVED row counts at its full worst case.
CREATE FUNCTION public.twins_ai_committed(r public.ai_budget_reservations) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
	SELECT CASE r.state WHEN 'RESERVED' THEN r.reserved_usd WHEN 'RELEASED' THEN 0 ELSE COALESCE(r.actual_usd, r.estimated_usd, 0) + r.uncertain_usd END;
$$;
--> statement-breakpoint
-- Reserve the worst-case cost of one run for the bound user. Checks, in order, the user's daily and monthly limits and the platform's daily and monthly limits (UTC, database clock) under ONE global lock.
-- Returns RESERVED | ALREADY | USER_DAILY | USER_MONTHLY | PLATFORM_DAILY | PLATFORM_MONTHLY | DENIED.
CREATE FUNCTION public.twins_ai_reserve(p_run uuid, p_cap numeric, p_user_day numeric, p_user_month numeric, p_plat_day numeric, p_plat_month numeric) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	d0 timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	m0 timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	ud numeric; um numeric; pd numeric; pm numeric;
BEGIN
	IF uid IS NULL OR p_cap IS NULL OR p_cap < 0 OR p_user_day IS NULL OR p_user_day < 0 OR p_user_month IS NULL OR p_user_month < 0 OR p_plat_day IS NULL OR p_plat_day < 0 OR p_plat_month IS NULL OR p_plat_month < 0 THEN RETURN 'DENIED'; END IF;
	IF NOT EXISTS (SELECT 1 FROM public.ai_task_runs WHERE id = p_run AND user_id = uid) THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_ai_platform_budget'));
	IF EXISTS (SELECT 1 FROM public.ai_budget_reservations WHERE run_id = p_run) THEN RETURN 'ALREADY'; END IF;
	SELECT COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.user_id = uid AND r.created_at >= d0), 0), COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.user_id = uid), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= d0), 0), COALESCE(SUM(public.twins_ai_committed(r)), 0)
	  INTO ud, um, pd, pm FROM public.ai_budget_reservations r WHERE r.created_at >= m0;
	IF ud + p_cap > p_user_day THEN RETURN 'USER_DAILY'; END IF;
	IF um + p_cap > p_user_month THEN RETURN 'USER_MONTHLY'; END IF;
	IF pd + p_cap > p_plat_day THEN RETURN 'PLATFORM_DAILY'; END IF;
	IF pm + p_cap > p_plat_month THEN RETURN 'PLATFORM_MONTHLY'; END IF;
	INSERT INTO public.ai_budget_reservations (run_id, user_id, reserved_usd) VALUES (p_run, uid, p_cap);
	RETURN 'RESERVED';
END
$$;
--> statement-breakpoint
-- Settle the bound user's reservation. p_release: nothing was sent (frees it). Otherwise actual (provider-reported) and estimated (tokens x verified price) are recorded SEPARATELY, and p_uncertain keeps the worst case of calls whose billing is unknown.
CREATE FUNCTION public.twins_ai_settle(p_run uuid, p_actual numeric, p_estimated numeric, p_uncertain numeric, p_release boolean) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := public.twins_bound_user_id(); r record;
BEGIN
	IF uid IS NULL OR (p_actual IS NOT NULL AND p_actual < 0) OR (p_estimated IS NOT NULL AND p_estimated < 0) OR p_uncertain IS NULL OR p_uncertain < 0 THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_ai_platform_budget'));
	SELECT * INTO r FROM public.ai_budget_reservations WHERE run_id = p_run AND user_id = uid FOR UPDATE;
	IF NOT FOUND THEN RETURN 'DENIED'; END IF;
	IF r.state <> 'RESERVED' THEN RETURN 'NOOP'; END IF;
	IF p_release THEN UPDATE public.ai_budget_reservations SET state = 'RELEASED', settled_at = now() WHERE run_id = p_run; RETURN 'RELEASED'; END IF;
	UPDATE public.ai_budget_reservations SET state = 'SETTLED', actual_usd = p_actual, estimated_usd = p_estimated, uncertain_usd = p_uncertain, settled_at = now() WHERE run_id = p_run;
	RETURN 'SETTLED';
END
$$;
--> statement-breakpoint
-- Aggregates for display. The caller's own figures and the platform totals; the platform breakdown is by provider/model/task only (no user, run or input is revealed).
CREATE FUNCTION public.twins_ai_budget_usage() RETURNS TABLE (user_day numeric, user_month numeric, platform_day numeric, platform_month numeric, platform_actual_month numeric, platform_estimated_month numeric, platform_uncertain_month numeric, platform_reserved_month numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.user_id = public.twins_bound_user_id() AND r.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.user_id = public.twins_bound_user_id()), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)), 0),
	       COALESCE(SUM(r.actual_usd) FILTER (WHERE r.state = 'SETTLED'), 0), COALESCE(SUM(r.estimated_usd) FILTER (WHERE r.state = 'SETTLED' AND r.actual_usd IS NULL), 0),
	       COALESCE(SUM(r.uncertain_usd) FILTER (WHERE r.state = 'SETTLED'), 0), COALESCE(SUM(r.reserved_usd) FILTER (WHERE r.state = 'RESERVED'), 0)
	FROM public.ai_budget_reservations r WHERE r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND public.twins_bound_user_id() IS NOT NULL;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_ai_platform_breakdown() RETURNS TABLE (provider text, model text, task text, outcome text, cost_class text, requests bigint, input_tokens bigint, output_tokens bigint, cost_usd numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT u.provider, u.model, u.task, u.outcome, u.cost_class, count(*), COALESCE(SUM(u.input_tokens), 0), COALESCE(SUM(u.output_tokens), 0), COALESCE(SUM(COALESCE(u.provider_cost_usd, u.cost_usd)), 0)
	FROM public.ai_usage_records u WHERE u.occurred_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND public.twins_bound_user_id() IS NOT NULL
	GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5 LIMIT 500;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ai_reserve(uuid, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ai_settle(uuid, numeric, numeric, numeric, boolean) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ai_budget_usage() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ai_platform_breakdown() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
	GRANT EXECUTE ON FUNCTION public.twins_ai_reserve(uuid, numeric, numeric, numeric, numeric, numeric), public.twins_ai_settle(uuid, numeric, numeric, numeric, boolean), public.twins_ai_budget_usage(), public.twins_ai_platform_breakdown() TO twins_app;
END IF; END $$;
