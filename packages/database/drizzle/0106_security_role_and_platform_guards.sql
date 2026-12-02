-- Phase C (2 Dec 2026), security audit docs/twins/audit/AUDIT_SECURITY.md, Category A items SE-13, SE-08 and SE-29. Details: docs/twins/PHASEC_SECURITY.md.
--
-- SE-13 (the 0105 bot doors let the API role bind any Telegram-linked trader). twins_bind_telegram_link takes two NON-SECRET identifiers (in a private chat the chat id equals the user id) and
-- twins_telegram_active_link_identities lists every pair, so any code or SQL running as the API role (twins_app) could act as any linked trader without that trader's session: a regression of F5
-- (migration 0049). The trader bot now runs on its OWN database role and pool (infrastructure/staging/trader-bot-role.sql, TWINS_TRADER_BOT_DATABASE_URL), and the API role loses every bot door:
--   the three 0105 doors (bind through a link, the link list with Telegram users, THE bot connection's sealed credential) and the three 0101 bot-only doors (redeem a one-time code from a chat,
--   the link of a chat, the plain link list). The role scripts grant them to the bot role only (app-role.sql revokes them from the role it is run for; trader-bot-role.sql grants them).
--   Revoked here too from a role named twins_app when it exists, so an upgraded database is closed even before the role scripts run again.
--
-- SE-08 (platform-wide policies: database enforcement of finding 1). emergency_position_policies (0098), management_policies (0099) and distribution_auto_release_policies (0100) had no RLS and no
-- guard, so any runtime transaction could append a version with any approved_by. A BEFORE INSERT guard now requires the transaction to be bound (twins_bound_user_id) to the PLATFORM OWNER
-- (twins_is_super_admin) and approved_by to be that same user. The tables stay append-only (their *_no_update_delete / *_no_truncate triggers are unchanged). The stores now bind the approving
-- user (withUser) before they insert.
--
-- SE-29 (platform tables writable by the runtime role without a database guard). Every writer was checked (docs/twins/PHASEC_SECURITY.md, SE-29):
--   event_blackout_windows  written only by the owner-run risk-control CLI (scripts/ops/risk-control.ts); feeds the risk gates
--   agent_definitions       written only by the worker's legacy agent engine (system role)
--   news_sources            written only by the worker's news / Telegram-news / crawl ingestion (system role)
--   strategy_playbooks, learning_versions   written only by the @twins/historical playbook functions, which no service or route calls today (tests and owner tools only)
-- A guard now lets a write through only when (a) the writing role is a SYSTEM-class role, i.e. it holds EXECUTE on twins_bind_system_user (the worker / scheduler role, and the database owner), or
-- (b) the transaction is bound to an ACTIVE ADMIN (event_blackout_windows: the PLATFORM OWNER, as it changes risk gating for everyone). The API role and the trader-bot role hold neither the system
-- door nor, unbound, an administrator, so an unbound or trader-bound API transaction can no longer insert, update or delete these rows. No existing writer is affected.
--
-- The new guards are invoker-rights triggers (as twins_ai_guard, 0077) with a fixed search_path; everything is schema-qualified. ENABLE ALWAYS: a session_replication_role change does not skip them.
-- None of these tables is a governed object (0081), so no baseline or alert changes.
-- PRECONDITIONS: 0105 applied. LOCKING: SHARE ROW EXCLUSIVE locks (CREATE TRIGGER) on the eight tables, held for the statement; no rewrite, no data change.
-- ROLLBACK (forward-only chain): a later migration drops the eight triggers and the two functions, and the role scripts of the previous commit re-grant the doors to the API role.
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
		REVOKE EXECUTE ON FUNCTION public.twins_bind_telegram_link(bigint, bigint), public.twins_telegram_active_link_identities(), public.twins_trader_bot_credential(),
			public.twins_telegram_link_redeem(text, bigint, bigint, text), public.twins_telegram_link_for_chat(bigint, bigint), public.twins_telegram_active_links() FROM twins_app;
	END IF;
