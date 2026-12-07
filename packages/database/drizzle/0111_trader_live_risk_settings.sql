-- Per-trader LIVE risk settings (owner decision, 5 Dec 2026: per-trader live trading). Versioned and append-only (a change is a new version against the version the trader saw); owner-only.
-- No row = live limits NOT configured: a trader without limits is never effective LIVE (packages/brokers/src/activation.ts). Paper limits, paper risk policy and paper auto-execution are separate
-- and unchanged.
--   daily_loss_limit      rupees; once the day's realised + unrealised live loss reaches it, new live orders are refused for the rest of the day (cancelling is never blocked).
--   max_order_value       rupees; one live order's notional (price x quantity) may not exceed it.
--   max_open_positions    the number of open live positions after which a new opening order is refused.
--   market_orders_allowed default FALSE: only LIMIT and stop-limit orders are sent unless the trader turns market orders on.
--   live_auto_execute     default FALSE: every live order needs the trader's own confirmation of its exact terms unless the trader turns automatic execution on (and even then every limit applies).
--   default_lots          how many lots an automatic live order for an approved signal uses (1 to 50).
-- PRECONDITIONS. 0110 applied. LOCKING. New table only. ROLLBACK (forward-only): drop it; with no rows no trader is live.
--> statement-breakpoint
CREATE TABLE public.trader_live_risk_settings (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	version integer NOT NULL CONSTRAINT trader_live_risk_settings_version_check CHECK (version >= 1),
	daily_loss_limit numeric(14, 2) NOT NULL CONSTRAINT trader_live_risk_settings_loss_check CHECK (daily_loss_limit > 0 AND daily_loss_limit <= 100000000),
	max_order_value numeric(14, 2) NOT NULL CONSTRAINT trader_live_risk_settings_order_check CHECK (max_order_value > 0 AND max_order_value <= 1000000000),
	max_open_positions integer NOT NULL CONSTRAINT trader_live_risk_settings_positions_check CHECK (max_open_positions BETWEEN 1 AND 100),
	market_orders_allowed boolean NOT NULL DEFAULT false,
	live_auto_execute boolean NOT NULL DEFAULT false,
	default_lots integer NOT NULL DEFAULT 1 CONSTRAINT trader_live_risk_settings_lots_check CHECK (default_lots BETWEEN 1 AND 50),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT trader_live_risk_settings_version_unique UNIQUE (user_id, version)
);
--> statement-breakpoint
ALTER TABLE public.trader_live_risk_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_live_risk_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_live_risk_settings_owner_only ON public.trader_live_risk_settings USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TRIGGER trader_live_risk_settings_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_live_risk_settings FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_live_risk_settings_no_truncate BEFORE TRUNCATE ON public.trader_live_risk_settings FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
