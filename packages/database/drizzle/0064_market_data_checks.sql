-- R4-E (market-data quality): one record per market-data VERIFICATION a user runs from the Integration Hub: the canonical observation(s) fetched read-only from the user's OWN market-data connections,
-- the validation issues, and, when two providers were compared, the reconciliation verdict. A disagreement beyond tolerance is recorded as verdict CONFLICT with BOTH observations: TWINS never picks a winner.
--
-- Forward-only. Creates one NEW, EMPTY table: no existing table is rewritten or locked beyond the brief catalogue lock of CREATE TABLE, so it is safe to apply online.
-- Ownership: owner-only row-level security (FORCE), exactly like the integration tables of migration 0050; append-only (the existing integration guard refuses UPDATE and DELETE for every role).
-- Runtime grants need no role-script change: app-role.sql grants SELECT, INSERT to append-only tables (trigger named *_no_update_delete), and RLS limits every row to its owner.
-- What is stored: public market values (decimal strings), timestamps, provenance, quality codes and provider ids. Never a credential, a provider response body, an account id, an e-mail or a name.
CREATE TABLE public.market_data_checks (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	instrument text NOT NULL CONSTRAINT market_data_checks_instrument_check CHECK (instrument ~ '^[A-Z]{2,10}:[A-Z0-9 &_-]{1,40}$'),
	observation_type text NOT NULL CONSTRAINT market_data_checks_type_check CHECK (observation_type IN ('QUOTE', 'CANDLE', 'OPTION_SNAPSHOT')),
	providers text[] NOT NULL CONSTRAINT market_data_checks_providers_check CHECK (cardinality(providers) BETWEEN 1 AND 4 AND array_position(providers, NULL) IS NULL),
	verdict text NOT NULL CONSTRAINT market_data_checks_verdict_check CHECK (verdict IN ('VALID', 'STALE', 'UNVERIFIED', 'INVALID', 'UNAVAILABLE', 'AGREE', 'CONFLICT', 'NOT_COMPARABLE')),
	observations jsonb NOT NULL CONSTRAINT market_data_checks_observations_check CHECK (jsonb_typeof(observations) = 'array' AND jsonb_array_length(observations) <= 4 AND pg_column_size(observations) <= 16384),
	issues jsonb NOT NULL DEFAULT '[]'::jsonb CONSTRAINT market_data_checks_issues_check CHECK (jsonb_typeof(issues) = 'array' AND pg_column_size(issues) <= 4096),
	tolerance_bps integer CONSTRAINT market_data_checks_tolerance_check CHECK (tolerance_bps IS NULL OR tolerance_bps BETWEEN 0 AND 10000),
	difference_bps numeric CONSTRAINT market_data_checks_difference_check CHECK (difference_bps IS NULL OR difference_bps >= 0),
	created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX market_data_checks_user_idx ON public.market_data_checks (user_id, created_at DESC);
--> statement-breakpoint
CREATE TRIGGER market_data_checks_no_update_delete BEFORE UPDATE OR DELETE ON public.market_data_checks FOR EACH ROW EXECUTE FUNCTION public.twins_integration_guard();
--> statement-breakpoint
ALTER TABLE public.market_data_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.market_data_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY market_data_checks_owner_only ON public.market_data_checks USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
