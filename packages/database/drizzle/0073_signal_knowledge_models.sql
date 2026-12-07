-- Owner directive "Historical Telegram signal intelligence and strategy learning" (19 November 2026). Decision D32 in docs/twins/PRODUCT_COMPLETION_LEDGER_2026-11-19.md.
--   quant_knowledge_models        one LEARNED model built from the administrator's own replayed signal histories (packages/quant/src/signalKnowledge.ts, `signal-knowledge-v1`): the chronological
--                                 train / validation / out-of-sample split, per-pattern statistics with their out-of-sample check, channel profiles, strategy fingerprints and the
--                                 channel x strategy x regime table. Immutable; the same inputs under the same algorithm are stored once.
--   quant_knowledge_publications  the administrator's decision to PUBLISH a model to the research agents (the historical-pattern and historical-outcome snapshot files) or to WITHDRAW it, with a
--                                 required reason and the SHA-256 of each file written. Append-only: the latest row decides; nothing is published by building a model.
-- OWNERSHIP AND GRANTS: exactly as 0067 (owner-only, FORCE row-level security on the transaction-bound user; the 0066 guard refuses every UPDATE and DELETE). The role scripts' generic rule gives
-- both tables SELECT, INSERT (append-only). No function, door, role or existing object changes. Two new, empty tables: only brief catalogue locks; safe to apply online.
-- Research evidence only: nothing here is read by risk, sizing, approval or execution. Rollback (forward-only chain): a later migration drops the two tables.
CREATE TABLE public.quant_knowledge_models (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	name text NOT NULL CONSTRAINT quant_knowledge_models_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
	algorithm_version text NOT NULL CONSTRAINT quant_knowledge_models_algo_check CHECK (algorithm_version ~ '^[a-z0-9-]{3,40}$'),
	dataset_sha256 text NOT NULL CONSTRAINT quant_knowledge_models_sha_check CHECK (dataset_sha256 ~ '^[0-9a-f]{64}$'),
	provenance text NOT NULL CONSTRAINT quant_knowledge_models_provenance_check CHECK (provenance IN ('REAL', 'FIXTURE', 'SIMULATED', 'MIXED')),
	sources jsonb NOT NULL CONSTRAINT quant_knowledge_models_sources_check CHECK (jsonb_typeof(sources) = 'array' AND jsonb_array_length(sources) BETWEEN 1 AND 20 AND pg_column_size(sources) <= 8192),
	summary jsonb NOT NULL CONSTRAINT quant_knowledge_models_summary_check CHECK (jsonb_typeof(summary) = 'object' AND pg_column_size(summary) <= 16384),
	model jsonb NOT NULL CONSTRAINT quant_knowledge_models_model_check CHECK (jsonb_typeof(model) = 'object' AND pg_column_size(model) <= 8388608),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_knowledge_models_unique UNIQUE (user_id, dataset_sha256, algorithm_version),
	CONSTRAINT quant_knowledge_models_id_user_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE TABLE public.quant_knowledge_publications (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL,
	model_id uuid NOT NULL,
	action text NOT NULL CONSTRAINT quant_knowledge_publications_action_check CHECK (action IN ('PUBLISHED', 'WITHDRAWN')),
	reason text NOT NULL CONSTRAINT quant_knowledge_publications_reason_check CHECK (char_length(btrim(reason)) BETWEEN 5 AND 400),
	actor text NOT NULL CONSTRAINT quant_knowledge_publications_actor_check CHECK (actor ~ '^user:[A-Za-z0-9_.-]{1,60}$'),
	files jsonb NOT NULL CONSTRAINT quant_knowledge_publications_files_check CHECK (jsonb_typeof(files) = 'object' AND pg_column_size(files) <= 2048),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT quant_knowledge_publications_model_fk FOREIGN KEY (model_id, user_id) REFERENCES public.quant_knowledge_models (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX quant_knowledge_publications_latest_idx ON public.quant_knowledge_publications (user_id, created_at DESC);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['quant_knowledge_models', 'quant_knowledge_publications'] LOOP
		EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard()', t || '_no_update_delete', t);
		EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
		EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
		EXECUTE format('CREATE POLICY %I ON public.%I USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()))', t || '_owner_only', t);
	END LOOP;
END
$$;
