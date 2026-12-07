-- D50 "TWINS internal AI budget management" (owner directive, 20 November 2026). TWINS, not OpenRouter, owns the monthly AI budget and its enforcement. This migration EXTENDS the D49 objects
-- (0077) in place; no second budget system is created.
--   ai_budget_policy        the hard stop is now monthly budget x hard_limit_pct (default $10 x 100%), with warn_pct / critical_pct alerts (70 / 90), a calendar-month (UTC) reset in USD, a platform
--                           PAUSE switch and a month-scoped owner OVERRIDE (extra USD for the current calendar month only, expiring by itself). The provider-side columns of D49 are removed: the
--                           OpenRouter key's own credit limit and its reset are no longer part of the TWINS policy (monthly_inference_usd, fee_reserve_usd, provider_key_limit_usd dropped).
--   ai_budget_policy_history  NEW append-only snapshot of every policy version (budget history), written only by the policy's own trigger.
--   ai_agent_budgets        NEW per-agent (requesting module) switch and optional monthly cap; every AI run must name a known, enabled agent ("no untracked AI requests").
--   ai_budget_reservations  + agent; INSERT only through the reservation door (a pre-inserted reservation can no longer stand in for a policy check).
--   ai_usage_records        + cached_tokens, provider_request_id (OpenRouter generation id), agent; ONE billing row per run, leg, model and attempt (unique).
--   ai_cost_reconciliations NEW append-only ledger: an ESTIMATED cost replaced by OpenRouter's reported actual (GET /generation), through the budget door only.
-- Doors: twins_ai_reserve_policy (replaced in place: PAUSED, hard limit x pct + override, TASK, AGENT_UNKNOWN, AGENT_DISABLED, AGENT), twins_ai_agent_budget_spend, twins_ai_monthly_history,
-- twins_ai_reconcile_candidates, twins_ai_reconcile_actual; twins_ai_usage_analytics / twins_ai_recent_requests recreated with agent, cached tokens and reconciled actuals. The Stage 10.6
-- reservation door twins_ai_reserve (env limits) is retired IN PLACE: it now always answers DENIED, so no path reserves without the policy.
-- Deterministic trading, risk, sizing, approval and paper-trading controls are not touched: nothing here references them.
ALTER TABLE public.ai_budget_policy DISABLE TRIGGER ai_budget_policy_guard;
--> statement-breakpoint
ALTER TABLE public.ai_budget_policy DROP CONSTRAINT ai_budget_policy_positive, DROP CONSTRAINT ai_budget_policy_bounds;
--> statement-breakpoint
ALTER TABLE public.ai_budget_policy
	DROP COLUMN monthly_inference_usd, DROP COLUMN fee_reserve_usd, DROP COLUMN provider_key_limit_usd,
	ADD COLUMN warn_pct smallint NOT NULL DEFAULT 70,
	ADD COLUMN critical_pct smallint NOT NULL DEFAULT 90,
	ADD COLUMN hard_limit_pct smallint NOT NULL DEFAULT 100,
	ADD COLUMN reset_period text NOT NULL DEFAULT 'CALENDAR_MONTH' CONSTRAINT ai_budget_policy_reset_check CHECK (reset_period = 'CALENDAR_MONTH'),
	ADD COLUMN currency text NOT NULL DEFAULT 'USD' CONSTRAINT ai_budget_policy_currency_check CHECK (currency = 'USD'),
	ADD COLUMN paused boolean NOT NULL DEFAULT false,
	ADD COLUMN paused_reason text CONSTRAINT ai_budget_policy_pause_reason_check CHECK (paused_reason IS NULL OR (char_length(paused_reason) BETWEEN 3 AND 300 AND paused_reason !~ '[\x00-\x1f]')),
	ADD COLUMN paused_at timestamptz,
	ADD COLUMN paused_by uuid,
	ADD COLUMN override_usd numeric(10, 4),
	ADD COLUMN override_month date,
	ADD COLUMN override_reason text CONSTRAINT ai_budget_policy_override_reason_check CHECK (override_reason IS NULL OR (char_length(override_reason) BETWEEN 3 AND 300 AND override_reason !~ '[\x00-\x1f]'));
