-- Phase 10 step 44 (owner, 28 November 2026: "in admin, connecting Telegram asks for verification"). The trader Telegram bot (0101) is now connected in the Integration Hub instead of the
-- terminal: the platform owner adds a "Telegram signals bot" connection (provider telegram-signals) and pastes its @BotFather token, sealed in the vault like every hub credential. The API, the only
-- process holding the vault keys, asks this door which connection to run. ADDITIVE: one SECURITY DEFINER door; no table, column, policy or row changes.
--   twins_trader_bot_source()  the newest telegram-signals connection that is ENABLED, AUTHENTICATED and not disconnected, owned by an ACTIVE platform owner (twins_is_super_admin). Identifiers only
--                              (instance, owner, the active credential version); the sealed token is then read in the owner's own bound transaction, as every hub credential is.
-- Grants come from the role script (infrastructure/staging/app-role.sql). PRECONDITIONS. 0101 applied. ROLLBACK (forward-only chain): a later migration drops the door.
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_bot_source() RETURNS TABLE (r_instance uuid, r_user uuid, r_version integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT i.id, i.user_id, (SELECT max(c.version) FROM integration_credentials c WHERE c.instance_id = i.id AND c.status = 'ACTIVE')
	FROM integration_instances i
	WHERE i.provider_id = 'telegram-signals' AND i.disconnected_at IS NULL AND i.admin_state = 'ENABLED' AND i.auth_state = 'AUTHENTICATED' AND public.twins_is_super_admin(i.user_id)
		AND EXISTS (SELECT 1 FROM integration_credentials c WHERE c.instance_id = i.id AND c.status = 'ACTIVE')
	ORDER BY i.updated_at DESC, i.id
	LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_trader_bot_source() FROM PUBLIC;
