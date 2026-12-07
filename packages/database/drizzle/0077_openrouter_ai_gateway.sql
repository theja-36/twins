-- HAND-WRITTEN (D49, owner directive "TWINS - OPENROUTER CENTRAL AI INFRASTRUCTURE", 20 Nov 2026). FORWARD-ONLY. Additive: no table, column, row or grant is removed; three function bodies are replaced
-- in place (twins_ai_guard keeps its name, owner and triggers). It REUSES the Stage 10.6 AI ledger (0035, 0054, 0055, 0063) instead of duplicating it:
--
--   ai_models               the dynamic model registry (unchanged table; what OpenRouter LISTS, kept apart from what the platform owner APPROVES and what was SEEN WORKING).
--   ai_task_routes          the central routing policy, EXTENDED: six new task categories (one per directive agent that had no category), a quality-ESCALATION model kept apart from the technical
--                           FALLBACK, a per-agent monthly allowance, a request-ceiling class (default / complex), a maximum input size and a minimum quality score.
--   ai_task_runs            EXTENDED: the requesting agent, the route role (PRIMARY / ESCALATION), the parent run of an escalation, the quality evaluation and the upstream provider OpenRouter used.
--   ai_usage_records        EXTENDED (append-only ledger, nullable columns only): failure class, route role (PRIMARY / FALLBACK / ESCALATION), actual model and upstream provider.
--   ai_budget_reservations  EXTENDED: the task (agent) the reservation is for, so per-agent allowances are enforced inside the same atomic reservation.
--   ai_budget_policy        NEW singleton: the platform AI budget ($10 month total = $9 inference ceiling + $1 fee/tax reserve; $2.25 a week; $0.30 a day; $0.02 per request, $0.05 complex;
--                           token and concurrency bounds; OpenRouter privacy switches). Changed ONLY by the platform owner (database guard), versioned, audited by the service.
--   ai_gateway_state        NEW singleton: non-secret facts about THE OpenRouter connection (the key's provider-side limit and monthly usage as OpenRouter reports them, the last catalogue refresh).
--
-- THE CONNECTION. There is ONE OpenRouter connection: the platform owner's (super-admin's) OpenRouter integration instance, created, signed in (D31 OAuth PKCE) or keyed, tested, rotated and
-- disconnected through the existing Integration Control Plane (encrypted envelope, versioned credentials, audit). twins_ai_gateway() is the door through which ANY active administrator's request
-- reaches it (status + the sealed envelope; the key is opened only in the API process). A NEW least-privilege door role owns it and may read only OpenRouter instances of a super-admin.
--
-- BUDGET. twins_ai_reserve_policy() replaces the env-configured per-user limits for every new run: under the existing global advisory lock it checks, in order, the monthly inference ceiling
-- (hard stop), the weekly and daily targets, the agent's monthly allowance, the request ceiling and the number of requests in flight, all read FROM THE POLICY ROW (the application cannot pass
-- a looser limit). twins_ai_settle (0054) settles; twins_ai_committed (0063) counts. The old twins_ai_reserve stays (nothing calls it any more).
--
-- AUTHORITY. Approving or disabling a model, an administrator price, task routing and the budget policy now need the PLATFORM OWNER (super-admin) bound; any active administrator still reads.
-- RETENTION. No prompt or response text is stored in the ledgers (inputs only as sha256 + length; outputs <= 16 KB, labelled AI_DERIVED). Usage rows are a financial record: append-only, kept.
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN RAISE EXCEPTION '0077: the migrating role must be a superuser or have CREATEROLE'; END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_ai_gateway_door') THEN CREATE ROLE twins_ai_gateway_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
	ELSE ALTER ROLE twins_ai_gateway_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT; END IF;
	IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.member WHERE m.roleid = 'twins_ai_gateway_door'::regrole AND x.rolname <> current_user) THEN RAISE EXCEPTION '0077: twins_ai_gateway_door must have no members other than the migrating role'; END IF;
	REVOKE ALL ON ALL TABLES IN SCHEMA public FROM twins_ai_gateway_door;
	GRANT USAGE ON SCHEMA public TO twins_ai_gateway_door;
