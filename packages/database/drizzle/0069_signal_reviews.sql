-- Master roadmap WS-6 (2026-11-18). Hand reviews of reconstructed signal messages.
-- A signal history is sealed: its messages, text hashes, parses and states never change. A review is a SEPARATE, append-only record in which the owner resolves a message that reconstruction left
-- NEEDS_REVIEW: "this follow-up belongs to that original" or "this is not a signal", always with a written reason. The latest review of a message is the one in force; earlier ones stay as history.
-- A replay applies only the reviews recorded before the run was queued, so a run can always be reproduced. Purely additive: no existing table, column, policy, function, role or grant changes.
-- The reviewed message and the link target are named by id; that both belong to the review's own history is guaranteed by how rows are written and read (the store resolves them inside that history, and
-- every read joins on it), and a row that does not fit is simply never returned.
-- Rollback (forward-only chain): a later migration drops the table; nothing references it.
CREATE TABLE public.quant_signal_reviews (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	set_id uuid NOT NULL,
	signal_id uuid NOT NULL,
	resolution text NOT NULL CONSTRAINT quant_signal_reviews_resolution_check CHECK (resolution IN ('LINK_TO_SIGNAL', 'NOT_A_SIGNAL')),
	link_signal_id uuid,
	reason text NOT NULL CONSTRAINT quant_signal_reviews_reason_check CHECK (char_length(btrim(reason)) BETWEEN 10 AND 400),
	policy_version text NOT NULL CONSTRAINT quant_signal_reviews_policy_check CHECK (char_length(policy_version) BETWEEN 1 AND 80),
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT quant_signal_reviews_shape_check CHECK ((resolution = 'LINK_TO_SIGNAL') = (link_signal_id IS NOT NULL)),
	CONSTRAINT quant_signal_reviews_not_self_check CHECK (link_signal_id IS NULL OR link_signal_id <> signal_id),
	-- Every key to another owner table carries the owner column, so a row can never point at another user's history or message, for any role, with or without row-level security.
	CONSTRAINT quant_signal_reviews_set_fk FOREIGN KEY (set_id, user_id) REFERENCES public.quant_signal_sets (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_signal_reviews_message_fk FOREIGN KEY (signal_id, user_id) REFERENCES public.quant_signals (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT quant_signal_reviews_target_fk FOREIGN KEY (link_signal_id, user_id) REFERENCES public.quant_signals (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX quant_signal_reviews_latest_idx ON public.quant_signal_reviews (set_id, signal_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX quant_signal_reviews_user_idx ON public.quant_signal_reviews (user_id, created_at DESC);
--> statement-breakpoint
-- Append-only for every role, the owner included (the R5 guard), and never truncated.
CREATE TRIGGER quant_signal_reviews_no_update_delete BEFORE UPDATE OR DELETE ON public.quant_signal_reviews FOR EACH ROW EXECUTE FUNCTION public.twins_quant_guard();
--> statement-breakpoint
CREATE TRIGGER quant_signal_reviews_no_truncate BEFORE TRUNCATE ON public.quant_signal_reviews FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
-- Owner-only row-level security on the transaction-bound identity (0049), forced on the table owner too; with no user bound it matches nothing.
ALTER TABLE public.quant_signal_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.quant_signal_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY quant_signal_reviews_owner_only ON public.quant_signal_reviews USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
