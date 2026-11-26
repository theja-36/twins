-- Least-privilege Postgres role for the AUTHENTICATION path of the API (R2 closure, decision D-R2-4). Idempotent; run as the database OWNER after every migration, and after the role exists:
--     CREATE ROLE twins_auth LOGIN;   \password twins_auth        -- the password never appears in a command line, history or the repository
--   psql -v auth_role=twins_auth -f auth-role.sql
-- The API opens a SEPARATE, small pool with this role (TWINS_AUTH_DATABASE_URL) and uses it ONLY for the AuthService store: sign-in, sessions, password change, user creation and the admin role/active doors.
-- It is the only role that can execute the credential doors of migration 0060, the only role that can read or write user_sessions and auth_login_failures, and it can read no trading, integration,
-- legacy or user-owned table. It never reads users.password_hash directly: the hash is reachable only through twins_auth_credential (one exact e-mail -> one row), and written only through
-- twins_auth_set_password (the bound user's own change) and twins_auth_rehash (compare-and-swap). The ordinary runtime roles (app-role.sql) hold none of this.
SELECT set_config('twins.auth_role', :'auth_role', false);
ALTER ROLE :"auth_role" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE :"auth_role" SET statement_timeout = '15s';
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"auth_role";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"auth_role";
REVOKE ALL ON SCHEMA public FROM :"auth_role";
GRANT USAGE ON SCHEMA public TO :"auth_role";
-- users: every column EXCEPT password_hash (profile, role and active flag for the session's principal and the admin rules); no write at all (role/active/creation go through the doors)
GRANT SELECT (id, email, display_name, role, is_active, created_at, updated_at) ON users TO :"auth_role";
-- sessions and the failure log: the AuthService store is their only reader and writer
GRANT SELECT, INSERT ON user_sessions TO :"auth_role";
GRANT UPDATE (expires_at, last_seen_at, revoked_at) ON user_sessions TO :"auth_role";
GRANT SELECT, INSERT ON auth_login_failures TO :"auth_role";
-- the security audit of sign-ins, failures, logouts and password changes (append-only, hash-chained)
-- G-19 (0087): APPEND only. The role never reads the audit trail (administrators read it through the runtime role, under row-level security); the chain trigger runs as its owner
REVOKE SELECT ON audit_events FROM :"auth_role";
GRANT INSERT ON audit_events TO :"auth_role";
-- the doors: the three credential doors (0060), user creation and the admin role/active doors (0040), the failure-log purge, and session binding for the admin doors' withUser
REVOKE ALL ON FUNCTION twins_auth_credential(text), twins_auth_set_password(uuid, text), twins_auth_rehash(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION twins_auth_credential(text), twins_auth_set_password(uuid, text), twins_auth_rehash(uuid, text, text) TO :"auth_role";
GRANT EXECUTE ON FUNCTION twins_create_user(text, text, text, text, uuid), twins_set_user_role(uuid, uuid, text), twins_set_user_active(uuid, uuid, boolean), twins_clear_login_failures(text) TO :"auth_role";
GRANT EXECUTE ON FUNCTION twins_bind_session(text) TO :"auth_role";
-- D28 (migration 0071): the session's principal carries SUPER_ADMIN when the administrator holds the platform-owner flag; read through this definer function only. Granted whenever it exists.
-- D30 (migration 0072): an invited person reads the e-mail their open link was made for, and accepts it (creating their own TRADER account). Granted whenever they exist.
DO $$ BEGIN IF to_regprocedure('public.twins_invitation_accept(text, text, text)') IS NOT NULL THEN EXECUTE format('GRANT EXECUTE ON FUNCTION twins_invitation_lookup(text), twins_invitation_accept(text, text, text) TO %I', current_setting('twins.auth_role')); END IF; END $$;
DO $$ BEGIN IF to_regprocedure('public.twins_is_super_admin(uuid)') IS NOT NULL THEN EXECUTE format('GRANT EXECUTE ON FUNCTION twins_is_super_admin(uuid) TO %I', current_setting('twins.auth_role')); END IF; END $$;
-- D34-D38 (migration 0074): the one-time setup, registration with an invitation and an e-mail code, and password recovery. Each is a SECURITY DEFINER door over a table this role cannot read
-- (platform_setup, auth_challenges: forced row-level security, no policy). The Trader ID and the e-mail-verified time are readable (the account's own public facts). Granted whenever they exist.
DO $$ BEGIN IF to_regprocedure('public.twins_registration_complete(uuid, text)') IS NOT NULL THEN
	EXECUTE format('GRANT EXECUTE ON FUNCTION twins_setup_open(), twins_setup_complete(text, text, text, text), twins_registration_start(uuid, text, text, text, text, text, text, timestamptz), twins_registration_resend(uuid, text, timestamptz), twins_registration_complete(uuid, text), twins_password_reset_start(uuid, text, text, timestamptz), twins_password_reset_lookup(text), twins_password_reset_complete(text, text) TO %I', current_setting('twins.auth_role'));
	EXECUTE format('GRANT SELECT (trader_code, email_verified_at) ON users TO %I', current_setting('twins.auth_role'));
END IF; END $$;
REVOKE EXECUTE ON FUNCTION twins_bind_system_user(uuid) FROM :"auth_role";
-- D41-D46 (migration 0075): trader and administrator account requests, the administrator request's e-mail code, and trader sign-in with Admin ID, Trader ID and Access Code. Doors over
-- account_requests (forced row-level security, no policy); the Access Code's hash is compared inside the door and never read. Granted whenever they exist.
DO $$ BEGIN IF to_regprocedure('public.twins_trader_access_check(text, text, text)') IS NOT NULL THEN
	EXECUTE format('GRANT EXECUTE ON FUNCTION twins_trader_request_create(uuid, text, text, text), twins_admin_request_create(uuid, text, text, text, text, timestamptz), twins_admin_request_resend(uuid, text, timestamptz), twins_admin_request_verify(uuid, text, uuid), twins_trader_access_check(text, text, text) TO %I', current_setting('twins.auth_role'));
	EXECUTE format('GRANT SELECT (admin_code, owner_admin_id, access_code_issued_at) ON users TO %I', current_setting('twins.auth_role'));
END IF; END $$;