--> statement-breakpoint
ALTER TABLE public.ai_budget_policy
	ADD CONSTRAINT ai_budget_policy_positive CHECK (monthly_total_usd > 0 AND weekly_target_usd > 0 AND daily_target_usd > 0 AND default_request_usd > 0 AND complex_request_usd > 0),
	ADD CONSTRAINT ai_budget_policy_bounds CHECK (monthly_total_usd <= 10000 AND daily_target_usd <= weekly_target_usd AND weekly_target_usd <= monthly_total_usd AND default_request_usd <= complex_request_usd AND complex_request_usd <= daily_target_usd),
	ADD CONSTRAINT ai_budget_policy_thresholds CHECK (warn_pct >= 1 AND warn_pct < critical_pct AND critical_pct < hard_limit_pct AND hard_limit_pct BETWEEN 10 AND 100),
	ADD CONSTRAINT ai_budget_policy_pause_check CHECK ((paused AND paused_at IS NOT NULL AND paused_by IS NOT NULL) OR (NOT paused AND paused_at IS NULL AND paused_by IS NULL AND paused_reason IS NULL)),
	ADD CONSTRAINT ai_budget_policy_override_check CHECK ((override_usd IS NULL AND override_month IS NULL AND override_reason IS NULL)
		OR (override_usd > 0 AND override_usd <= 10000 AND override_month IS NOT NULL AND override_month = date_trunc('month', override_month)::date AND override_reason IS NOT NULL));
