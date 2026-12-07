-- HAND-WRITTEN (R2 closure, decision D-R2-2: counterfactual reviews linked to private decisions are USER-OWNED). FORWARD-ONLY.
--
-- WHY. counterfactual_reviews (0033) has a foreign key to the private user_decisions table but carried no owner and no row-level security, while the runtime role holds SELECT and INSERT on it: the first
-- writer would have made one trader's decision analysis readable by every other trader (R2 finding T-08). The owner decided that a review of a private decision belongs to that decision's owner.
--
-- WHAT. 1. user_id, established ONLY from the authoritative parent: the owner of decision_id (user_decisions.user_id). A review with no decision (candidate-only: candidates are shared platform
--          intelligence) has no owner (NULL) and is a platform row, exactly like the shared-or-owner tables of 0042-0047. CHECK: (decision_id IS NULL) = (user_id IS NULL).
--       2. a composite foreign key (decision_id, user_id) -> user_decisions(id, user_id): a review can name only a decision of its OWN owner; with row-level security this means "of the bound user".
--       3. a guard: when both a candidate and a decision are named, the decision must be of that candidate (no review can stitch one user's decision to another candidate).
--       4. ENABLE + FORCE row-level security, policy shared-or-owner: the owner sees their own reviews, everyone sees platform (NULL) rows, and a NULL row can be written only with no bound user.
--       The table stays append-only (0033 triggers, unchanged): no update or delete for anyone, so a review can never be moved to another decision or owner. The runtime role keeps SELECT, INSERT only.
--
-- PRECONDITIONS. 0060 applied. The backfill reads user_decisions, which is FORCE row-level secured: the migrating role must be a superuser (as in CI) or otherwise see every decision; if any review with a
--   decision cannot be matched to its decision's owner, the migration REFUSES (nothing is guessed). No writer exists today, so a database normally has zero rows here.
-- LOCKING. ACCESS EXCLUSIVE on counterfactual_reviews for the ALTERs (an empty or tiny table: milliseconds). BACKFILL. Only rows with a decision, from that decision's owner; the append-only trigger is
--   disabled for that one UPDATE and restored to its exact previous mode in the same transaction.
-- RECOVERY. One transaction: a refusal or failure leaves the table as it was.
--> statement-breakpoint
ALTER TABLE public.counterfactual_reviews ADD COLUMN user_id uuid;
--> statement-breakpoint
DO $$
DECLARE n bigint; mode "char"; unmatched bigint;
BEGIN
	SELECT count(*) INTO n FROM public.counterfactual_reviews WHERE decision_id IS NOT NULL;
	IF n > 0 THEN
		SELECT tgenabled INTO mode FROM pg_trigger WHERE tgrelid = 'public.counterfactual_reviews'::regclass AND tgname = 'counterfactual_reviews_no_update_delete';
		ALTER TABLE public.counterfactual_reviews DISABLE TRIGGER counterfactual_reviews_no_update_delete;
		UPDATE public.counterfactual_reviews r SET user_id = d.user_id FROM public.user_decisions d WHERE d.id = r.decision_id;
		IF mode = 'A' THEN ALTER TABLE public.counterfactual_reviews ENABLE ALWAYS TRIGGER counterfactual_reviews_no_update_delete;
		ELSIF mode = 'R' THEN ALTER TABLE public.counterfactual_reviews ENABLE REPLICA TRIGGER counterfactual_reviews_no_update_delete;
		ELSE ALTER TABLE public.counterfactual_reviews ENABLE TRIGGER counterfactual_reviews_no_update_delete; END IF;
	END IF;
	SELECT count(*) INTO unmatched FROM public.counterfactual_reviews WHERE decision_id IS NOT NULL AND user_id IS NULL;
	IF unmatched > 0 THEN
		RAISE EXCEPTION '0061: % counterfactual review(s) name a decision whose owner could not be read; ownership is never guessed (run the migration as a role that sees every user_decisions row)', unmatched;
	END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE public.counterfactual_reviews ADD CONSTRAINT counterfactual_reviews_owner_check CHECK ((decision_id IS NULL) = (user_id IS NULL));
--> statement-breakpoint
ALTER TABLE public.counterfactual_reviews ADD CONSTRAINT counterfactual_reviews_owner_fk FOREIGN KEY (decision_id, user_id) REFERENCES public.user_decisions (id, user_id);
--> statement-breakpoint
CREATE FUNCTION public.twins_counterfactual_review_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
	-- runs as the inserting role, under row-level security: a decision the caller cannot see is reported exactly like a mismatched one
	IF NEW.decision_id IS NOT NULL AND NEW.candidate_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM user_decisions d WHERE d.id = NEW.decision_id AND d.user_id = NEW.user_id AND d.candidate_id = NEW.candidate_id) THEN
		RAISE EXCEPTION 'a counterfactual review that names both a candidate and a decision must name that decision''s own candidate' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER counterfactual_reviews_guard BEFORE INSERT ON public.counterfactual_reviews FOR EACH ROW EXECUTE FUNCTION public.twins_counterfactual_review_guard();
--> statement-breakpoint
ALTER TABLE public.counterfactual_reviews ENABLE ALWAYS TRIGGER counterfactual_reviews_guard;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_counterfactual_review_guard() FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE public.counterfactual_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.counterfactual_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY counterfactual_reviews_shared_or_owner ON public.counterfactual_reviews
	USING ((user_id IS NULL) OR (user_id = (SELECT twins_bound_user_id())))
	WITH CHECK (((user_id IS NULL) AND ((SELECT twins_bound_user_id()) IS NULL)) OR (user_id = (SELECT twins_bound_user_id())));