END
$$;
--> statement-breakpoint
-- ---------- the routing policy ----------
ALTER TABLE public.ai_task_routes DROP CONSTRAINT ai_task_routes_task_check;
--> statement-breakpoint
ALTER TABLE public.ai_task_routes ADD CONSTRAINT ai_task_routes_task_check CHECK (task IN ('RESEARCH_SUMMARY', 'NEWS_CLASSIFICATION', 'SENTIMENT', 'EVENT_EXTRACTION', 'MARKET_COMMENTARY', 'STRATEGY_EXPLANATION', 'DECISION_EXPLANATION', 'GENERAL_ASSISTANT', 'INTEGRATION_DIAGNOSIS',
	'TELEGRAM_EXTRACTION', 'SIGNAL_CLASSIFICATION', 'NEWS_SUMMARY', 'CHALLENGER_EXPLANATION', 'OPTIONS_EXPLANATION', 'LEARNING_EXPLANATION'));
--> statement-breakpoint
ALTER TABLE public.ai_task_routes
	ADD COLUMN escalation_provider text,
	ADD COLUMN escalation_model text,
	ADD COLUMN monthly_budget_usd numeric(10, 4) NOT NULL DEFAULT 0.25 CONSTRAINT ai_task_routes_budget_check CHECK (monthly_budget_usd >= 0 AND monthly_budget_usd <= 10000),
	ADD COLUMN complex boolean NOT NULL DEFAULT false,
	ADD COLUMN max_input_tokens integer NOT NULL DEFAULT 4000 CONSTRAINT ai_task_routes_input_check CHECK (max_input_tokens BETWEEN 256 AND 32000),
	ADD COLUMN quality_min numeric(3, 2) NOT NULL DEFAULT 0.60 CONSTRAINT ai_task_routes_quality_check CHECK (quality_min >= 0 AND quality_min <= 1),
	ADD CONSTRAINT ai_task_routes_escalation_fk FOREIGN KEY (escalation_provider, escalation_model) REFERENCES public.ai_models (provider, model_id) ON DELETE RESTRICT,
	ADD CONSTRAINT ai_task_routes_escalation_pair CHECK ((escalation_provider IS NULL) = (escalation_model IS NULL)),
	ADD CONSTRAINT ai_task_routes_escalation_differs CHECK (escalation_model IS NULL OR primary_model IS NULL OR escalation_provider <> primary_provider OR escalation_model <> primary_model);
--> statement-breakpoint
ALTER TABLE public.ai_task_routes DISABLE TRIGGER ai_task_routes_guard;
--> statement-breakpoint
INSERT INTO public.ai_task_routes (task) VALUES ('TELEGRAM_EXTRACTION'), ('SIGNAL_CLASSIFICATION'), ('NEWS_SUMMARY'), ('CHALLENGER_EXPLANATION'), ('OPTIONS_EXPLANATION'), ('LEARNING_EXPLANATION');
--> statement-breakpoint
-- the directive's initial per-agent allowances (the nine directive agents add up to the $9 inference ceiling; the older categories keep a small allowance) and request-ceiling classes. Routes stay
-- DISABLED and without models: model ids are never assumed, they are discovered, approved by the platform owner and then assigned.
UPDATE public.ai_task_routes SET monthly_budget_usd = CASE task
	WHEN 'TELEGRAM_EXTRACTION' THEN 1.50 WHEN 'SIGNAL_CLASSIFICATION' THEN 0.75 WHEN 'NEWS_CLASSIFICATION' THEN 0.75 WHEN 'SENTIMENT' THEN 0.50 WHEN 'RESEARCH_SUMMARY' THEN 2.00
	WHEN 'CHALLENGER_EXPLANATION' THEN 1.00 WHEN 'OPTIONS_EXPLANATION' THEN 0.75 WHEN 'LEARNING_EXPLANATION' THEN 0.75 WHEN 'GENERAL_ASSISTANT' THEN 1.00 WHEN 'INTEGRATION_DIAGNOSIS' THEN 0.50 ELSE 0.25 END,
	complex = task IN ('RESEARCH_SUMMARY', 'CHALLENGER_EXPLANATION', 'OPTIONS_EXPLANATION', 'INTEGRATION_DIAGNOSIS'),
	max_input_tokens = CASE WHEN task IN ('RESEARCH_SUMMARY', 'CHALLENGER_EXPLANATION', 'OPTIONS_EXPLANATION', 'INTEGRATION_DIAGNOSIS') THEN 6000 ELSE 3000 END;
