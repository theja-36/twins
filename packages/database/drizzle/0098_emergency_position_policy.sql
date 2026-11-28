-- Phase 9 step 37 (owner, 28 Nov 2026: "asal build kani 1 build chey", EX-12 in REQUIREMENTS_REVERIFICATION_GR16.md; owner decisions D-021 (the policy's CONTENT, the owner's) and D-035
-- (the open-position contract: "no emergency action is invented when the emergency policy is missing")): the EMERGENCY-POSITION POLICY, what happens to OPEN paper positions when an
-- emergency mode is in force (emergency-position-policy-v1, packages/execution/src/emergency.ts):
--   kill_switch      the platform kill switch is on              each one of LEAVE_PROTECTION (the position keeps its own stop, targets and time exits),
--   daily_loss_halt  the trader's daily-loss halt is in force     TIGHTEN_TO_BREAKEVEN (a position in profit: stop to its average entry, validated; otherwise left), or
--   drawdown_halt    the trader's drawdown halt is in force       CLOSE_ALL (the whole remaining quantity exits at the next fresh price, reason EMERGENCY_EXIT)
-- One row is one APPROVED version, written by an administrator through the admin route (with its audit_events row in the same transaction); the newest version is the one in force.
-- With NO row, an emergency takes no action at all: the monitor reports POLICY_MISSING, alerts once, and leaves every existing protection in place.
-- PLATFORM data, like telegram_label_samples: no user_id and no row-level security; the runtime roles get SELECT and INSERT (append-only, by the role script's rule: the trigger names end
-- in _no_update_delete). Versions are consecutive from 1 (trigger), so two administrators racing cannot both write version N. Rows are never updated, deleted or truncated.
-- PRECONDITIONS. 0097 applied. LOCKING. A new table only. ROLLBACK (forward-only): a later migration drops the table; positions are unaffected (they never reference it).
--> statement-breakpoint
CREATE TABLE public.emergency_position_policies (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version integer NOT NULL CONSTRAINT emergency_position_policies_version_check CHECK (version >= 1),
	policy_version text NOT NULL CONSTRAINT emergency_position_policies_policy_check CHECK (policy_version = 'emergency-position-policy-v1'),
	kill_switch text NOT NULL CONSTRAINT emergency_position_policies_kill_switch_check CHECK (kill_switch IN ('LEAVE_PROTECTION', 'TIGHTEN_TO_BREAKEVEN', 'CLOSE_ALL')),
	daily_loss_halt text NOT NULL CONSTRAINT emergency_position_policies_daily_check CHECK (daily_loss_halt IN ('LEAVE_PROTECTION', 'TIGHTEN_TO_BREAKEVEN', 'CLOSE_ALL')),
	drawdown_halt text NOT NULL CONSTRAINT emergency_position_policies_drawdown_check CHECK (drawdown_halt IN ('LEAVE_PROTECTION', 'TIGHTEN_TO_BREAKEVEN', 'CLOSE_ALL')),
	approved_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	note text NOT NULL CONSTRAINT emergency_position_policies_note_check CHECK (char_length(btrim(note)) BETWEEN 10 AND 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT emergency_position_policies_version_unique UNIQUE (version)
);
--> statement-breakpoint
CREATE FUNCTION public.twins_emergency_policy_next_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('emergency_position_policies', 0));
	IF NEW.version <> coalesce((SELECT max(version) FROM public.emergency_position_policies), 0) + 1 THEN
		RAISE EXCEPTION 'emergency policy version % is not the next version', NEW.version USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER emergency_position_policies_consecutive BEFORE INSERT ON public.emergency_position_policies FOR EACH ROW EXECUTE FUNCTION public.twins_emergency_policy_next_version();
--> statement-breakpoint
CREATE TRIGGER emergency_position_policies_no_update_delete BEFORE UPDATE OR DELETE ON public.emergency_position_policies FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER emergency_position_policies_no_truncate BEFORE TRUNCATE ON public.emergency_position_policies FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
