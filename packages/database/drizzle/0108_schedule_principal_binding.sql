-- Scheduled owner binding (final-audit completion, 4 Dec 2026; gaps B-18, I-8, I-9). The API's two schedules (the owner's Kite market feed during market hours, apps/api/src/integrations/
-- ownerFeedSchedule.ts, and RSS/Atom collection, apps/api/src/news/feedSchedule.ts) run INSIDE the API process but OUTSIDE any request. Every call they make is per-owner under row-level
-- security, so withUser has no session token to bind and falls back to twins_bind_system_user, which the API role may not call (F5, migration 0049: it fails closed with 42501). In production
-- that refused EVERY tick: `owner_feed.schedule.list_failed` and `news.feed_schedule.owner_failed` on every minute, no RSS collection ever, no scheduled Kite refresh and no sign-in reminder.
-- The fix keeps F5 intact. The schedules get their OWN small pool and role (twins_feed_schedule, infrastructure/staging/feed-schedule-role.sql, exactly as the trader bot got twins_trader_bot in 0106)
-- and ONE new door that binds ONLY a user the deployment named for that schedule:
--   twins_schedule_principals                          the allow-list: (user, purpose) pairs, purpose OWNER_FEED or NEWS_FEED. Nobody but the database owner reads or writes it (no grant, row-level
--                                                       security on, no policy). The role script syncs it from the deployment's switches (FEED_OWNER, NEWS_FEED_SCHEDULE_OWNERS) on every apply;
--                                                       the API can never add itself a principal.
--   twins_bind_schedule_principal(user, purpose)       binds that user for this transaction only when the pair is on the allow-list AND the account is ACTIVE; anything else binds nobody
--                                                       (insufficient_privilege). A transaction already bound to someone else is refused, exactly as the 0049 and 0105 doors. via = 'SCHEDULE'.
--   twins_txn_identity.via gains 'SCHEDULE' (its CHECK constraint is replaced; the table is UNLOGGED and holds only live transactions' identities).
-- A SCHEDULE binding is a person's binding for audit attribution: audit_events_insert (0105) already lets such a transaction append only rows whose actor is the bound owner (via <> 'SYSTEM').
-- The door is granted by the role script to twins_feed_schedule only (guarded by to_regprocedure); the API, platform, auth, system and trader-bot roles never receive it.
-- Financial risk policy impact: NO CHANGE (no risk, sizing, execution, approval or exit rule is touched; the schedules only collect market data and news, as switched on by the owner on 4 Dec).
-- PRECONDITIONS. 0105 applied (the via CHECK it replaces). LOCKING. ALTER TABLE on twins_txn_identity (ACCESS EXCLUSIVE on a tiny unlogged table, for the statement); one new table.
-- ROLLBACK (forward-only chain): a later migration drops the door and the table and restores the 0105 via CHECK (after no 'SCHEDULE' row remains, at most one transaction later).
--> statement-breakpoint
ALTER TABLE public.twins_txn_identity DROP CONSTRAINT twins_txn_identity_via_check;
--> statement-breakpoint
ALTER TABLE public.twins_txn_identity ADD CONSTRAINT twins_txn_identity_via_check CHECK (via IN ('SESSION', 'SYSTEM', 'TELEGRAM_LINK', 'SCHEDULE'));
--> statement-breakpoint
CREATE TABLE public.twins_schedule_principals (
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
	purpose text NOT NULL CONSTRAINT twins_schedule_principals_purpose_check CHECK (purpose IN ('OWNER_FEED', 'NEWS_FEED')),
	synced_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT twins_schedule_principals_pkey PRIMARY KEY (user_id, purpose)
);
--> statement-breakpoint
REVOKE ALL ON public.twins_schedule_principals FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE public.twins_schedule_principals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
COMMENT ON TABLE public.twins_schedule_principals IS '0108: the users the API schedules may act for (OWNER_FEED: the market feed owner; NEWS_FEED: the named news-feed owners). Written only by the role script, as the database owner.';
--> statement-breakpoint
CREATE FUNCTION public.twins_bind_schedule_principal(p_user uuid, p_purpose text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	prev uuid;
BEGIN
	IF p_user IS NULL OR p_purpose IS NULL OR NOT EXISTS (
		SELECT 1 FROM public.twins_schedule_principals sp JOIN public.users u ON u.id = sp.user_id AND u.is_active
		WHERE sp.user_id = p_user AND sp.purpose = p_purpose
	) THEN RAISE EXCEPTION 'twins_bind_schedule_principal: not a schedule principal' USING ERRCODE = 'insufficient_privilege'; END IF;
	prev := public.twins_bound_user_id();
	IF prev IS NOT NULL THEN
		IF prev = p_user THEN RETURN p_user; END IF; -- the same user again is a no-op; a different one is never allowed
		RAISE EXCEPTION 'twins_bind_schedule_principal: this transaction is already bound to another user' USING ERRCODE = 'insufficient_privilege';
	END IF;
	-- purge identities of finished transactions; SKIP LOCKED so two concurrent binders never wait on each other's deletes
	DELETE FROM public.twins_txn_identity WHERE ctid = ANY (ARRAY(SELECT t.ctid FROM public.twins_txn_identity t WHERE t.xid < pg_snapshot_xmin(pg_current_snapshot()) OR t.boot <> pg_postmaster_start_time() FOR UPDATE SKIP LOCKED));
	INSERT INTO public.twins_txn_identity (xid, user_id, via) VALUES (pg_current_xact_id(), p_user, 'SCHEDULE');
	RETURN p_user;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_bind_schedule_principal(uuid, text) FROM PUBLIC;