--> statement-breakpoint
ALTER TABLE public.ai_task_routes ENABLE TRIGGER ai_task_routes_guard;
--> statement-breakpoint
-- ---------- runs, usage, reservations ----------
ALTER TABLE public.ai_task_runs
	ADD COLUMN agent text CONSTRAINT ai_runs_agent_check CHECK (agent IS NULL OR agent ~ '^[a-z][a-z0-9-]{1,40}$'),
	ADD COLUMN route_role text NOT NULL DEFAULT 'PRIMARY' CONSTRAINT ai_runs_route_role_check CHECK (route_role IN ('PRIMARY', 'ESCALATION')),
	ADD COLUMN parent_run_id uuid,
	ADD COLUMN quality jsonb CONSTRAINT ai_runs_quality_check CHECK (quality IS NULL OR (jsonb_typeof(quality) = 'object' AND pg_column_size(quality) <= 2048)),
	ADD COLUMN upstream_provider text CONSTRAINT ai_runs_upstream_check CHECK (upstream_provider IS NULL OR upstream_provider ~ '^[A-Za-z0-9 ._/()-]{1,80}$'),
	ADD CONSTRAINT ai_runs_parent_fk FOREIGN KEY (parent_run_id, user_id) REFERENCES public.ai_task_runs (id, user_id) ON DELETE RESTRICT,
	ADD CONSTRAINT ai_runs_escalation_has_parent CHECK ((route_role = 'ESCALATION') = (parent_run_id IS NOT NULL));
