-- HAND-WRITTEN (Stage 10.5, Part A: platform-wide Apify budget). Additive: one table, one guard, three SECURITY DEFINER functions.
--
-- news_budget_reservations  one row per PAID actor run (run_id is the key, so a repeated request can never reserve twice). A row RESERVES the run's hard cost cap BEFORE the run starts; when the run ends it is SETTLED with the
-- provider-reported cost (actual_usd; NULL when the provider did not report one, in which case the reservation STAYS at the cap: nothing is invented and an uncertain run is never treated as free) or RELEASED (the run provably never started).
-- The table is readable and writable ONLY through the functions below (no runtime grant), because the platform ceiling needs a sum across ALL users, which row-level security would otherwise hide. The functions take one global transaction-scoped
-- advisory lock, so concurrent reservations serialise and the ceiling cannot be exceeded by a race. They act only for the user bound to the transaction (twins_bound_user_id()) and only for that user's own run.
--> statement-breakpoint
CREATE TABLE public.news_budget_reservations (
	run_id uuid PRIMARY KEY,
	user_id uuid NOT NULL,
	reserved_usd numeric(12, 4) NOT NULL CONSTRAINT news_budget_reserved_check CHECK (reserved_usd >= 0),
	state text NOT NULL DEFAULT 'RESERVED' CONSTRAINT news_budget_state_check CHECK (state IN ('RESERVED', 'SETTLED', 'RELEASED')),
	actual_usd numeric(12, 4) CONSTRAINT news_budget_actual_check CHECK (actual_usd IS NULL OR actual_usd >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	settled_at timestamptz,
	CONSTRAINT news_budget_actual_state CHECK (actual_usd IS NULL OR state = 'SETTLED'),
	CONSTRAINT news_budget_run_fk FOREIGN KEY (run_id, user_id) REFERENCES public.news_collection_runs (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX news_budget_month_idx ON public.news_budget_reservations (created_at);
--> statement-breakpoint
CREATE FUNCTION public.twins_news_budget_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'budget reservations are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.run_id <> OLD.run_id OR NEW.user_id <> OLD.user_id OR NEW.reserved_usd <> OLD.reserved_usd OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'a reservation keeps its run, owner, amount and time' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.state <> 'RESERVED' AND (NEW.state <> OLD.state OR NEW.actual_usd IS DISTINCT FROM OLD.actual_usd) THEN RAISE EXCEPTION 'a settled or released reservation is final' USING ERRCODE = 'check_violation'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER news_budget_guard BEFORE UPDATE OR DELETE ON public.news_budget_reservations FOR EACH ROW EXECUTE FUNCTION public.twins_news_budget_guard();
--> statement-breakpoint
-- Reserve. Returns RESERVED | ALREADY (this run already holds a reservation) | EXCEEDED (it would pass the platform ceiling for the current UTC month) | DENIED (no bound user, or not the caller's run).
-- Committed spend this month = provider-reported actual cost of settled runs + the reserved cap of every run whose cost is not (yet) known: reserved-and-running, and settled without a reported cost.
CREATE FUNCTION public.twins_news_reserve_budget(p_run uuid, p_cap numeric, p_ceiling numeric) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	committed numeric;
	start_of_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
	IF uid IS NULL OR p_cap IS NULL OR p_cap < 0 OR p_ceiling IS NULL OR p_ceiling < 0 THEN RETURN 'DENIED'; END IF;
	IF NOT EXISTS (SELECT 1 FROM public.news_collection_runs WHERE id = p_run AND user_id = uid) THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_news_platform_budget'));
	IF EXISTS (SELECT 1 FROM public.news_budget_reservations WHERE run_id = p_run) THEN RETURN 'ALREADY'; END IF;
	SELECT COALESCE(SUM(CASE WHEN state = 'SETTLED' AND actual_usd IS NOT NULL THEN actual_usd WHEN state IN ('RESERVED', 'SETTLED') THEN reserved_usd ELSE 0 END), 0) INTO committed
		FROM public.news_budget_reservations WHERE created_at >= start_of_month;
	IF committed + p_cap > p_ceiling THEN RETURN 'EXCEEDED'; END IF;
	INSERT INTO public.news_budget_reservations (run_id, user_id, reserved_usd) VALUES (p_run, uid, p_cap);
	RETURN 'RESERVED';
END
$$;
--> statement-breakpoint
-- Settle or release the caller's own reservation. p_release = true: the run provably never started (RELEASED, frees the headroom). Otherwise SETTLED with the provider-reported cost, or with NULL (cost unknown: the reservation keeps counting at its cap).
-- Returns SETTLED | RELEASED | NOOP (not RESERVED any more: idempotent) | DENIED.
CREATE FUNCTION public.twins_news_settle_budget(p_run uuid, p_actual numeric, p_release boolean) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE uid uuid := public.twins_bound_user_id(); r record;
BEGIN
	IF uid IS NULL OR (p_actual IS NOT NULL AND p_actual < 0) THEN RETURN 'DENIED'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('twins_news_platform_budget'));
	SELECT * INTO r FROM public.news_budget_reservations WHERE run_id = p_run AND user_id = uid FOR UPDATE;
	IF NOT FOUND THEN RETURN 'DENIED'; END IF;
	IF r.state <> 'RESERVED' THEN RETURN 'NOOP'; END IF;
	IF p_release THEN UPDATE public.news_budget_reservations SET state = 'RELEASED', settled_at = now() WHERE run_id = p_run; RETURN 'RELEASED'; END IF;
	UPDATE public.news_budget_reservations SET state = 'SETTLED', actual_usd = p_actual, settled_at = now() WHERE run_id = p_run;
	RETURN 'SETTLED';
END
$$;
--> statement-breakpoint
-- Aggregate-only view of the platform month for display: no user, run or row is revealed.
CREATE FUNCTION public.twins_news_platform_usage() RETURNS TABLE (actual_usd numeric, reserved_usd numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT COALESCE(SUM(actual_usd) FILTER (WHERE state = 'SETTLED' AND actual_usd IS NOT NULL), 0),
	       COALESCE(SUM(reserved_usd) FILTER (WHERE state IN ('RESERVED', 'SETTLED') AND actual_usd IS NULL), 0)
	FROM public.news_budget_reservations WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AND public.twins_bound_user_id() IS NOT NULL;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_news_reserve_budget(uuid, numeric, numeric) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_news_settle_budget(uuid, numeric, boolean) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_news_platform_usage() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
	GRANT EXECUTE ON FUNCTION public.twins_news_reserve_budget(uuid, numeric, numeric), public.twins_news_settle_budget(uuid, numeric, boolean), public.twins_news_platform_usage() TO twins_app;
END IF; END $$;
--> statement-breakpoint
COMMENT ON TABLE public.news_budget_reservations IS 'Stage 10.5: platform-wide paid-run budget ledger. Touched only by the SECURITY DEFINER functions (global advisory lock); no runtime grant.';
