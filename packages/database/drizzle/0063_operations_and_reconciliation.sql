-- HAND-WRITTEN (R3: operational reliability, observability and budget reconciliation). FORWARD-ONLY. Additive, except two function bodies replaced in place (twins_ai_committed, twins_ai_guard: see 5).
--
-- 1. ops_process_heartbeats  one row per (component, instance): every long-running process (api, worker, scheduler, marketplace runner) upserts it every few seconds with bounded job-progress counters.
--                             db_role is stamped by a trigger with the role that wrote the row, so a process cannot claim another process's database identity unnoticed.
-- 2. ops_schedule_runs       the durable execution history of every scheduled job: one row per (schedule, planned slot). The UNIQUE key makes a slot claimable ONCE even with two schedulers running; missed
--                             slots are found by comparing this history with the cron definition (packages/shared/src/ops/cron.ts).
-- 3. ops_alerts              operational alerts: one OPEN row per (rule, subject) (deduplication), an occurrence count, resolution, and the external delivery state AS REPORTED BY THE SENDER.
-- 4. budget_reconciliations  append-only: every administrator decision on an uncertain AI or Apify reservation, with its evidence reference, reason, bounded amount and before/after figures.
-- 5. ai_budget_reservations.reconciled_usd  the provider-evidenced amount that REPLACED an uncertain one. It is its own class (RECONCILED): never ACTUAL (reported in the call) and never ESTIMATED.
--                             twins_ai_committed counts it, so the platform ceiling stays exact. twins_ai_guard keeps "a settled reservation is final" with ONE exception: that replacement, by an active administrator,
--                             only after the matching ledger row exists, never above the uncertain amount, and changing nothing else.
-- 6. doors (SECURITY DEFINER, search_path pg_catalog, pg_temp, no PUBLIC EXECUTE):
--      twins_budget_uncertain_list, twins_budget_reconcile, twins_budget_reconciliation_log  ACTIVE ADMIN bound to the transaction only (owner twins_budget_door);
--      twins_budget_uncertain_summary  counts, totals and the oldest age (no user, no run) for the alert evaluator (owner twins_budget_door);
--      twins_ops_integration_summary   integration states counted per provider (no user, no instance) (owner twins_usage_reader);
--      twins_ops_prune                 bounded retention of the three ops tables only (owner: the new NOLOGIN role twins_ops_door).
-- 7. policies: twins_budget_door may READ ai_task_runs / news_collection_runs (the run metadata a reconciliation must see) and UPDATE another user's reservation only while an active administrator is bound;
--    twins_usage_reader may read nine non-secret integration_instances columns for the aggregate.
--
-- PRECONDITIONS. 0062 applied; the migrating role is a superuser or has CREATEROLE (as 0057, 0060). LOCKING. New tables; ADD COLUMN (nullable, no default) is a catalogue-only change; CREATE POLICY and
-- CREATE OR REPLACE FUNCTION take short catalogue locks on ai_budget_reservations, news_budget_reservations, ai_task_runs, news_collection_runs and integration_instances. BACKFILL. None. RECOVERY. One transaction.
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN RAISE EXCEPTION '0063: the migrating role must be a superuser or have CREATEROLE'; END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_ops_door') THEN CREATE ROLE twins_ops_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
	ELSE ALTER ROLE twins_ops_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT; END IF;
	IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.member WHERE m.roleid = 'twins_ops_door'::regrole AND x.rolname <> current_user) THEN RAISE EXCEPTION '0063: twins_ops_door must have no members other than the migrating role'; END IF;
	REVOKE ALL ON ALL TABLES IN SCHEMA public FROM twins_ops_door;
	GRANT USAGE ON SCHEMA public TO twins_ops_door;
