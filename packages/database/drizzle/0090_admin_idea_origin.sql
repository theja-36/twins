-- Phase 7 step 9 (owner Master Execution Directive, 27 November 2026; GR-04 in REQUIREMENTS_GAP_REGISTER.md): the THIRD candidate origin, an administrator's own idea, kept apart from the other two.
--   TELEGRAM      a channel claim (claim_id, never a scan)            unchanged
--   INDEPENDENT   the scanner's own discovery (scan_id, never a claim) unchanged
--   ADMIN_IDEA    an administrator's idea: neither a claim nor a scan; it states its thesis, its stop-loss and its invalidation, and names its author in the provenance
-- An admin idea starts NEW like any candidate and then goes through the SAME gates: the lifecycle guard (0036), the immutable thesis and provenance (0042), revalidation, research and the risk preflight.
-- Nothing here lets an idea skip a state, carry an order or a size, or be approved.
-- The outcome attribution check accepts the new origin so a closed paper trade from an idea is attributed to it (never to the scanner or a channel).
-- ADDITIVE: two CHECK constraints are widened and one is added. Every existing row already satisfies them (no ADMIN_IDEA row exists); no row is rewritten, no column is dropped.
-- PRECONDITIONS. 0089 applied. LOCKING. Each re-added CHECK validates the table under an ACCESS EXCLUSIVE lock (a scan of opportunity_candidates and outcome_attributions; both are small).
--> statement-breakpoint
ALTER TABLE public.opportunity_candidates DROP CONSTRAINT opportunity_candidates_source_check;
--> statement-breakpoint
ALTER TABLE public.opportunity_candidates ADD CONSTRAINT opportunity_candidates_source_check CHECK (source IN ('TELEGRAM', 'INDEPENDENT', 'ADMIN_IDEA'));
--> statement-breakpoint
ALTER TABLE public.opportunity_candidates DROP CONSTRAINT opportunity_candidates_origin_check;
--> statement-breakpoint
ALTER TABLE public.opportunity_candidates ADD CONSTRAINT opportunity_candidates_origin_check CHECK (
	(source = 'TELEGRAM' AND claim_id IS NOT NULL AND scan_id IS NULL)
	OR (source = 'INDEPENDENT' AND scan_id IS NOT NULL AND claim_id IS NULL)
	OR (source = 'ADMIN_IDEA' AND claim_id IS NULL AND scan_id IS NULL));
--> statement-breakpoint
ALTER TABLE public.opportunity_candidates ADD CONSTRAINT opportunity_candidates_admin_idea_check CHECK (
	source <> 'ADMIN_IDEA' OR (
		jsonb_typeof(provenance) = 'object' AND provenance ? 'authorUserId' AND jsonb_typeof(provenance -> 'authorUserId') = 'string'
		AND thesis IS NOT NULL AND char_length(thesis) BETWEEN 20 AND 1000
		AND stop_loss IS NOT NULL AND invalidation IS NOT NULL AND dedupe_key IS NOT NULL AND entry_kind <> 'market'));
--> statement-breakpoint
ALTER TABLE public.outcome_attributions DROP CONSTRAINT outcome_attributions_candidate_source_check;
--> statement-breakpoint
ALTER TABLE public.outcome_attributions ADD CONSTRAINT outcome_attributions_candidate_source_check CHECK (candidate_source IN ('TELEGRAM', 'INDEPENDENT', 'ADMIN_IDEA'));