--> statement-breakpoint
ALTER TABLE public.ai_budget_policy ENABLE TRIGGER ai_budget_policy_guard;
--> statement-breakpoint
-- ---------- budget history: one immutable snapshot per policy version ----------
CREATE TABLE public.ai_budget_policy_history (
	version integer PRIMARY KEY CONSTRAINT ai_budget_policy_history_version_check CHECK (version >= 1),
	snapshot jsonb NOT NULL CONSTRAINT ai_budget_policy_history_snapshot_check CHECK (jsonb_typeof(snapshot) = 'object' AND pg_column_size(snapshot) <= 4096),
	changed_by uuid,
	changed_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE FUNCTION public.twins_ai_policy_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	-- written ONLY by the policy's own AFTER trigger (trigger depth 2); a direct insert, from any role, is refused
	IF pg_trigger_depth() < 2 THEN RAISE EXCEPTION 'the AI budget history is written only by a policy change' USING ERRCODE = 'insufficient_privilege'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_budget_policy_history_guard BEFORE INSERT ON public.ai_budget_policy_history FOR EACH ROW EXECUTE FUNCTION public.twins_ai_policy_history_guard();
--> statement-breakpoint
CREATE TRIGGER ai_budget_policy_history_no_update_delete BEFORE UPDATE OR DELETE ON public.ai_budget_policy_history FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER ai_budget_policy_history_no_truncate BEFORE TRUNCATE ON public.ai_budget_policy_history FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE FUNCTION public.twins_ai_policy_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	INSERT INTO public.ai_budget_policy_history (version, snapshot, changed_by, changed_at) VALUES (NEW.version, to_jsonb(NEW) - 'id', NEW.updated_by, NEW.updated_at) ON CONFLICT (version) DO NOTHING;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_budget_policy_snapshot AFTER UPDATE ON public.ai_budget_policy FOR EACH ROW EXECUTE FUNCTION public.twins_ai_policy_snapshot();
--> statement-breakpoint
ALTER TABLE public.ai_budget_policy_history DISABLE TRIGGER ai_budget_policy_history_guard;
--> statement-breakpoint
INSERT INTO public.ai_budget_policy_history (version, snapshot, changed_by, changed_at) SELECT version, to_jsonb(p) - 'id', updated_by, updated_at FROM public.ai_budget_policy p;
--> statement-breakpoint
ALTER TABLE public.ai_budget_policy_history ENABLE TRIGGER ai_budget_policy_history_guard;
--> statement-breakpoint
-- ---------- per-agent (requesting module) budgets ----------
CREATE TABLE public.ai_agent_budgets (
	agent text PRIMARY KEY CONSTRAINT ai_agent_budgets_agent_check CHECK (agent ~ '^[a-z][a-z0-9-]{1,40}$'),
	enabled boolean NOT NULL DEFAULT true,
	monthly_budget_usd numeric(10, 4) CONSTRAINT ai_agent_budgets_budget_check CHECK (monthly_budget_usd IS NULL OR (monthly_budget_usd >= 0 AND monthly_budget_usd <= 10000)),
	updated_by uuid,
	updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- the ten directive agents, the AI workspace and the Integration Expert framework: enabled, no separate cap (the task allowance and the platform limits apply)
INSERT INTO public.ai_agent_budgets (agent) VALUES ('telegram-extraction'), ('signal-classification'), ('news-classification'), ('news-summary'), ('sentiment'), ('research-synthesis'), ('challenger'),
	('options-explanation'), ('learning-explanation'), ('admin-assistant'), ('workspace'), ('integration-expert'), ('internal');
--> statement-breakpoint
CREATE TRIGGER ai_agent_budgets_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ai_agent_budgets FOR EACH ROW EXECUTE FUNCTION public.twins_ai_guard();
--> statement-breakpoint
CREATE TRIGGER ai_agent_budgets_no_truncate BEFORE TRUNCATE ON public.ai_agent_budgets FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
-- ---------- reservations and the usage ledger ----------
ALTER TABLE public.ai_budget_reservations ADD COLUMN agent text CONSTRAINT ai_budget_agent_check CHECK (agent IS NULL OR agent ~ '^[a-z][a-z0-9-]{1,40}$');
--> statement-breakpoint
CREATE INDEX ai_budget_agent_idx ON public.ai_budget_reservations (agent, created_at);
--> statement-breakpoint
ALTER TABLE public.ai_usage_records
	ADD COLUMN cached_tokens integer CONSTRAINT ai_usage_records_cached_check CHECK (cached_tokens IS NULL OR cached_tokens >= 0),
	ADD COLUMN provider_request_id text CONSTRAINT ai_usage_records_provider_request_check CHECK (provider_request_id IS NULL OR provider_request_id ~ '^[A-Za-z0-9_-]{4,128}$'),
	ADD COLUMN agent text CONSTRAINT ai_usage_records_agent_check CHECK (agent IS NULL OR agent ~ '^[a-z][a-z0-9-]{1,40}$');
--> statement-breakpoint
-- no duplicate billing records: one row per run, leg, model and attempt
CREATE UNIQUE INDEX ai_usage_records_attempt_uniq ON public.ai_usage_records (run_id, route_role, model, attempt) WHERE run_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX ai_usage_records_agent_idx ON public.ai_usage_records (agent, occurred_at);
--> statement-breakpoint
-- ---------- estimate -> actual reconciliation ledger ----------
CREATE TABLE public.ai_cost_reconciliations (
	run_id uuid PRIMARY KEY REFERENCES public.ai_budget_reservations (run_id) ON DELETE RESTRICT,
	generation_id text NOT NULL CONSTRAINT ai_cost_reconciliations_generation_check CHECK (generation_id ~ '^[A-Za-z0-9_-]{4,128}$'),
	estimated_usd numeric(16, 8) NOT NULL CONSTRAINT ai_cost_reconciliations_estimated_check CHECK (estimated_usd >= 0),
	actual_usd numeric(16, 8) NOT NULL CONSTRAINT ai_cost_reconciliations_actual_check CHECK (actual_usd >= 0),
	cached_tokens integer CONSTRAINT ai_cost_reconciliations_cached_check CHECK (cached_tokens IS NULL OR cached_tokens >= 0),
	source text NOT NULL DEFAULT 'OPENROUTER_GENERATION' CONSTRAINT ai_cost_reconciliations_source_check CHECK (source = 'OPENROUTER_GENERATION'),
	reconciled_by uuid NOT NULL,
	created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX ai_cost_reconciliations_generation_idx ON public.ai_cost_reconciliations (generation_id);
--> statement-breakpoint
CREATE FUNCTION public.twins_ai_door_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	-- rows of these tables are created only inside the budget door (SECURITY DEFINER, owned by twins_budget_door) or by a database superuser (migrations); never directly by the runtime role
	IF current_user <> 'twins_budget_door' AND NOT COALESCE((SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user), false) THEN
		RAISE EXCEPTION '% rows are written only through the AI budget door', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_cost_reconciliations_door_only BEFORE INSERT ON public.ai_cost_reconciliations FOR EACH ROW EXECUTE FUNCTION public.twins_ai_door_only_guard();
--> statement-breakpoint
CREATE TRIGGER ai_cost_reconciliations_no_update_delete BEFORE UPDATE OR DELETE ON public.ai_cost_reconciliations FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER ai_cost_reconciliations_no_truncate BEFORE TRUNCATE ON public.ai_cost_reconciliations FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER ai_budget_reservations_door_only BEFORE INSERT ON public.ai_budget_reservations FOR EACH ROW EXECUTE FUNCTION public.twins_ai_door_only_guard();
--> statement-breakpoint
-- ---------- the AI ledger guard, replaced IN PLACE (same name, owner and triggers): identical to 0077 plus the agent table, the pause bookkeeping and the actual-cost reconciliation rule ----------
CREATE OR REPLACE FUNCTION public.twins_ai_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE adm boolean; own boolean := false;
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'AI governance rows are never deleted' USING ERRCODE = 'check_violation'; END IF;
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) INTO adm;
	-- D49/D50: the platform owner (super-admin) alone approves models, records administrator prices, routes tasks, sets the budget policy and the agent budgets (any active administrator still reads)
	IF adm AND TG_TABLE_NAME IN ('ai_models', 'ai_task_routes', 'ai_budget_policy', 'ai_agent_budgets') THEN own := public.twins_is_super_admin(public.twins_bound_user_id()); END IF;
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
	IF TG_TABLE_NAME = 'ai_agent_budgets' THEN
		IF NOT own THEN RAISE EXCEPTION 'only the platform owner changes agent budgets' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF TG_OP = 'UPDATE' AND NEW.agent <> OLD.agent THEN RAISE EXCEPTION 'an agent budget keeps its agent' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_by := public.twins_bound_user_id(); NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'ai_budget_policy' THEN
		IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'the AI budget policy exists once' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NOT own THEN RAISE EXCEPTION 'only the platform owner changes the AI budget policy' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.id <> OLD.id THEN RAISE EXCEPTION 'the AI budget policy keeps its identity' USING ERRCODE = 'check_violation'; END IF;
		-- the pause bookkeeping is the database's: who and when follow the switch; resuming clears the reason
		IF NEW.paused AND NOT OLD.paused THEN NEW.paused_at := now(); NEW.paused_by := public.twins_bound_user_id();
		ELSIF NOT NEW.paused THEN NEW.paused_at := NULL; NEW.paused_by := NULL; NEW.paused_reason := NULL;
		ELSE NEW.paused_at := OLD.paused_at; NEW.paused_by := OLD.paused_by; END IF;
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
		IF NEW.run_id <> OLD.run_id OR NEW.user_id <> OLD.user_id OR NEW.reserved_usd <> OLD.reserved_usd OR NEW.created_at <> OLD.created_at OR NEW.task IS DISTINCT FROM OLD.task OR NEW.agent IS DISTINCT FROM OLD.agent THEN
			RAISE EXCEPTION 'a reservation keeps its run, owner, amount, task, agent and time' USING ERRCODE = 'check_violation'; END IF;
		-- R3 (0063): a reconciled amount changes ONLY with an active administrator bound AND the matching row already in the append-only budget_reconciliations ledger (written first by twins_budget_reconcile)
		IF NEW.reconciled_usd IS DISTINCT FROM OLD.reconciled_usd AND NOT (adm AND OLD.reconciled_usd IS NULL AND EXISTS (SELECT 1 FROM public.budget_reconciliations b WHERE b.kind = 'AI' AND b.run_id = NEW.run_id
		   AND b.decision IN ('SETTLE_ACTUAL', 'CONFIRM_NOT_BILLED') AND COALESCE(b.amount_usd, 0) = NEW.reconciled_usd AND b.admin_id = public.twins_bound_user_id())) THEN RAISE EXCEPTION 'a reconciled amount needs an administrator decision on record' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF OLD.state <> 'RESERVED' THEN
			IF OLD.state = 'SETTLED' AND OLD.uncertain_usd > 0 AND NEW.uncertain_usd = 0 AND OLD.reconciled_usd IS NULL AND NEW.reconciled_usd IS NOT NULL AND NEW.reconciled_usd <= OLD.uncertain_usd
			   AND NEW.state = OLD.state AND NEW.actual_usd IS NOT DISTINCT FROM OLD.actual_usd AND NEW.estimated_usd IS NOT DISTINCT FROM OLD.estimated_usd AND NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at THEN RETURN NEW; END IF;
			-- D50 (0078): an ESTIMATED settlement gains OpenRouter's reported actual ONCE, with an administrator bound and the matching row already in ai_cost_reconciliations (written first by the door)
			IF OLD.state = 'SETTLED' AND OLD.actual_usd IS NULL AND OLD.estimated_usd IS NOT NULL AND NEW.actual_usd IS NOT NULL AND adm AND NEW.state = OLD.state AND NEW.estimated_usd = OLD.estimated_usd
			   AND NEW.uncertain_usd = OLD.uncertain_usd AND NEW.reconciled_usd IS NOT DISTINCT FROM OLD.reconciled_usd AND NEW.settled_at IS NOT DISTINCT FROM OLD.settled_at
			   AND EXISTS (SELECT 1 FROM public.ai_cost_reconciliations c WHERE c.run_id = NEW.run_id AND c.actual_usd = NEW.actual_usd AND c.reconciled_by = public.twins_bound_user_id()) THEN RETURN NEW; END IF;
			RAISE EXCEPTION 'a settled or released reservation is final' USING ERRCODE = 'check_violation';
		END IF;
		RETURN NEW;
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
-- ---------- THE reservation, replaced in place (same signature, owner and grants) ----------
-- Returns RESERVED | ALREADY | PAUSED | MONTHLY | WEEKLY | DAILY | TASK | AGENT_UNKNOWN | AGENT_DISABLED | AGENT | REQUEST | CONCURRENCY | NO_POLICY | DENIED.
-- Order: paused -> the requesting agent is known and enabled -> monthly hard limit (budget x hard % + this month's override) -> weekly -> daily -> the task's allowance -> the agent's own cap ->
-- the request ceiling -> requests in flight. Everything is read under the global budget lock, so concurrent requests can never pass the limits together.
CREATE OR REPLACE FUNCTION public.twins_ai_reserve_policy(p_run uuid, p_cap numeric, p_max_single numeric) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	t text; ag text; pol public.ai_budget_policy; rt public.ai_task_routes; ab public.ai_agent_budgets; ceiling numeric; hard numeric;
	d0 timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	w0 timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	m0 timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
	pd numeric; pw numeric; pm numeric; ptask numeric; pagent numeric; inflight integer;
BEGIN
	IF uid IS NULL OR p_cap IS NULL OR p_cap <= 0 OR p_max_single IS NULL OR p_max_single <= 0 OR p_max_single > p_cap THEN RETURN 'DENIED'; END IF;
	SELECT r.task, r.agent INTO t, ag FROM public.ai_task_runs r WHERE r.id = p_run AND r.user_id = uid AND r.status = 'RUNNING';
	IF t IS NULL THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_ai_platform_budget'));
	IF EXISTS (SELECT 1 FROM public.ai_budget_reservations WHERE run_id = p_run) THEN RETURN 'ALREADY'; END IF;
	SELECT * INTO pol FROM public.ai_budget_policy WHERE id = 1;
	IF NOT FOUND THEN RETURN 'NO_POLICY'; END IF;
	IF pol.paused THEN RETURN 'PAUSED'; END IF;
	SELECT * INTO rt FROM public.ai_task_routes WHERE task = t;
	IF NOT FOUND THEN RETURN 'DENIED'; END IF;
	IF ag IS NULL THEN RETURN 'AGENT_UNKNOWN'; END IF;
	SELECT * INTO ab FROM public.ai_agent_budgets WHERE agent = ag;
	IF NOT FOUND THEN RETURN 'AGENT_UNKNOWN'; END IF;
	IF NOT ab.enabled THEN RETURN 'AGENT_DISABLED'; END IF;
	SELECT COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= d0), 0), COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= w0), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= m0), 0), COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= m0 AND r.task = t), 0),
	       COALESCE(SUM(public.twins_ai_committed(r)) FILTER (WHERE r.created_at >= m0 AND r.agent = ag), 0),
	       COUNT(*) FILTER (WHERE r.state = 'RESERVED' AND r.created_at > now() - interval '15 minutes')
	  INTO pd, pw, pm, ptask, pagent, inflight FROM public.ai_budget_reservations r WHERE r.created_at >= LEAST(m0, w0, now() - interval '15 minutes');
	hard := round(pol.monthly_total_usd * pol.hard_limit_pct / 100.0, 8) + CASE WHEN pol.override_month = (m0 AT TIME ZONE 'UTC')::date THEN pol.override_usd ELSE 0 END;
	IF pm + p_cap > hard THEN RETURN 'MONTHLY'; END IF; -- the hard stop: never above the monthly hard limit
	IF pw + p_cap > pol.weekly_target_usd THEN RETURN 'WEEKLY'; END IF;
	IF pd + p_cap > pol.daily_target_usd THEN RETURN 'DAILY'; END IF;
	IF ptask + p_cap > rt.monthly_budget_usd THEN RETURN 'TASK'; END IF;
	IF ab.monthly_budget_usd IS NOT NULL AND pagent + p_cap > ab.monthly_budget_usd THEN RETURN 'AGENT'; END IF;
	ceiling := CASE WHEN rt.complex THEN pol.complex_request_usd ELSE pol.default_request_usd END;
	IF p_max_single > ceiling THEN RETURN 'REQUEST'; END IF;
	IF inflight >= pol.max_concurrent THEN RETURN 'CONCURRENCY'; END IF;
	INSERT INTO public.ai_budget_reservations (run_id, user_id, reserved_usd, task, agent) VALUES (p_run, uid, p_cap, t, ag);
	RETURN 'RESERVED';
