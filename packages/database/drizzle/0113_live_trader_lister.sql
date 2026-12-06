-- The worker's list of traders it must reconcile (owner decision, 5 Dec 2026: per-trader live trading). Row-level security keeps every live table to its own trader, so the worker's
-- reconciliation and kill-switch cycle needs ONE door that names the traders to visit: every trader with a live order not yet final, or whose latest mode selection is LIVE.
-- SECURITY DEFINER, returns user ids ONLY (no order, terms or credential), bounded by p_limit. The worker then binds each trader (twins_bind_system_user) and reads that trader's own rows
-- under row-level security, as it does for paper. REVOKED from PUBLIC; granted ONLY to the system role (the worker's live reconciliation loop) when it exists; the API role never gets this cross-user lister (r2TenancySweep). infrastructure/staging/system-role.sql grants it on the next run too.
-- PRECONDITIONS. 0112 applied. ROLLBACK (forward-only): drop the function.
--> statement-breakpoint
CREATE FUNCTION public.twins_live_trader_users(p_limit integer) RETURNS TABLE (l_user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT u FROM (
		SELECT DISTINCT o.user_id AS u FROM public.live_orders o WHERE o.state IN ('SUBMITTING', 'UNKNOWN', 'OPEN', 'PARTIALLY_FILLED')
		UNION
		SELECT s.user_id FROM public.trader_trading_mode_selections s
		WHERE s.version = (SELECT max(s2.version) FROM public.trader_trading_mode_selections s2 WHERE s2.user_id = s.user_id) AND s.requested_mode = 'LIVE'
	) x ORDER BY u LIMIT least(greatest(p_limit, 1), 5000)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_live_trader_users(integer) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_system') THEN GRANT EXECUTE ON FUNCTION public.twins_live_trader_users(integer) TO twins_system; END IF;
END
$$;