--> statement-breakpoint
CREATE INDEX ai_runs_parent_idx ON public.ai_task_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.ai_usage_records
	ADD COLUMN failure_class text CONSTRAINT ai_usage_records_failure_class_check CHECK (failure_class IS NULL OR failure_class IN ('NONE', 'RATE_LIMIT', 'PROVIDER_OUTAGE', 'TIMEOUT', 'NETWORK', 'MALFORMED_RESPONSE', 'SCHEMA_INVALID', 'LOW_QUALITY', 'BUDGET', 'INVALID_INPUT', 'AUTH', 'CREDITS', 'MODEL_UNAVAILABLE', 'CONTENT_FILTER')),
	ADD COLUMN route_role text CONSTRAINT ai_usage_records_route_role_check CHECK (route_role IS NULL OR route_role IN ('PRIMARY', 'FALLBACK', 'ESCALATION')),
	ADD COLUMN actual_model text CONSTRAINT ai_usage_records_actual_model_check CHECK (actual_model IS NULL OR actual_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$'),
	ADD COLUMN upstream_provider text CONSTRAINT ai_usage_records_upstream_check CHECK (upstream_provider IS NULL OR upstream_provider ~ '^[A-Za-z0-9 ._/()-]{1,80}$');
--> statement-breakpoint
CREATE INDEX ai_usage_records_model_idx ON public.ai_usage_records (model, occurred_at);
--> statement-breakpoint
ALTER TABLE public.ai_budget_reservations ADD COLUMN task text CONSTRAINT ai_budget_task_check CHECK (task IS NULL OR task ~ '^[A-Z_]{3,40}$');
--> statement-breakpoint
CREATE INDEX ai_budget_task_idx ON public.ai_budget_reservations (task, created_at);
--> statement-breakpoint
-- ---------- the budget policy (singleton) ----------
CREATE TABLE public.ai_budget_policy (
	id smallint PRIMARY KEY DEFAULT 1 CONSTRAINT ai_budget_policy_singleton CHECK (id = 1),
	monthly_total_usd numeric(10, 4) NOT NULL DEFAULT 10,
	monthly_inference_usd numeric(10, 4) NOT NULL DEFAULT 9,
	fee_reserve_usd numeric(10, 4) NOT NULL DEFAULT 1,
	weekly_target_usd numeric(10, 4) NOT NULL DEFAULT 2.25,
	daily_target_usd numeric(10, 4) NOT NULL DEFAULT 0.30,
	default_request_usd numeric(10, 4) NOT NULL DEFAULT 0.02,
	complex_request_usd numeric(10, 4) NOT NULL DEFAULT 0.05,
	max_input_tokens integer NOT NULL DEFAULT 6000,
	max_output_tokens integer NOT NULL DEFAULT 1200,
	max_concurrent integer NOT NULL DEFAULT 3,
	provider_key_limit_usd numeric(10, 4) NOT NULL DEFAULT 9,
	data_collection_deny boolean NOT NULL DEFAULT true,
	zero_data_retention boolean NOT NULL DEFAULT false,
	version integer NOT NULL DEFAULT 1 CONSTRAINT ai_budget_policy_version_check CHECK (version >= 1),
	updated_by uuid,
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT ai_budget_policy_positive CHECK (monthly_total_usd > 0 AND monthly_inference_usd > 0 AND fee_reserve_usd >= 0 AND weekly_target_usd > 0 AND daily_target_usd > 0 AND default_request_usd > 0 AND complex_request_usd > 0 AND provider_key_limit_usd > 0),
	CONSTRAINT ai_budget_policy_bounds CHECK (monthly_total_usd <= 10000 AND monthly_inference_usd + fee_reserve_usd <= monthly_total_usd AND daily_target_usd <= weekly_target_usd AND weekly_target_usd <= monthly_inference_usd
		AND default_request_usd <= complex_request_usd AND complex_request_usd <= daily_target_usd AND provider_key_limit_usd <= monthly_total_usd),
	CONSTRAINT ai_budget_policy_tokens CHECK (max_input_tokens BETWEEN 256 AND 32000 AND max_output_tokens BETWEEN 16 AND 4000 AND max_concurrent BETWEEN 1 AND 20)
);
--> statement-breakpoint
INSERT INTO public.ai_budget_policy (id) VALUES (1);
--> statement-breakpoint
-- ---------- non-secret facts about THE OpenRouter connection (singleton) ----------
CREATE TABLE public.ai_gateway_state (
	id smallint PRIMARY KEY DEFAULT 1 CONSTRAINT ai_gateway_state_singleton CHECK (id = 1),
	key_checked_at timestamptz,
	key_limit_usd numeric(14, 6) CONSTRAINT ai_gateway_state_limit_check CHECK (key_limit_usd IS NULL OR key_limit_usd >= 0),
	key_limit_reset text CONSTRAINT ai_gateway_state_reset_check CHECK (key_limit_reset IS NULL OR key_limit_reset ~ '^[a-z_]{1,20}$'),
	key_limit_remaining_usd numeric(14, 6),
	key_usage_monthly_usd numeric(14, 6) CONSTRAINT ai_gateway_state_usage_check CHECK (key_usage_monthly_usd IS NULL OR key_usage_monthly_usd >= 0),
	key_free_tier boolean,
	catalogue_refreshed_at timestamptz,
	catalogue_models integer CONSTRAINT ai_gateway_state_models_check CHECK (catalogue_models IS NULL OR catalogue_models >= 0),
	catalogue_complete boolean,
	catalogue_error text CONSTRAINT ai_gateway_state_error_check CHECK (catalogue_error IS NULL OR catalogue_error ~ '^[A-Z0-9_]{2,60}$'),
	updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO public.ai_gateway_state (id) VALUES (1);
--> statement-breakpoint
-- ---------- the AI ledger guard, replaced IN PLACE (same name, owner and triggers): 0063's rules + the platform-owner rule + the two new singletons + the new identity columns ----------
CREATE OR REPLACE FUNCTION public.twins_ai_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE adm boolean; own boolean := false;
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'AI governance rows are never deleted' USING ERRCODE = 'check_violation'; END IF;
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) INTO adm;
	-- D49: the platform owner (super-admin) alone approves models, records administrator prices, routes tasks and sets the budget policy (any active administrator still reads)
	IF adm AND TG_TABLE_NAME IN ('ai_models', 'ai_task_routes', 'ai_budget_policy') THEN own := public.twins_is_super_admin(public.twins_bound_user_id()); END IF;
	IF TG_TABLE_NAME = 'ai_models' THEN
		IF TG_OP = 'INSERT' THEN
			IF NEW.approval <> 'UNREVIEWED' OR NEW.price_source = 'ADMIN_ENTERED' OR NEW.last_success_at IS NOT NULL THEN RAISE EXCEPTION 'a catalogue entry starts unreviewed, without an administrator price' USING ERRCODE = 'insufficient_privilege'; END IF;
			RETURN NEW;
		END IF;
		IF (NEW.approval IS DISTINCT FROM OLD.approval OR NEW.approval_note IS DISTINCT FROM OLD.approval_note) AND NOT own THEN RAISE EXCEPTION 'only the platform owner approves or disables a model' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.approval IS DISTINCT FROM OLD.approval THEN NEW.approval_by := public.twins_bound_user_id(); NEW.approval_at := now(); END IF;
		IF (NEW.price_source = 'ADMIN_ENTERED' OR OLD.price_source = 'ADMIN_ENTERED') AND (NEW.input_price_per_mtok IS DISTINCT FROM OLD.input_price_per_mtok OR NEW.output_price_per_mtok IS DISTINCT FROM OLD.output_price_per_mtok OR NEW.price_source IS DISTINCT FROM OLD.price_source OR NEW.price_reference IS DISTINCT FROM OLD.price_reference) AND NOT own THEN
			RAISE EXCEPTION 'an administrator-entered price changes only by the platform owner' USING ERRCODE = 'insufficient_privilege'; END IF;
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_task_routes' THEN
		IF TG_OP = 'INSERT' OR NOT own THEN RAISE EXCEPTION 'only the platform owner changes task routing' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.task <> OLD.task THEN RAISE EXCEPTION 'a task route keeps its task' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_by := public.twins_bound_user_id(); NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_budget_policy' THEN
		IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'the AI budget policy exists once' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NOT own THEN RAISE EXCEPTION 'only the platform owner changes the AI budget policy' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.id <> OLD.id THEN RAISE EXCEPTION 'the AI budget policy keeps its identity' USING ERRCODE = 'check_violation'; END IF;
		NEW.version := OLD.version + 1; NEW.updated_by := public.twins_bound_user_id(); NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_gateway_state' THEN
		IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'the AI gateway state exists once' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NOT adm THEN RAISE EXCEPTION 'only an administrator records AI gateway facts' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.id <> OLD.id THEN RAISE EXCEPTION 'the AI gateway state keeps its identity' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_task_runs' THEN
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.task <> OLD.task OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.requested_at <> OLD.requested_at OR NEW.input_sha256 <> OLD.input_sha256 OR NEW.evidence_refs <> OLD.evidence_refs
		   OR NEW.agent IS DISTINCT FROM OLD.agent OR NEW.route_role IS DISTINCT FROM OLD.route_role OR NEW.parent_run_id IS DISTINCT FROM OLD.parent_run_id THEN RAISE EXCEPTION 'a task run keeps its identity, input and evidence' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.status <> 'RUNNING' THEN RAISE EXCEPTION 'a finished task run is immutable' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_budget_reservations' THEN
		IF NEW.run_id <> OLD.run_id OR NEW.user_id <> OLD.user_id OR NEW.reserved_usd <> OLD.reserved_usd OR NEW.created_at <> OLD.created_at OR NEW.task IS DISTINCT FROM OLD.task THEN RAISE EXCEPTION 'a reservation keeps its run, owner, amount, task and time' USING ERRCODE = 'check_violation'; END IF;
		-- R3 (0063): a reconciled amount changes ONLY with an active administrator bound AND the matching row already in the append-only budget_reconciliations ledger (written first by twins_budget_reconcile)
		IF NEW.reconciled_usd IS DISTINCT FROM OLD.reconciled_usd AND NOT (adm AND OLD.reconciled_usd IS NULL AND EXISTS (SELECT 1 FROM public.budget_reconciliations b WHERE b.kind = 'AI' AND b.run_id = NEW.run_id
		   AND b.decision IN ('SETTLE_ACTUAL', 'CONFIRM_NOT_BILLED') AND COALESCE(b.amount_usd, 0) = NEW.reconciled_usd AND b.admin_id = public.twins_bound_user_id())) THEN RAISE EXCEPTION 'a reconciled amount needs an administrator decision on record' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF OLD.state <> 'RESERVED' THEN
			IF OLD.state = 'SETTLED' AND OLD.uncertain_usd > 0 AND NEW.uncertain_usd = 0 AND OLD.reconciled_usd IS NULL AND NEW.reconciled_usd IS NOT NULL AND NEW.reconciled_usd <= OLD.uncertain_usd
			   AND NEW.state = OLD.state AND NEW.actual_usd IS NOT DISTINCT FROM OLD.actual_usd AND NEW.estimated_usd IS NOT DISTINCT FROM OLD.estimated_usd AND NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at THEN RETURN NEW; END IF;
			RAISE EXCEPTION 'a settled or released reservation is final' USING ERRCODE = 'check_violation';
		END IF;
		RETURN NEW;
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_budget_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ai_budget_policy FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
CREATE TRIGGER ai_budget_policy_no_truncate BEFORE TRUNCATE ON public.ai_budget_policy FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER ai_gateway_state_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ai_gateway_state FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
CREATE TRIGGER ai_gateway_state_no_truncate BEFORE TRUNCATE ON public.ai_gateway_state FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
-- ---------- THE reservation: every limit comes from the policy row and the run's own route ----------
-- Returns RESERVED | ALREADY | MONTHLY | WEEKLY | DAILY | AGENT | REQUEST | CONCURRENCY | NO_POLICY | DENIED. p_cap is the worst case of every candidate the run may call; p_max_single the largest ONE request.
CREATE FUNCTION public.twins_ai_reserve_policy(p_run uuid, p_cap numeric, p_max_single numeric) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	t text; pol public.ai_budget_policy; rt public.ai_task_routes; ceiling numeric;
	d0 timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	w0 timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	m0 timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	pd numeric; pw numeric; pm numeric; ag numeric; inflight integer;
BEGIN
	IF uid IS NULL OR p_cap IS NULL OR p_cap <= 0 OR p_max_single IS NULL OR p_max_single <= 0 OR p_max_single > p_cap THEN RETURN 'DENIED'; END IF;
	SELECT r.task INTO t FROM public.ai_task_runs r WHERE r.id = p_run AND r.user_id = uid AND r.status = 'RUNNING';
	IF t IS NULL THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_ai_platform_budget'));
	IF EXISTS (SELECT 1 FROM public.ai_budget_reservations WHERE run_id = p_run) THEN RETURN 'ALREADY'; END IF;
	SELECT * INTO pol FROM public.ai_budget_policy WHERE id = 1;
	IF NOT FOUND THEN RETURN 'NO_POLICY'; END IF;
	SELECT * INTO rt FROM public.ai_task_routes WHERE task = t;
	IF NOT FOUND THEN RETURN 'DENIED'; END IF;
	SELECT COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= d0), 0), COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= w0), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= m0), 0), COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= m0 AND r.task = t), 0),
	       COUNT(*) FILTER (WHERE r.state = 'RESERVED' AND r.created_at > now() - interval '15 minutes')
	  INTO pd, pw, pm, ag, inflight FROM public.ai_budget_reservations r WHERE r.created_at >= LEAST(m0, w0, now() - interval '15 minutes');
	IF pm + p_cap > pol.monthly_inference_usd THEN RETURN 'MONTHLY'; END IF; -- the hard stop: never above the monthly inference ceiling
	IF pw + p_cap > pol.weekly_target_usd THEN RETURN 'WEEKLY'; END IF;
	IF pd + p_cap > pol.daily_target_usd THEN RETURN 'DAILY'; END IF;
	IF ag + p_cap > rt.monthly_budget_usd THEN RETURN 'AGENT'; END IF;
	ceiling := CASE WHEN rt.complex THEN pol.complex_request_usd ELSE pol.default_request_usd END;
	IF p_max_single > ceiling THEN RETURN 'REQUEST'; END IF;
	IF inflight >= pol.max_concurrent THEN RETURN 'CONCURRENCY'; END IF;
	INSERT INTO public.ai_budget_reservations (run_id, user_id, reserved_usd, task) VALUES (p_run, uid, p_cap, t);
	RETURN 'RESERVED';