END
$$;
--> statement-breakpoint
-- the Stage 10.6 reservation door (env-configured per-user limits) is RETIRED in place: same signature, owner and grants, but it never reserves again
CREATE OR REPLACE FUNCTION public.twins_ai_reserve(p_run uuid, p_cap numeric, p_user_day numeric, p_user_month numeric, p_plat_day numeric, p_plat_month numeric) RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT 'DENIED'::text;
$$;
--> statement-breakpoint
-- this month's committed and actual spend per requesting AGENT, for an ACTIVE ADMIN
CREATE FUNCTION public.twins_ai_agent_budget_spend() RETURNS TABLE (agent text, month_committed numeric, month_actual numeric, runs integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT COALESCE(r.agent, 'unattributed'), COALESCE(SUM(public.twins_ai_committed(r)), 0), COALESCE(SUM(r.actual_usd) FILTER (WHERE r.state = 'SETTLED'), 0), (COUNT(*) FILTER (WHERE r.state <> 'RELEASED'))::integer
	FROM public.ai_budget_reservations r
	WHERE r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active)
	GROUP BY 1 ORDER BY 1;
$$;
--> statement-breakpoint
-- budget history: spend per calendar month (UTC), at most 24 months back, for an ACTIVE ADMIN. Committed = what counted against that month's limits.
CREATE FUNCTION public.twins_ai_monthly_history(p_months integer) RETURNS TABLE (month date, committed numeric, actual numeric, estimated numeric, uncertain numeric, reconciled numeric, runs integer, released integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT (date_trunc('month', r.created_at AT TIME ZONE 'UTC'))::date, COALESCE(SUM(public.twins_ai_committed(r)), 0), COALESCE(SUM(r.actual_usd) FILTER (WHERE r.state = 'SETTLED'), 0),
	       COALESCE(SUM(r.estimated_usd) FILTER (WHERE r.state = 'SETTLED' AND r.actual_usd IS NULL), 0), COALESCE(SUM(r.uncertain_usd) FILTER (WHERE r.state = 'SETTLED'), 0), COALESCE(SUM(r.reconciled_usd), 0),
	       (COUNT(*) FILTER (WHERE r.state <> 'RELEASED'))::integer, (COUNT(*) FILTER (WHERE r.state = 'RELEASED'))::integer
	FROM public.ai_budget_reservations r
	WHERE r.created_at >= (date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => GREATEST(1, LEAST(COALESCE(p_months, 12), 24)) - 1)) AT TIME ZONE 'UTC'
	  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active)
	GROUP BY 1 ORDER BY 1 DESC;