END
$$;
--> statement-breakpoint
-- SE-08: only the platform owner, bound to the transaction, appends a platform-wide policy version, and only under their own id.
CREATE FUNCTION public.twins_platform_policy_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
BEGIN
	IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation'; END IF;
	IF uid IS NULL OR NOT coalesce(public.twins_is_super_admin(uid), false) THEN
		RAISE EXCEPTION 'only the platform owner, bound to this transaction, approves a new version of %', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF NEW.approved_by IS DISTINCT FROM uid THEN
		RAISE EXCEPTION 'approved_by must be the platform owner bound to this transaction' USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER emergency_position_policies_owner_guard BEFORE INSERT ON public.emergency_position_policies FOR EACH ROW EXECUTE FUNCTION public.twins_platform_policy_guard();
--> statement-breakpoint
CREATE TRIGGER management_policies_owner_guard BEFORE INSERT ON public.management_policies FOR EACH ROW EXECUTE FUNCTION public.twins_platform_policy_guard();
--> statement-breakpoint
CREATE TRIGGER distribution_auto_release_policies_owner_guard BEFORE INSERT ON public.distribution_auto_release_policies FOR EACH ROW EXECUTE FUNCTION public.twins_platform_policy_guard();
--> statement-breakpoint
ALTER TABLE public.emergency_position_policies ENABLE ALWAYS TRIGGER emergency_position_policies_owner_guard;
--> statement-breakpoint
ALTER TABLE public.management_policies ENABLE ALWAYS TRIGGER management_policies_owner_guard;
--> statement-breakpoint
ALTER TABLE public.distribution_auto_release_policies ENABLE ALWAYS TRIGGER distribution_auto_release_policies_owner_guard;
--> statement-breakpoint
-- SE-29: platform tables are written by a system-class role (the worker / scheduler role or the owner) or by a bound ACTIVE ADMIN (the blackout calendar: the platform owner).
CREATE FUNCTION public.twins_platform_table_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	uid uuid;
BEGIN
	-- a system-class role: it may bind a named user (twins_bind_system_user), which only the worker / scheduler role and the database owner can do; never the API or trader-bot role
	IF has_function_privilege(current_user, 'public.twins_bind_system_user(uuid)'::regprocedure, 'EXECUTE') THEN RETURN coalesce(NEW, OLD); END IF;
	uid := public.twins_bound_user_id();
	IF TG_TABLE_NAME = 'event_blackout_windows' THEN
		IF uid IS NOT NULL AND coalesce(public.twins_is_super_admin(uid), false) THEN RETURN coalesce(NEW, OLD); END IF;
		RAISE EXCEPTION 'only the platform owner (or the system role) writes the blackout calendar' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid AND u.role = 'ADMIN' AND u.is_active) THEN RETURN coalesce(NEW, OLD); END IF;
	RAISE EXCEPTION 'only an active administrator (or the system role) writes %', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER event_blackout_windows_platform_guard BEFORE INSERT OR UPDATE OR DELETE ON public.event_blackout_windows FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
CREATE TRIGGER agent_definitions_platform_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agent_definitions FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
CREATE TRIGGER news_sources_platform_guard BEFORE INSERT OR UPDATE OR DELETE ON public.news_sources FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
CREATE TRIGGER strategy_playbooks_platform_guard BEFORE INSERT OR UPDATE OR DELETE ON public.strategy_playbooks FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
CREATE TRIGGER learning_versions_platform_guard BEFORE INSERT OR UPDATE OR DELETE ON public.learning_versions FOR EACH ROW EXECUTE FUNCTION public.twins_platform_table_guard();
--> statement-breakpoint
ALTER TABLE public.event_blackout_windows ENABLE ALWAYS TRIGGER event_blackout_windows_platform_guard;
--> statement-breakpoint
ALTER TABLE public.agent_definitions ENABLE ALWAYS TRIGGER agent_definitions_platform_guard;
--> statement-breakpoint
ALTER TABLE public.news_sources ENABLE ALWAYS TRIGGER news_sources_platform_guard;
--> statement-breakpoint
ALTER TABLE public.strategy_playbooks ENABLE ALWAYS TRIGGER strategy_playbooks_platform_guard;
--> statement-breakpoint
ALTER TABLE public.learning_versions ENABLE ALWAYS TRIGGER learning_versions_platform_guard;
