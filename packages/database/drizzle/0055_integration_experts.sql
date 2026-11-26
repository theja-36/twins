-- HAND-WRITTEN (Stage 10.7: Integration Expert agents). Additive. The diagnosis task category is added to the existing AI routing (0054); experts are advisory only.
--
-- ai_task_routes / ai_task_runs  accept the new task category INTEGRATION_DIAGNOSIS (a disabled route row is added; an administrator routes it like any task).
-- expert_agent_settings          administrator on/off switch per specialist (default: enabled). Only an active ADMIN bound to the transaction changes it.
-- expert_diagnoses               one immutable record per diagnostic request: the specialist, the question, every tool call (name, arguments, outcome, count), the bounded and REDACTED evidence actually sent,
--                                the AI run that produced the answer (provenance lives there), the validated diagnosis, and the status. Owner-only (FORCE RLS).
--> statement-breakpoint
ALTER TABLE public.ai_task_routes DROP CONSTRAINT ai_task_routes_task_check;
--> statement-breakpoint
ALTER TABLE public.ai_task_routes ADD CONSTRAINT ai_task_routes_task_check CHECK (task IN ('RESEARCH_SUMMARY', 'NEWS_CLASSIFICATION', 'SENTIMENT', 'EVENT_EXTRACTION', 'MARKET_COMMENTARY', 'STRATEGY_EXPLANATION', 'DECISION_EXPLANATION', 'GENERAL_ASSISTANT', 'INTEGRATION_DIAGNOSIS'));
--> statement-breakpoint
ALTER TABLE public.ai_task_routes DISABLE TRIGGER ai_task_routes_guard;
--> statement-breakpoint
INSERT INTO public.ai_task_routes (task) VALUES ('INTEGRATION_DIAGNOSIS');
--> statement-breakpoint
ALTER TABLE public.ai_task_routes ENABLE TRIGGER ai_task_routes_guard;
--> statement-breakpoint
CREATE TABLE public.expert_agent_settings (
	agent_id text PRIMARY KEY CONSTRAINT expert_settings_id_check CHECK (agent_id ~ '^[a-z][a-z0-9-]{1,40}$'),
	enabled boolean NOT NULL DEFAULT true,
	note text CONSTRAINT expert_settings_note_check CHECK (note IS NULL OR char_length(note) <= 500),
	updated_by uuid,
	updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE public.expert_diagnoses (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	agent_id text NOT NULL CONSTRAINT expert_diag_agent_check CHECK (agent_id ~ '^[a-z][a-z0-9-]{1,40}$'),
	agent_version text NOT NULL CONSTRAINT expert_diag_version_check CHECK (agent_version ~ '^\d+\.\d+\.\d+$'),
	idempotency_key text NOT NULL CONSTRAINT expert_diag_idem_check CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	connection_id uuid,
	question text NOT NULL CONSTRAINT expert_diag_question_check CHECK (char_length(question) BETWEEN 3 AND 500),
	status text NOT NULL DEFAULT 'RUNNING' CONSTRAINT expert_diag_status_check CHECK (status IN ('RUNNING', 'COMPLETED', 'BLOCKED', 'FAILED', 'OUTPUT_REJECTED')),
	tool_calls jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT expert_diag_tools_check CHECK (jsonb_typeof(tool_calls) = 'array' AND pg_column_size(tool_calls) <= 8192),
	evidence jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT expert_diag_evidence_check CHECK (jsonb_typeof(evidence) = 'array' AND pg_column_size(evidence) <= 65536),
	ai_run_id uuid,
	diagnosis jsonb CONSTRAINT expert_diag_output_check CHECK (diagnosis IS NULL OR (jsonb_typeof(diagnosis) = 'object' AND pg_column_size(diagnosis) <= 32768)),
	label text NOT NULL DEFAULT 'AI_DERIVED' CONSTRAINT expert_diag_label_check CHECK (label = 'AI_DERIVED'),
	error_code text CONSTRAINT expert_diag_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{2,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	completed_at timestamptz,
	CONSTRAINT expert_diag_idem_unique UNIQUE (user_id, idempotency_key),
	CONSTRAINT expert_diag_run_fk FOREIGN KEY (ai_run_id, user_id) REFERENCES public.ai_task_runs (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX expert_diag_user_idx ON public.expert_diagnoses (user_id, created_at DESC);
--> statement-breakpoint
CREATE FUNCTION public.twins_expert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'expert records are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF TG_TABLE_NAME = 'expert_agent_settings' THEN
		IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active) THEN RAISE EXCEPTION 'only an administrator changes expert agent settings' USING ERRCODE = 'insufficient_privilege'; END IF;
		NEW.updated_by := public.twins_bound_user_id(); NEW.updated_at := now();
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.agent_id <> OLD.agent_id OR NEW.agent_version <> OLD.agent_version OR NEW.idempotency_key <> OLD.idempotency_key OR NEW.question <> OLD.question OR NEW.connection_id IS DISTINCT FROM OLD.connection_id OR NEW.created_at <> OLD.created_at THEN
		RAISE EXCEPTION 'a diagnosis keeps its identity and question' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.status <> 'RUNNING' THEN RAISE EXCEPTION 'a finished diagnosis is immutable' USING ERRCODE = 'check_violation'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER expert_agent_settings_guard BEFORE INSERT OR UPDATE OR DELETE ON public.expert_agent_settings FOR EACH ROW EXECUTE FUNCTION public.twins_expert_guard();
--> statement-breakpoint
CREATE TRIGGER expert_diagnoses_guard BEFORE UPDATE OR DELETE ON public.expert_diagnoses FOR EACH ROW EXECUTE FUNCTION public.twins_expert_guard();
--> statement-breakpoint
ALTER TABLE public.expert_diagnoses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.expert_diagnoses FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY expert_diagnoses_owner_only ON public.expert_diagnoses USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- Aggregate usage for administrators: counts per specialist and status this month; no user, question, evidence or diagnosis is revealed.
CREATE FUNCTION public.twins_expert_usage() RETURNS TABLE (agent_id text, status text, diagnoses bigint, tool_calls bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT d.agent_id, d.status, count(*), COALESCE(SUM(jsonb_array_length(d.tool_calls)), 0)
	FROM public.expert_diagnoses d WHERE d.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND public.twins_bound_user_id() IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_expert_usage() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN GRANT EXECUTE ON FUNCTION public.twins_expert_usage() TO twins_app; END IF; END $$;