END
$$;
--> statement-breakpoint
-- spend by period (UTC day / Monday-start week / month) for an ACTIVE ADMIN: committed (what counts against the limits), and the month split by cost class. No user, run or input is revealed.
CREATE FUNCTION public.twins_ai_spend_summary() RETURNS TABLE (day_committed numeric, week_committed numeric, month_committed numeric, month_actual numeric, month_estimated numeric, month_uncertain numeric, month_reconciled numeric, month_reserved numeric, in_flight integer, month_runs integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(r.actual_usd) FILTER (WHERE r.state = 'SETTLED' AND r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(r.estimated_usd) FILTER (WHERE r.state = 'SETTLED' AND r.actual_usd IS NULL AND r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(r.uncertain_usd) FILTER (WHERE r.state = 'SETTLED' AND r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(r.reconciled_usd) FILTER (WHERE r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
	       COALESCE(SUM(r.reserved_usd) FILTER (WHERE r.state = 'RESERVED'), 0),
	       (COUNT(*) FILTER (WHERE r.state = 'RESERVED' AND r.created_at > now() - interval '15 minutes'))::integer,
	       (COUNT(*) FILTER (WHERE r.state <> 'RELEASED' AND r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))::integer
	FROM public.ai_budget_reservations r
	WHERE r.created_at >= LEAST(date_trunc('month', now() AT TIME ZONE 'UTC'), date_trunc('week', now() AT TIME ZONE 'UTC')) AT TIME ZONE 'UTC' - interval '1 day'
	  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active);
$$;
--> statement-breakpoint
-- this month's committed and actual spend per task (agent), for an ACTIVE ADMIN
CREATE FUNCTION public.twins_ai_agent_spend() RETURNS TABLE (task text, month_committed numeric, month_actual numeric, runs integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT COALESCE(r.task, 'UNATTRIBUTED'), COALESCE(SUM(public.twins_ai_committed(r)), 0), COALESCE(SUM(r.actual_usd) FILTER (WHERE r.state = 'SETTLED'), 0), (COUNT(*) FILTER (WHERE r.state <> 'RELEASED'))::integer
	FROM public.ai_budget_reservations r
	WHERE r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active)
	GROUP BY 1 ORDER BY 1;
$$;
--> statement-breakpoint
-- usage analytics for an ACTIVE ADMIN over at most 93 days, optionally one model and/or one task, by UTC day. Actual (provider-reported) and estimated cost stay in separate columns.
CREATE FUNCTION public.twins_ai_usage_analytics(p_from timestamptz, p_to timestamptz, p_model text, p_task text) RETURNS TABLE (day date, provider text, model text, task text, route_role text, outcome text, failure_class text, cost_class text, requests bigint, input_tokens bigint, output_tokens bigint, actual_usd numeric, estimated_usd numeric, latency_ms_sum bigint, latency_ms_max integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT (u.occurred_at AT TIME ZONE 'UTC')::date, u.provider, u.model, u.task, COALESCE(u.route_role, 'PRIMARY'), u.outcome, COALESCE(u.failure_class, CASE WHEN u.outcome = 'OK' THEN 'NONE' ELSE NULL END), u.cost_class, count(*),
	       COALESCE(SUM(u.input_tokens), 0), COALESCE(SUM(u.output_tokens), 0), COALESCE(SUM(u.provider_cost_usd), 0), COALESCE(SUM(u.cost_usd) FILTER (WHERE u.provider_cost_usd IS NULL), 0), COALESCE(SUM(u.latency_ms), 0), COALESCE(MAX(u.latency_ms), 0)
	FROM public.ai_usage_records u
	WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from AND p_to - p_from <= interval '93 days' AND u.occurred_at >= p_from AND u.occurred_at < p_to
	  AND (p_model IS NULL OR u.model = p_model) AND (p_task IS NULL OR u.task = p_task)
	  AND EXISTS (SELECT 1 FROM public.users x WHERE x.id = public.twins_bound_user_id() AND x.role = 'ADMIN' AND x.is_active)
	GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 ORDER BY 1, 2, 3, 4, 5, 6, 7, 8 LIMIT 5000;
$$;
--> statement-breakpoint
-- request history and error monitoring for an ACTIVE ADMIN: the latest attempts (no user id, no prompt, no response)
CREATE FUNCTION public.twins_ai_recent_requests(p_limit integer, p_failures_only boolean) RETURNS TABLE (occurred_at timestamptz, task text, provider text, model text, actual_model text, upstream_provider text, route_role text, outcome text, failure_class text, error_kind text, latency_ms integer, input_tokens integer, output_tokens integer, cost_usd numeric, provider_cost_usd numeric, cost_class text, run_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT u.occurred_at, u.task, u.provider, u.model, u.actual_model, u.upstream_provider, COALESCE(u.route_role, 'PRIMARY'), u.outcome, u.failure_class, u.error_kind, u.latency_ms, u.input_tokens, u.output_tokens, u.cost_usd, u.provider_cost_usd, u.cost_class, u.run_id
	FROM public.ai_usage_records u
	WHERE (NOT COALESCE(p_failures_only, false) OR u.outcome <> 'OK') AND EXISTS (SELECT 1 FROM public.users x WHERE x.id = public.twins_bound_user_id() AND x.role = 'ADMIN' AND x.is_active)
	ORDER BY u.occurred_at DESC, u.id LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$$;
--> statement-breakpoint
-- THE OpenRouter connection, for an ACTIVE ADMIN: every non-disconnected OpenRouter instance of a platform owner, with its ACTIVE sealed credential (opened only in the API process, with AAD bound to
-- owner, instance, version and provider). More than one row means the platform is ambiguous and the API refuses to call anything.
CREATE FUNCTION public.twins_ai_gateway() RETURNS TABLE (instance_id uuid, owner_id uuid, admin_state text, auth_state text, connectivity_state text, last_test_at timestamptz, last_test_ok boolean, last_error_code text, updated_at timestamptz, credential_version integer, key_id text, envelope text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT i.id, i.user_id, i.admin_state, i.auth_state, i.connectivity_state, i.last_test_at, i.last_test_ok, i.last_error_code, i.updated_at, c.version, c.key_id, c.envelope
	FROM public.integration_instances i LEFT JOIN public.integration_credentials c ON c.instance_id = i.id AND c.user_id = i.user_id AND c.status = 'ACTIVE'
	WHERE i.provider_id = 'openrouter' AND i.disconnected_at IS NULL AND public.twins_is_super_admin(i.user_id)
	  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active)
	ORDER BY i.created_at, i.id LIMIT 5;
$$;
--> statement-breakpoint
-- ---------- least privilege: each door owns only its functions and reads only what they need ----------
GRANT SELECT ON public.ai_budget_policy, public.ai_task_routes TO twins_budget_door;
--> statement-breakpoint
GRANT SELECT (id, user_id, provider_id, admin_state, auth_state, connectivity_state, disconnected_at, last_test_at, last_test_ok, last_error_code, created_at, updated_at) ON public.integration_instances TO twins_ai_gateway_door;
--> statement-breakpoint
GRANT SELECT (instance_id, user_id, version, key_id, envelope, status) ON public.integration_credentials TO twins_ai_gateway_door;
--> statement-breakpoint
GRANT SELECT (id, role, is_active) ON public.users TO twins_ai_gateway_door;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.twins_is_super_admin(uuid) TO twins_ai_gateway_door;
--> statement-breakpoint
CREATE POLICY integration_instances_ai_gateway_door ON public.integration_instances FOR SELECT TO twins_ai_gateway_door USING (provider_id = 'openrouter' AND disconnected_at IS NULL AND public.twins_is_super_admin(user_id));
--> statement-breakpoint
CREATE POLICY integration_credentials_ai_gateway_door ON public.integration_credentials FOR SELECT TO twins_ai_gateway_door USING (status = 'ACTIVE' AND public.twins_is_super_admin(user_id)
	AND EXISTS (SELECT 1 FROM public.integration_instances i WHERE i.id = integration_credentials.instance_id AND i.user_id = integration_credentials.user_id AND i.provider_id = 'openrouter' AND i.disconnected_at IS NULL));
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_reserve_policy(uuid, numeric, numeric) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_spend_summary() OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_agent_spend() OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text) OWNER TO twins_usage_reader;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_recent_requests(integer, boolean) OWNER TO twins_usage_reader;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_gateway() OWNER TO twins_ai_gateway_door;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ai_reserve_policy(uuid, numeric, numeric), public.twins_ai_spend_summary(), public.twins_ai_agent_spend(), public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text), public.twins_ai_recent_requests(integer, boolean), public.twins_ai_gateway() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
	GRANT EXECUTE ON FUNCTION public.twins_ai_reserve_policy(uuid, numeric, numeric), public.twins_ai_spend_summary(), public.twins_ai_agent_spend(), public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text), public.twins_ai_recent_requests(integer, boolean), public.twins_ai_gateway() TO twins_app;
	GRANT SELECT, UPDATE ON public.ai_budget_policy, public.ai_gateway_state TO twins_app;
END IF; END $$;
