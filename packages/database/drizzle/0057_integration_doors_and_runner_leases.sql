-- HAND-WRITTEN (Stage 10.9: integration security closure + marketplace runner recovery). FORWARD-ONLY: corrects 0052-0056 without editing them.
--
-- WHY. Every Stage 10 SECURITY DEFINER door (0052-0056) was owned by the migrating role. In CI and in staging that role is a SUPERUSER with BYPASSRLS, so each door ran fully privileged and
-- the row-level security of the tables it touches (FORCE or not) constrained nothing. Two ledgers (news_budget_reservations, ai_budget_reservations) had no row-level security at all, and
-- telegram_connections had it enabled but not forced. This migration applies the 0047 pattern to them:
--   1. least-privilege NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOINHERIT door roles with no members, each owning only its doors and holding only the table privileges those doors need;
--   2. FORCE ROW LEVEL SECURITY on the three tables, keeping the owner-only policy for every role and adding a policy for exactly ONE door role (cross-user access is intentional only there);
--   3. a fixed search_path (pg_catalog, pg_temp) on every Stage 10 door (all bodies are schema-qualified), EXECUTE revoked from PUBLIC;
--   4. aggregate doors used only by administrator routes (expert and marketplace usage) now require an active ADMIN bound to the transaction.
-- RUNNER RECOVERY (marketplace_jobs): a claim takes a LEASE; the runner renews it with a heartbeat and records the job's phase. A job whose lease expired is reclaimed (bounded attempts) and the runner reconciles the
-- container runtime before deciding; RECOVERY_REQUIRED is the explicit state when it cannot decide safely. Queued jobs can be CANCELLED by their owner.
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN RAISE EXCEPTION '0057: the migrating role must be a superuser or have CREATEROLE'; END IF;
	FOREACH r IN ARRAY ARRAY['twins_budget_door', 'twins_telegram_door', 'twins_marketplace_door', 'twins_usage_reader'] LOOP
		IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT', r);
		ELSE EXECUTE format('ALTER ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT', r); END IF;
		IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.member WHERE m.roleid = r::regrole AND x.rolname <> current_user) THEN RAISE EXCEPTION '0057: % must have no members other than the migrating role', r; END IF;
		EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
		EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', r);
	END LOOP;
