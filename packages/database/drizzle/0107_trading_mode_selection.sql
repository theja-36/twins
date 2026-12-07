-- Trading mode selection (owner requirement, 3 Dec 2026: a trader sees a clear choice between "Paper Trading" and "Live Trading"; a selection in the UI must NEVER enable live trading).
-- Two new tables, both append-only; nothing here changes paper execution, auto-execution, risk, sizing, fees, the kill switch or any approval rule:
--   trader_trading_mode_selections  a TRADER's own versioned mode selection (row-level security, owner only). The CHECK admits PAPER only: a LIVE selection cannot be stored at all, whoever
--                                   writes, until a later reviewed migration widens it after every live activation gate is met. No row = PAPER (the safe default). The API refuses a LIVE
--                                   request before it reaches the database and records the refusal in audit_events.
--   live_trading_authorisations     the PLATFORM OWNER's explicit live-trading authorisation record (one of the live activation gates). Platform-wide, no user_id, no row-level security;
--                                   a version is appended only by a transaction bound to the platform owner, under their own id (twins_platform_policy_guard, 0106). No route, screen or
--                                   process writes it in this change; with no row the gate is NOT_MET. Even an authorised row leaves every other gate NOT_MET, so the effective mode stays PAPER.
-- Both are append-only (trigger names end in _no_update_delete: the role script grants SELECT and INSERT).
-- PRECONDITIONS. 0106 applied (twins_platform_policy_guard). LOCKING. New tables only. ROLLBACK (forward-only): a later migration drops them; with no rows the behaviour is exactly the 0106 one.
--> statement-breakpoint
CREATE TABLE public.trader_trading_mode_selections (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	version integer NOT NULL CONSTRAINT trader_trading_mode_version_check CHECK (version >= 1),
	requested_mode text NOT NULL DEFAULT 'PAPER' CONSTRAINT trader_trading_mode_paper_only_check CHECK (requested_mode = 'PAPER'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT trader_trading_mode_version_unique UNIQUE (user_id, version)
);
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_trading_mode_selections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_trading_mode_selections_owner_only ON public.trader_trading_mode_selections USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE FUNCTION public.twins_trading_mode_next_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM pg_advisory_xact_lock(hashtextextended('trader_trading_mode_selections:' || NEW.user_id::text, 0));
	IF NEW.version <> coalesce((SELECT max(version) FROM public.trader_trading_mode_selections WHERE user_id = NEW.user_id), 0) + 1 THEN
		RAISE EXCEPTION 'trading mode selection version % is not the next version for this trader', NEW.version USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER trader_trading_mode_consecutive BEFORE INSERT ON public.trader_trading_mode_selections FOR EACH ROW EXECUTE FUNCTION public.twins_trading_mode_next_version();
--> statement-breakpoint
CREATE TRIGGER trader_trading_mode_selections_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_trading_mode_selections FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_trading_mode_selections_no_truncate BEFORE TRUNCATE ON public.trader_trading_mode_selections FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TABLE public.live_trading_authorisations (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version integer NOT NULL CONSTRAINT live_trading_authorisations_version_check CHECK (version >= 1),
	authorised boolean NOT NULL,
	approved_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	note text NOT NULL CONSTRAINT live_trading_authorisations_note_check CHECK (char_length(btrim(note)) BETWEEN 10 AND 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT live_trading_authorisations_version_unique UNIQUE (version)
);
--> statement-breakpoint
CREATE TRIGGER live_trading_authorisations_owner_guard BEFORE INSERT ON public.live_trading_authorisations FOR EACH ROW EXECUTE FUNCTION public.twins_platform_policy_guard();
--> statement-breakpoint
ALTER TABLE public.live_trading_authorisations ENABLE ALWAYS TRIGGER live_trading_authorisations_owner_guard;
--> statement-breakpoint
CREATE TRIGGER live_trading_authorisations_no_update_delete BEFORE UPDATE OR DELETE ON public.live_trading_authorisations FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER live_trading_authorisations_no_truncate BEFORE TRUNCATE ON public.live_trading_authorisations FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
