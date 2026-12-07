-- Phase 8 step 10 (owner AUTONOMOUS COMPLETION DIRECTIVE, 27 November 2026; GR-05 in REQUIREMENTS_GAP_REGISTER.md): the ADMINISTRATOR'S APPROVAL before a candidate is distributed.
-- With the gate on (TWINS_DISTRIBUTION_ADMIN_APPROVAL=required, the default; OWNER TO CONFIRM under O10) the evaluation cycle distributes a candidate to NO trader until an active administrator
-- has recorded an APPROVED review for it here. A REJECTED review withholds it from every trader (distribution_events reason 'admin_rejected'). A candidate with no review is simply not distributed
-- yet: nothing is recorded for it, so an approval given later still reaches the traders whose own policy allows it.
-- An approval never sizes, orders or approves anything for a trader: each trader's own policy, risk gates and own approval still apply after it.
--   candidate_admin_reviews   ONE review per candidate, final (UNIQUE candidate_id): APPROVED or REJECTED, the reason, the administrator, the candidate's state at the time. Append-only.
--   twins_review_candidate    the ONLY writer. Refuses unless the bound user is an ACTIVE ADMIN acting as themself; refuses (code) a candidate that is not READY_FOR_DECISION, has expired or was
--                             superseded, or was already reviewed. Every applied or refused attempt writes one audit event.
--   twins_candidate_reviews   the worker's read (candidate, decision, review id; no reason, no author), for the candidate ids it is about to distribute.
-- Row-level security (forced) on candidate_admin_reviews: an ACTIVE ADMIN reads every row; a trader reads the review of a candidate that was DISTRIBUTED to them; nobody writes except the door.
-- ADDITIVE: one new table, two new functions. No existing row or constraint changes.
-- PRECONDITIONS. 0090 applied. LOCKING. None beyond creating the new objects. ROLLBACK (forward-only): a later migration drops the two functions and the table (the gate then has nothing to read
-- and, set to "required", distributes nothing: fail closed).
--> statement-breakpoint
CREATE TABLE public.candidate_admin_reviews (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	candidate_id uuid NOT NULL REFERENCES public.opportunity_candidates (id) ON DELETE RESTRICT,
	decision text NOT NULL CONSTRAINT candidate_admin_reviews_decision_check CHECK (decision IN ('APPROVED', 'REJECTED')),
	reason text CONSTRAINT candidate_admin_reviews_reason_check CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 3 AND 300),
	actor_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	candidate_state text NOT NULL CONSTRAINT candidate_admin_reviews_state_check CHECK (candidate_state ~ '^[A-Z_]{3,40}$'),
	candidate_source text NOT NULL CONSTRAINT candidate_admin_reviews_source_check CHECK (candidate_source IN ('TELEGRAM', 'INDEPENDENT', 'ADMIN_IDEA')),
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT candidate_admin_reviews_candidate_key UNIQUE (candidate_id),
	CONSTRAINT candidate_admin_reviews_rejection_reason_check CHECK (decision <> 'REJECTED' OR (reason IS NOT NULL AND char_length(btrim(reason)) >= 5))
);
--> statement-breakpoint
CREATE INDEX candidate_admin_reviews_created_idx ON public.candidate_admin_reviews (created_at DESC);
--> statement-breakpoint
CREATE TRIGGER candidate_admin_reviews_no_update_delete BEFORE UPDATE OR DELETE ON public.candidate_admin_reviews FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER candidate_admin_reviews_no_truncate BEFORE TRUNCATE ON public.candidate_admin_reviews FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.candidate_admin_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.candidate_admin_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY candidate_admin_reviews_read ON public.candidate_admin_reviews FOR SELECT USING (
	EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active)
	OR EXISTS (SELECT 1 FROM public.distribution_events e WHERE e.candidate_id = candidate_admin_reviews.candidate_id AND e.user_id = (SELECT public.twins_bound_user_id()) AND e.outcome = 'DISTRIBUTED')
);
--> statement-breakpoint
CREATE FUNCTION public.twins_review_candidate(p_actor uuid, p_candidate uuid, p_decision text, p_reason text) RETURNS TABLE (r_status text, r_code text, r_review uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	rsn text := nullif(btrim(coalesce(p_reason, '')), '');
	c record;
	code text := NULL;
	rid uuid;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, NULL::uuid; RETURN; END IF;
	IF p_candidate IS NULL OR p_decision IS NULL OR p_decision NOT IN ('APPROVED', 'REJECTED')
		OR (rsn IS NOT NULL AND char_length(rsn) NOT BETWEEN 3 AND 300) OR (p_decision = 'REJECTED' AND (rsn IS NULL OR char_length(rsn) < 5)) THEN
		RETURN QUERY SELECT 'INVALID'::text, NULL::text, NULL::uuid; RETURN;
	END IF;
	SELECT id, state, source, expires_at, superseded_by INTO c FROM opportunity_candidates WHERE id = p_candidate;
	IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, NULL::uuid; RETURN; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('candidate-review:' || p_candidate::text));
	IF EXISTS (SELECT 1 FROM candidate_admin_reviews WHERE candidate_id = p_candidate) THEN code := 'ALREADY_REVIEWED';
	ELSIF c.superseded_by IS NOT NULL OR c.expires_at <= now() OR c.state <> 'READY_FOR_DECISION' THEN code := 'CANDIDATE_NOT_ACTIVE';
	END IF;
	IF code IS NOT NULL THEN
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), 'candidate.admin_review_refused', 'opportunity_candidate', p_candidate, 'user', p_actor::text, jsonb_build_object('code', code, 'decision', p_decision, 'state', c.state));
		RETURN QUERY SELECT 'REFUSED'::text, code, NULL::uuid; RETURN;
	END IF;
	INSERT INTO candidate_admin_reviews (candidate_id, decision, reason, actor_id, candidate_state, candidate_source) VALUES (p_candidate, p_decision, rsn, p_actor, c.state, c.source) RETURNING id INTO rid;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), CASE WHEN p_decision = 'APPROVED' THEN 'candidate.admin_approved' ELSE 'candidate.admin_rejected' END, 'opportunity_candidate', p_candidate, 'user', p_actor::text, jsonb_build_object('reviewId', rid, 'source', c.source));
	RETURN QUERY SELECT 'APPLIED'::text, NULL::text, rid;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_candidate_reviews(p_ids uuid[]) RETURNS TABLE (r_candidate uuid, r_decision text, r_review uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT r.candidate_id, r.decision, r.id FROM candidate_admin_reviews r WHERE r.candidate_id = ANY (coalesce(p_ids, ARRAY[]::uuid[])) AND cardinality(coalesce(p_ids, ARRAY[]::uuid[])) <= 500
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_review_candidate(uuid, uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_candidate_reviews(uuid[]) FROM PUBLIC;