END
$$;
--> statement-breakpoint
-- ---------- minimum table privileges per door role (row-level security still applies: none of them owns a table or bypasses RLS) ----------
GRANT SELECT, INSERT, UPDATE ON public.news_budget_reservations, public.ai_budget_reservations TO twins_budget_door;
--> statement-breakpoint
GRANT SELECT ON public.news_collection_runs, public.ai_task_runs TO twins_budget_door;
--> statement-breakpoint
GRANT SELECT, UPDATE ON public.telegram_connections TO twins_telegram_door;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.telegram_webhook_updates TO twins_telegram_door;
--> statement-breakpoint
GRANT SELECT ON public.integration_instances TO twins_telegram_door;
--> statement-breakpoint
GRANT SELECT, UPDATE ON public.marketplace_jobs TO twins_marketplace_door;
--> statement-breakpoint
GRANT INSERT ON public.marketplace_runtime_reports TO twins_marketplace_door;
--> statement-breakpoint
GRANT SELECT ON public.ai_usage_records, public.expert_diagnoses, public.marketplace_installations, public.marketplace_jobs, public.marketplace_runtime_reports TO twins_usage_reader;
--> statement-breakpoint
-- administrator checks (the aggregate doors, and the ledgers' own guard triggers) read ONLY these three columns of users: never e-mail, display name or password hash
GRANT SELECT (id, role, is_active) ON public.users TO twins_usage_reader, twins_budget_door;
--> statement-breakpoint
-- ---------- row-level security: owner-only for everyone, one named door role for cross-user access ----------
ALTER TABLE public.news_budget_reservations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_budget_reservations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY news_budget_owner_only ON public.news_budget_reservations USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY news_budget_door ON public.news_budget_reservations TO twins_budget_door USING (true) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
ALTER TABLE public.ai_budget_reservations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ai_budget_reservations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY ai_budget_owner_only ON public.ai_budget_reservations USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY ai_budget_door ON public.ai_budget_reservations TO twins_budget_door USING (true) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
ALTER TABLE public.telegram_connections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY telegram_conn_webhook_door ON public.telegram_connections TO twins_telegram_door USING (public_ref ~ '^[0-9a-f]{32}$') WITH CHECK (public_ref ~ '^[0-9a-f]{32}$');
--> statement-breakpoint
ALTER TABLE public.telegram_webhook_updates FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY telegram_updates_webhook_door ON public.telegram_webhook_updates TO twins_telegram_door USING (true) WITH CHECK (true);
--> statement-breakpoint
-- the webhook door may read only instances that ARE Telegram webhook connections (never any other integration)
CREATE POLICY integration_instances_telegram_door ON public.integration_instances FOR SELECT TO twins_telegram_door USING (EXISTS (SELECT 1 FROM public.telegram_connections c WHERE c.instance_id = integration_instances.id AND c.user_id = integration_instances.user_id));
--> statement-breakpoint
CREATE POLICY marketplace_jobs_runner_door ON public.marketplace_jobs TO twins_marketplace_door USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY ai_usage_records_usage_reader ON public.ai_usage_records FOR SELECT TO twins_usage_reader USING (true);
--> statement-breakpoint
CREATE POLICY expert_diagnoses_usage_reader ON public.expert_diagnoses FOR SELECT TO twins_usage_reader USING (true);
--> statement-breakpoint
CREATE POLICY marketplace_installations_usage_reader ON public.marketplace_installations FOR SELECT TO twins_usage_reader USING (true);
--> statement-breakpoint
CREATE POLICY marketplace_jobs_usage_reader ON public.marketplace_jobs FOR SELECT TO twins_usage_reader USING (true);
--> statement-breakpoint
-- ---------- runner leases, attempts, phases, explicit recovery and cancellation ----------
ALTER TABLE public.marketplace_jobs DROP CONSTRAINT mkt_job_status_check;
--> statement-breakpoint
ALTER TABLE public.marketplace_jobs ADD CONSTRAINT mkt_job_status_check CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'RECOVERY_REQUIRED', 'CANCELLED'));
--> statement-breakpoint
ALTER TABLE public.marketplace_jobs
	ADD COLUMN attempts integer NOT NULL DEFAULT 0 CONSTRAINT mkt_job_attempts_check CHECK (attempts BETWEEN 0 AND 10),
	ADD COLUMN max_attempts integer NOT NULL DEFAULT 3 CONSTRAINT mkt_job_max_attempts_check CHECK (max_attempts BETWEEN 1 AND 10),
	ADD COLUMN lease_expires_at timestamptz,
	ADD COLUMN heartbeat_at timestamptz,
	ADD COLUMN phase text CONSTRAINT mkt_job_phase_check CHECK (phase IS NULL OR phase ~ '^[A-Z_]{2,40}$'),
	ADD COLUMN recovery jsonb CONSTRAINT mkt_job_recovery_check CHECK (recovery IS NULL OR (jsonb_typeof(recovery) = 'array' AND pg_column_size(recovery) <= 8192));