$$;
--> statement-breakpoint
-- runs whose cost is still an ESTIMATE and that OpenRouter can be asked about (a generation id was recorded), for an ACTIVE ADMIN; newest first, at most 100
CREATE FUNCTION public.twins_ai_reconcile_candidates(p_limit integer) RETURNS TABLE (run_id uuid, generation_id text, estimated_usd numeric, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT r.run_id, u.provider_request_id, r.estimated_usd, r.created_at
	FROM public.ai_budget_reservations r
	JOIN LATERAL (SELECT x.provider_request_id FROM public.ai_usage_records x WHERE x.run_id = r.run_id AND x.provider_request_id IS NOT NULL AND x.outcome IN ('OK', 'INVALID_OUTPUT') ORDER BY x.occurred_at DESC LIMIT 1) u ON true
	WHERE r.state = 'SETTLED' AND r.actual_usd IS NULL AND r.estimated_usd IS NOT NULL AND r.created_at > now() - interval '62 days'
	  AND NOT EXISTS (SELECT 1 FROM public.ai_cost_reconciliations c WHERE c.run_id = r.run_id)
	  AND EXISTS (SELECT 1 FROM public.users z WHERE z.id = public.twins_bound_user_id() AND z.role = 'ADMIN' AND z.is_active)
	ORDER BY r.created_at DESC LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
$$;
--> statement-breakpoint
-- records OpenRouter's reported actual for an ESTIMATED settlement, once: the ledger row first, then the reservation (the guard checks the ledger). Returns RECONCILED | ALREADY | NOT_RECONCILABLE | DENIED.
CREATE FUNCTION public.twins_ai_reconcile_actual(p_run uuid, p_generation_id text, p_actual numeric, p_cached integer) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE admin uuid := public.twins_bound_user_id(); r record;
BEGIN
	IF admin IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = admin AND u.role = 'ADMIN' AND u.is_active) THEN RETURN 'DENIED'; END IF;
	IF p_run IS NULL OR p_generation_id IS NULL OR p_generation_id !~ '^[A-Za-z0-9_-]{4,128}$' OR p_actual IS NULL OR p_actual < 0 OR p_actual > 10000 OR (p_cached IS NOT NULL AND p_cached < 0) THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_ai_platform_budget'));
	IF EXISTS (SELECT 1 FROM public.ai_cost_reconciliations c WHERE c.run_id = p_run) THEN RETURN 'ALREADY'; END IF;
	SELECT * INTO r FROM public.ai_budget_reservations WHERE run_id = p_run FOR UPDATE;
	IF NOT FOUND OR r.state <> 'SETTLED' OR r.actual_usd IS NOT NULL OR r.estimated_usd IS NULL THEN RETURN 'NOT_RECONCILABLE'; END IF;
	-- the generation must be the one this run recorded: an id from another run (or none) is refused
	IF NOT EXISTS (SELECT 1 FROM public.ai_usage_records x WHERE x.run_id = p_run AND x.provider_request_id = p_generation_id AND x.outcome IN ('OK', 'INVALID_OUTPUT')) THEN RETURN 'NOT_RECONCILABLE'; END IF;
	INSERT INTO public.ai_cost_reconciliations (run_id, generation_id, estimated_usd, actual_usd, cached_tokens, reconciled_by) VALUES (p_run, p_generation_id, r.estimated_usd, p_actual, p_cached, admin);
	UPDATE public.ai_budget_reservations SET actual_usd = p_actual WHERE run_id = p_run;
	RETURN 'RECONCILED';
