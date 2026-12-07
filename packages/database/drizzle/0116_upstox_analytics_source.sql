-- 7 Dec 2026 (owner decision: "keep Kite as is, and ADD Upstox as an alternative market-data source"; the feed owner chooses which ONE feeds TWINS). The Upstox Analytics Token is a read-only
-- token the account holder generates on Upstox's Developer Apps page; Upstox documents that it is valid for ONE YEAR from generation (developer/api-documentation/analytics-token, read 7 Dec 2026).
-- Same day, second owner request ("connect ANY ONE of three: Kite, Upstox or Dhan"): DHAN is the third choice. A Dhan access token is documented as valid for 24 HOURS and an active one can be
-- renewed through Dhan's own RenewToken call (docs.dhanhq.co/api/v2/authentication, read 7 Dec 2026); TWINS renews it on its schedule. This file was extended IN PLACE before its first deployment.
--
--   1. integration_instances.credential_expiry_basis gains 'DOCUMENTED_VALIDITY': the expiry is the documented validity period counted from the day the person says the token was generated
--      (apps/api/src/integrations/credentialMeta.ts validityEnd), or, for a Dhan token, from the moment it was stored or renewed. The pairing rule (an expiry time exists exactly when its basis
--      does) is unchanged.
--   2. market_data_source_choices: the feed owner's choice of market-data source, KITE (the default: no row = KITE, today's behaviour), UPSTOX or DHAN. APPEND-ONLY (the newest row is the choice;
--      a change is a new row, so the history of who chose what and when is kept). Owner-only under row-level security, like the person's own hub connections; the API writes the audit row
--      (MARKET_DATA_SOURCE_CHOSEN) BEFORE the row. The market-feed schedule reads it as the feed owner (the same binding it already uses for the owner's connections).
-- Financial risk policy impact: NO CHANGE (no risk, sizing, release, execution, approval or exit rule is touched; this only chooses where the read-only market data comes from).
-- PRECONDITIONS. 0115 applied. LOCKING. ACCESS EXCLUSIVE on integration_instances for the constraint swap (a small table; the new CHECK is validated against the existing rows); one new table.
-- ROLLBACK (forward-only chain): a later migration may drop market_data_source_choices (the code then reads KITE) and restore the two-value CHECK once no row carries DOCUMENTED_VALIDITY.
--> statement-breakpoint
ALTER TABLE public.integration_instances DROP CONSTRAINT integration_instances_expiry_basis_check;
--> statement-breakpoint
ALTER TABLE public.integration_instances ADD CONSTRAINT integration_instances_expiry_basis_check CHECK (credential_expiry_basis IS NULL OR credential_expiry_basis IN ('PROVIDER_REPORTED', 'DOCUMENTED_DAILY_CUTOFF', 'DOCUMENTED_VALIDITY'));
--> statement-breakpoint
CREATE TABLE public.market_data_source_choices (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	source text NOT NULL CONSTRAINT market_data_source_choices_source_check CHECK (source IN ('KITE', 'UPSTOX', 'DHAN')),
	actor text NOT NULL CONSTRAINT market_data_source_choices_actor_check CHECK (char_length(actor) BETWEEN 3 AND 80),
	created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX market_data_source_choices_latest ON public.market_data_source_choices (user_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE TRIGGER market_data_source_choices_no_update_delete BEFORE UPDATE OR DELETE ON public.market_data_source_choices FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER market_data_source_choices_no_truncate BEFORE TRUNCATE ON public.market_data_source_choices FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.market_data_source_choices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.market_data_source_choices FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY market_data_source_choices_owner_only ON public.market_data_source_choices USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
COMMENT ON TABLE public.market_data_source_choices IS '0116: the market feed owner''s choice of read-only market-data source (KITE default, UPSTOX via the Analytics Token, or DHAN via the Data API). Append-only; the newest row is the choice.';