--> statement-breakpoint
-- UPGRADE PATH: a job left RUNNING by a pre-0057 runner has no lease; make it reclaimable now (the runner reconciles before acting, so nothing is blindly repeated)
UPDATE public.marketplace_jobs SET lease_expires_at = now() WHERE status = 'RUNNING' AND lease_expires_at IS NULL;
--> statement-breakpoint
CREATE INDEX mkt_job_lease_idx ON public.marketplace_jobs (lease_expires_at) WHERE status = 'RUNNING';
--> statement-breakpoint
-- a job stuck for review must not block new lifecycle requests (an uninstall is always allowed to clean up)
DROP INDEX public.mkt_job_one_lifecycle;
--> statement-breakpoint
CREATE UNIQUE INDEX mkt_job_one_lifecycle ON public.marketplace_jobs (installation_id) WHERE status IN ('QUEUED', 'RUNNING') AND kind IN ('INSTALL', 'UPDATE', 'ROLLBACK', 'UNINSTALL');
--> statement-breakpoint
-- the job guard: a finished job is immutable; RECOVERY_REQUIRED may only be resolved to a terminal state by an explicit finish (never back to RUNNING except through a reclaim, never re-queued)
CREATE OR REPLACE FUNCTION public.twins_marketplace_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_TABLE_NAME IN ('marketplace_lifecycle_events', 'marketplace_runtime_reports') THEN RAISE EXCEPTION 'marketplace history is append-only' USING ERRCODE = 'check_violation'; END IF;
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'marketplace records are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF TG_TABLE_NAME = 'marketplace_approvals' THEN
		IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) THEN RAISE EXCEPTION 'only an administrator decides marketplace approvals' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF TG_OP = 'INSERT' THEN NEW.decided_by := public.twins_bound_user_id(); NEW.decided_at := now(); NEW.revoked_at := NULL; RETURN NEW; END IF;
		IF NEW.id <> OLD.id OR NEW.module_id <> OLD.module_id OR NEW.version <> OLD.version OR NEW.artifact_sha256 <> OLD.artifact_sha256 OR NEW.permissions <> OLD.permissions OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decided_at <> OLD.decided_at THEN
			RAISE EXCEPTION 'an approval keeps the exact artifact and permissions it approved' USING ERRCODE = 'check_violation'; END IF;
		IF NOT (OLD.status = 'APPROVED' AND NEW.status = 'REVOKED') THEN RAISE EXCEPTION 'only an active approval can change, and only to REVOKED' USING ERRCODE = 'check_violation'; END IF;
		NEW.revoked_at := now(); RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'marketplace_installations' THEN
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.module_id <> OLD.module_id OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'an installation keeps its identity' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.status = 'UNINSTALLED' THEN RAISE EXCEPTION 'an uninstalled module is final' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.status = 'INSTALLED' AND (NEW.artifact_sha256 IS DISTINCT FROM OLD.artifact_sha256 OR OLD.status <> 'INSTALLED') AND NOT EXISTS (SELECT 1 FROM public.marketplace_approvals a WHERE a.id = NEW.approval_id AND a.status = 'APPROVED' AND a.module_id = NEW.module_id AND a.version = NEW.version AND a.artifact_sha256 = NEW.artifact_sha256) THEN
			RAISE EXCEPTION 'an installed artifact must match an active approval exactly' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_at := now(); RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.installation_id <> OLD.installation_id OR NEW.kind <> OLD.kind OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.target_version IS DISTINCT FROM OLD.target_version OR NEW.target_sha256 IS DISTINCT FROM OLD.target_sha256 OR NEW.approval_id IS DISTINCT FROM OLD.approval_id OR NEW.operation IS DISTINCT FROM OLD.operation OR NEW.input IS DISTINCT FROM OLD.input OR NEW.created_at <> OLD.created_at OR NEW.max_attempts <> OLD.max_attempts THEN
		RAISE EXCEPTION 'a job keeps its identity and request' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.attempts < OLD.attempts THEN RAISE EXCEPTION 'a job attempt count never decreases' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.status NOT IN ('QUEUED', 'RUNNING', 'RECOVERY_REQUIRED') THEN RAISE EXCEPTION 'a finished job is immutable' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.status = 'RECOVERY_REQUIRED' AND NEW.status NOT IN ('RECOVERY_REQUIRED', 'FAILED', 'CANCELLED') THEN RAISE EXCEPTION 'a job held for recovery review is only closed, never re-run automatically' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.status = 'QUEUED' AND OLD.status <> 'QUEUED' THEN RAISE EXCEPTION 'a job is never re-queued' USING ERRCODE = 'check_violation'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
-- CLAIM: the oldest QUEUED job, or a RUNNING job whose lease expired (a crashed runner). A reclaim increments attempts; when the attempts are exhausted the job becomes RECOVERY_REQUIRED instead of running again.
-- Returns the job id, its owner, whether it is a RECOVERY (the runner must reconcile before acting), and the phase the previous runner last recorded.
DROP FUNCTION public.twins_marketplace_claim_job(text);
--> statement-breakpoint
CREATE FUNCTION public.twins_marketplace_claim_job(p_runner text, p_lease_seconds integer) RETURNS TABLE (job_id uuid, owner_id uuid, recovered boolean, last_phase text, attempt integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE j record;
BEGIN
	IF p_runner IS NULL OR p_runner !~ '^[A-Za-z0-9_.:-]{1,64}$' THEN RAISE EXCEPTION 'invalid runner id' USING ERRCODE = 'check_violation'; END IF;
	IF p_lease_seconds IS NULL OR p_lease_seconds < 1 OR p_lease_seconds > 3600 THEN RAISE EXCEPTION 'lease must be 1-3600 seconds' USING ERRCODE = 'check_violation'; END IF;
	-- exhausted reclaims become RECOVERY_REQUIRED (never run again automatically)
	UPDATE public.marketplace_jobs SET status = 'RECOVERY_REQUIRED', error_code = 'ATTEMPTS_EXHAUSTED', lease_expires_at = NULL,
		recovery = COALESCE(recovery, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'decision', 'RECOVERY_REQUIRED', 'reason', 'ATTEMPTS_EXHAUSTED', 'phase', phase, 'attempts', attempts))
		WHERE status = 'RUNNING' AND lease_expires_at < now() AND attempts >= max_attempts;
	SELECT m.id, m.user_id, m.status, m.phase INTO j FROM public.marketplace_jobs m
		WHERE m.status = 'QUEUED' OR (m.status = 'RUNNING' AND m.lease_expires_at < now() AND m.attempts < m.max_attempts)
		ORDER BY (m.status = 'RUNNING') DESC, m.created_at, m.id LIMIT 1 FOR UPDATE SKIP LOCKED;
	IF NOT FOUND THEN RETURN; END IF;
	UPDATE public.marketplace_jobs SET status = 'RUNNING', started_at = COALESCE(started_at, now()), runner_id = p_runner, attempts = attempts + 1,
		lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now(), phase = CASE WHEN j.status = 'QUEUED' THEN 'CLAIMED' ELSE phase END
		WHERE id = j.id RETURNING attempts INTO attempt;
	job_id := j.id; owner_id := j.user_id; recovered := (j.status = 'RUNNING'); last_phase := j.phase; RETURN NEXT;