END
$$;
--> statement-breakpoint
-- usage analytics and request history, recreated with the requesting agent, cached tokens and reconciled actuals (an estimate replaced by OpenRouter's actual counts as actual, never both)
DROP FUNCTION public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text);
--> statement-breakpoint
CREATE FUNCTION public.twins_ai_usage_analytics(p_from timestamptz, p_to timestamptz, p_model text, p_task text) RETURNS TABLE (day date, provider text, model text, task text, agent text, route_role text, outcome text, failure_class text, cost_class text, requests bigint, input_tokens bigint, output_tokens bigint, cached_tokens bigint, actual_usd numeric, estimated_usd numeric, latency_ms_sum bigint, latency_ms_max integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT (u.occurred_at AT TIME ZONE 'UTC')::date, u.provider, u.model, u.task, COALESCE(u.agent, 'unattributed'), COALESCE(u.route_role, 'PRIMARY'), u.outcome, COALESCE(u.failure_class, CASE WHEN u.outcome = 'OK' THEN 'NONE' ELSE NULL END),
	       CASE WHEN u.provider_cost_usd IS NULL AND c.run_id IS NOT NULL THEN 'ACTUAL' ELSE u.cost_class END, count(*),
	       COALESCE(SUM(u.input_tokens), 0), COALESCE(SUM(u.output_tokens), 0), COALESCE(SUM(u.cached_tokens), 0), COALESCE(SUM(COALESCE(u.provider_cost_usd, c.actual_usd)), 0),
	       COALESCE(SUM(u.cost_usd) FILTER (WHERE u.provider_cost_usd IS NULL AND c.run_id IS NULL), 0), COALESCE(SUM(u.latency_ms), 0), COALESCE(MAX(u.latency_ms), 0)
	FROM public.ai_usage_records u LEFT JOIN public.ai_cost_reconciliations c ON c.run_id = u.run_id AND c.generation_id = u.provider_request_id
	WHERE p_from IS NOT NULL AND p_to IS NOT NULL AND p_to > p_from AND p_to - p_from <= interval '93 days' AND u.occurred_at >= p_from AND u.occurred_at < p_to
	  AND (p_model IS NULL OR u.model = p_model) AND (p_task IS NULL OR u.task = p_task)
	  AND EXISTS (SELECT 1 FROM public.users x WHERE x.id = public.twins_bound_user_id() AND x.role = 'ADMIN' AND x.is_active)
	GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9 ORDER BY 1, 2, 3, 4, 5, 6, 7, 8, 9 LIMIT 5000;
$$;
--> statement-breakpoint
DROP FUNCTION public.twins_ai_recent_requests(integer, boolean);
--> statement-breakpoint
CREATE FUNCTION public.twins_ai_recent_requests(p_limit integer, p_failures_only boolean) RETURNS TABLE (occurred_at timestamptz, task text, agent text, provider text, model text, actual_model text, upstream_provider text, route_role text, outcome text, failure_class text, error_kind text, latency_ms integer, input_tokens integer, output_tokens integer, cached_tokens integer, cost_usd numeric, provider_cost_usd numeric, cost_class text, run_id uuid, provider_request_id text, attempt integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT u.occurred_at, u.task, u.agent, u.provider, u.model, u.actual_model, u.upstream_provider, COALESCE(u.route_role, 'PRIMARY'), u.outcome, u.failure_class, u.error_kind, u.latency_ms, u.input_tokens, u.output_tokens, u.cached_tokens,
	       u.cost_usd, COALESCE(u.provider_cost_usd, c.actual_usd), CASE WHEN u.provider_cost_usd IS NULL AND c.run_id IS NOT NULL THEN 'ACTUAL' ELSE u.cost_class END, u.run_id, u.provider_request_id, u.attempt
	FROM public.ai_usage_records u LEFT JOIN public.ai_cost_reconciliations c ON c.run_id = u.run_id AND c.generation_id = u.provider_request_id
	WHERE (NOT COALESCE(p_failures_only, false) OR u.outcome <> 'OK') AND EXISTS (SELECT 1 FROM public.users x WHERE x.id = public.twins_bound_user_id() AND x.role = 'ADMIN' AND x.is_active)
	ORDER BY u.occurred_at DESC, u.id LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$$;
--> statement-breakpoint
-- ---------- least privilege ----------
GRANT SELECT ON public.ai_agent_budgets TO twins_budget_door;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.ai_cost_reconciliations TO twins_budget_door;
--> statement-breakpoint
GRANT SELECT ON public.ai_cost_reconciliations TO twins_usage_reader;
--> statement-breakpoint
GRANT SELECT (run_id, provider_request_id, outcome, occurred_at) ON public.ai_usage_records TO twins_budget_door;
--> statement-breakpoint
CREATE POLICY ai_usage_records_budget_door ON public.ai_usage_records FOR SELECT TO twins_budget_door USING (true);
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_agent_budget_spend() OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_monthly_history(integer) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_reconcile_candidates(integer) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_reconcile_actual(uuid, text, numeric, integer) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text) OWNER TO twins_usage_reader;
--> statement-breakpoint
ALTER FUNCTION public.twins_ai_recent_requests(integer, boolean) OWNER TO twins_usage_reader;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ai_agent_budget_spend(), public.twins_ai_monthly_history(integer), public.twins_ai_reconcile_candidates(integer), public.twins_ai_reconcile_actual(uuid, text, numeric, integer),
	public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text), public.twins_ai_recent_requests(integer, boolean), public.twins_ai_policy_snapshot() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
	GRANT EXECUTE ON FUNCTION public.twins_ai_agent_budget_spend(), public.twins_ai_monthly_history(integer), public.twins_ai_reconcile_candidates(integer), public.twins_ai_reconcile_actual(uuid, text, numeric, integer),
		public.twins_ai_usage_analytics(timestamptz, timestamptz, text, text), public.twins_ai_recent_requests(integer, boolean) TO twins_app;
	GRANT SELECT, UPDATE ON public.ai_agent_budgets TO twins_app;
	GRANT SELECT ON public.ai_budget_policy_history TO twins_app;
END IF; END $$;