END
$$;
--> statement-breakpoint
CREATE TABLE public.ops_process_heartbeats (
	component text NOT NULL CHECK (component ~ '^[a-z][a-z0-9_-]{1,40}$'),
	instance_id text NOT NULL CHECK (instance_id ~ '^[A-Za-z0-9_.:-]{1,80}$'),
	db_role text NOT NULL DEFAULT current_user,
	pid integer CHECK (pid IS NULL OR pid > 0),
	version text CHECK (version IS NULL OR version ~ '^[A-Za-z0-9_.+-]{1,40}$'),
	started_at timestamptz NOT NULL,
	last_beat_at timestamptz NOT NULL DEFAULT now(),
	beats bigint NOT NULL DEFAULT 1 CHECK (beats >= 1),
	state text NOT NULL DEFAULT 'RUNNING' CHECK (state IN ('STARTING', 'RUNNING', 'DRAINING', 'STOPPED')),
	details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND pg_column_size(details) <= 16384),
	PRIMARY KEY (component, instance_id)
);
--> statement-breakpoint
CREATE TABLE public.ops_schedule_runs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	schedule_id text NOT NULL CHECK (schedule_id ~ '^[a-z][a-z0-9_]{2,60}$'),
	slot timestamptz NOT NULL,
	instance_id text NOT NULL CHECK (instance_id ~ '^[A-Za-z0-9_.:-]{1,80}$'),
	db_role text NOT NULL DEFAULT current_user,
	outcome text NOT NULL CHECK (outcome IN ('RUNNING', 'RAN', 'SKIPPED_BY_SAFETY', 'SKIPPED_BY_POLICY', 'FAILED', 'MISSED')),
	catch_up boolean NOT NULL DEFAULT false,
	started_at timestamptz NOT NULL DEFAULT now(),
	finished_at timestamptz,
	duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
	error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Za-z0-9_]{1,60}$'),
	CONSTRAINT ops_schedule_runs_slot_unique UNIQUE (schedule_id, slot),
	CONSTRAINT ops_schedule_runs_finish_check CHECK ((outcome = 'RUNNING') = (finished_at IS NULL))
);
--> statement-breakpoint
CREATE INDEX ops_schedule_runs_recent_idx ON public.ops_schedule_runs (schedule_id, slot DESC);
--> statement-breakpoint
CREATE TABLE public.ops_alerts (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	rule_id text NOT NULL CHECK (rule_id ~ '^[a-z][a-z0-9_.]{2,80}$'),
	subject text NOT NULL CHECK (subject ~ '^[A-Za-z0-9_.:/-]{1,120}$'),
	severity text NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
	state text NOT NULL CHECK (state IN ('OPEN', 'RESOLVED')),
	first_seen_at timestamptz NOT NULL DEFAULT now(),
	last_seen_at timestamptz NOT NULL DEFAULT now(),
	resolved_at timestamptz,
	occurrences integer NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
	summary text NOT NULL CHECK (char_length(summary) BETWEEN 3 AND 300),
	details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND pg_column_size(details) <= 4096),
	delivery_state text NOT NULL CHECK (delivery_state IN ('NOT_CONFIGURED', 'NOT_REQUIRED', 'PENDING', 'DELIVERED', 'FAILED')),
	delivery_attempts integer NOT NULL DEFAULT 0 CHECK (delivery_attempts >= 0),
	last_delivery_at timestamptz,
	delivered_at timestamptz,
	db_role text NOT NULL DEFAULT current_user,
	CONSTRAINT ops_alerts_resolution_check CHECK ((state = 'RESOLVED') = (resolved_at IS NOT NULL)),
	CONSTRAINT ops_alerts_delivery_check CHECK ((delivery_state = 'DELIVERED') = (delivered_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX ops_alerts_one_open ON public.ops_alerts (rule_id, subject) WHERE state = 'OPEN';
--> statement-breakpoint
CREATE INDEX ops_alerts_recent_idx ON public.ops_alerts (state, last_seen_at DESC);
--> statement-breakpoint
-- the writer's database role is recorded by the database, not claimed by the writer
CREATE FUNCTION public.twins_ops_stamp_role() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN NEW.db_role := current_user; RETURN NEW; END
$$;
--> statement-breakpoint
CREATE TRIGGER ops_process_heartbeats_role BEFORE INSERT OR UPDATE ON public.ops_process_heartbeats FOR EACH ROW EXECUTE FUNCTION public.twins_ops_stamp_role();
--> statement-breakpoint
CREATE TRIGGER ops_schedule_runs_role BEFORE INSERT OR UPDATE ON public.ops_schedule_runs FOR EACH ROW EXECUTE FUNCTION public.twins_ops_stamp_role();
--> statement-breakpoint
CREATE TRIGGER ops_alerts_role BEFORE INSERT OR UPDATE ON public.ops_alerts FOR EACH ROW EXECUTE FUNCTION public.twins_ops_stamp_role();
--> statement-breakpoint
ALTER TABLE public.ops_process_heartbeats ENABLE ALWAYS TRIGGER ops_process_heartbeats_role;
--> statement-breakpoint
ALTER TABLE public.ops_schedule_runs ENABLE ALWAYS TRIGGER ops_schedule_runs_role;
--> statement-breakpoint
ALTER TABLE public.ops_alerts ENABLE ALWAYS TRIGGER ops_alerts_role;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ops_stamp_role() FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE public.budget_reconciliations (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	kind text NOT NULL CHECK (kind IN ('AI', 'NEWS')),
	run_id uuid NOT NULL,
	owner_ref text NOT NULL CHECK (owner_ref ~ '^[0-9a-f]{12}$'),
	category text NOT NULL CHECK (category IN ('AI_UNCERTAIN_COST', 'AI_UNSETTLED', 'NEWS_START_UNCERTAIN', 'NEWS_RUN_UNSETTLED')),
	decision text NOT NULL CHECK (decision IN ('SETTLE_ACTUAL', 'RELEASE_NOT_STARTED', 'CONFIRM_NOT_BILLED', 'ESCALATE')),
	evidence_kind text NOT NULL CHECK (evidence_kind IN ('PROVIDER_USAGE_REPORT', 'PROVIDER_INVOICE', 'PROVIDER_RUN_USAGE', 'PROVIDER_CONFIRMED_NOT_STARTED', 'PROVIDER_CONFIRMED_NOT_BILLED', 'NONE')),
	evidence_ref text NOT NULL CHECK (evidence_ref ~ '^[A-Za-z0-9_.:/#-]{4,120}$' OR (evidence_kind = 'NONE' AND evidence_ref = 'none')),
	reason text NOT NULL CHECK (char_length(reason) BETWEEN 10 AND 500),
	amount_usd numeric(16, 8) CHECK (amount_usd IS NULL OR amount_usd >= 0),
	before jsonb NOT NULL CHECK (jsonb_typeof(before) = 'object'),
	after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
	admin_id uuid NOT NULL,
	idempotency_key text NOT NULL UNIQUE CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT budget_reconciliations_amount_check CHECK ((decision = 'SETTLE_ACTUAL') = (amount_usd IS NOT NULL)),
	CONSTRAINT budget_reconciliations_evidence_check CHECK (decision = 'ESCALATE' OR evidence_kind <> 'NONE')
);
--> statement-breakpoint
-- at most ONE state-changing decision per reservation (ESCALATE may be recorded any number of times)
CREATE UNIQUE INDEX budget_reconciliations_one_terminal ON public.budget_reconciliations (kind, run_id) WHERE decision <> 'ESCALATE';
--> statement-breakpoint
CREATE INDEX budget_reconciliations_recent_idx ON public.budget_reconciliations (created_at DESC);
--> statement-breakpoint
CREATE TRIGGER budget_reconciliations_no_update_delete BEFORE UPDATE OR DELETE ON public.budget_reconciliations FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER budget_reconciliations_no_truncate BEFORE TRUNCATE ON public.budget_reconciliations FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.ai_budget_reservations ADD COLUMN reconciled_usd numeric(16, 8) CONSTRAINT ai_budget_reconciled_check CHECK (reconciled_usd IS NULL OR reconciled_usd >= 0);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.twins_ai_committed(r public.ai_budget_reservations) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
	SELECT CASE r.state WHEN 'RESERVED' THEN r.reserved_usd WHEN 'RELEASED' THEN 0 ELSE COALESCE(r.actual_usd, r.estimated_usd, 0) + r.uncertain_usd + COALESCE(r.reconciled_usd, 0) END;
$$;
--> statement-breakpoint
-- the AI ledger guard, replaced IN PLACE (same name, owner and triggers). Identical to 0054 except the reconciled-amount rule in the ai_budget_reservations branch.
CREATE OR REPLACE FUNCTION public.twins_ai_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
		-- R3 (0063): a reconciled amount changes ONLY with an active administrator bound AND the matching row already in the append-only budget_reconciliations ledger (written first by twins_budget_reconcile)
		IF NEW.reconciled_usd IS DISTINCT FROM OLD.reconciled_usd AND NOT (adm AND OLD.reconciled_usd IS NULL AND EXISTS (SELECT 1 FROM public.budget_reconciliations b WHERE b.kind = 'AI' AND b.run_id = NEW.run_id
		   AND b.decision IN ('SETTLE_ACTUAL', 'CONFIRM_NOT_BILLED') AND COALESCE(b.amount_usd, 0) = NEW.reconciled_usd AND b.admin_id = public.twins_bound_user_id())) THEN RAISE EXCEPTION 'a reconciled amount needs an administrator decision on record' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF OLD.state <> 'RESERVED' THEN
			-- the ONE change a settled reservation accepts (R3, 0063): that reconciliation replacing its UNCERTAIN amount by the evidenced one (never above it); state, actual, estimate and time stay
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
-- door policies and grants. The run tables stay READ-only for the door role; a cross-user reservation UPDATE passes row-level security only while an ACTIVE ADMINISTRATOR is bound (the guards still decide the transition)
CREATE POLICY ai_task_runs_budget_door ON public.ai_task_runs FOR SELECT TO twins_budget_door USING (true);
--> statement-breakpoint
CREATE POLICY news_runs_budget_door ON public.news_collection_runs FOR SELECT TO twins_budget_door USING (true);
--> statement-breakpoint
CREATE POLICY ai_budget_admin_reconcile ON public.ai_budget_reservations FOR UPDATE TO twins_budget_door USING (true)
	WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE POLICY news_budget_admin_reconcile ON public.news_budget_reservations FOR UPDATE TO twins_budget_door USING (true)
	WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE POLICY integration_instances_usage_reader ON public.integration_instances FOR SELECT TO twins_usage_reader USING (true);
--> statement-breakpoint
GRANT SELECT (id, provider_id, admin_state, auth_state, connectivity_state, ingestion_state, quality_state, last_test_at, last_test_ok) ON public.integration_instances TO twins_usage_reader;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.budget_reconciliations TO twins_budget_door;
--> statement-breakpoint
GRANT SELECT, DELETE ON public.ops_schedule_runs, public.ops_alerts, public.ops_process_heartbeats TO twins_ops_door;
--> statement-breakpoint
CREATE FUNCTION public.twins_ops_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active);
$$;
--> statement-breakpoint
ALTER FUNCTION public.twins_ops_is_admin() OWNER TO twins_budget_door;
--> statement-breakpoint
/*
 * What counts as "uncertain" (the worklist and its summary use the SAME definitions):
 *   AI_UNCERTAIN_COST     a SETTLED AI reservation still carrying an uncertain amount: a timed-out / network / server-error attempt that may have been billed, or a response whose cost the provider did not report
 *                         and no verified price could estimate. It stays counted at its worst case until reconciled.
 *   AI_UNSETTLED          an AI reservation still RESERVED 15 minutes after it was made (every AI call times out long before; the process died between reserving and settling).
 *   NEWS_START_UNCERTAIN  an Apify reservation still RESERVED 60 minutes after it was made, with NO provider run id recorded (the start call's outcome is unknown: it may or may not have started a run).
 *   NEWS_RUN_UNSETTLED    the same, with a provider run id recorded (a run certainly started; its cost was never finalised).
 */
CREATE FUNCTION public.twins_budget_uncertain_list(p_limit integer DEFAULT 200)
RETURNS TABLE (kind text, run_id uuid, owner_ref text, category text, created_at timestamptz, reservation_state text, reserved_usd numeric, uncertain_usd numeric, actual_usd numeric, estimated_usd numeric,
               run_status text, task text, provider text, model text, source_id text, actor_id text, external_run_recorded boolean, external_run_id text, cost_cap_usd numeric, attempts jsonb, escalations integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE lim integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
BEGIN
	IF NOT public.twins_ops_is_admin() THEN RETURN; END IF;
	RETURN QUERY
	SELECT * FROM (
		SELECT 'AI'::text, r.run_id, left(encode(sha256(convert_to(r.user_id::text, 'UTF8')), 'hex'), 12),
		       CASE WHEN r.state = 'SETTLED' THEN 'AI_UNCERTAIN_COST' ELSE 'AI_UNSETTLED' END, r.created_at, r.state, r.reserved_usd::numeric, r.uncertain_usd::numeric, r.actual_usd::numeric, r.estimated_usd::numeric,
		       t.status, t.task, t.provider, t.model, NULL::text, NULL::text, NULL::boolean, NULL::text, NULL::numeric,
		       (SELECT COALESCE(jsonb_agg(jsonb_build_object('provider', a->>'provider', 'model', a->>'model', 'outcome', a->>'outcome', 'code', COALESCE(a->>'code', a->>'reason'), 'ms', a->'ms')), '[]'::jsonb) FROM jsonb_array_elements(t.attempts) a),
		       (SELECT count(*)::integer FROM public.budget_reconciliations b WHERE b.kind = 'AI' AND b.run_id = r.run_id AND b.decision = 'ESCALATE')
		FROM public.ai_budget_reservations r LEFT JOIN public.ai_task_runs t ON t.id = r.run_id
		WHERE (r.state = 'SETTLED' AND r.uncertain_usd > 0) OR (r.state = 'RESERVED' AND r.created_at < now() - interval '15 minutes')
		UNION ALL
		SELECT 'NEWS'::text, r.run_id, left(encode(sha256(convert_to(r.user_id::text, 'UTF8')), 'hex'), 12),
		       CASE WHEN n.external_run_id IS NULL THEN 'NEWS_START_UNCERTAIN' ELSE 'NEWS_RUN_UNSETTLED' END, r.created_at, r.state, r.reserved_usd::numeric, NULL::numeric, r.actual_usd::numeric, NULL::numeric,
		       n.status, NULL::text, NULL::text, NULL::text, n.source_id, n.actor_id, n.external_run_id IS NOT NULL, n.external_run_id, n.cost_cap_usd::numeric, '[]'::jsonb,
		       (SELECT count(*)::integer FROM public.budget_reconciliations b WHERE b.kind = 'NEWS' AND b.run_id = r.run_id AND b.decision = 'ESCALATE')
		FROM public.news_budget_reservations r LEFT JOIN public.news_collection_runs n ON n.id = r.run_id
		WHERE r.state = 'RESERVED' AND r.created_at < now() - interval '60 minutes'
	) x ORDER BY 5 LIMIT lim;
END
$$;
--> statement-breakpoint
-- the aggregate the alert evaluator and the overview need: counts, totals and the oldest age per category (no user, no run). AI_RECONCILED: this UTC month's reconciled amounts (context, not an open item).
CREATE FUNCTION public.twins_budget_uncertain_summary()
RETURNS TABLE (kind text, category text, n integer, total_usd numeric, oldest_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT 'AI'::text, CASE WHEN r.state = 'SETTLED' THEN 'AI_UNCERTAIN_COST' ELSE 'AI_UNSETTLED' END, count(*)::integer, COALESCE(sum(CASE WHEN r.state = 'SETTLED' THEN r.uncertain_usd ELSE r.reserved_usd END), 0)::numeric, min(r.created_at)
	FROM public.ai_budget_reservations r WHERE (r.state = 'SETTLED' AND r.uncertain_usd > 0) OR (r.state = 'RESERVED' AND r.created_at < now() - interval '15 minutes') GROUP BY 2
	UNION ALL
	SELECT 'NEWS'::text, CASE WHEN n.external_run_id IS NULL THEN 'NEWS_START_UNCERTAIN' ELSE 'NEWS_RUN_UNSETTLED' END, count(*)::integer, COALESCE(sum(r.reserved_usd), 0)::numeric, min(r.created_at)
	FROM public.news_budget_reservations r LEFT JOIN public.news_collection_runs n ON n.id = r.run_id WHERE r.state = 'RESERVED' AND r.created_at < now() - interval '60 minutes' GROUP BY 2
	UNION ALL
	SELECT 'AI'::text, 'AI_RECONCILED', count(*)::integer, COALESCE(sum(r.reconciled_usd), 0)::numeric, min(r.created_at)
	FROM public.ai_budget_reservations r WHERE r.reconciled_usd IS NOT NULL AND r.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' HAVING count(*) > 0;
$$;
--> statement-breakpoint
/*
 * The reconciliation door (ACTIVE ADMIN only). The evidence rules are enforced HERE, not only in the API:
 *   SETTLE_ACTUAL        provider usage / invoice / run-usage evidence and an amount between 0 and the amount at stake (AI uncertain cost: the uncertain amount; AI unsettled: the reservation; NEWS: the reserved cap).
 *   RELEASE_NOT_STARTED  NEWS: only when NO provider run id was ever recorded AND the evidence is PROVIDER_CONFIRMED_NOT_STARTED (a recorded run id proves a run started: refused).
 *                        AI unsettled: only with PROVIDER_CONFIRMED_NOT_BILLED.
 *   CONFIRM_NOT_BILLED   AI uncertain cost only, with PROVIDER_CONFIRMED_NOT_BILLED (the uncertain amount is replaced by 0).
 *   ESCALATE             records the case and changes nothing: the reservation stays counted at its worst case.
 * Idempotent: the same key with the same request returns DUPLICATE; a key reused for a different request is refused. ONE state-changing decision per reservation. The ledger row is written FIRST and
 * the reservation changed second (twins_ai_guard requires the row), both in the caller's transaction.
 * Returns RECORDED | DUPLICATE | DENIED | NOT_FOUND | NOT_RECONCILABLE | REFUSED:<code>.
 */
CREATE FUNCTION public.twins_budget_reconcile(p_kind text, p_run uuid, p_decision text, p_amount numeric, p_evidence_kind text, p_evidence_ref text, p_reason text, p_idempotency_key text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE admin uuid := public.twins_bound_user_id(); prior record; ai record; nw record; ext text; rstatus text; cat text; at_stake numeric; bef jsonb; aft jsonb; owner text;
BEGIN
	IF admin IS NULL OR NOT public.twins_ops_is_admin() THEN RETURN 'DENIED'; END IF;
	IF p_kind IS NULL OR p_kind NOT IN ('AI', 'NEWS') OR p_run IS NULL OR p_decision IS NULL OR p_decision NOT IN ('SETTLE_ACTUAL', 'RELEASE_NOT_STARTED', 'CONFIRM_NOT_BILLED', 'ESCALATE')
	   OR p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 10 AND 500
	   OR p_evidence_kind IS NULL OR p_evidence_kind NOT IN ('PROVIDER_USAGE_REPORT', 'PROVIDER_INVOICE', 'PROVIDER_RUN_USAGE', 'PROVIDER_CONFIRMED_NOT_STARTED', 'PROVIDER_CONFIRMED_NOT_BILLED', 'NONE') OR p_evidence_ref IS NULL THEN RETURN 'REFUSED:INVALID_INPUT'; END IF;
	IF NOT ((p_evidence_kind = 'NONE' AND p_evidence_ref = 'none') OR (p_evidence_kind <> 'NONE' AND p_evidence_ref ~ '^[A-Za-z0-9_.:/#-]{4,120}$')) THEN RETURN 'REFUSED:INVALID_EVIDENCE_REF'; END IF;
	IF p_decision <> 'ESCALATE' AND p_evidence_kind = 'NONE' THEN RETURN 'REFUSED:EVIDENCE_REQUIRED'; END IF;
	IF p_decision = 'SETTLE_ACTUAL' AND p_evidence_kind NOT IN ('PROVIDER_USAGE_REPORT', 'PROVIDER_INVOICE', 'PROVIDER_RUN_USAGE') THEN RETURN 'REFUSED:EVIDENCE_REQUIRED'; END IF;
	IF p_decision = 'SETTLE_ACTUAL' AND (p_amount IS NULL OR p_amount < 0) THEN RETURN 'REFUSED:AMOUNT_REQUIRED'; END IF;
	IF p_decision <> 'SETTLE_ACTUAL' AND p_amount IS NOT NULL THEN RETURN 'REFUSED:AMOUNT_NOT_ALLOWED'; END IF;
	-- the same global lock the reserve / settle doors take: a reconciliation and a reservation never interleave
	PERFORM pg_advisory_xact_lock(hashtext(CASE p_kind WHEN 'AI' THEN 'twins_ai_platform_budget' ELSE 'twins_news_platform_budget' END));
	SELECT * INTO prior FROM public.budget_reconciliations WHERE idempotency_key = p_idempotency_key;
	IF FOUND THEN RETURN CASE WHEN prior.kind = p_kind AND prior.run_id = p_run AND prior.decision = p_decision AND prior.amount_usd IS NOT DISTINCT FROM p_amount THEN 'DUPLICATE' ELSE 'REFUSED:IDEMPOTENCY_KEY_REUSED' END; END IF;
	IF p_kind = 'AI' THEN
		SELECT * INTO ai FROM public.ai_budget_reservations WHERE run_id = p_run FOR UPDATE;
		IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
		IF ai.state = 'SETTLED' AND ai.uncertain_usd > 0 AND ai.reconciled_usd IS NULL THEN cat := 'AI_UNCERTAIN_COST'; at_stake := ai.uncertain_usd;
		ELSIF ai.state = 'RESERVED' AND ai.created_at < now() - interval '15 minutes' THEN cat := 'AI_UNSETTLED'; at_stake := ai.reserved_usd;
		ELSE RETURN 'NOT_RECONCILABLE'; END IF;
		owner := left(encode(sha256(convert_to(ai.user_id::text, 'UTF8')), 'hex'), 12);
		bef := jsonb_build_object('state', ai.state, 'reservedUsd', ai.reserved_usd, 'uncertainUsd', ai.uncertain_usd, 'actualUsd', ai.actual_usd, 'estimatedUsd', ai.estimated_usd, 'reconciledUsd', ai.reconciled_usd);
		IF p_decision = 'SETTLE_ACTUAL' AND p_amount > at_stake THEN RETURN 'REFUSED:AMOUNT_ABOVE_RESERVATION'; END IF;
		IF p_decision = 'CONFIRM_NOT_BILLED' AND (cat <> 'AI_UNCERTAIN_COST' OR p_evidence_kind <> 'PROVIDER_CONFIRMED_NOT_BILLED') THEN RETURN 'REFUSED:EVIDENCE_REQUIRED'; END IF;
		IF p_decision = 'RELEASE_NOT_STARTED' AND (cat <> 'AI_UNSETTLED' OR p_evidence_kind <> 'PROVIDER_CONFIRMED_NOT_BILLED') THEN RETURN 'REFUSED:EVIDENCE_REQUIRED'; END IF;
		aft := CASE
			WHEN p_decision = 'ESCALATE' THEN bef
			WHEN p_decision = 'SETTLE_ACTUAL' AND cat = 'AI_UNCERTAIN_COST' THEN bef || jsonb_build_object('uncertainUsd', 0, 'reconciledUsd', p_amount)
			WHEN p_decision = 'SETTLE_ACTUAL' THEN bef || jsonb_build_object('state', 'SETTLED', 'uncertainUsd', 0, 'reconciledUsd', p_amount)
			WHEN p_decision = 'CONFIRM_NOT_BILLED' THEN bef || jsonb_build_object('uncertainUsd', 0, 'reconciledUsd', 0)
			ELSE bef || jsonb_build_object('state', 'RELEASED') END;
		INSERT INTO public.budget_reconciliations (kind, run_id, owner_ref, category, decision, evidence_kind, evidence_ref, reason, amount_usd, before, after, admin_id, idempotency_key)
		VALUES ('AI', p_run, owner, cat, p_decision, p_evidence_kind, p_evidence_ref, btrim(p_reason), CASE WHEN p_decision = 'SETTLE_ACTUAL' THEN p_amount END, bef, aft, admin, p_idempotency_key);
		IF p_decision = 'SETTLE_ACTUAL' AND cat = 'AI_UNCERTAIN_COST' THEN UPDATE public.ai_budget_reservations SET uncertain_usd = 0, reconciled_usd = p_amount WHERE run_id = p_run;
		ELSIF p_decision = 'SETTLE_ACTUAL' THEN UPDATE public.ai_budget_reservations SET state = 'SETTLED', uncertain_usd = 0, reconciled_usd = p_amount, settled_at = now() WHERE run_id = p_run;
		ELSIF p_decision = 'CONFIRM_NOT_BILLED' THEN UPDATE public.ai_budget_reservations SET uncertain_usd = 0, reconciled_usd = 0 WHERE run_id = p_run;
		ELSIF p_decision = 'RELEASE_NOT_STARTED' THEN UPDATE public.ai_budget_reservations SET state = 'RELEASED', settled_at = now() WHERE run_id = p_run; END IF;
	ELSE
		SELECT * INTO nw FROM public.news_budget_reservations WHERE run_id = p_run FOR UPDATE;
		IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
		IF nw.state <> 'RESERVED' OR nw.created_at >= now() - interval '60 minutes' THEN RETURN 'NOT_RECONCILABLE'; END IF;
		SELECT n.external_run_id, n.status INTO ext, rstatus FROM public.news_collection_runs n WHERE n.id = p_run;
		cat := CASE WHEN ext IS NULL THEN 'NEWS_START_UNCERTAIN' ELSE 'NEWS_RUN_UNSETTLED' END; at_stake := nw.reserved_usd;
		owner := left(encode(sha256(convert_to(nw.user_id::text, 'UTF8')), 'hex'), 12);
		bef := jsonb_build_object('state', nw.state, 'reservedUsd', nw.reserved_usd, 'actualUsd', nw.actual_usd, 'externalRunRecorded', ext IS NOT NULL, 'runStatus', rstatus);
		IF p_decision = 'SETTLE_ACTUAL' AND p_amount > at_stake THEN RETURN 'REFUSED:AMOUNT_ABOVE_RESERVATION'; END IF;
		IF p_decision = 'RELEASE_NOT_STARTED' AND ext IS NOT NULL THEN RETURN 'REFUSED:PROVIDER_RUN_EXISTS'; END IF;
		IF p_decision = 'RELEASE_NOT_STARTED' AND p_evidence_kind <> 'PROVIDER_CONFIRMED_NOT_STARTED' THEN RETURN 'REFUSED:EVIDENCE_REQUIRED'; END IF;
		IF p_decision = 'CONFIRM_NOT_BILLED' THEN RETURN 'REFUSED:NOT_APPLICABLE'; END IF;
		aft := CASE WHEN p_decision = 'ESCALATE' THEN bef WHEN p_decision = 'SETTLE_ACTUAL' THEN bef || jsonb_build_object('state', 'SETTLED', 'actualUsd', p_amount) ELSE bef || jsonb_build_object('state', 'RELEASED') END;
		INSERT INTO public.budget_reconciliations (kind, run_id, owner_ref, category, decision, evidence_kind, evidence_ref, reason, amount_usd, before, after, admin_id, idempotency_key)
		VALUES ('NEWS', p_run, owner, cat, p_decision, p_evidence_kind, p_evidence_ref, btrim(p_reason), CASE WHEN p_decision = 'SETTLE_ACTUAL' THEN p_amount END, bef, aft, admin, p_idempotency_key);
		IF p_decision = 'SETTLE_ACTUAL' THEN UPDATE public.news_budget_reservations SET state = 'SETTLED', actual_usd = p_amount, settled_at = now() WHERE run_id = p_run;
		ELSIF p_decision = 'RELEASE_NOT_STARTED' THEN UPDATE public.news_budget_reservations SET state = 'RELEASED', settled_at = now() WHERE run_id = p_run; END IF;
	END IF;
	RETURN 'RECORDED';
END
$$;
--> statement-breakpoint
-- the decision history (ACTIVE ADMIN only): newest first, bounded. No user id: the owner is the same 12-hex pseudonym as the worklist.
CREATE FUNCTION public.twins_budget_reconciliation_log(p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, kind text, run_id uuid, owner_ref text, category text, decision text, evidence_kind text, evidence_ref text, reason text, amount_usd numeric, before jsonb, after jsonb, admin_id uuid, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NOT public.twins_ops_is_admin() THEN RETURN; END IF;
	RETURN QUERY SELECT b.id, b.kind, b.run_id, b.owner_ref, b.category, b.decision, b.evidence_kind, b.evidence_ref, b.reason, b.amount_usd::numeric, b.before, b.after, b.admin_id, b.created_at
	FROM public.budget_reconciliations b ORDER BY b.created_at DESC, b.id LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
END
$$;
--> statement-breakpoint
-- the aggregate provider-integration health: counts per provider and state (no user, no instance id, no configuration)
CREATE FUNCTION public.twins_ops_integration_summary()
RETURNS TABLE (provider_id text, admin_state text, auth_state text, connectivity_state text, ingestion_state text, instances integer, last_test_ok integer, last_test_failed integer, newest_test_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT i.provider_id::text, i.admin_state::text, i.auth_state::text, i.connectivity_state::text, i.ingestion_state::text, count(*)::integer, (count(*) FILTER (WHERE i.last_test_ok))::integer, (count(*) FILTER (WHERE i.last_test_ok = false))::integer, max(i.last_test_at)
	FROM public.integration_instances i GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5;
$$;
--> statement-breakpoint
-- bounded retention: finished schedule runs and resolved alerts older than p_keep_days (clamped to 7..400), heartbeats of instances silent for 30 days. These three tables only.
CREATE FUNCTION public.twins_ops_prune(p_keep_days integer DEFAULT 30) RETURNS TABLE (schedule_runs integer, alerts integer, heartbeats integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE keep interval := make_interval(days => LEAST(GREATEST(COALESCE(p_keep_days, 30), 7), 400)); a integer; b integer; c integer;
BEGIN
	DELETE FROM public.ops_schedule_runs s WHERE s.finished_at IS NOT NULL AND s.finished_at < now() - keep; GET DIAGNOSTICS a = ROW_COUNT;
	DELETE FROM public.ops_alerts o WHERE o.state = 'RESOLVED' AND o.resolved_at < now() - keep; GET DIAGNOSTICS b = ROW_COUNT;
	DELETE FROM public.ops_process_heartbeats h WHERE h.last_beat_at < now() - interval '30 days'; GET DIAGNOSTICS c = ROW_COUNT;
	RETURN QUERY SELECT a, b, c;
END
$$;
--> statement-breakpoint
ALTER FUNCTION public.twins_budget_uncertain_list(integer) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_budget_uncertain_summary() OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_budget_reconcile(text, uuid, text, numeric, text, text, text, text) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_budget_reconciliation_log(integer) OWNER TO twins_budget_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_ops_integration_summary() OWNER TO twins_usage_reader;
--> statement-breakpoint
ALTER FUNCTION public.twins_ops_prune(integer) OWNER TO twins_ops_door;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_ops_is_admin(), public.twins_budget_uncertain_list(integer), public.twins_budget_uncertain_summary(), public.twins_budget_reconcile(text, uuid, text, numeric, text, text, text, text),
	public.twins_budget_reconciliation_log(integer), public.twins_ops_integration_summary(), public.twins_ops_prune(integer) FROM PUBLIC;
