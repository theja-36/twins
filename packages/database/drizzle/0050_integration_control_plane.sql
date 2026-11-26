-- HAND-WRITTEN (Stage 10.1: Integration Control Plane). Additive: four new tables and their guards; no existing table, policy or function is changed.
--
-- integration_instances      one row per user-owned provider connection: NON-SECRET configuration plus six INDEPENDENT state dimensions (configuration, authentication, connectivity, ingestion, data quality, administrative). The summary a person sees is derived in code.
-- integration_credentials    append-only credential VERSIONS. Only an ENVELOPE-ENCRYPTED blob is stored (the key-encryption key lives outside PostgreSQL); a row's status may move ACTIVE -> ROTATED/REVOKED and ROTATED -> REVOKED, nothing else changes, and rows are never deleted.
-- integration_events         append-only, owner-visible history of lifecycle and credential events (codes and states only; never a secret).
-- integration_test_runs      append-only connection-test results (fixed error codes, latency).
-- Every table is owner-scoped by the TRANSACTION-BOUND identity (twins_bound_user_id(), migration 0049), never by the settable twins.user_id setting.
--> statement-breakpoint
CREATE TABLE public.integration_instances (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	provider_id text NOT NULL CONSTRAINT integration_instances_provider_check CHECK (provider_id ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
	name text NOT NULL CONSTRAINT integration_instances_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
	scope text NOT NULL DEFAULT 'USER' CONSTRAINT integration_instances_scope_check CHECK (scope = 'USER'),
	config jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT integration_instances_config_check CHECK (jsonb_typeof(config) = 'object' AND pg_column_size(config) <= 8192),
	config_state text NOT NULL DEFAULT 'NOT_CONFIGURED' CONSTRAINT integration_instances_config_state_check CHECK (config_state IN ('NOT_CONFIGURED', 'CONFIGURED')),
	auth_state text NOT NULL DEFAULT 'NONE' CONSTRAINT integration_instances_auth_state_check CHECK (auth_state IN ('NONE', 'PENDING', 'AUTHENTICATED', 'EXPIRED', 'REVOKED')),
	connectivity_state text NOT NULL DEFAULT 'UNKNOWN' CONSTRAINT integration_instances_connectivity_state_check CHECK (connectivity_state IN ('UNKNOWN', 'CONNECTED', 'FAILED')),
	ingestion_state text NOT NULL DEFAULT 'NONE' CONSTRAINT integration_instances_ingestion_state_check CHECK (ingestion_state IN ('NONE', 'RECEIVING', 'DELAYED', 'STALE')),
	quality_state text NOT NULL DEFAULT 'UNKNOWN' CONSTRAINT integration_instances_quality_state_check CHECK (quality_state IN ('UNKNOWN', 'OK', 'DEGRADED', 'INVALID')),
	admin_state text NOT NULL DEFAULT 'DISABLED' CONSTRAINT integration_instances_admin_state_check CHECK (admin_state IN ('ENABLED', 'DISABLED')),
	disconnected_at timestamptz,
	last_test_at timestamptz,
	last_test_ok boolean,
	last_error_code text CONSTRAINT integration_instances_error_code_check CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{2,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT integration_instances_user_provider_name_unique UNIQUE (user_id, provider_id, name),
	CONSTRAINT integration_instances_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.integration_credentials (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	version integer NOT NULL CONSTRAINT integration_credentials_version_check CHECK (version >= 1),
	envelope text NOT NULL CONSTRAINT integration_credentials_envelope_check CHECK (char_length(envelope) BETWEEN 40 AND 16384),
	key_id text NOT NULL CONSTRAINT integration_credentials_key_id_check CHECK (key_id ~ '^[A-Za-z0-9_.-]{1,40}$'),
	secret_ref text NOT NULL CONSTRAINT integration_credentials_ref_check CHECK (secret_ref ~ '^secretref:integration/[0-9a-f-]{36}/v[0-9]{1,6}$'),
	idempotency_key text NOT NULL CONSTRAINT integration_credentials_idem_check CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	status text NOT NULL DEFAULT 'ACTIVE' CONSTRAINT integration_credentials_status_check CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED')),
	created_at timestamptz NOT NULL DEFAULT now(),
	status_changed_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT integration_credentials_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT integration_credentials_version_unique UNIQUE (instance_id, version),
	CONSTRAINT integration_credentials_idem_unique UNIQUE (instance_id, idempotency_key)
);
--> statement-breakpoint
CREATE UNIQUE INDEX integration_credentials_one_active ON public.integration_credentials (instance_id) WHERE status = 'ACTIVE';
--> statement-breakpoint
CREATE TABLE public.integration_events (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	kind text NOT NULL CONSTRAINT integration_events_kind_check CHECK (kind ~ '^[A-Z][A-Z0-9_]{2,40}$'),
	dimension text CONSTRAINT integration_events_dimension_check CHECK (dimension IS NULL OR dimension IN ('CONFIG', 'AUTH', 'CONNECTIVITY', 'INGESTION', 'QUALITY', 'ADMIN')),
	from_state text,
	to_state text,
	detail jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT integration_events_detail_check CHECK (jsonb_typeof(detail) = 'object' AND pg_column_size(detail) <= 2048),
	actor text NOT NULL CONSTRAINT integration_events_actor_check CHECK (actor ~ '^(user|system):[A-Za-z0-9_.-]{1,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT integration_events_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX integration_events_instance_idx ON public.integration_events (instance_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE public.integration_test_runs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	ok boolean NOT NULL,
	error_code text CONSTRAINT integration_test_runs_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{2,60}$'),
	latency_ms integer CONSTRAINT integration_test_runs_latency_check CHECK (latency_ms IS NULL OR latency_ms >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT integration_test_runs_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
-- GUARDS. An instance keeps its owner, provider and scope for life and is never deleted (a connection is DISCONNECTED, its history stays); a credential row changes ONLY its status along the allowed edges and is never deleted;
-- events and test runs are append-only. These hold for every role, including the owner path.
CREATE FUNCTION public.twins_integration_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_TABLE_NAME = 'integration_instances' THEN
		IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'integration instances are never deleted: disconnect them' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.user_id <> OLD.user_id OR NEW.provider_id <> OLD.provider_id OR NEW.scope <> OLD.scope OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'an integration instance keeps its owner, provider and scope' USING ERRCODE = 'check_violation'; END IF;
		NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF TG_TABLE_NAME = 'integration_credentials' THEN
		IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'credential versions are never deleted: revoke them' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.version <> OLD.version OR NEW.envelope <> OLD.envelope OR NEW.key_id <> OLD.key_id OR NEW.secret_ref <> OLD.secret_ref OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.created_at <> OLD.created_at THEN
			RAISE EXCEPTION 'a credential version is immutable except for its status' USING ERRCODE = 'check_violation'; END IF;
		IF NOT ((OLD.status = 'ACTIVE' AND NEW.status IN ('ROTATED', 'REVOKED')) OR (OLD.status = 'ROTATED' AND NEW.status = 'REVOKED') OR OLD.status = NEW.status) THEN RAISE EXCEPTION 'illegal credential status change' USING ERRCODE = 'check_violation'; END IF;
		IF OLD.status = 'REVOKED' AND NEW.status <> 'REVOKED' THEN RAISE EXCEPTION 'a revoked credential stays revoked' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.status <> OLD.status THEN NEW.status_changed_at := now(); END IF;
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'append-only table: rows are never changed or deleted' USING ERRCODE = 'check_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER integration_instances_guard BEFORE UPDATE OR DELETE ON public.integration_instances FOR EACH ROW EXECUTE FUNCTION public.twins_integration_guard();
--> statement-breakpoint
CREATE TRIGGER integration_credentials_guard BEFORE UPDATE OR DELETE ON public.integration_credentials FOR EACH ROW EXECUTE FUNCTION public.twins_integration_guard();
--> statement-breakpoint
CREATE TRIGGER integration_events_no_update_delete BEFORE UPDATE OR DELETE ON public.integration_events FOR EACH ROW EXECUTE FUNCTION public.twins_integration_guard();
--> statement-breakpoint
CREATE TRIGGER integration_test_runs_no_update_delete BEFORE UPDATE OR DELETE ON public.integration_test_runs FOR EACH ROW EXECUTE FUNCTION public.twins_integration_guard();
--> statement-breakpoint
ALTER TABLE public.integration_instances ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_credentials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_test_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_instances FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_credentials FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_test_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY integration_instances_owner_only ON public.integration_instances USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY integration_credentials_owner_only ON public.integration_credentials USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY integration_events_owner_only ON public.integration_events USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY integration_test_runs_owner_only ON public.integration_test_runs USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
COMMENT ON TABLE public.integration_credentials IS 'Stage 10.1: envelope-encrypted credential versions. The key-encryption key is held outside PostgreSQL; a ciphertext here is useless without it and is never returned by any API.';
