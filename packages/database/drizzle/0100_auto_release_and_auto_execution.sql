-- Phase 10 step 42 (owner, 28 Nov 2026: a signal scoring 85 or more goes to traders without the administrator's manual review; a trader may let signals at or above a score of their choice
-- approve and execute themselves, PAPER ONLY; the owner chose both options in the implementing session). Two owner-controlled mechanisms, both OFF until configured:
--   distribution_auto_release_policies  the ADMINISTRATOR's versioned rule: enabled, and the minimum signal STRENGTH (0-100, confidence-strength-v1: the same strength each trader's evaluation
--                                       records). With an enabled version, a candidate with no review whose strength is at or above the minimum, and whose research is neither halted nor
--                                       blocked, passes the review gate automatically. Below it, or with no version, the administrator's manual review is required exactly as before (GR-05).
--   candidate_auto_releases             ONE row per candidate released by that rule: the rule version, the strength and the confidence model, when. The audit of every automatic release.
--   trader_auto_execution_rules         a TRADER's own versioned rule (row-level security, owner only): enabled, the minimum strength and the most automatic trades per IST day. With an enabled
--                                       version, a QUALIFIED decision at or above the minimum is approved and paper-executed for the trader through the SAME approval and execution services
--                                       (every revalidation, risk check, halt, kill switch and the emergency policy still apply); the approval records the rule version. PAPER only.
-- Platform rows (the first two) have no user_id and no row-level security; all three are append-only (trigger names end in _no_update_delete: the role script grants SELECT and INSERT).
-- PRECONDITIONS. 0099 applied. LOCKING. New tables only. ROLLBACK (forward-only): a later migration drops them; with no rows the behaviour is exactly the step 41 one.
--> statement-breakpoint
CREATE TABLE public.distribution_auto_release_policies (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version integer NOT NULL CONSTRAINT distribution_auto_release_version_check CHECK (version >= 1),
	enabled boolean NOT NULL,
	min_strength integer NOT NULL CONSTRAINT distribution_auto_release_min_check CHECK (min_strength BETWEEN 1 AND 100),
	approved_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	note text NOT NULL CONSTRAINT distribution_auto_release_note_check CHECK (char_length(btrim(note)) BETWEEN 10 AND 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT distribution_auto_release_version_unique UNIQUE (version)
);
--> statement-breakpoint
CREATE FUNCTION public.twins_auto_release_next_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('distribution_auto_release_policies', 0));
	IF NEW.version <> coalesce((SELECT max(version) FROM public.distribution_auto_release_policies), 0) + 1 THEN
		RAISE EXCEPTION 'auto-release rule version % is not the next version', NEW.version USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER distribution_auto_release_consecutive BEFORE INSERT ON public.distribution_auto_release_policies FOR EACH ROW EXECUTE FUNCTION public.twins_auto_release_next_version();
--> statement-breakpoint
CREATE TRIGGER distribution_auto_release_policies_no_update_delete BEFORE UPDATE OR DELETE ON public.distribution_auto_release_policies FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER distribution_auto_release_policies_no_truncate BEFORE TRUNCATE ON public.distribution_auto_release_policies FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TABLE public.candidate_auto_releases (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	candidate_id uuid NOT NULL REFERENCES public.opportunity_candidates(id) ON DELETE RESTRICT,
	policy_version integer NOT NULL,
	strength integer NOT NULL CONSTRAINT candidate_auto_releases_strength_check CHECK (strength BETWEEN 0 AND 100),
	min_strength integer NOT NULL CONSTRAINT candidate_auto_releases_min_check CHECK (min_strength BETWEEN 1 AND 100 AND strength >= min_strength),
	confidence_model text NOT NULL CONSTRAINT candidate_auto_releases_model_check CHECK (char_length(confidence_model) BETWEEN 3 AND 60),
	research_package_id uuid,
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT candidate_auto_releases_once UNIQUE (candidate_id),
	CONSTRAINT candidate_auto_releases_policy_fk FOREIGN KEY (policy_version) REFERENCES public.distribution_auto_release_policies(version) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TRIGGER candidate_auto_releases_no_update_delete BEFORE UPDATE OR DELETE ON public.candidate_auto_releases FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER candidate_auto_releases_no_truncate BEFORE TRUNCATE ON public.candidate_auto_releases FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TABLE public.trader_auto_execution_rules (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	version integer NOT NULL CONSTRAINT trader_auto_execution_version_check CHECK (version >= 1),
	enabled boolean NOT NULL,
	min_strength integer NOT NULL CONSTRAINT trader_auto_execution_min_check CHECK (min_strength BETWEEN 1 AND 100),
	max_trades_per_day integer NOT NULL CONSTRAINT trader_auto_execution_max_check CHECK (max_trades_per_day BETWEEN 1 AND 20),
	mode text NOT NULL DEFAULT 'PAPER' CONSTRAINT trader_auto_execution_mode_check CHECK (mode = 'PAPER'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT trader_auto_execution_version_unique UNIQUE (user_id, version)
);
--> statement-breakpoint
ALTER TABLE public.trader_auto_execution_rules ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_auto_execution_rules FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_auto_execution_rules_owner_only ON public.trader_auto_execution_rules USING (user_id = nullif(current_setting('twins.user_id', true), '')::uuid) WITH CHECK (user_id = nullif(current_setting('twins.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE FUNCTION public.twins_auto_execution_next_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('trader_auto_execution_rules:' || NEW.user_id::text, 0));
	IF NEW.version <> coalesce((SELECT max(version) FROM public.trader_auto_execution_rules WHERE user_id = NEW.user_id), 0) + 1 THEN
		RAISE EXCEPTION 'auto-execution rule version % is not the next version for this trader', NEW.version USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trader_auto_execution_consecutive BEFORE INSERT ON public.trader_auto_execution_rules FOR EACH ROW EXECUTE FUNCTION public.twins_auto_execution_next_version();
--> statement-breakpoint
CREATE TRIGGER trader_auto_execution_rules_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_auto_execution_rules FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_auto_execution_rules_no_truncate BEFORE TRUNCATE ON public.trader_auto_execution_rules FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
