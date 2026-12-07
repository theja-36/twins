-- Web Intelligence (owner directive "TWINS Integration Hub — Advanced Self-Hosted Crawlee Architecture", 20 November 2026; docs/twins/WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md). ADDITIVE ONLY: four new tables, one door role,
-- two doors. No existing table, column, constraint, policy or function is changed.
-- A web source is an Integration Control Plane connection (integration_instances, provider 'web-crawler'); its crawl attempts are rows of the EXISTING news_collection_runs, the evidence it produces goes into the
-- EXISTING global ledger news_evidence (linked through news_collection_items), item errors into news_ingest_errors, and website-terms review is the EXISTING news_source_approvals LICENCE approval. New here:
--   web_source_rule_versions  versioned, IMMUTABLE extraction rules; a new version starts DRAFT and becomes the one APPROVED version only by an administrator's explicit decision (the previous one is SUPERSEDED in the same
--                             transaction). Nothing changes an approved version: a site that changes shape HOLDS the source for review instead.
--   web_crawl_jobs            the durable job queue (the telegram_intake_outbox pattern of 0012): a row is written before anything is queued, Redis carries only its id, a worker claims it with a lease, failures retry with
--                             backoff + jitter and end in DEAD_LETTER (kept for ever); a replay is a NEW job that names the one it replays. One open job per source.
--   web_page_observations     append-only provenance of every fetch: URL, fetch time, HTTP status, body and content SHA-256, ETag / Last-Modified, rule version + extractor version, processing status, the evidence row.
--   web_source_state          per-source scheduling and HOLD state (next due time, hold reason, consecutive failures).
-- Owner-scoped by the transaction-bound identity (twins_bound_user_id(), 0049) with FORCE row-level security; foreign keys between owner tables carry user_id. The worker's cross-user scheduler and reconciler
-- work only through two SECURITY DEFINER doors owned by the NOLOGIN, NOBYPASSRLS role twins_web_door (the 0057 pattern); they return ids only. EXECUTE is granted by system-role.sql to the worker's role only.
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN RAISE EXCEPTION '0079: the migrating role must be a superuser or have CREATEROLE'; END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_web_door') THEN CREATE ROLE twins_web_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
	ELSE ALTER ROLE twins_web_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT; END IF;
	IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.member WHERE m.roleid = 'twins_web_door'::regrole AND x.rolname <> current_user) THEN RAISE EXCEPTION '0079: twins_web_door must have no members other than the migrating role'; END IF;
	REVOKE ALL ON ALL TABLES IN SCHEMA public FROM twins_web_door;
	GRANT USAGE ON SCHEMA public TO twins_web_door;
