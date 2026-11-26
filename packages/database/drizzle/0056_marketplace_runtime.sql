-- HAND-WRITTEN (Stage 10.8: open-source marketplace and isolated module runtime). Additive. Nothing is installed or enabled by default; nothing here touches orders, positions, risk or decisions.
--
-- marketplace_approvals        ADMIN decisions on ONE exact artifact: (module id, version, sha256 digest, permission set). Platform-wide and readable; only an active ADMIN bound to the transaction writes
--                              (database guard). A decision never changes identity; a revoked approval stays revoked (a new approval is a new row). An approval names the digest it approved, so a different build
--                              of the same version is NOT approved.
-- marketplace_installations    one row per user installation (owner-only, FORCE RLS). It records the exact approved artifact running now, the previous one kept for rollback, and the lifecycle status.
--                              Created DISABLED: enabling is a separate, explicit owner step.
-- marketplace_jobs             every runtime action (install, update, rollback, uninstall, health, execute) is a typed job row (owner-only, FORCE RLS). The API only writes rows; a SEPARATE runner process claims
--                              them through twins_marketplace_claim_job and is the only component with container-runtime access. The browser never names a command, path, URL, image or digest.
-- marketplace_lifecycle_events append-only history per installation (owner-only, FORCE RLS, no update/delete).
-- marketplace_runtime_reports  the runner's latest isolation preflight (append-only; no user data). Readable by all signed-in roles so the UI can say READY / BLOCKED / NOT RUNNING honestly.
--> statement-breakpoint
CREATE TABLE public.marketplace_approvals (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	module_id text NOT NULL CONSTRAINT mkt_appr_module_check CHECK (module_id ~ '^[a-z][a-z0-9-]{1,60}$'),
	version text NOT NULL CONSTRAINT mkt_appr_version_check CHECK (version ~ '^\d+\.\d+\.\d+(\.\d+)?$'),
	artifact_sha256 text NOT NULL CONSTRAINT mkt_appr_digest_check CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
	permissions jsonb NOT NULL CONSTRAINT mkt_appr_perm_check CHECK (jsonb_typeof(permissions) = 'array' AND pg_column_size(permissions) <= 2048),
	status text NOT NULL CONSTRAINT mkt_appr_status_check CHECK (status IN ('APPROVED', 'REJECTED', 'REVOKED')),
	note text CONSTRAINT mkt_appr_note_check CHECK (note IS NULL OR char_length(note) <= 500),
	decided_by uuid,
	decided_at timestamptz NOT NULL DEFAULT now(),
	revoked_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX mkt_appr_one_active ON public.marketplace_approvals (module_id, version) WHERE status = 'APPROVED';
--> statement-breakpoint
CREATE TABLE public.marketplace_installations (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	module_id text NOT NULL CONSTRAINT mkt_inst_module_check CHECK (module_id ~ '^[a-z][a-z0-9-]{1,60}$'),
	version text CONSTRAINT mkt_inst_version_check CHECK (version IS NULL OR version ~ '^\d+\.\d+\.\d+(\.\d+)?$'),
	artifact_sha256 text CONSTRAINT mkt_inst_digest_check CHECK (artifact_sha256 IS NULL OR artifact_sha256 ~ '^[0-9a-f]{64}$'),
	approval_id uuid REFERENCES public.marketplace_approvals(id) ON DELETE RESTRICT,
	previous_version text CONSTRAINT mkt_inst_prev_check CHECK (previous_version IS NULL OR previous_version ~ '^\d+\.\d+\.\d+(\.\d+)?$'),
	previous_sha256 text CONSTRAINT mkt_inst_prevdig_check CHECK (previous_sha256 IS NULL OR previous_sha256 ~ '^[0-9a-f]{64}$'),
	previous_approval_id uuid REFERENCES public.marketplace_approvals(id) ON DELETE RESTRICT,
	status text NOT NULL DEFAULT 'PENDING' CONSTRAINT mkt_inst_status_check CHECK (status IN ('PENDING', 'INSTALLED', 'FAILED', 'UNINSTALLED')),
	enabled boolean NOT NULL DEFAULT false,
	inspection jsonb CONSTRAINT mkt_inst_insp_check CHECK (inspection IS NULL OR (jsonb_typeof(inspection) = 'object' AND pg_column_size(inspection) <= 32768)),
	last_health jsonb CONSTRAINT mkt_inst_health_check CHECK (last_health IS NULL OR (jsonb_typeof(last_health) = 'object' AND pg_column_size(last_health) <= 4096)),
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT mkt_inst_id_user UNIQUE (id, user_id),
	CONSTRAINT mkt_inst_enabled_needs_installed CHECK (NOT enabled OR status = 'INSTALLED')
);
--> statement-breakpoint
CREATE UNIQUE INDEX mkt_inst_one_live ON public.marketplace_installations (user_id, module_id) WHERE status <> 'UNINSTALLED';
--> statement-breakpoint
CREATE TABLE public.marketplace_jobs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	installation_id uuid NOT NULL,
	kind text NOT NULL CONSTRAINT mkt_job_kind_check CHECK (kind IN ('INSTALL', 'UPDATE', 'ROLLBACK', 'UNINSTALL', 'HEALTH', 'EXECUTE')),
	idempotency_key text NOT NULL CONSTRAINT mkt_job_idem_check CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	target_version text CONSTRAINT mkt_job_version_check CHECK (target_version IS NULL OR target_version ~ '^\d+\.\d+\.\d+(\.\d+)?$'),
	target_sha256 text CONSTRAINT mkt_job_digest_check CHECK (target_sha256 IS NULL OR target_sha256 ~ '^[0-9a-f]{64}$'),
	approval_id uuid REFERENCES public.marketplace_approvals(id) ON DELETE RESTRICT,
	operation text CONSTRAINT mkt_job_op_check CHECK (operation IS NULL OR operation ~ '^[a-z][a-z0-9_]{1,30}$'),
	input jsonb CONSTRAINT mkt_job_input_check CHECK (input IS NULL OR pg_column_size(input) <= 65536),
	status text NOT NULL DEFAULT 'QUEUED' CONSTRAINT mkt_job_status_check CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED')),
	result jsonb CONSTRAINT mkt_job_result_check CHECK (result IS NULL OR pg_column_size(result) <= 65536),
	error_code text CONSTRAINT mkt_job_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{2,60}$'),
	runner_id text CONSTRAINT mkt_job_runner_check CHECK (runner_id IS NULL OR runner_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	started_at timestamptz,
	finished_at timestamptz,
	CONSTRAINT mkt_job_idem_unique UNIQUE (user_id, idempotency_key),
	CONSTRAINT mkt_job_inst_fk FOREIGN KEY (installation_id, user_id) REFERENCES public.marketplace_installations (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX mkt_job_queue_idx ON public.marketplace_jobs (created_at) WHERE status = 'QUEUED';
--> statement-breakpoint
CREATE INDEX mkt_job_inst_idx ON public.marketplace_jobs (installation_id, created_at DESC);
--> statement-breakpoint
-- At most one lifecycle job (anything but HEALTH / EXECUTE) waiting or running per installation: lifecycle changes are strictly serial.
CREATE UNIQUE INDEX mkt_job_one_lifecycle ON public.marketplace_jobs (installation_id) WHERE status IN ('QUEUED', 'RUNNING') AND kind IN ('INSTALL', 'UPDATE', 'ROLLBACK', 'UNINSTALL');
--> statement-breakpoint
CREATE TABLE public.marketplace_lifecycle_events (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	installation_id uuid NOT NULL,
	job_id uuid,
	event text NOT NULL CONSTRAINT mkt_evt_event_check CHECK (event ~ '^[A-Z_]{2,40}$'),
	detail jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT mkt_evt_detail_check CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) <= 8192),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT mkt_evt_inst_fk FOREIGN KEY (installation_id, user_id) REFERENCES public.marketplace_installations (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX mkt_evt_inst_idx ON public.marketplace_lifecycle_events (installation_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE public.marketplace_runtime_reports (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	runner_id text NOT NULL CONSTRAINT mkt_rt_runner_check CHECK (runner_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
	status text NOT NULL CONSTRAINT mkt_rt_status_check CHECK (status IN ('READY', 'BLOCKED')),
	report jsonb NOT NULL CONSTRAINT mkt_rt_report_check CHECK (jsonb_typeof(report) = 'object' AND pg_column_size(report) <= 8192),
	reported_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX mkt_rt_latest_idx ON public.marketplace_runtime_reports (reported_at DESC);
--> statement-breakpoint
CREATE FUNCTION public.twins_marketplace_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
		-- the running artifact must be backed by an ACTIVE approval of exactly that digest at the moment it changes
		IF NEW.status = 'INSTALLED' AND (NEW.artifact_sha256 IS DISTINCT FROM OLD.artifact_sha256 OR OLD.status <> 'INSTALLED') AND NOT EXISTS (SELECT 1 FROM public.marketplace_approvals a WHERE a.id = NEW.approval_id AND a.status = 'APPROVED' AND a.module_id = NEW.module_id AND a.version = NEW.version AND a.artifact_sha256 = NEW.artifact_sha256) THEN
			RAISE EXCEPTION 'an installed artifact must match an active approval exactly' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_at := now(); RETURN NEW;
	END IF;
	-- jobs: identity, kind, target and input never change; a finished job is immutable
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.installation_id <> OLD.installation_id OR NEW.kind <> OLD.kind OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.target_version IS DISTINCT FROM OLD.target_version OR NEW.target_sha256 IS DISTINCT FROM OLD.target_sha256 OR NEW.approval_id IS DISTINCT FROM OLD.approval_id OR NEW.operation IS DISTINCT FROM OLD.operation OR NEW.input IS DISTINCT FROM OLD.input OR NEW.created_at <> OLD.created_at THEN
		RAISE EXCEPTION 'a job keeps its identity and request' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.status NOT IN ('QUEUED', 'RUNNING') THEN RAISE EXCEPTION 'a finished job is immutable' USING ERRCODE = 'check_violation'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER marketplace_approvals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.marketplace_approvals FOR EACH ROW EXECUTE FUNCTION public.twins_marketplace_guard();
--> statement-breakpoint
CREATE TRIGGER marketplace_installations_guard BEFORE UPDATE OR DELETE ON public.marketplace_installations FOR EACH ROW EXECUTE FUNCTION public.twins_marketplace_guard();
--> statement-breakpoint
CREATE TRIGGER marketplace_jobs_guard BEFORE UPDATE OR DELETE ON public.marketplace_jobs FOR EACH ROW EXECUTE FUNCTION public.twins_marketplace_guard();
--> statement-breakpoint
CREATE TRIGGER marketplace_lifecycle_events_no_update_delete BEFORE UPDATE OR DELETE ON public.marketplace_lifecycle_events FOR EACH ROW EXECUTE FUNCTION public.twins_marketplace_guard();
--> statement-breakpoint
CREATE TRIGGER marketplace_runtime_reports_no_update_delete BEFORE UPDATE OR DELETE ON public.marketplace_runtime_reports FOR EACH ROW EXECUTE FUNCTION public.twins_marketplace_guard();
--> statement-breakpoint
ALTER TABLE public.marketplace_installations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.marketplace_installations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY marketplace_installations_owner_only ON public.marketplace_installations USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
ALTER TABLE public.marketplace_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.marketplace_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY marketplace_jobs_owner_only ON public.marketplace_jobs USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
ALTER TABLE public.marketplace_lifecycle_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.marketplace_lifecycle_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY marketplace_lifecycle_events_owner_only ON public.marketplace_lifecycle_events USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- The RUNNER's door: claims the oldest queued job (any user) and returns ONLY its id and owner; the runner then binds that owner (system role) for everything else. SKIP LOCKED makes concurrent runners safe.
CREATE FUNCTION public.twins_marketplace_claim_job(p_runner text) RETURNS TABLE (job_id uuid, owner_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE j record;
BEGIN
	IF p_runner IS NULL OR p_runner !~ '^[A-Za-z0-9_.:-]{1,64}$' THEN RAISE EXCEPTION 'invalid runner id' USING ERRCODE = 'check_violation'; END IF;
	SELECT m.id, m.user_id INTO j FROM public.marketplace_jobs m WHERE m.status = 'QUEUED' ORDER BY m.created_at, m.id LIMIT 1 FOR UPDATE SKIP LOCKED;
	IF NOT FOUND THEN RETURN; END IF;
	UPDATE public.marketplace_jobs SET status = 'RUNNING', started_at = now(), runner_id = p_runner WHERE id = j.id;
	job_id := j.id; owner_id := j.user_id; RETURN NEXT;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_marketplace_claim_job(text) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.twins_marketplace_report_runtime(p_runner text, p_status text, p_report jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
	INSERT INTO public.marketplace_runtime_reports (runner_id, status, report) VALUES (p_runner, p_status, p_report);
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_marketplace_report_runtime(text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
-- Aggregate usage for administrators: installations and jobs per module/status; no user, input or output is revealed.
CREATE FUNCTION public.twins_marketplace_usage() RETURNS TABLE (module_id text, kind text, status text, n bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT i.module_id, 'INSTALLATION'::text, CASE WHEN i.enabled THEN 'ENABLED' ELSE i.status END, count(*) FROM public.marketplace_installations i WHERE public.twins_bound_user_id() IS NOT NULL GROUP BY 1, 3
	UNION ALL
	SELECT i.module_id, j.kind, j.status, count(*) FROM public.marketplace_jobs j JOIN public.marketplace_installations i ON i.id = j.installation_id WHERE public.twins_bound_user_id() IS NOT NULL AND j.created_at >= now() - interval '30 days' GROUP BY 1, 2, 3
	ORDER BY 1, 2, 3;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_marketplace_usage() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN GRANT EXECUTE ON FUNCTION public.twins_marketplace_usage() TO twins_app; END IF; END $$;
