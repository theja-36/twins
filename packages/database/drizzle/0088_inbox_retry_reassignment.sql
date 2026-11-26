-- Approval workflow completion (owner directive "TWINS — Phase 2", 26 November 2026, priority 2). ADDITIVE: one widened CHECK, one new table, two new doors. No existing row changes.
--   1. Delivery retry and dead-letter. A FAILED external attempt carries its next retry time (0086). The worker asks twins_due_inbox_retries for due attempts (identifiers only: notification,
--      trader, channel, attempt, error code), then retries each inside that trader's own bound transaction. An attempt that can no longer be retried (limit reached, adapter not live, item closed
--      or expired) is recorded DEAD_LETTERED with its reason. That is a new outcome value, so the outcome CHECK and the error-shape CHECK are widened; existing values are unchanged.
--   2. Recommendation reassignment between eligible traders. twins_reassign_recommendation(actor, candidate, from, to, reason): an ACTIVE administrator who manages BOTH traders moves a
--      recommendation from one trader to another. It never bypasses a policy. The receiving trader must be an active trader whose latest policy allows the candidate's origin and underlying,
--      with signals and paper trading enabled. A decision the sending trader already APPROVED is never moved. On success, in one transaction:
--      the receiving trader gets a DISTRIBUTED event (reason 'reassigned'); the sending trader's PENDING decisions for the candidate are CANCELLED (with decision events) and their open inbox items
--      are closed as CANCELLED / REASSIGNED. Every attempt, applied or refused, is one append-only row in distribution_reassignments (the history) plus one audit event.
--      The worker and the decision cycle skip a candidate that was reassigned away from a trader (they read that trader's own history rows).
-- Row-level security (forced) on distribution_reassignments: an ACTIVE ADMIN reads every row; a trader reads rows where they are the sender or the receiver; nobody writes except the door.
-- PRECONDITIONS. 0087 applied. LOCKING. The CHECK swap re-validates trader_notification_deliveries (new table, few rows). ROLLBACK (forward-only): a later migration drops the doors and the table
-- and restores the two CHECKs (only possible while no DEAD_LETTERED row exists).
--> statement-breakpoint
ALTER TABLE public.trader_notification_deliveries DROP CONSTRAINT trader_notification_deliveries_outcome_check;
--> statement-breakpoint
ALTER TABLE public.trader_notification_deliveries ADD CONSTRAINT trader_notification_deliveries_outcome_check CHECK (outcome IN ('DELIVERED', 'SENT', 'FAILED', 'SKIPPED_NOT_CONFIGURED', 'DEAD_LETTERED'));
--> statement-breakpoint
ALTER TABLE public.trader_notification_deliveries DROP CONSTRAINT trader_notification_deliveries_error_shape_check;
--> statement-breakpoint
ALTER TABLE public.trader_notification_deliveries ADD CONSTRAINT trader_notification_deliveries_error_shape_check CHECK ((outcome IN ('FAILED', 'SKIPPED_NOT_CONFIGURED', 'DEAD_LETTERED')) = (error_code IS NOT NULL));
--> statement-breakpoint
CREATE FUNCTION public.twins_due_inbox_retries(p_limit integer) RETURNS TABLE (r_notification uuid, r_user uuid, r_channel text, r_attempt integer, r_error text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT d.notification_id, d.user_id, d.channel, d.attempt, d.error_code
	FROM trader_notification_deliveries d
	WHERE d.outcome = 'FAILED' AND d.next_retry_at IS NOT NULL AND d.next_retry_at <= now()
		AND NOT EXISTS (SELECT 1 FROM trader_notification_deliveries l WHERE l.notification_id = d.notification_id AND l.channel = d.channel AND l.attempt > d.attempt)
	ORDER BY d.next_retry_at, d.notification_id
	LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
--> statement-breakpoint
CREATE TABLE public.distribution_reassignments (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	candidate_id uuid NOT NULL REFERENCES public.opportunity_candidates (id) ON DELETE RESTRICT,
	from_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	to_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	actor_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	reason text NOT NULL CONSTRAINT distribution_reassignments_reason_check CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300),
	outcome text NOT NULL CONSTRAINT distribution_reassignments_outcome_check CHECK (outcome IN ('APPLIED', 'REFUSED')),
	refusal_code text CONSTRAINT distribution_reassignments_refusal_check CHECK (refusal_code IS NULL OR refusal_code ~ '^[A-Z][A-Z_]{2,40}$'),
	cancelled_decisions integer NOT NULL DEFAULT 0 CONSTRAINT distribution_reassignments_cancelled_check CHECK (cancelled_decisions >= 0),
	policy_version integer,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT distribution_reassignments_distinct_check CHECK (from_user_id <> to_user_id),
	CONSTRAINT distribution_reassignments_shape_check CHECK ((outcome = 'REFUSED') = (refusal_code IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX distribution_reassignments_from_idx ON public.distribution_reassignments (from_user_id, candidate_id);
--> statement-breakpoint
CREATE INDEX distribution_reassignments_created_idx ON public.distribution_reassignments (created_at DESC);
--> statement-breakpoint
CREATE TRIGGER distribution_reassignments_no_update_delete BEFORE UPDATE OR DELETE ON public.distribution_reassignments FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER distribution_reassignments_no_truncate BEFORE TRUNCATE ON public.distribution_reassignments FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.distribution_reassignments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.distribution_reassignments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY distribution_reassignments_read ON public.distribution_reassignments FOR SELECT USING (
	from_user_id = (SELECT public.twins_bound_user_id()) OR to_user_id = (SELECT public.twins_bound_user_id())
	OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active)
);
--> statement-breakpoint
CREATE FUNCTION public.twins_reassign_recommendation(p_actor uuid, p_candidate uuid, p_from uuid, p_to uuid, p_reason text) RETURNS TABLE (r_status text, r_code text, r_cancelled integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	rsn text := btrim(coalesce(p_reason, ''));
	c record;
	p record;
	code text := NULL;
	n integer := 0;
	dids uuid[];
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, 0; RETURN; END IF;
	IF char_length(rsn) NOT BETWEEN 5 AND 300 OR p_candidate IS NULL OR p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN RETURN QUERY SELECT 'INVALID'::text, NULL::text, 0; RETURN; END IF;
	SELECT * INTO c FROM opportunity_candidates WHERE id = p_candidate;
	IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, 0; RETURN; END IF;
	IF NOT public.twins_manages_trader(p_actor, p_from) OR NOT public.twins_manages_trader(p_actor, p_to) THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, 0; RETURN; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('reassign:' || p_candidate::text));
	SELECT * INTO p FROM public.twins_distribution_policies() WHERE d_user_id = p_to;
	IF c.expires_at <= now() OR c.superseded_by IS NOT NULL THEN code := 'CANDIDATE_NOT_ACTIVE';
	ELSIF NOT EXISTS (SELECT 1 FROM distribution_events WHERE candidate_id = p_candidate AND user_id = p_from AND outcome = 'DISTRIBUTED') THEN code := 'NOT_ASSIGNED_TO_SENDER';
	ELSIF EXISTS (SELECT 1 FROM distribution_reassignments WHERE candidate_id = p_candidate AND from_user_id = p_from AND outcome = 'APPLIED') THEN code := 'ALREADY_REASSIGNED';
	ELSIF EXISTS (SELECT 1 FROM user_decisions WHERE candidate_id = p_candidate AND user_id = p_from AND workflow_state = 'APPROVED') THEN code := 'SENDER_ALREADY_APPROVED';
	ELSIF p.d_user_id IS NULL OR p.d_version IS NULL THEN code := 'RECEIVER_HAS_NO_POLICY';
	ELSIF NOT p.d_signals OR NOT p.d_paper THEN code := 'RECEIVER_NOT_RECEIVING';
	ELSIF p.d_sources IS NOT NULL AND NOT (c.source = ANY (p.d_sources)) THEN code := 'RECEIVER_POLICY_ORIGIN';
	ELSIF p.d_underlyings IS NOT NULL AND NOT (c.underlying = ANY (p.d_underlyings)) THEN code := 'RECEIVER_POLICY_UNDERLYING';
	ELSIF EXISTS (SELECT 1 FROM distribution_events WHERE candidate_id = p_candidate AND user_id = p_to AND outcome = 'DISTRIBUTED') THEN code := 'RECEIVER_ALREADY_HAS_IT';
	ELSIF EXISTS (SELECT 1 FROM distribution_events WHERE candidate_id = p_candidate AND user_id = p_to AND outcome = 'WITHHELD') THEN code := 'RECEIVER_WITHHELD_EARLIER';
	END IF;
	IF code IS NOT NULL THEN
		INSERT INTO distribution_reassignments (candidate_id, from_user_id, to_user_id, actor_id, reason, outcome, refusal_code, policy_version) VALUES (p_candidate, p_from, p_to, p_actor, rsn, 'REFUSED', code, p.d_version);
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), 'distribution.reassignment_refused', 'opportunity_candidate', p_candidate, 'user', p_actor::text, jsonb_build_object('code', code));
		RETURN QUERY SELECT 'REFUSED'::text, code, 0; RETURN;
	END IF;
	INSERT INTO distribution_events (candidate_id, user_id, outcome, reason, policy_version) VALUES (p_candidate, p_to, 'DISTRIBUTED', 'reassigned', p.d_version);
	SELECT array_agg(id) INTO dids FROM user_decisions WHERE candidate_id = p_candidate AND user_id = p_from AND workflow_state = 'PENDING';
	IF dids IS NOT NULL THEN
		UPDATE user_decisions SET workflow_state = 'CANCELLED', updated_at = now() WHERE id = ANY (dids);
		INSERT INTO user_decision_events (id, user_id, decision_id, from_state, to_state, actor, reason) SELECT gen_random_uuid(), p_from, x, 'PENDING', 'CANCELLED', 'admin:' || p_actor::text, 'reassigned to another trader' FROM unnest(dids) x;
		n := cardinality(dids);
		UPDATE trader_notifications SET status = 'CANCELLED', outcome = 'REASSIGNED', closed_at = now() WHERE user_id = p_from AND decision_id = ANY (dids) AND status IN ('DELIVERED', 'VIEWED', 'ACKNOWLEDGED');
	END IF;
	INSERT INTO distribution_reassignments (candidate_id, from_user_id, to_user_id, actor_id, reason, outcome, cancelled_decisions, policy_version) VALUES (p_candidate, p_from, p_to, p_actor, rsn, 'APPLIED', n, p.d_version);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), 'distribution.reassigned', 'opportunity_candidate', p_candidate, 'user', p_actor::text, jsonb_build_object('cancelledDecisions', n));
	RETURN QUERY SELECT 'APPLIED'::text, NULL::text, n;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_due_inbox_retries(integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_reassign_recommendation(uuid, uuid, uuid, uuid, text) FROM PUBLIC;
