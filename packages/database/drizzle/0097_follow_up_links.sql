-- Phase 9 step 33 (owner, 28 Nov 2026: "Close all remaining internally implementable Phase 5-9 requirements"; TG-08 in REQUIREMENTS_REVERIFICATION_GR16.md): every live channel REPLY to a
-- stored claim is recorded as a LINK to that claim, with what the fixed wording says it is (telegram-follow-up-v1) and what TWINS did about it. Until now a live follow-up could withdraw its
-- call (step 19), but it was not stored against the claim: a partial booking, a result claim or a reply with no follow-up wording left no trace on the claim at all.
--   relation  the follow-up wording's relation (followUpOf): ENTRY_UPDATE, STOP_UPDATE, TARGET_UPDATE, PARTIAL_BOOKING, EXIT, CANCELLATION, OUTCOME_CLAIM, or NONE (a reply, no follow-up wording)
--   value     the levels the wording names (for example the new stop), as the wording reads them; TWINS never adopts them
--   effect    WITHDREW_CANDIDATE (the reply ended a call TWINS was still evaluating) or NO_CHANGE
-- A message that is NOT a reply is never linked here: it cannot be tied to a claim without guessing (step 27 lists it as UNCLASSIFIED for a person).
-- PLATFORM data, like telegram_messages and options_claims: no user_id and no row-level security; the runtime roles get SELECT and INSERT (append-only, by the role script's rule). One link per reply
-- and policy version (unique key); rows are never updated, deleted or truncated.
-- PRECONDITIONS. 0096 applied. LOCKING. A new table only. ROLLBACK (forward-only): a later migration drops the table.
--> statement-breakpoint
CREATE TABLE public.telegram_follow_up_links (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	reply_message_id uuid NOT NULL REFERENCES public.telegram_messages(id) ON DELETE RESTRICT,
	parent_message_id uuid NOT NULL REFERENCES public.telegram_messages(id) ON DELETE RESTRICT,
	claim_id uuid NOT NULL REFERENCES public.options_claims(id) ON DELETE RESTRICT,
	candidate_id uuid REFERENCES public.opportunity_candidates(id) ON DELETE RESTRICT,
	relation text NOT NULL CONSTRAINT telegram_follow_up_links_relation_check CHECK (relation IN ('ENTRY_UPDATE', 'STOP_UPDATE', 'TARGET_UPDATE', 'PARTIAL_BOOKING', 'EXIT', 'CANCELLATION', 'OUTCOME_CLAIM', 'NONE')),
	value jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT telegram_follow_up_links_value_check CHECK (jsonb_typeof(value) = 'object' AND pg_column_size(value) <= 4000),
	effect text NOT NULL CONSTRAINT telegram_follow_up_links_effect_check CHECK (effect IN ('WITHDREW_CANDIDATE', 'NO_CHANGE')),
	policy_version text NOT NULL CONSTRAINT telegram_follow_up_links_policy_check CHECK (policy_version ~ '^telegram-follow-up-v[0-9]{1,3}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT telegram_follow_up_links_once UNIQUE (reply_message_id, policy_version),
	CONSTRAINT telegram_follow_up_links_not_self CHECK (reply_message_id <> parent_message_id)
);
--> statement-breakpoint
CREATE INDEX telegram_follow_up_links_claim_idx ON public.telegram_follow_up_links (claim_id, created_at);
--> statement-breakpoint
CREATE INDEX telegram_follow_up_links_candidate_idx ON public.telegram_follow_up_links (candidate_id) WHERE candidate_id IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER telegram_follow_up_links_no_update_delete BEFORE UPDATE OR DELETE ON public.telegram_follow_up_links FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER telegram_follow_up_links_no_truncate BEFORE TRUNCATE ON public.telegram_follow_up_links FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
