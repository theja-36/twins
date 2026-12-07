-- HAND-WRITTEN (Stage 10.4: News & Research Source Management). Additive: four new tables. No existing table, policy or function is changed.
--
-- news_collection_runs     one row per collection attempt of an integration instance (RSS/Atom or an approved Apify actor): counts, honest status, provider-reported vs estimated cost, idempotency key (a retry can never start a second paid run).
-- news_collection_items    which news_evidence rows a run produced or matched (news_evidence itself is the existing global evidence ledger; this link is the per-user, per-run provenance).
-- news_ingest_errors       every item or run-level problem with a FIXED reason code (never raw provider text, never a secret).
-- news_source_approvals    an administrator's decision on a LICENCE (a source whose terms are uncertain) or an ACTOR (an Apify actor + its frozen permitted input and cost cap). Owners request; only an active ADMIN decides.
-- Owner-scoped by the TRANSACTION-BOUND identity (twins_bound_user_id(), migration 0049), never by a settable setting.
--> statement-breakpoint
CREATE TABLE public.news_collection_runs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	source_id text NOT NULL CONSTRAINT news_runs_source_check CHECK (source_id ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
	trigger text NOT NULL DEFAULT 'MANUAL' CONSTRAINT news_runs_trigger_check CHECK (trigger IN ('MANUAL', 'SCHEDULE')),
	idempotency_key text NOT NULL CONSTRAINT news_runs_idem_check CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	status text NOT NULL DEFAULT 'RUNNING' CONSTRAINT news_runs_status_check CHECK (status IN ('RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'BLOCKED')),
	started_at timestamptz NOT NULL DEFAULT now(),
	finished_at timestamptz,
	fetched integer NOT NULL DEFAULT 0 CONSTRAINT news_runs_fetched_check CHECK (fetched >= 0),
	inserted integer NOT NULL DEFAULT 0 CONSTRAINT news_runs_inserted_check CHECK (inserted >= 0),
	duplicates integer NOT NULL DEFAULT 0 CONSTRAINT news_runs_dup_check CHECK (duplicates >= 0),
	rejected integer NOT NULL DEFAULT 0 CONSTRAINT news_runs_rejected_check CHECK (rejected >= 0),
	error_code text CONSTRAINT news_runs_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{2,60}$'),
	provenance text NOT NULL DEFAULT 'UNAVAILABLE' CONSTRAINT news_runs_prov_check CHECK (provenance IN ('LIVE', 'DELAYED', 'FIXTURE', 'SIMULATED', 'UNAVAILABLE')),
	external_run_id text CONSTRAINT news_runs_ext_check CHECK (external_run_id IS NULL OR external_run_id ~ '^[A-Za-z0-9_-]{4,64}$'),
	actor_id text CONSTRAINT news_runs_actor_check CHECK (actor_id IS NULL OR actor_id ~ '^[A-Za-z0-9_.~-]{3,120}$'),
	cost_cap_usd numeric(12, 4) CONSTRAINT news_runs_cap_check CHECK (cost_cap_usd IS NULL OR cost_cap_usd >= 0),
	estimated_cost_usd numeric(12, 4) CONSTRAINT news_runs_est_check CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
	actual_cost_usd numeric(12, 4) CONSTRAINT news_runs_actual_check CHECK (actual_cost_usd IS NULL OR actual_cost_usd >= 0),
	CONSTRAINT news_runs_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT news_runs_idem_unique UNIQUE (instance_id, idempotency_key),
	CONSTRAINT news_runs_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE INDEX news_runs_instance_idx ON public.news_collection_runs (instance_id, started_at DESC);
--> statement-breakpoint
CREATE TABLE public.news_collection_items (
	run_id uuid NOT NULL,
	user_id uuid NOT NULL,
	news_evidence_id uuid NOT NULL REFERENCES public.news_evidence(id) ON DELETE RESTRICT,
	outcome text NOT NULL CONSTRAINT news_items_outcome_check CHECK (outcome IN ('INSERTED', 'DUPLICATE')),
	created_at timestamptz NOT NULL DEFAULT now(),
	PRIMARY KEY (run_id, news_evidence_id),
	CONSTRAINT news_items_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.news_collection_runs (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE public.news_ingest_errors (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	run_id uuid NOT NULL,
	item_ref text CONSTRAINT news_errors_ref_check CHECK (item_ref IS NULL OR char_length(item_ref) <= 120),
	reason text NOT NULL CONSTRAINT news_errors_reason_check CHECK (reason ~ '^[A-Z0-9_]{2,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT news_errors_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.news_collection_runs (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX news_errors_run_idx ON public.news_ingest_errors (run_id, created_at);
--> statement-breakpoint
CREATE TABLE public.news_source_approvals (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	kind text NOT NULL CONSTRAINT news_appr_kind_check CHECK (kind IN ('LICENCE', 'ACTOR')),
	subject text NOT NULL CONSTRAINT news_appr_subject_check CHECK (char_length(subject) BETWEEN 1 AND 160),
	-- ACTOR only: the FROZEN input sent on every run, the output field mapping, and the hard caps. The owner can never change them after approval.
	permitted_input jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT news_appr_input_check CHECK (jsonb_typeof(permitted_input) = 'object' AND pg_column_size(permitted_input) <= 4096),
	output_map jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT news_appr_map_check CHECK (jsonb_typeof(output_map) = 'object' AND pg_column_size(output_map) <= 1024),
	max_items integer CONSTRAINT news_appr_items_check CHECK (max_items IS NULL OR max_items BETWEEN 1 AND 1000),
	max_cost_usd numeric(12, 4) CONSTRAINT news_appr_cost_check CHECK (max_cost_usd IS NULL OR max_cost_usd >= 0),
	timeout_secs integer CONSTRAINT news_appr_timeout_check CHECK (timeout_secs IS NULL OR timeout_secs BETWEEN 10 AND 900),
	status text NOT NULL DEFAULT 'PENDING' CONSTRAINT news_appr_status_check CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED')),
	requested_at timestamptz NOT NULL DEFAULT now(),
	decided_at timestamptz,
	decided_by uuid,
	note text CONSTRAINT news_appr_note_check CHECK (note IS NULL OR char_length(note) <= 500),
	CONSTRAINT news_appr_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT news_appr_actor_caps CHECK (kind <> 'ACTOR' OR (max_items IS NOT NULL AND max_cost_usd IS NOT NULL AND timeout_secs IS NOT NULL)),
	CONSTRAINT news_appr_decided CHECK ((status IN ('PENDING')) = (decided_at IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX news_appr_one_open ON public.news_source_approvals (instance_id, kind, subject) WHERE status IN ('PENDING', 'APPROVED');
--> statement-breakpoint
-- GUARDS. Runs may only move RUNNING -> a final status (counts and cost may be filled in); items and errors are append-only; an approval's request fields never change, and only an active ADMIN (never the owner) may decide it.
CREATE FUNCTION public.twins_news_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE adm boolean;
BEGIN
	IF TG_TABLE_NAME = 'news_collection_runs' THEN
		IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'collection runs are never deleted' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.source_id <> OLD.source_id OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.started_at <> OLD.started_at OR NEW.trigger <> OLD.trigger OR NEW.cost_cap_usd IS DISTINCT FROM OLD.cost_cap_usd OR NEW.actor_id IS DISTINCT FROM OLD.actor_id THEN
			RAISE EXCEPTION 'a collection run keeps its identity, cap and key' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.status <> 'RUNNING' THEN RAISE EXCEPTION 'a finished run is immutable' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'news_source_approvals' THEN
		IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'approvals are never deleted' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.kind <> OLD.kind OR NEW.subject <> OLD.subject OR NEW.permitted_input <> OLD.permitted_input OR NEW.output_map <> OLD.output_map OR NEW.max_items IS DISTINCT FROM OLD.max_items OR NEW.max_cost_usd IS DISTINCT FROM OLD.max_cost_usd OR NEW.timeout_secs IS DISTINCT FROM OLD.timeout_secs OR NEW.requested_at <> OLD.requested_at THEN
			RAISE EXCEPTION 'an approval request never changes after it is made' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.status = OLD.status THEN RETURN NEW; END IF;
		IF NOT ((OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED')) OR (OLD.status = 'APPROVED' AND NEW.status = 'REVOKED')) THEN RAISE EXCEPTION 'illegal approval status change' USING ERRCODE = 'check_violation'; END IF;
		-- the owner may withdraw (revoke) their own approval; every approve/reject must come from an active ADMIN bound to this transaction
		SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) INTO adm;
		IF NEW.status IN ('APPROVED', 'REJECTED') AND NOT adm THEN RAISE EXCEPTION 'only an administrator decides an approval' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.status = 'REVOKED' AND NOT adm AND OLD.user_id <> public.twins_bound_user_id() THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
		NEW.decided_at := now(); NEW.decided_by := public.twins_bound_user_id();
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'append-only table: rows are never changed or deleted' USING ERRCODE = 'check_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER news_runs_guard BEFORE UPDATE OR DELETE ON public.news_collection_runs FOR EACH ROW EXECUTE FUNCTION public.twins_news_guard();
--> statement-breakpoint
CREATE TRIGGER news_approvals_guard BEFORE UPDATE OR DELETE ON public.news_source_approvals FOR EACH ROW EXECUTE FUNCTION public.twins_news_guard();
--> statement-breakpoint
CREATE TRIGGER news_items_no_update_delete BEFORE UPDATE OR DELETE ON public.news_collection_items FOR EACH ROW EXECUTE FUNCTION public.twins_news_guard();
--> statement-breakpoint
CREATE TRIGGER news_errors_no_update_delete BEFORE UPDATE OR DELETE ON public.news_ingest_errors FOR EACH ROW EXECUTE FUNCTION public.twins_news_guard();
--> statement-breakpoint
ALTER TABLE public.news_collection_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_collection_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_ingest_errors ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_source_approvals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_collection_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_collection_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_ingest_errors FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.news_source_approvals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY news_runs_owner_only ON public.news_collection_runs USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY news_items_owner_only ON public.news_collection_items USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY news_errors_owner_only ON public.news_ingest_errors USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- approvals: the owner reads and requests (always PENDING); an active ADMIN may read and decide any request (the guard trigger limits what a decision can change). A TRADER can never read another user's row.
CREATE POLICY news_appr_owner ON public.news_source_approvals USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY news_appr_admin ON public.news_source_approvals USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active)) WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
COMMENT ON TABLE public.news_source_approvals IS 'Stage 10.4: administrator decisions on uncertain-licence sources and paid Apify actors. Frozen input and caps; the owner cannot change them after approval.';