END
$$;
--> statement-breakpoint
CREATE TABLE public.web_source_rule_versions (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	version integer NOT NULL CONSTRAINT web_rules_version_check CHECK (version BETWEEN 1 AND 100000),
	status text NOT NULL DEFAULT 'DRAFT' CONSTRAINT web_rules_status_check CHECK (status IN ('DRAFT', 'APPROVED', 'SUPERSEDED', 'REJECTED')),
	rules jsonb NOT NULL CONSTRAINT web_rules_rules_check CHECK (jsonb_typeof(rules) = 'object' AND pg_column_size(rules) <= 16384),
	rules_sha256 text NOT NULL CONSTRAINT web_rules_sha_check CHECK (rules_sha256 ~ '^[0-9a-f]{64}$'),
	-- the structure the rules matched in the preview this version was proposed with (link / item counts, which fields were found, a skeleton hash); NULL = no successful preview
	baseline jsonb CONSTRAINT web_rules_baseline_check CHECK (baseline IS NULL OR (jsonb_typeof(baseline) = 'object' AND pg_column_size(baseline) <= 4096)),
	note text CONSTRAINT web_rules_note_check CHECK (note IS NULL OR (char_length(note) <= 500 AND note !~ '[\x00-\x1f]')),
	based_on_version integer CONSTRAINT web_rules_based_check CHECK (based_on_version IS NULL OR based_on_version >= 1),
	created_at timestamptz NOT NULL DEFAULT now(),
	created_by uuid,
	decided_at timestamptz,
	decided_by uuid,
	decision_note text CONSTRAINT web_rules_decision_note_check CHECK (decision_note IS NULL OR (char_length(decision_note) <= 500 AND decision_note !~ '[\x00-\x1f]')),
	superseded_at timestamptz,
	CONSTRAINT web_rules_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_rules_version_unique UNIQUE (instance_id, version),
	CONSTRAINT web_rules_id_user_unique UNIQUE (id, user_id),
	CONSTRAINT web_rules_decided_check CHECK ((status = 'DRAFT') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by IS NULL)),
	CONSTRAINT web_rules_superseded_check CHECK ((status = 'SUPERSEDED') = (superseded_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX web_rules_one_approved ON public.web_source_rule_versions (instance_id) WHERE status = 'APPROVED';
--> statement-breakpoint
CREATE UNIQUE INDEX web_rules_one_draft ON public.web_source_rule_versions (instance_id) WHERE status = 'DRAFT';
--> statement-breakpoint
CREATE TABLE public.web_crawl_jobs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	rule_version_id uuid NOT NULL,
	trigger text NOT NULL CONSTRAINT web_jobs_trigger_check CHECK (trigger IN ('MANUAL', 'SCHEDULE', 'REPLAY')),
	idempotency_key text NOT NULL CONSTRAINT web_jobs_idem_check CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	replay_of uuid,
	status text NOT NULL DEFAULT 'PENDING' CONSTRAINT web_jobs_status_check CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD_LETTER', 'CANCELLED')),
	outcome text CONSTRAINT web_jobs_outcome_check CHECK (outcome IS NULL OR outcome ~ '^[A-Z_]{2,40}$'),
	attempt_count integer NOT NULL DEFAULT 0,
	max_attempts integer NOT NULL DEFAULT 4,
	available_at timestamptz NOT NULL DEFAULT now(),
	enqueued_at timestamptz,
	locked_at timestamptz,
	locked_by text CONSTRAINT web_jobs_locked_by_check CHECK (locked_by IS NULL OR locked_by ~ '^[A-Za-z0-9_.:-]{1,80}$'),
	lease_expires_at timestamptz,
	finished_at timestamptz,
	last_error text CONSTRAINT web_jobs_error_check CHECK (last_error IS NULL OR last_error ~ '^[A-Za-z0-9_.:-]{1,60}$'),
	last_run_id uuid,
	stats jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT web_jobs_stats_check CHECK (jsonb_typeof(stats) = 'object' AND pg_column_size(stats) <= 4096),
	requested_by uuid,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT web_jobs_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_jobs_version_fk FOREIGN KEY (rule_version_id, user_id) REFERENCES public.web_source_rule_versions (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_jobs_id_user_unique UNIQUE (id, user_id),
	CONSTRAINT web_jobs_replay_fk FOREIGN KEY (replay_of, user_id) REFERENCES public.web_crawl_jobs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_jobs_run_fk FOREIGN KEY (last_run_id, user_id) REFERENCES public.news_collection_runs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_jobs_idem_unique UNIQUE (instance_id, idempotency_key),
	CONSTRAINT web_jobs_attempts_check CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 10 AND attempt_count <= max_attempts),
	CONSTRAINT web_jobs_lock_check CHECK ((status = 'PROCESSING') = (locked_at IS NOT NULL AND locked_by IS NOT NULL AND lease_expires_at IS NOT NULL)),
	CONSTRAINT web_jobs_finished_check CHECK ((status IN ('COMPLETED', 'DEAD_LETTER', 'CANCELLED')) = (finished_at IS NOT NULL)),
	CONSTRAINT web_jobs_replay_check CHECK ((trigger = 'REPLAY') = (replay_of IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX web_jobs_one_open ON public.web_crawl_jobs (instance_id) WHERE status IN ('PENDING', 'PROCESSING', 'FAILED');
--> statement-breakpoint
CREATE INDEX web_jobs_due_idx ON public.web_crawl_jobs (status, available_at) WHERE status IN ('PENDING', 'FAILED');
--> statement-breakpoint
CREATE INDEX web_jobs_lease_idx ON public.web_crawl_jobs (lease_expires_at) WHERE status = 'PROCESSING';
--> statement-breakpoint
CREATE INDEX web_jobs_instance_idx ON public.web_crawl_jobs (instance_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE public.web_page_observations (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	job_id uuid NOT NULL,
	run_id uuid,
	attempt integer NOT NULL CONSTRAINT web_obs_attempt_check CHECK (attempt BETWEEN 1 AND 10),
	url text NOT NULL CONSTRAINT web_obs_url_check CHECK (char_length(url) BETWEEN 8 AND 2048 AND url !~ '[\x00-\x20]'),
	url_sha256 text NOT NULL CONSTRAINT web_obs_url_sha_check CHECK (url_sha256 ~ '^[0-9a-f]{64}$'),
	kind text NOT NULL CONSTRAINT web_obs_kind_check CHECK (kind IN ('LISTING', 'ARTICLE', 'FEED', 'SITEMAP')),
	fetched_at timestamptz NOT NULL,
	http_status integer CONSTRAINT web_obs_http_check CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
	body_sha256 text CONSTRAINT web_obs_body_sha_check CHECK (body_sha256 IS NULL OR body_sha256 ~ '^[0-9a-f]{64}$'),
	content_sha256 text CONSTRAINT web_obs_content_sha_check CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
	bytes integer CONSTRAINT web_obs_bytes_check CHECK (bytes IS NULL OR bytes >= 0),
	etag text CONSTRAINT web_obs_etag_check CHECK (etag IS NULL OR (char_length(etag) <= 200 AND etag !~ '[\x00-\x1f]')),
	last_modified text CONSTRAINT web_obs_lm_check CHECK (last_modified IS NULL OR (char_length(last_modified) <= 64 AND last_modified !~ '[\x00-\x1f]')),
	rule_version integer NOT NULL CONSTRAINT web_obs_rule_version_check CHECK (rule_version >= 1),
	extractor_version text NOT NULL CONSTRAINT web_obs_extractor_check CHECK (extractor_version ~ '^[a-z0-9./-]{3,40}$'),
	status text NOT NULL CONSTRAINT web_obs_status_check CHECK (status IN ('EVIDENCE_NEW', 'EVIDENCE_DUPLICATE', 'UNCHANGED', 'NOT_MODIFIED', 'CHANGED_AFTER_EVIDENCE', 'LINKS_FOUND', 'ITEMS_FOUND', 'NOT_RELEVANT',
		'EXTRACTION_FAILED', 'REJECTED', 'ROBOTS_DISALLOWED', 'POLICY_BLOCKED', 'FETCH_FAILED', 'ACCESS_DENIED', 'BLOCKED_BY_SITE', 'RATE_LIMITED', 'NOT_HTML')),
	reason text CONSTRAINT web_obs_reason_check CHECK (reason IS NULL OR reason ~ '^[A-Z0-9_]{2,60}$'),
	news_evidence_id uuid REFERENCES public.news_evidence (id) ON DELETE RESTRICT,
	published_at timestamptz,
	-- which rule fields were found and from which alternative, plus structure signals: never page content
	fields jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT web_obs_fields_check CHECK (jsonb_typeof(fields) = 'object' AND pg_column_size(fields) <= 2048),
	duration_ms integer CONSTRAINT web_obs_duration_check CHECK (duration_ms IS NULL OR duration_ms >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT web_obs_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_obs_job_fk FOREIGN KEY (job_id, user_id) REFERENCES public.web_crawl_jobs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_obs_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.news_collection_runs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_obs_evidence_status_check CHECK (news_evidence_id IS NULL OR status IN ('EVIDENCE_NEW', 'EVIDENCE_DUPLICATE', 'CHANGED_AFTER_EVIDENCE', 'UNCHANGED', 'NOT_MODIFIED'))
);
--> statement-breakpoint
CREATE INDEX web_obs_url_idx ON public.web_page_observations (instance_id, url_sha256, fetched_at DESC);
--> statement-breakpoint
CREATE INDEX web_obs_job_idx ON public.web_page_observations (job_id, fetched_at);
--> statement-breakpoint
CREATE TABLE public.web_source_state (
	instance_id uuid PRIMARY KEY,
	user_id uuid NOT NULL,
	hold text NOT NULL DEFAULT 'NONE' CONSTRAINT web_state_hold_check CHECK (hold IN ('NONE', 'STRUCTURE_CHANGED', 'EXTRACTION_FAILING', 'BLOCKED_BY_SITE', 'ACCESS_DENIED', 'ROBOTS_DISALLOWED', 'POLICY_BLOCKED')),
	hold_since timestamptz,
	hold_job_id uuid,
	hold_detail text CONSTRAINT web_state_detail_check CHECK (hold_detail IS NULL OR hold_detail ~ '^[A-Z0-9_]{2,60}$'),
	next_due_at timestamptz,
	last_job_at timestamptz,
	last_success_at timestamptz,
	consecutive_failures integer NOT NULL DEFAULT 0 CONSTRAINT web_state_failures_check CHECK (consecutive_failures >= 0),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT web_state_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_state_hold_job_fk FOREIGN KEY (hold_job_id, user_id) REFERENCES public.web_crawl_jobs (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_state_hold_consistent CHECK ((hold = 'NONE') = (hold_since IS NULL))
);
--> statement-breakpoint
-- ---------- guards ----------
CREATE FUNCTION public.twins_web_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE adm boolean;
BEGIN
	IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = '42501'; END IF;
	IF TG_TABLE_NAME = 'web_page_observations' THEN RAISE EXCEPTION 'web_page_observations is append-only' USING ERRCODE = '42501'; END IF;
	IF TG_TABLE_NAME = 'web_source_rule_versions' THEN
		IF TG_OP = 'INSERT' THEN
			IF NEW.status <> 'DRAFT' OR NEW.decided_at IS NOT NULL OR NEW.superseded_at IS NOT NULL THEN RAISE EXCEPTION 'a rule version is created as DRAFT' USING ERRCODE = '42501'; END IF;
			NEW.created_by := public.twins_bound_user_id(); NEW.created_at := now();
			IF NEW.created_by IS NULL THEN RAISE EXCEPTION 'a rule version needs a bound user' USING ERRCODE = '42501'; END IF;
			RETURN NEW;
		END IF;
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.version <> OLD.version OR NEW.rules <> OLD.rules OR NEW.rules_sha256 <> OLD.rules_sha256
			OR NEW.baseline IS DISTINCT FROM OLD.baseline OR NEW.note IS DISTINCT FROM OLD.note OR NEW.based_on_version IS DISTINCT FROM OLD.based_on_version OR NEW.created_at <> OLD.created_at OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
			RAISE EXCEPTION 'a rule version never changes after it is written (propose a new version)' USING ERRCODE = '42501'; END IF;
		IF NEW.status = OLD.status THEN
			IF NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decision_note IS DISTINCT FROM OLD.decision_note OR NEW.superseded_at IS DISTINCT FROM OLD.superseded_at THEN RAISE EXCEPTION 'a decision is recorded once' USING ERRCODE = '42501'; END IF;
			RETURN NEW;
		END IF;
		SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) INTO adm;
		IF OLD.status = 'DRAFT' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
			IF NOT adm THEN RAISE EXCEPTION 'only an administrator approves or rejects extraction rules' USING ERRCODE = '42501'; END IF;
			NEW.decided_at := now(); NEW.decided_by := public.twins_bound_user_id(); NEW.superseded_at := NULL; RETURN NEW;
		END IF;
		IF OLD.status = 'APPROVED' AND NEW.status = 'SUPERSEDED' THEN
			IF NOT adm THEN RAISE EXCEPTION 'only an administrator replaces approved extraction rules' USING ERRCODE = '42501'; END IF;
			IF NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decision_note IS DISTINCT FROM OLD.decision_note THEN RAISE EXCEPTION 'a decision is recorded once' USING ERRCODE = '42501'; END IF;
			NEW.superseded_at := now(); RETURN NEW;
		END IF;
		RAISE EXCEPTION 'rule version transition % -> % is not allowed', OLD.status, NEW.status USING ERRCODE = '42501';
	END IF;
	IF TG_TABLE_NAME = 'web_crawl_jobs' THEN
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.rule_version_id <> OLD.rule_version_id OR NEW.trigger <> OLD.trigger OR NEW.idempotency_key <> OLD.idempotency_key
			OR NEW.replay_of IS DISTINCT FROM OLD.replay_of OR NEW.max_attempts <> OLD.max_attempts OR NEW.requested_by IS DISTINCT FROM OLD.requested_by OR NEW.created_at <> OLD.created_at THEN
			RAISE EXCEPTION 'web_crawl_jobs: identity columns are immutable' USING ERRCODE = '42501'; END IF;
		IF OLD.status IN ('COMPLETED', 'DEAD_LETTER', 'CANCELLED') THEN RAISE EXCEPTION 'web_crawl_jobs: % is a terminal status', OLD.status USING ERRCODE = '42501'; END IF;
		IF NOT ((OLD.status IN ('PENDING', 'FAILED') AND NEW.status IN (OLD.status, 'PROCESSING', 'CANCELLED'))
			OR (OLD.status = 'PROCESSING' AND NEW.status IN ('PROCESSING', 'COMPLETED', 'FAILED', 'PENDING', 'DEAD_LETTER'))) THEN
			RAISE EXCEPTION 'web_crawl_jobs: transition % -> % is not allowed', OLD.status, NEW.status USING ERRCODE = '42501'; END IF;
		IF NEW.attempt_count < OLD.attempt_count AND NOT (OLD.status = 'PROCESSING' AND NEW.status = 'PENDING' AND NEW.attempt_count = OLD.attempt_count - 1) THEN
			RAISE EXCEPTION 'web_crawl_jobs: attempt_count only decreases when a refused claim is released' USING ERRCODE = '42501'; END IF;
		NEW.updated_at := now(); RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'web_source_state' THEN
		IF NEW.instance_id <> OLD.instance_id OR NEW.user_id <> OLD.user_id THEN RAISE EXCEPTION 'web_source_state: the source never changes' USING ERRCODE = '42501'; END IF;
		NEW.updated_at := now(); RETURN NEW;
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER web_rules_guard BEFORE INSERT OR UPDATE OR DELETE ON public.web_source_rule_versions FOR EACH ROW EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
CREATE TRIGGER web_rules_no_truncate BEFORE TRUNCATE ON public.web_source_rule_versions FOR EACH STATEMENT EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
CREATE TRIGGER web_jobs_guard BEFORE UPDATE OR DELETE ON public.web_crawl_jobs FOR EACH ROW EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
CREATE TRIGGER web_jobs_no_truncate BEFORE TRUNCATE ON public.web_crawl_jobs FOR EACH STATEMENT EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
CREATE TRIGGER web_page_observations_no_update_delete BEFORE UPDATE OR DELETE ON public.web_page_observations FOR EACH ROW EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
CREATE TRIGGER web_page_observations_no_truncate BEFORE TRUNCATE ON public.web_page_observations FOR EACH STATEMENT EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
CREATE TRIGGER web_state_guard BEFORE UPDATE OR DELETE ON public.web_source_state FOR EACH ROW EXECUTE FUNCTION public.twins_web_guard();
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions ENABLE ALWAYS TRIGGER web_rules_guard, ENABLE ALWAYS TRIGGER web_rules_no_truncate;
--> statement-breakpoint
ALTER TABLE public.web_crawl_jobs ENABLE ALWAYS TRIGGER web_jobs_guard, ENABLE ALWAYS TRIGGER web_jobs_no_truncate;
--> statement-breakpoint
ALTER TABLE public.web_page_observations ENABLE ALWAYS TRIGGER web_page_observations_no_update_delete, ENABLE ALWAYS TRIGGER web_page_observations_no_truncate;
--> statement-breakpoint
ALTER TABLE public.web_source_state ENABLE ALWAYS TRIGGER web_state_guard;
--> statement-breakpoint
-- ---------- row-level security: owner-only for every role; one named door role for the scheduler / reconciler ----------
ALTER TABLE public.web_source_rule_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_crawl_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_crawl_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_page_observations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_page_observations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_source_state ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_source_state FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY web_rules_owner_only ON public.web_source_rule_versions USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY web_jobs_owner_only ON public.web_crawl_jobs USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY web_obs_owner_only ON public.web_page_observations USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY web_state_owner_only ON public.web_source_state USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
GRANT SELECT, UPDATE ON public.web_crawl_jobs TO twins_web_door;
--> statement-breakpoint
GRANT SELECT ON public.web_source_state TO twins_web_door;
--> statement-breakpoint
GRANT SELECT (id, instance_id, user_id, status) ON public.web_source_rule_versions TO twins_web_door;
--> statement-breakpoint
GRANT SELECT (id, user_id, provider_id, config_state, admin_state, disconnected_at) ON public.integration_instances TO twins_web_door;
--> statement-breakpoint
CREATE POLICY web_jobs_door ON public.web_crawl_jobs TO twins_web_door USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY web_state_door ON public.web_source_state FOR SELECT TO twins_web_door USING (true);
--> statement-breakpoint
CREATE POLICY web_rules_door ON public.web_source_rule_versions FOR SELECT TO twins_web_door USING (status = 'APPROVED');
--> statement-breakpoint
CREATE POLICY integration_instances_web_door ON public.integration_instances FOR SELECT TO twins_web_door USING (provider_id = 'web-crawler');
--> statement-breakpoint
-- ---------- doors (worker only; ids out, never content) ----------
-- Lease recovery and redelivery: a PROCESSING job whose lease expired (its worker died) becomes FAILED and due now, or DEAD_LETTER when its attempts are spent; then every due job that was never queued (after a 5 s grace)
-- or was queued so long ago that its Redis job must be presumed lost is returned for (re-)queueing. Safe to run in several processes at once.
CREATE FUNCTION public.twins_web_reconcile(p_redeliver_seconds integer, p_limit integer) RETURNS TABLE (job_id uuid, owner_id uuid, attempt integer, action text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	RETURN QUERY
	WITH expired AS (
		UPDATE public.web_crawl_jobs j SET status = CASE WHEN j.attempt_count >= j.max_attempts THEN 'DEAD_LETTER' ELSE 'FAILED' END,
			finished_at = CASE WHEN j.attempt_count >= j.max_attempts THEN now() ELSE NULL END, last_error = 'lease_expired', locked_at = NULL, locked_by = NULL, lease_expires_at = NULL, available_at = now(), enqueued_at = NULL
		WHERE j.status = 'PROCESSING' AND j.lease_expires_at < now()
		RETURNING j.id, j.user_id, j.attempt_count, CASE WHEN j.status = 'DEAD_LETTER' THEN 'DEAD_LETTERED' ELSE 'LEASE_RECOVERED' END AS act
	) SELECT e.id, e.user_id, e.attempt_count, e.act FROM expired e;
	RETURN QUERY
	SELECT j.id, j.user_id, j.attempt_count, 'ENQUEUE'::text FROM public.web_crawl_jobs j
	WHERE j.status IN ('PENDING', 'FAILED') AND j.available_at <= now()
	  AND ((j.enqueued_at IS NULL AND j.available_at <= now() - interval '5 seconds') OR j.enqueued_at <= now() - make_interval(secs => GREATEST(30, LEAST(p_redeliver_seconds, 86400))))
	ORDER BY j.available_at LIMIT GREATEST(1, LEAST(p_limit, 500));
END
$$;
--> statement-breakpoint
-- Sources due for a scheduled crawl: enabled, configured, connected web-crawler connections with an APPROVED rule version, no hold, no open job, and a due time that has passed.
CREATE FUNCTION public.twins_web_due_sources(p_limit integer) RETURNS TABLE (instance_id uuid, owner_id uuid, due_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT s.instance_id, s.user_id, s.next_due_at FROM public.web_source_state s
	JOIN public.integration_instances i ON i.id = s.instance_id AND i.user_id = s.user_id
	WHERE i.provider_id = 'web-crawler' AND i.admin_state = 'ENABLED' AND i.config_state = 'CONFIGURED' AND i.disconnected_at IS NULL
	  AND s.hold = 'NONE' AND s.next_due_at IS NOT NULL AND s.next_due_at <= now()
	  AND EXISTS (SELECT 1 FROM public.web_source_rule_versions v WHERE v.instance_id = s.instance_id AND v.user_id = s.user_id AND v.status = 'APPROVED')
	  AND NOT EXISTS (SELECT 1 FROM public.web_crawl_jobs j WHERE j.instance_id = s.instance_id AND j.status IN ('PENDING', 'PROCESSING', 'FAILED'))
	ORDER BY s.next_due_at LIMIT GREATEST(1, LEAST(p_limit, 500));
$$;
--> statement-breakpoint
ALTER FUNCTION public.twins_web_reconcile(integer, integer) OWNER TO twins_web_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_web_due_sources(integer) OWNER TO twins_web_door;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_web_reconcile(integer, integer), public.twins_web_due_sources(integer) FROM PUBLIC;
--> statement-breakpoint
COMMENT ON TABLE public.web_source_rule_versions IS 'Web Intelligence (0079): immutable, versioned extraction rules per web source; one APPROVED version, changed only by an administrator''s decision.';
--> statement-breakpoint
COMMENT ON TABLE public.web_crawl_jobs IS 'Web Intelligence (0079): durable crawl job queue (outbox pattern of 0012): leases, backoff, DEAD_LETTER kept, replays are new rows.';
--> statement-breakpoint
COMMENT ON TABLE public.web_page_observations IS 'Web Intelligence (0079): append-only provenance of every fetch (URL, times, hashes, rule and extractor version, status, evidence row). No page content.';
--> statement-breakpoint
COMMENT ON TABLE public.web_source_state IS 'Web Intelligence (0079): per-source schedule and HOLD state (a hold stops scheduled crawls until an administrator resumes the source).';