END
$$;
--> statement-breakpoint
-- HEARTBEAT: renews the lease and records the phase, ONLY for the runner that holds it. FALSE = the lease was lost (another runner reclaimed it, or it was closed): the caller must stop and must not finish the job.
CREATE FUNCTION public.twins_marketplace_heartbeat(p_job uuid, p_runner text, p_phase text, p_lease_seconds integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
	IF p_phase IS NOT NULL AND p_phase !~ '^[A-Z_]{2,40}$' THEN RAISE EXCEPTION 'invalid phase' USING ERRCODE = 'check_violation'; END IF;
	IF p_lease_seconds IS NULL OR p_lease_seconds < 1 OR p_lease_seconds > 3600 THEN RAISE EXCEPTION 'lease must be 1-3600 seconds' USING ERRCODE = 'check_violation'; END IF;
	UPDATE public.marketplace_jobs SET heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => p_lease_seconds), phase = COALESCE(p_phase, phase)
		WHERE id = p_job AND runner_id = p_runner AND status = 'RUNNING' AND lease_expires_at >= now();
	GET DIAGNOSTICS n = ROW_COUNT; RETURN n = 1;
END
$$;
--> statement-breakpoint
-- RECOVERY RECORD: appends the runner's reconciliation decision to the job (lease holder only); RECOVERY_REQUIRED holds the job for review.
CREATE FUNCTION public.twins_marketplace_record_recovery(p_job uuid, p_runner text, p_decision text, p_detail jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE n integer;
BEGIN
	IF p_decision NOT IN ('RESUME', 'RETRY', 'COMPLETE', 'RECOVERY_REQUIRED') THEN RAISE EXCEPTION 'invalid decision' USING ERRCODE = 'check_violation'; END IF;
	IF p_detail IS NULL OR jsonb_typeof(p_detail) <> 'object' OR pg_column_size(p_detail) > 2048 THEN RAISE EXCEPTION 'invalid detail' USING ERRCODE = 'check_violation'; END IF;
	UPDATE public.marketplace_jobs SET recovery = COALESCE(recovery, '[]'::jsonb) || jsonb_build_array(p_detail || jsonb_build_object('at', now(), 'decision', p_decision, 'runner', p_runner)),
		status = CASE WHEN p_decision = 'RECOVERY_REQUIRED' THEN 'RECOVERY_REQUIRED' ELSE status END,
		error_code = CASE WHEN p_decision = 'RECOVERY_REQUIRED' THEN COALESCE(p_detail->>'code', 'RECOVERY_REQUIRED') ELSE error_code END,
		lease_expires_at = CASE WHEN p_decision = 'RECOVERY_REQUIRED' THEN NULL ELSE lease_expires_at END
		WHERE id = p_job AND runner_id = p_runner AND status = 'RUNNING' AND lease_expires_at >= now();
	GET DIAGNOSTICS n = ROW_COUNT; RETURN n = 1;
END
$$;
--> statement-breakpoint
-- ---------- aggregate doors: administrators only where only administrator routes use them ----------
CREATE OR REPLACE FUNCTION public.twins_expert_usage() RETURNS TABLE (agent_id text, status text, diagnoses bigint, tool_calls bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT d.agent_id, d.status, count(*), COALESCE(SUM(jsonb_array_length(d.tool_calls)), 0)
	FROM public.expert_diagnoses d WHERE d.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
	  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) GROUP BY 1, 2 ORDER BY 1, 2;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.twins_marketplace_usage() RETURNS TABLE (module_id text, kind text, status text, n bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	WITH adm AS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active)
	SELECT i.module_id, 'INSTALLATION'::text, CASE WHEN i.enabled THEN 'ENABLED' ELSE i.status END, count(*) FROM public.marketplace_installations i WHERE EXISTS (SELECT 1 FROM adm) GROUP BY 1, 3
	UNION ALL
	SELECT i.module_id, j.kind, j.status, count(*) FROM public.marketplace_jobs j JOIN public.marketplace_installations i ON i.id = j.installation_id WHERE EXISTS (SELECT 1 FROM adm) AND j.created_at >= now() - interval '30 days' GROUP BY 1, 2, 3
	ORDER BY 1, 2, 3;
$$;
--> statement-breakpoint
-- Queue and lease state for administrators: counts only (no user, input or output). "expired" = RUNNING with a lapsed lease (a runner died and no runner has reclaimed it yet).
CREATE FUNCTION public.twins_marketplace_queue_state() RETURNS TABLE (queued bigint, running bigint, expired_leases bigint, recovery_required bigint, failed_24h bigint, succeeded_24h bigint, oldest_queued_at timestamptz, last_heartbeat_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT count(*) FILTER (WHERE j.status = 'QUEUED'), count(*) FILTER (WHERE j.status = 'RUNNING' AND j.lease_expires_at >= now()), count(*) FILTER (WHERE j.status = 'RUNNING' AND (j.lease_expires_at IS NULL OR j.lease_expires_at < now())),
	       count(*) FILTER (WHERE j.status = 'RECOVERY_REQUIRED'), count(*) FILTER (WHERE j.status IN ('FAILED', 'BLOCKED') AND j.finished_at >= now() - interval '1 day'), count(*) FILTER (WHERE j.status = 'SUCCEEDED' AND j.finished_at >= now() - interval '1 day'),
	       min(j.created_at) FILTER (WHERE j.status = 'QUEUED'), max(j.heartbeat_at)
	FROM public.marketplace_jobs j WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active);
$$;
--> statement-breakpoint
-- ---------- ownership, fixed search_path and EXECUTE for every Stage 10 door ----------
DO $$
DECLARE f record;
BEGIN
	FOR f IN SELECT * FROM (VALUES
		('twins_news_reserve_budget(uuid, numeric, numeric)', 'twins_budget_door'), ('twins_news_settle_budget(uuid, numeric, boolean)', 'twins_budget_door'), ('twins_news_platform_usage()', 'twins_budget_door'),
		('twins_ai_reserve(uuid, numeric, numeric, numeric, numeric, numeric)', 'twins_budget_door'), ('twins_ai_settle(uuid, numeric, numeric, numeric, boolean)', 'twins_budget_door'), ('twins_ai_budget_usage()', 'twins_budget_door'),
		('twins_ai_platform_breakdown()', 'twins_usage_reader'), ('twins_expert_usage()', 'twins_usage_reader'), ('twins_marketplace_usage()', 'twins_usage_reader'), ('twins_marketplace_queue_state()', 'twins_usage_reader'),
		('twins_telegram_webhook_lookup(text)', 'twins_telegram_door'), ('twins_telegram_webhook_record(text, bigint, text)', 'twins_telegram_door'),
		('twins_marketplace_claim_job(text, integer)', 'twins_marketplace_door'), ('twins_marketplace_heartbeat(uuid, text, text, integer)', 'twins_marketplace_door'), ('twins_marketplace_record_recovery(uuid, text, text, jsonb)', 'twins_marketplace_door'),
		('twins_marketplace_report_runtime(text, text, jsonb)', 'twins_marketplace_door')
	) AS t(sig, owner) LOOP
		EXECUTE format('ALTER FUNCTION public.%s SET search_path = pg_catalog, pg_temp', f.sig);
		EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', f.owner);
		EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f.sig, f.owner);
		EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', f.owner);
		EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f.sig);
	END LOOP;
	-- the budget doors call the (invoker) helper twins_ai_committed
	GRANT EXECUTE ON FUNCTION public.twins_ai_committed(public.ai_budget_reservations) TO twins_budget_door;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
		GRANT EXECUTE ON FUNCTION public.twins_expert_usage(), public.twins_marketplace_usage(), public.twins_marketplace_queue_state() TO twins_app;
	END IF;
END
$$;
