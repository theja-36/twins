-- Least-privilege Postgres role for the TRADER TELEGRAM BOT loop inside the API process (Phase C, security audit SE-13, migration 0106). Idempotent; run as the database OWNER after every
-- migration, AFTER app-role.sql for the SAME role (app-role.sql revokes everything first, gives the role the runtime role's row-level-secured table grants, and revokes the bot doors):
--     CREATE ROLE twins_trader_bot LOGIN;   \password twins_trader_bot      -- the password never appears in a command line, history or the repository
--     psql -v app_role=twins_trader_bot -f app-role.sql
--     psql -v trader_bot_role=twins_trader_bot -f trader-bot-role.sql
-- The API opens a SEPARATE, small pool with this role (TWINS_TRADER_BOT_DATABASE_URL) and uses it ONLY for the bot loop (apps/api/src/traderBot.ts via superviseTraderBot): no HTTP route uses it.
--
-- WHY. The bot runs outside any request, so it holds no session token; it binds a trader only through that trader's ACTIVE Telegram link (twins_bind_telegram_link: chat AND Telegram user). Those
-- two identifiers are not secret and the outbound pass must list them, so whoever holds these doors can act as any linked trader. Before 0106 the API role held them, which let any SQL running as the
-- API role (an injection on an HTTP route, say) bind any linked trader without a session (a regression of F5, migration 0049). Now only this role holds them.
--
-- What it can do:
--   * the bot doors: redeem a one-time link code from a private chat (0101), the link of a chat for its own Telegram user (0101), the active links with their Telegram user (0105), which hub
--     connection runs the bot (0102), THE bot connection's sealed credential and nothing else (0105), and bind a trader through that trader's active link (0105);
--   * bound as a linked TRADER: the same row-level-secured reads and writes as that trader's own session (the inbox redemption, the approval service and the paper execution request), from
--     app-role.sql. It can never bind an administrator (the link door binds active TRADER accounts only), so the administrator doors it inherits from app-role.sql refuse it.
-- What it can NOT do (beyond what app-role.sql already refuses):
--   * bind a session token (twins_bind_session) or name a user (twins_bind_system_user): its ONLY identity proof is a Telegram link;
--   * read or write any stored credential directly (integration_credentials, telegram_connections), or reach another sealed credential through a door (the OpenRouter gateway door, the Telegram
--     webhook lookup / record doors).
SELECT set_config('twins.trader_bot_role', :'trader_bot_role', false);
ALTER ROLE :"trader_bot_role" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE :"trader_bot_role" SET statement_timeout = '30s';
-- its only identity proof is a trader's Telegram link
REVOKE EXECUTE ON FUNCTION twins_bind_session(text), twins_bind_system_user(uuid) FROM :"trader_bot_role";
-- no stored credential, directly or through another door
REVOKE ALL ON integration_credentials FROM :"trader_bot_role";
DO $$
DECLARE r text := current_setting('twins.trader_bot_role');
BEGIN
	IF to_regclass('public.telegram_connections') IS NOT NULL THEN EXECUTE format('REVOKE ALL ON telegram_connections FROM %I', r); END IF;
	IF to_regprocedure('public.twins_ai_gateway()') IS NOT NULL THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION twins_ai_gateway() FROM %I', r); END IF;
	IF to_regprocedure('public.twins_telegram_webhook_lookup(text)') IS NOT NULL THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION twins_telegram_webhook_lookup(text), twins_telegram_webhook_record(text, bigint, text) FROM %I', r); END IF;
	-- the bot doors (0101, 0102, 0105), granted whenever they exist
	IF to_regprocedure('public.twins_telegram_link_redeem(text, bigint, bigint, text)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_telegram_link_redeem(text, bigint, bigint, text), twins_telegram_link_for_chat(bigint, bigint) TO %I', r);
	END IF;
	IF to_regprocedure('public.twins_trader_bot_source()') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_trader_bot_source() TO %I', r);
	END IF;
	IF to_regprocedure('public.twins_bind_telegram_link(bigint, bigint)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_bind_telegram_link(bigint, bigint), twins_telegram_active_link_identities(), twins_trader_bot_credential() TO %I', r);
	END IF;
END
$$;
