-- HAND-WRITTEN (R2 closure, decision D-R2-4: the login database boundary). FORWARD-ONLY: adds a door role and three SECURITY DEFINER functions; no table, row or existing function is changed.
--
-- WHY. Login looks a user up by e-mail before any identity exists, so the API's runtime role could SELECT users.password_hash for EVERY user, and wrote hashes with plain UPDATEs (R2 finding T-05). After this
-- migration the stored hash is reachable only through three narrow functions, owned by a least-privilege door role and executable only by the dedicated AUTHENTICATION role (infrastructure/staging/auth-role.sql).
-- The runtime roles (app-role.sql) lose every privilege on users.password_hash and on the doors; a runtime role that can still read the column refuses to start (packages/audit-chain checkAuthBoundary).
--
--   twins_auth_credential(email)              -> at most ONE row (user_id, password_hash, is_active) for an exact, already-normalised e-mail. No pattern, no list, no other column, nothing for a malformed input.
--   twins_auth_set_password(user_id, hash)    -> sets the hash of the user BOUND to the transaction only (a session's own password change); refuses any other user. Accepts only the scrypt envelope format.
--   twins_auth_rehash(user_id, expected, next)-> compare-and-swap for the upgrade on login (R1-B): changes the hash only while it still equals `expected`, so it is useless without already knowing the hash.
--
-- The door role twins_auth_door: NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOINHERIT, no members; it holds SELECT (id, email, password_hash, is_active) and UPDATE (password_hash, updated_at) on users and nothing else.
-- users has no row-level security, so the door bypasses nothing; it simply concentrates the only column a runtime process may no longer read. search_path is pinned to pg_catalog, pg_temp and every name is
-- schema-qualified. EXECUTE is revoked from PUBLIC and granted by the role scripts (the Stage 10.10 D-01 lesson: a migration cannot grant a role that is created later).
--
-- PRECONDITIONS. 0059 applied; the migrating role is a superuser or has CREATEROLE (as 0057). LOCKING. Catalogue changes only; no table lock beyond the GRANT. BACKFILL. None.
-- RECOVERY. One transaction. To reverse (not expected): DROP the three functions, REVOKE the door role's column privileges, DROP ROLE twins_auth_door, then re-grant the old runtime privileges by running
-- the previous app-role.sql.
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN RAISE EXCEPTION '0060: the migrating role must be a superuser or have CREATEROLE'; END IF;
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_auth_door') THEN CREATE ROLE twins_auth_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
	ELSE ALTER ROLE twins_auth_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT; END IF;
	IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.member WHERE m.roleid = 'twins_auth_door'::regrole AND x.rolname <> current_user) THEN RAISE EXCEPTION '0060: twins_auth_door must have no members other than the migrating role'; END IF;
	REVOKE ALL ON ALL TABLES IN SCHEMA public FROM twins_auth_door;
	GRANT USAGE ON SCHEMA public TO twins_auth_door;
END
$$;
--> statement-breakpoint
GRANT SELECT (id, email, password_hash, is_active) ON public.users TO twins_auth_door;
--> statement-breakpoint
GRANT UPDATE (password_hash, updated_at) ON public.users TO twins_auth_door;
--> statement-breakpoint
CREATE FUNCTION public.twins_auth_credential(p_email text) RETURNS TABLE (user_id uuid, password_hash text, is_active boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	-- exact match on the normalised form only: a non-normalised, empty, over-long or wildcard-shaped input returns nothing (it cannot be a stored e-mail, and nothing is ever matched by pattern)
	IF p_email IS NULL OR char_length(p_email) < 3 OR char_length(p_email) > 320 OR p_email <> lower(btrim(p_email)) OR position('@' in p_email) = 0 THEN RETURN; END IF;
	RETURN QUERY SELECT u.id, u.password_hash, u.is_active FROM public.users u WHERE u.email = p_email LIMIT 1;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_auth_set_password(p_user uuid, p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE bound uuid := public.twins_bound_user_id();
BEGIN
	IF bound IS NULL OR p_user IS NULL OR bound <> p_user THEN
		RAISE EXCEPTION 'twins_auth_set_password: only the user bound to this transaction may change their own password' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF p_hash IS NULL OR char_length(p_hash) > 512 OR p_hash !~ '^scrypt\$[0-9]{1,10}\$[0-9]{1,3}\$[0-9]{1,3}\$[A-Za-z0-9+/=]{8,128}\$[A-Za-z0-9+/=]{16,255}$' THEN
		RAISE EXCEPTION 'twins_auth_set_password: not a password hash envelope' USING ERRCODE = 'check_violation';
	END IF;
	UPDATE public.users SET password_hash = p_hash, updated_at = now() WHERE id = p_user;
	RETURN FOUND;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_auth_rehash(p_user uuid, p_expected text, p_next text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF p_user IS NULL OR p_expected IS NULL OR p_next IS NULL OR char_length(p_next) > 512 OR p_next !~ '^scrypt\$[0-9]{1,10}\$[0-9]{1,3}\$[0-9]{1,3}\$[A-Za-z0-9+/=]{8,128}\$[A-Za-z0-9+/=]{16,255}$' THEN RETURN false; END IF;
	-- one atomic statement: the row is rewritten only while it still holds the verified hash (a concurrent password change wins; without the current hash this changes nothing)
	UPDATE public.users SET password_hash = p_next, updated_at = now() WHERE id = p_user AND password_hash = p_expected;
	RETURN FOUND;
END
$$;
--> statement-breakpoint
ALTER FUNCTION public.twins_auth_credential(text) OWNER TO twins_auth_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_auth_set_password(uuid, text) OWNER TO twins_auth_door;
--> statement-breakpoint
ALTER FUNCTION public.twins_auth_rehash(uuid, text, text) OWNER TO twins_auth_door;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_auth_credential(text), public.twins_auth_set_password(uuid, text), public.twins_auth_rehash(uuid, text, text) FROM PUBLIC;
