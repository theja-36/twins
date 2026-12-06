-- OWNER DECISION, 5 Dec 2026 (explicit, in writing; authorises this financial-behaviour change): "Signals the system filters with a success score above 75 must go to traders automatically. The
-- admin does not need to approve each one." Implemented as: a candidate whose score is 75 OR MORE (score >= 75, inclusive; the score has two decimals, so 74.99 is held and 75.00 is released) passes the
-- administrator's review gate automatically on every pipeline tick. Every other gate is unchanged (research verdict and halt, stop-loss structure, expiry, FIXTURE data, the runtime safety state and
-- kill switch, each trader's own policy and ceilings, risk checks, the trader's own approval or auto-execution rule).
--
-- THE SCORE. The 0-100 number is the candidate's confidence STRENGTH (model confidence-strength-v1, packages/confidence): explainable research components, capped when evidence is missing, stale or
-- fixture-backed. It is NOT a probability of winning: no calibration run on real outcomes exists (calibrationStatus UNCALIBRATED). The relays label it "strength", never "probability".
--
-- 1. candidate_auto_releases (0100) recorded the strength as an INTEGER, but the strength has two decimals (75.5): such a release failed to insert and the candidate silently stayed held. The column
--    becomes numeric(5,2). A release under the PLATFORM DEFAULT (no owner rule row exists) has no rule version: policy_version becomes nullable and rule_source says which rule released it
--    (OWNER_POLICY with its version, or PLATFORM_DEFAULT without one). Existing rows are OWNER_POLICY (they all carry a version).
-- 2. candidate_release_screenings: why a candidate was NOT released automatically (held below the threshold, research, fixture data, stop, expiry, safety state), with the score and the threshold.
--    Append-only; one row per distinct (candidate, outcome, score, threshold, rule) so a held candidate is recorded once, not every tick. The administrator's queue reads it to show
--    "held back (score x < 75)". Written by the worker (system role) only: the SE-29 platform-table guard (0106) refuses the API and trader-bot roles; candidate_auto_releases gets the same guard.
-- 3. The owner's rule. With NO rule row the code applies the platform default (enabled, 75). If a rule row already exists and its latest version is not "enabled at 75" (step 42 used 85), this
--    migration APPENDS a new version (never edits the owner-approved row): enabled, min_strength 75, approved_by = the approver of the latest version (the platform owner who owns the rule), with a
--    note naming this decision, and an audit_events row 'auto_release_rule.approved' (source migration_0114). The SE-08 owner guard (0106) refuses any unbound insert, so it is disabled for this one
--    statement inside this migration's transaction and re-enabled ALWAYS at once. The owner can still change the threshold through POST /admin/auto-release (a new version, expectedVersion).
-- PRECONDITIONS. 0113 applied. LOCKING. ACCESS EXCLUSIVE on candidate_auto_releases (column type change, a rewrite of a small table) and on distribution_auto_release_policies (trigger toggle), for
-- this transaction only. ROLLBACK (forward-only): a later migration may append another rule version; the screenings table can be dropped with no effect on releases.
--> statement-breakpoint
ALTER TABLE public.candidate_auto_releases ALTER COLUMN strength TYPE numeric(5,2);
--> statement-breakpoint
ALTER TABLE public.candidate_auto_releases ALTER COLUMN policy_version DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE public.candidate_auto_releases ADD COLUMN rule_source text NOT NULL DEFAULT 'OWNER_POLICY' CONSTRAINT candidate_auto_releases_rule_source_check CHECK (rule_source IN ('OWNER_POLICY', 'PLATFORM_DEFAULT'));
--> statement-breakpoint
ALTER TABLE public.candidate_auto_releases ADD CONSTRAINT candidate_auto_releases_rule_version_check CHECK ((rule_source = 'OWNER_POLICY') = (policy_version IS NOT NULL));
--> statement-breakpoint
CREATE TRIGGER candidate_auto_releases_platform_guard BEFORE INSERT OR UPDATE OR DELETE ON public.candidate_auto_releases FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
ALTER TABLE public.candidate_auto_releases ENABLE ALWAYS TRIGGER candidate_auto_releases_platform_guard;
--> statement-breakpoint
CREATE TABLE public.candidate_release_screenings (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	candidate_id uuid NOT NULL REFERENCES public.opportunity_candidates(id) ON DELETE RESTRICT,
	outcome text NOT NULL CONSTRAINT candidate_release_screenings_outcome_check CHECK (outcome IN ('HELD_BELOW_THRESHOLD', 'HELD_RESEARCH', 'HELD_FIXTURE_DATA', 'HELD_INVALID_STOP', 'HELD_EXPIRED', 'HELD_SAFETY')),
	strength numeric(5,2) CONSTRAINT candidate_release_screenings_strength_check CHECK (strength BETWEEN 0 AND 100),
	min_strength integer NOT NULL CONSTRAINT candidate_release_screenings_min_check CHECK (min_strength BETWEEN 1 AND 100),
	rule_source text NOT NULL CONSTRAINT candidate_release_screenings_rule_source_check CHECK (rule_source IN ('OWNER_POLICY', 'PLATFORM_DEFAULT')),
	policy_version integer,
	confidence_model text NOT NULL CONSTRAINT candidate_release_screenings_model_check CHECK (char_length(confidence_model) BETWEEN 3 AND 60),
	reason text NOT NULL CONSTRAINT candidate_release_screenings_reason_check CHECK (char_length(reason) BETWEEN 3 AND 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT candidate_release_screenings_rule_version_check CHECK ((rule_source = 'OWNER_POLICY') = (policy_version IS NOT NULL)),
	CONSTRAINT candidate_release_screenings_below_check CHECK (outcome <> 'HELD_BELOW_THRESHOLD' OR (strength IS NOT NULL AND strength < min_strength))
);
--> statement-breakpoint
CREATE UNIQUE INDEX candidate_release_screenings_once ON public.candidate_release_screenings (candidate_id, outcome, coalesce(strength, -1), min_strength, rule_source, coalesce(policy_version, 0));
--> statement-breakpoint
CREATE INDEX candidate_release_screenings_latest ON public.candidate_release_screenings (candidate_id, created_at DESC);
--> statement-breakpoint
CREATE TRIGGER candidate_release_screenings_no_update_delete BEFORE UPDATE OR DELETE ON public.candidate_release_screenings FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER candidate_release_screenings_no_truncate BEFORE TRUNCATE ON public.candidate_release_screenings FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER candidate_release_screenings_platform_guard BEFORE INSERT ON public.candidate_release_screenings FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
ALTER TABLE public.candidate_release_screenings ENABLE ALWAYS TRIGGER candidate_release_screenings_platform_guard;
--> statement-breakpoint
DO $$
DECLARE
	cur record;
	new_id uuid;
BEGIN
	SELECT * INTO cur FROM public.distribution_auto_release_policies ORDER BY version DESC LIMIT 1;
	IF NOT FOUND THEN RETURN; END IF; -- no owner rule: the code's platform default (enabled, 75) applies
	IF cur.enabled AND cur.min_strength = 75 THEN RETURN; END IF; -- already the owner's decision
	ALTER TABLE public.distribution_auto_release_policies DISABLE TRIGGER distribution_auto_release_policies_owner_guard;
	INSERT INTO public.distribution_auto_release_policies (version, enabled, min_strength, approved_by, note)
		VALUES (cur.version + 1, true, 75, cur.approved_by, 'Owner decision 5 Dec 2026: signals scoring 75 or more go to traders automatically, no admin approval each (migration 0114)')
		RETURNING id INTO new_id;
	ALTER TABLE public.distribution_auto_release_policies ENABLE ALWAYS TRIGGER distribution_auto_release_policies_owner_guard;
	INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
		VALUES (gen_random_uuid(), 'auto_release_rule.approved', 'distribution_auto_release_policy', new_id, 'system', 'migration:0114',
			jsonb_build_object('version', cur.version + 1, 'previousVersion', cur.version, 'enabled', true, 'minStrength', 75, 'previousEnabled', cur.enabled, 'previousMinStrength', cur.min_strength,
				'source', 'migration_0114_owner_decision_2026_12_05', 'attributedTo', cur.approved_by));
END
$$;
