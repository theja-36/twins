-- Least-privilege Postgres role for the API's two SCHEDULES (final-audit completion, migration 0108; gaps B-18, I-8, I-9). Idempotent; run as the database OWNER after every migration,
-- AFTER app-role.sql for the SAME role (app-role.sql revokes everything first, gives the role the runtime role's row-level-secured table grants, and revokes this role's door):
--     CREATE ROLE twins_feed_schedule LOGIN;   \password twins_feed_schedule   -- the password never appears in a command line, history or the repository
--     psql -v app_role=twins_feed_schedule -f app-role.sql
--     psql -v feed_schedule_role=twins_feed_schedule -v owner_feed_users=<uuid or empty> -v news_feed_users=<uuids, comma separated, or empty> -f feed-schedule-role.sql
-- The API opens a SEPARATE, small pool with this role (TWINS_FEED_SCHEDULE_DATABASE_URL) and uses it ONLY for the owner market-feed schedule (apps/api/src/integrations/ownerFeedSchedule.ts) and
-- the RSS/Atom collection schedule (apps/api/src/news/feedSchedule.ts): no HTTP route uses it.
--
-- WHY. Both schedules run inside the API process but outside any request, so they hold no session token. Before 0108 every call fell back to twins_bind_system_user, which the API role may not
-- call (F5, migration 0049), so in production every tick was refused (owner_feed.schedule.list_failed / news.feed_schedule.owner_failed). Giving the API role a way to name a user would undo F5;
-- instead this role's ONLY identity proof is the allow-list below, which the deployment's switches decide (FEED_OWNER -> OWNER_FEED, NEWS_FEED_SCHEDULE_OWNERS -> NEWS_FEED) and only the database
-- owner writes (this script, on every apply).
--
-- What it can do:
--   * bind, for one transaction, a user on the allow-list for THAT purpose whose account is ACTIVE (twins_bind_schedule_principal); bound as that owner: the same row-level-secured reads and writes
--     as that owner's own session (their hub connections, collection runs, news evidence, the feed refresh), from app-role.sql.
-- What it can NOT do (beyond what app-role.sql already refuses):
--   * bind a session token (twins_bind_session), name an arbitrary user (twins_bind_system_user) or bind through a Telegram link (app-role.sql already revokes the bot doors);
--   * read or change the allow-list (app-role.sql gives no grant on twins_schedule_principals; this script writes it as the owner).
SELECT set_config('twins.feed_schedule_role', :'feed_schedule_role', false);
SELECT set_config('twins.schedule_owner_feed', :'owner_feed_users', false);
SELECT set_config('twins.schedule_news_feed', :'news_feed_users', false);
ALTER ROLE :"feed_schedule_role" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE :"feed_schedule_role" SET statement_timeout = '30s';
-- its only identity proof is the schedule allow-list
REVOKE EXECUTE ON FUNCTION twins_bind_session(text), twins_bind_system_user(uuid) FROM :"feed_schedule_role";
DO $$
DECLARE
	r text := current_setting('twins.feed_schedule_role');
	uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
	owner_feed text[] := coalesce(string_to_array(nullif(btrim(lower(current_setting('twins.schedule_owner_feed'))), ''), ','), ARRAY[]::text[]);
	news_feed text[] := coalesce(string_to_array(nullif(btrim(lower(current_setting('twins.schedule_news_feed'))), ''), ','), ARRAY[]::text[]);
	v text;
	unknown integer;
BEGIN
	IF to_regprocedure('public.twins_bind_schedule_principal(uuid, text)') IS NULL OR to_regclass('public.twins_schedule_principals') IS NULL THEN
		RAISE NOTICE 'feed-schedule-role: migration 0108 not applied yet; nothing granted';
		RETURN;
	END IF;
	-- fail closed on a malformed list (the deployment validates it too): nothing is changed
	IF cardinality(owner_feed) > 1 THEN RAISE EXCEPTION 'feed-schedule-role: owner_feed_users names at most one user (the market feed owner)'; END IF;
	IF cardinality(news_feed) > 10 THEN RAISE EXCEPTION 'feed-schedule-role: news_feed_users names at most 10 users'; END IF;
	FOREACH v IN ARRAY owner_feed || news_feed LOOP
		IF btrim(v) !~ uuid_re THEN RAISE EXCEPTION 'feed-schedule-role: % is not a user id (lower-case UUID)', btrim(v); END IF;
	END LOOP;
	EXECUTE format('GRANT EXECUTE ON FUNCTION twins_bind_schedule_principal(uuid, text) TO %I', r);
	-- the allow-list is exactly the deployment's switches: rows for users no longer named are removed on every apply
	DELETE FROM public.twins_schedule_principals;
	INSERT INTO public.twins_schedule_principals (user_id, purpose)
		SELECT u.id, 'OWNER_FEED' FROM public.users u WHERE u.id::text = ANY (SELECT btrim(x) FROM unnest(owner_feed) x)
		UNION
		SELECT u.id, 'NEWS_FEED' FROM public.users u WHERE u.id::text = ANY (SELECT btrim(x) FROM unnest(news_feed) x);
	SELECT count(*) INTO unknown FROM (SELECT DISTINCT btrim(x) AS id FROM unnest(owner_feed || news_feed) x) w WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = w.id);
	IF unknown > 0 THEN RAISE WARNING 'feed-schedule-role: % named user id(s) do not exist; they bind nobody', unknown; END IF;
END
$$;
