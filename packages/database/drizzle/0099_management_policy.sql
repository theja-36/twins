-- Phase 9 step 38 (owner, 28 Nov 2026: "gap unna 21 ni full fledged ga complete chey"; EX-06, RE-06 and OL-06 in REQUIREMENTS_REVERIFICATION_GR16.md; owner decisions D-011 (the policy's
-- CONTENT, the owner's), D-027 and D-032 (only explicitly permitted management actions, which then need no fresh approval) and D-035 (the open-position contract)): the MANAGEMENT POLICY
-- (management-policy-v1, packages/execution/src/management.ts). A paper position is bound to the version in force when the trader's execution request opened it (recorded in its rules);
-- the monitor then takes only the actions that version permits at each checkpoint's continuation review and on a thesis invalidation:
--   on_review_pass   NONE | BREAKEVEN | LOCK_R (with lock_r: the initial risks locked in, above 0 and at most 1): only ever a TIGHTER stop, validated by the stop-loss rule
--   on_review_fail   HOLD_UNDER_RULES | EXIT_REMAINING
--   on_invalidation  ALERT_ONLY | EXIT_REMAINING
--   min_minutes_left the review fails when fewer minutes remain to the position's holding deadline (NULL: not checked)
-- With NO version, and for a position bound to none, the fixed rules (position-rules-v1) manage it exactly as before. One row is one APPROVED version, written by an administrator through
-- the admin route with its audit_events row in the same transaction. PLATFORM data (no user_id, no row-level security); append-only (trigger names end in _no_update_delete, so the role
-- script grants the runtime roles SELECT and INSERT only); versions are consecutive from 1 (trigger).
-- PRECONDITIONS. 0098 applied. LOCKING. A new table only. ROLLBACK (forward-only): a later migration drops the table; a position bound to a version keeps the number in its rules.
--> statement-breakpoint
CREATE TABLE public.management_policies (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version integer NOT NULL CONSTRAINT management_policies_version_check CHECK (version >= 1),
	policy_version text NOT NULL CONSTRAINT management_policies_policy_check CHECK (policy_version = 'management-policy-v1'),
	on_review_pass text NOT NULL CONSTRAINT management_policies_pass_check CHECK (on_review_pass IN ('NONE', 'BREAKEVEN', 'LOCK_R')),
	lock_r numeric(4, 2) CONSTRAINT management_policies_lock_r_check CHECK ((on_review_pass = 'LOCK_R') = (lock_r IS NOT NULL) AND (lock_r IS NULL OR (lock_r > 0 AND lock_r <= 1))),
	on_review_fail text NOT NULL CONSTRAINT management_policies_fail_check CHECK (on_review_fail IN ('HOLD_UNDER_RULES', 'EXIT_REMAINING')),
	on_invalidation text NOT NULL CONSTRAINT management_policies_invalidation_check CHECK (on_invalidation IN ('ALERT_ONLY', 'EXIT_REMAINING')),
	min_minutes_left integer CONSTRAINT management_policies_minutes_check CHECK (min_minutes_left IS NULL OR min_minutes_left BETWEEN 1 AND 1440),
	approved_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	note text NOT NULL CONSTRAINT management_policies_note_check CHECK (char_length(btrim(note)) BETWEEN 10 AND 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT management_policies_version_unique UNIQUE (version)
);
--> statement-breakpoint
CREATE FUNCTION public.twins_management_policy_next_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('management_policies', 0));
	IF NEW.version <> coalesce((SELECT max(version) FROM public.management_policies), 0) + 1 THEN
		RAISE EXCEPTION 'management policy version % is not the next version', NEW.version USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER management_policies_consecutive BEFORE INSERT ON public.management_policies FOR EACH ROW EXECUTE FUNCTION public.twins_management_policy_next_version();
--> statement-breakpoint
CREATE TRIGGER management_policies_no_update_delete BEFORE UPDATE OR DELETE ON public.management_policies FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER management_policies_no_truncate BEFORE TRUNCATE ON public.management_policies FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
