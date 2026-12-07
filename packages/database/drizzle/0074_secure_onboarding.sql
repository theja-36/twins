-- Owner directive "Secure authentication, admin registration & trader invitation system" (20 November 2026). Decisions D34-D40 in docs/twins/AUTH_ONBOARDING_2026-11-20.md.
--   1. users.email_verified_at, users.trader_code    a verified e-mail (set by an e-mail challenge or a password reset) and the unique, public Trader ID of a TRADER (TRD-XXXX-XXXX, Crockford base32,
--                                                     generated in the database). Existing traders receive one here. Neither is a secret; no runtime role writes either column.
--   2. trader_invitations: role, trader_code, ...     one invitation table for both roles. An ADMIN invitation is made only by a SUPER_ADMIN and is valid only while its maker still is one. A TRADER
--                                                     invitation carries the invitee's Trader ID. The secret is a one-time invitation CODE (80 random bits); only its SHA-256 is stored (token_hash).
--                                                     failed_attempts counts wrong details and wrong e-mail codes across every registration attempt (NIST SP 800-63B-4: a new code never resets it).
--   3. platform_setup                                 the ONE-TIME first-administrator setup: an operator-issued setup code (hash only), at most 5 tries; once completed it can never reopen.
--   4. auth_challenges                                e-mail challenges: REGISTER (a 6-digit code, 10 minutes, the pending password hash) and RESET (a 256-bit link token, at most 60 minutes).
--   5. trader_policies.max_capital                    an administrator's ceiling on a trader's OWN declared capital (only ever tightens: distribution withholds while the trader's capital is above it).
-- Every write is a SECURITY DEFINER door that checks its caller and writes an audit event; the new tables have forced row-level security and no policy, so no runtime role reads or writes them.
-- The retired D30 link path (twins_invitation_create / _lookup / _accept) answers NULL: it created accounts without e-mail verification. Existing rows are unchanged.
-- Rollback (forward-only chain): a later migration drops the two tables, the new columns and functions, and restores the 0071/0072 bodies (kept in those files).

ALTER TABLE public.users ADD COLUMN email_verified_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.users ADD COLUMN trader_code text CONSTRAINT users_trader_code_check CHECK (trader_code IS NULL OR trader_code ~ '^TRD-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$');
--> statement-breakpoint
CREATE UNIQUE INDEX users_trader_code_unique ON public.users (trader_code) WHERE trader_code IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.trader_invitations ADD COLUMN role text NOT NULL DEFAULT 'TRADER' CONSTRAINT trader_invitations_role_check CHECK (role IN ('TRADER', 'ADMIN'));
--> statement-breakpoint
ALTER TABLE public.trader_invitations ADD COLUMN trader_code text CONSTRAINT trader_invitations_trader_code_check CHECK (trader_code IS NULL OR (role = 'TRADER' AND trader_code ~ '^TRD-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'));
--> statement-breakpoint
ALTER TABLE public.trader_invitations ADD COLUMN failed_attempts integer NOT NULL DEFAULT 0 CONSTRAINT trader_invitations_failed_check CHECK (failed_attempts BETWEEN 0 AND 1000);
--> statement-breakpoint
ALTER TABLE public.trader_invitations ADD COLUMN email_sent_at timestamp with time zone;
--> statement-breakpoint
ALTER TABLE public.trader_invitations ADD COLUMN replaced_by uuid REFERENCES public.trader_invitations (id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.trader_policies ADD COLUMN max_capital numeric CONSTRAINT trader_policies_max_capital_check CHECK (max_capital IS NULL OR max_capital > 0);
--> statement-breakpoint
-- A Trader ID: 'TRD-' and 8 Crockford base32 characters (40 random bits from gen_random_uuid, skipping the version and variant bytes), unique across accounts and invitations.
CREATE FUNCTION public.twins_new_trader_code() RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
	b bytea;
	c text;
	i integer;
	tries integer := 0;
BEGIN
	LOOP
		b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
		c := '';
		FOREACH i IN ARRAY ARRAY[0, 1, 2, 3, 4, 5, 10, 11] LOOP c := c || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); END LOOP;
		c := 'TRD-' || substr(c, 1, 4) || '-' || substr(c, 5, 4);
		IF NOT EXISTS (SELECT 1 FROM users WHERE trader_code = c) AND NOT EXISTS (SELECT 1 FROM trader_invitations WHERE trader_code = c) THEN RETURN c; END IF;
		tries := tries + 1;
		IF tries >= 20 THEN RAISE EXCEPTION 'twins_new_trader_code: no free code' USING ERRCODE = 'unique_violation'; END IF;
	END LOOP;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
	u record;
BEGIN
	FOR u IN SELECT id FROM public.users WHERE role = 'TRADER' AND trader_code IS NULL ORDER BY created_at, id LOOP
		UPDATE public.users SET trader_code = public.twins_new_trader_code() WHERE id = u.id;
	END LOOP;
END
$$;
--> statement-breakpoint
CREATE TABLE public.platform_setup (
	id smallint PRIMARY KEY CONSTRAINT platform_setup_singleton CHECK (id = 1),
	code_hash text CONSTRAINT platform_setup_code_check CHECK (code_hash IS NULL OR code_hash ~ '^[0-9a-f]{64}$'),
	code_expires_at timestamp with time zone,
	code_attempts integer NOT NULL DEFAULT 0 CONSTRAINT platform_setup_attempts_check CHECK (code_attempts BETWEEN 0 AND 100),
	completed_at timestamp with time zone,
	completed_user_id uuid REFERENCES public.users (id) ON DELETE RESTRICT,
	CONSTRAINT platform_setup_code_pair CHECK ((code_hash IS NULL) = (code_expires_at IS NULL)),
	CONSTRAINT platform_setup_completed_pair CHECK ((completed_at IS NULL) = (completed_user_id IS NULL)),
	CONSTRAINT platform_setup_closed_no_code CHECK (completed_at IS NULL OR code_hash IS NULL)
);
--> statement-breakpoint
-- One time: a completed setup is never reopened or forgotten, by anyone (a superuser would have to disable this trigger, which the DDL audit records).
CREATE FUNCTION public.twins_platform_setup_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'platform_setup is never deleted' USING ERRCODE = 'integrity_constraint_violation'; END IF;
	IF OLD.completed_at IS NOT NULL AND (NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.completed_user_id IS DISTINCT FROM OLD.completed_user_id) THEN
		RAISE EXCEPTION 'the initial setup is complete and cannot be reopened' USING ERRCODE = 'integrity_constraint_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER platform_setup_one_time BEFORE UPDATE OR DELETE ON public.platform_setup FOR EACH ROW EXECUTE FUNCTION public.twins_platform_setup_guard();
--> statement-breakpoint
CREATE TRIGGER platform_setup_no_truncate BEFORE TRUNCATE ON public.platform_setup FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.platform_setup ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.platform_setup FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY platform_setup_none ON public.platform_setup FOR SELECT USING (false);
--> statement-breakpoint
-- An instance that already has an administrator has completed its setup (by the owner-run admin-init): it is closed from the start.
INSERT INTO public.platform_setup (id, completed_at, completed_user_id)
	SELECT 1, CASE WHEN a.id IS NULL THEN NULL ELSE now() END, a.id FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT id FROM public.users WHERE role = 'ADMIN' ORDER BY created_at, id LIMIT 1) a ON true;
--> statement-breakpoint
CREATE TABLE public.auth_challenges (
	id uuid PRIMARY KEY,
	purpose text NOT NULL CONSTRAINT auth_challenges_purpose_check CHECK (purpose IN ('REGISTER', 'RESET')),
	email text NOT NULL CONSTRAINT auth_challenges_email_check CHECK (email = lower(btrim(email)) AND char_length(email) BETWEEN 3 AND 254),
	invitation_id uuid REFERENCES public.trader_invitations (id) ON DELETE RESTRICT,
	user_id uuid REFERENCES public.users (id) ON DELETE RESTRICT,
	password_hash text CONSTRAINT auth_challenges_hash_check CHECK (password_hash IS NULL OR char_length(password_hash) BETWEEN 20 AND 400),
	display_name text CONSTRAINT auth_challenges_name_check CHECK (display_name IS NULL OR char_length(btrim(display_name)) BETWEEN 1 AND 80),
	secret_hash text NOT NULL CONSTRAINT auth_challenges_secret_check CHECK (secret_hash ~ '^[0-9a-f]{64}$'),
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	expires_at timestamp with time zone NOT NULL,
	sends integer NOT NULL DEFAULT 1 CONSTRAINT auth_challenges_sends_check CHECK (sends BETWEEN 1 AND 20),
	last_sent_at timestamp with time zone NOT NULL DEFAULT now(),
	attempts integer NOT NULL DEFAULT 0 CONSTRAINT auth_challenges_attempts_check CHECK (attempts BETWEEN 0 AND 100),
	consumed_at timestamp with time zone,
	CONSTRAINT auth_challenges_secret_unique UNIQUE (secret_hash),
	CONSTRAINT auth_challenges_window_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '2 hours'),
	CONSTRAINT auth_challenges_shape_check CHECK ((purpose = 'REGISTER' AND invitation_id IS NOT NULL AND user_id IS NULL) OR (purpose = 'RESET' AND user_id IS NOT NULL AND invitation_id IS NULL AND password_hash IS NULL AND display_name IS NULL))
);
--> statement-breakpoint
CREATE INDEX auth_challenges_invitation_idx ON public.auth_challenges (invitation_id) WHERE invitation_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX auth_challenges_user_idx ON public.auth_challenges (user_id, created_at) WHERE user_id IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER auth_challenges_no_delete BEFORE DELETE ON public.auth_challenges FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER auth_challenges_no_truncate BEFORE TRUNCATE ON public.auth_challenges FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.auth_challenges ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.auth_challenges FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY auth_challenges_none ON public.auth_challenges FOR SELECT USING (false);
--> statement-breakpoint
-- twins_create_user: every 0071 rule kept. Two additions: (1) the first administrator (no actor) is possible only while the ONE-TIME setup is open (no ADMIN at all, active or not, and the setup not
-- completed), serialised on the setup row, and creating it completes the setup; (2) a TRADER receives a Trader ID.
CREATE OR REPLACE FUNCTION public.twins_create_user(p_email text, p_hash text, p_name text, p_role text, p_actor uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	a record;
	nid uuid := gen_random_uuid();
	first_admin boolean := false;
BEGIN
	IF p_role NOT IN ('ADMIN', 'TRADER') THEN RAISE EXCEPTION 'twins_create_user: unknown role' USING ERRCODE = 'check_violation'; END IF;
	IF p_role = 'ADMIN' THEN
		IF p_actor IS NULL THEN
			PERFORM 1 FROM platform_setup WHERE id = 1 FOR UPDATE;
			IF EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN') OR NOT EXISTS (SELECT 1 FROM platform_setup WHERE id = 1 AND completed_at IS NULL) THEN RAISE EXCEPTION 'twins_create_user: an administrator already exists' USING ERRCODE = 'insufficient_privilege'; END IF;
			first_admin := true;
		ELSE
			SELECT * INTO a FROM users WHERE id = p_actor;
			IF uid IS NULL OR uid <> p_actor OR NOT FOUND OR a.role <> 'ADMIN' OR NOT a.is_active THEN RAISE EXCEPTION 'twins_create_user: only an active administrator can create an administrator' USING ERRCODE = 'insufficient_privilege'; END IF;
			IF NOT public.twins_is_super_admin(p_actor) THEN RAISE EXCEPTION 'twins_create_user: only the platform owner (super-admin) can create an administrator' USING ERRCODE = 'insufficient_privilege'; END IF;
		END IF;
	END IF;
	IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN RETURN NULL; END IF;
	PERFORM set_config('twins.privilege_door', 'open', true);
	INSERT INTO users (id, email, password_hash, display_name, role, is_active, trader_code) VALUES (nid, p_email, p_hash, p_name, p_role, true, CASE WHEN p_role = 'TRADER' THEN public.twins_new_trader_code() END);
	PERFORM set_config('twins.privilege_door', '', true);
	IF first_admin THEN
		INSERT INTO platform_super_admins (user_id, granted_by) VALUES (nid, 'bootstrap: first administrator');
		UPDATE platform_setup SET completed_at = now(), completed_user_id = nid, code_hash = NULL, code_expires_at = NULL WHERE id = 1;
	END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), 'auth.user_created', 'user', nid, 'user', coalesce(p_actor::text, 'self'), jsonb_build_object('role', p_role, 'superAdmin', first_admin));
	RETURN nid;
END;
$$;
--> statement-breakpoint
-- twins_set_user_role: every 0071 rule kept; an account that becomes a TRADER receives a Trader ID if it has none.
CREATE OR REPLACE FUNCTION public.twins_set_user_role(p_actor uuid, p_target uuid, p_value text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	a record;
	t record;
BEGIN
	IF p_value NOT IN ('ADMIN', 'TRADER') THEN RAISE EXCEPTION 'twins_set_user_role: unknown role' USING ERRCODE = 'check_violation'; END IF;
	IF uid IS NULL OR uid <> p_actor OR p_actor = p_target THEN RETURN false; END IF;
	SELECT * INTO a FROM users WHERE id = p_actor;
	IF NOT FOUND OR a.role <> 'ADMIN' OR NOT a.is_active THEN RETURN false; END IF;
	SELECT * INTO t FROM users WHERE id = p_target FOR UPDATE;
	IF NOT FOUND THEN RETURN false; END IF;
	-- D28: promoting to, or demoting from, administrator is the platform owner's alone
	IF (t.role = 'ADMIN' OR p_value = 'ADMIN') AND NOT public.twins_is_super_admin(p_actor) THEN RETURN false; END IF;
	IF t.role = 'ADMIN' AND t.is_active AND p_value <> 'ADMIN' AND (SELECT count(*) FROM users WHERE role = 'ADMIN' AND is_active) <= 1 THEN RETURN false; END IF;
	PERFORM set_config('twins.privilege_door', 'open', true);
	UPDATE users SET role = p_value, updated_at = now(), trader_code = CASE WHEN p_value = 'TRADER' THEN coalesce(trader_code, public.twins_new_trader_code()) ELSE trader_code END WHERE id = p_target;
	PERFORM set_config('twins.privilege_door', '', true);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state) VALUES (gen_random_uuid(), 'auth.role_changed', 'user', p_target, 'user', p_actor::text, jsonb_build_object('role', t.role), jsonb_build_object('role', p_value));
	RETURN true;
END;
$$;
--> statement-breakpoint
-- ── first-administrator setup (one time) ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.twins_setup_open() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT NOT EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN') AND EXISTS (SELECT 1 FROM platform_setup WHERE id = 1 AND completed_at IS NULL)
$$;
--> statement-breakpoint
-- The OPERATOR issues a setup code (owner-run command; no runtime role may call this). A new code replaces the previous one and resets its tries. Valid at most 60 minutes.
CREATE FUNCTION public.twins_setup_issue_code(p_code_hash text, p_expires_at timestamptz) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' OR p_expires_at <= now() OR p_expires_at > now() + interval '60 minutes' THEN RETURN false; END IF;
	PERFORM 1 FROM platform_setup WHERE id = 1 FOR UPDATE;
	IF NOT public.twins_setup_open() THEN RETURN false; END IF;
	UPDATE platform_setup SET code_hash = p_code_hash, code_expires_at = p_expires_at, code_attempts = 0 WHERE id = 1;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.setup_code_issued', 'platform_setup', NULL, 'system', 'operator', jsonb_build_object('expiresAt', p_expires_at));
	RETURN true;
END;
$$;
--> statement-breakpoint
-- The setup page: the operator's code, then the first administrator (who becomes the SUPER_ADMIN through twins_create_user, which also closes the setup for good). At most 5 wrong codes per code.
CREATE FUNCTION public.twins_setup_complete(p_code_hash text, p_email text, p_hash text, p_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	s record;
	nid uuid;
BEGIN
	SELECT * INTO s FROM platform_setup WHERE id = 1 FOR UPDATE;
	IF NOT FOUND OR s.completed_at IS NOT NULL OR EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN') THEN RETURN NULL; END IF;
	IF s.code_hash IS NULL OR s.code_expires_at <= now() OR s.code_attempts >= 5 THEN RETURN NULL; END IF;
	IF s.code_hash <> p_code_hash THEN
		UPDATE platform_setup SET code_attempts = code_attempts + 1 WHERE id = 1;
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.setup_code_refused', 'platform_setup', NULL, 'system', 'anonymous', jsonb_build_object('attempt', s.code_attempts + 1));
		RETURN NULL;
	END IF;
	nid := public.twins_create_user(lower(btrim(p_email)), p_hash, nullif(btrim(coalesce(p_name, '')), ''), 'ADMIN', NULL);
	IF nid IS NULL THEN RETURN NULL; END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.setup_completed', 'user', nid, 'user', nid::text, jsonb_build_object('superAdmin', true));
	RETURN nid;
END;
$$;
--> statement-breakpoint
-- ── invitations (administrators) ────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Retired D30 doors: the link path created accounts without e-mail verification. They stay defined (grants unchanged) and answer NULL.
CREATE OR REPLACE FUNCTION public.twins_invitation_create(p_actor uuid, p_email text, p_name text, p_token_hash text, p_expires_at timestamptz) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT NULL::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.twins_invitation_lookup(p_token_hash text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT NULL::text
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.twins_invitation_accept(p_token_hash text, p_password_hash text, p_name text) RETURNS uuid LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT NULL::uuid
$$;
--> statement-breakpoint
-- An invitation: TRADER by any active administrator, ADMIN only by a SUPER_ADMIN. Never for an e-mail that has an account or an open invitation. Valid from 1 hour to 30 days.
-- A TRADER invitation carries a Trader ID: the one this e-mail was given before (kept across new invitations), else a new one.
CREATE FUNCTION public.twins_invitation_issue(p_actor uuid, p_email text, p_name text, p_role text, p_code_hash text, p_expires_at timestamptz) RETURNS TABLE (i_id uuid, i_trader_code text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	e text := lower(btrim(p_email));
	iid uuid;
	code text;
BEGIN
	IF p_role NOT IN ('TRADER', 'ADMIN') OR p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN; END IF;
	IF p_role = 'ADMIN' AND NOT public.twins_is_super_admin(p_actor) THEN RETURN; END IF;
	IF p_expires_at < now() + interval '50 minutes' OR p_expires_at > now() + interval '31 days' THEN RETURN; END IF;
	p_expires_at := least(p_expires_at, now() + interval '30 days'); -- the service asks for 1 hour to 30 days; a clock difference between the API host and the database never refuses it (the table allows 30 days)
	IF EXISTS (SELECT 1 FROM users WHERE email = e) THEN RETURN; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('trader_invitations:' || e));
	IF EXISTS (SELECT 1 FROM trader_invitations WHERE email = e AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()) THEN RETURN; END IF;
	UPDATE trader_invitations SET revoked_at = now(), revoked_by = p_actor WHERE email = e AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now();
	IF p_role = 'TRADER' THEN
		SELECT ti.trader_code INTO code FROM trader_invitations ti WHERE ti.email = e AND ti.trader_code IS NOT NULL ORDER BY ti.created_at DESC LIMIT 1;
		IF code IS NULL OR EXISTS (SELECT 1 FROM users WHERE trader_code = code) THEN code := public.twins_new_trader_code(); END IF;
	END IF;
	INSERT INTO trader_invitations (email, display_name, token_hash, created_by, expires_at, role, trader_code) VALUES (e, nullif(btrim(coalesce(p_name, '')), ''), p_code_hash, p_actor, p_expires_at, p_role, code) RETURNING id INTO iid;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), CASE WHEN p_role = 'ADMIN' THEN 'admin.invitation_created' ELSE 'trader.invitation_created' END, 'trader_invitation', iid, 'user', p_actor::text, jsonb_build_object('role', p_role, 'traderCode', code, 'expiresAt', p_expires_at));
	RETURN QUERY SELECT iid, code;
END;
$$;
--> statement-breakpoint
-- A new code for an invitation that was not accepted (open, expired or revoked): the old one is revoked and points to the new one, which keeps the e-mail, name, role and Trader ID.
CREATE FUNCTION public.twins_invitation_regenerate(p_actor uuid, p_id uuid, p_code_hash text, p_expires_at timestamptz) RETURNS TABLE (i_id uuid, i_trader_code text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	inv record;
	nid uuid;
	code text;
BEGIN
	IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' THEN RETURN; END IF;
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN; END IF;
	IF p_expires_at < now() + interval '50 minutes' OR p_expires_at > now() + interval '31 days' THEN RETURN; END IF;
	p_expires_at := least(p_expires_at, now() + interval '30 days'); -- the service asks for 1 hour to 30 days; a clock difference between the API host and the database never refuses it (the table allows 30 days)
	SELECT * INTO inv FROM trader_invitations WHERE id = p_id FOR UPDATE;
	IF NOT FOUND OR inv.accepted_at IS NOT NULL OR inv.replaced_by IS NOT NULL THEN RETURN; END IF;
	IF inv.role = 'ADMIN' AND NOT public.twins_is_super_admin(p_actor) THEN RETURN; END IF;
	IF EXISTS (SELECT 1 FROM users WHERE email = inv.email) THEN RETURN; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('trader_invitations:' || inv.email));
	IF EXISTS (SELECT 1 FROM trader_invitations WHERE email = inv.email AND id <> inv.id AND accepted_at IS NULL AND revoked_at IS NULL) THEN RETURN; END IF;
	IF inv.revoked_at IS NULL THEN UPDATE trader_invitations SET revoked_at = now(), revoked_by = p_actor WHERE id = inv.id; END IF;
	code := inv.trader_code;
	IF inv.role = 'TRADER' AND (code IS NULL OR EXISTS (SELECT 1 FROM users WHERE trader_code = code)) THEN code := public.twins_new_trader_code(); END IF;
	INSERT INTO trader_invitations (email, display_name, token_hash, created_by, expires_at, role, trader_code) VALUES (inv.email, inv.display_name, p_code_hash, p_actor, p_expires_at, inv.role, code) RETURNING id INTO nid;
	UPDATE trader_invitations SET replaced_by = nid WHERE id = inv.id;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state) VALUES (gen_random_uuid(), 'invitation.regenerated', 'trader_invitation', nid, 'user', p_actor::text, jsonb_build_object('previous', inv.id), jsonb_build_object('role', inv.role, 'traderCode', code, 'expiresAt', p_expires_at));
	RETURN QUERY SELECT nid, code;
END;
$$;
--> statement-breakpoint
-- twins_invitation_revoke: every 0072 rule kept; an ADMIN invitation is revoked only by a SUPER_ADMIN.
CREATE OR REPLACE FUNCTION public.twins_invitation_revoke(p_actor uuid, p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN false; END IF;
	UPDATE trader_invitations SET revoked_at = now(), revoked_by = p_actor WHERE id = p_id AND accepted_at IS NULL AND revoked_at IS NULL AND (role = 'TRADER' OR public.twins_is_super_admin(p_actor));
	IF NOT FOUND THEN RETURN false; END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) VALUES (gen_random_uuid(), 'trader.invitation_revoked', 'trader_invitation', p_id, 'user', p_actor::text);
	RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_invitation_mark_sent(p_actor uuid, p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN false; END IF;
	UPDATE trader_invitations SET email_sent_at = now() WHERE id = p_id AND accepted_at IS NULL AND revoked_at IS NULL;
	RETURN FOUND;
END;
$$;
--> statement-breakpoint
-- The administrators' list: never the code hash. ADMIN invitations only for a SUPER_ADMIN.
DROP FUNCTION public.twins_invitation_list(uuid);
--> statement-breakpoint
CREATE FUNCTION public.twins_invitation_list(p_actor uuid) RETURNS TABLE (i_id uuid, i_email text, i_name text, i_role text, i_trader_code text, i_created_by uuid, i_created_at timestamptz, i_expires_at timestamptz, i_accepted_at timestamptz, i_accepted_user_id uuid, i_revoked_at timestamptz, i_replaced_by uuid, i_email_sent_at timestamptz, i_failed_attempts integer) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	sa boolean;
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN; END IF;
	sa := public.twins_is_super_admin(p_actor);
	RETURN QUERY SELECT id, email, display_name, role, trader_code, created_by, created_at, expires_at, accepted_at, accepted_user_id, revoked_at, replaced_by, email_sent_at, failed_attempts
		FROM trader_invitations WHERE role = 'TRADER' OR sa ORDER BY created_at DESC, id LIMIT 500;
END;
$$;
--> statement-breakpoint
-- ── registration with an invitation (anonymous; the authentication role) ───────────────────────────────────────────────────────────────
-- Codes are issued for 10 minutes by the service; the doors accept up to 11 so that a small clock difference between the API host and the database never refuses a valid request.
-- Step 1: the invitation code, the Trader ID (TRADER invitations; none for ADMIN), the invited e-mail, a name and the new password hash. Every refusal of the details is 'INVALID' (the caller
-- cannot tell which detail was wrong); a refusal of matching details counts against the invitation. On success a REGISTER challenge holds a 6-digit e-mail code (its salted hash) for 10 minutes.
CREATE FUNCTION public.twins_registration_start(p_challenge uuid, p_trader_code text, p_code_hash text, p_email text, p_pw_hash text, p_name text, p_secret_hash text, p_expires_at timestamptz) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	inv record;
	e text := lower(btrim(coalesce(p_email, '')));
	tc text := upper(btrim(coalesce(p_trader_code, '')));
	n integer;
BEGIN
	IF p_expires_at <= now() OR p_expires_at > now() + interval '11 minutes' OR p_code_hash IS NULL OR p_secret_hash IS NULL OR p_pw_hash IS NULL THEN RETURN 'INVALID'; END IF;
	SELECT * INTO inv FROM trader_invitations WHERE token_hash = p_code_hash FOR UPDATE;
	IF NOT FOUND OR inv.accepted_at IS NOT NULL OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() THEN RETURN 'INVALID'; END IF;
	IF inv.failed_attempts >= 10 THEN RETURN 'LOCKED'; END IF;
	IF inv.email <> e OR (inv.role = 'TRADER' AND (inv.trader_code IS NULL OR inv.trader_code <> tc)) OR (inv.role = 'ADMIN' AND tc <> '') THEN
		UPDATE trader_invitations SET failed_attempts = failed_attempts + 1 WHERE id = inv.id;
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.registration_refused', 'trader_invitation', inv.id, 'system', 'anonymous', jsonb_build_object('reason', 'details_mismatch', 'failedAttempts', inv.failed_attempts + 1));
		RETURN CASE WHEN inv.failed_attempts + 1 >= 10 THEN 'LOCKED' ELSE 'INVALID' END;
	END IF;
	IF inv.role = 'ADMIN' AND NOT public.twins_is_super_admin(inv.created_by) THEN RETURN 'INVALID'; END IF;
	IF EXISTS (SELECT 1 FROM users WHERE email = e) THEN RETURN 'INVALID'; END IF;
	SELECT count(*) INTO n FROM auth_challenges WHERE invitation_id = inv.id AND created_at > now() - interval '1 hour';
	IF n >= 5 THEN RETURN 'TOO_MANY'; END IF;
	-- an earlier, unfinished registration for this invitation is closed: only the newest code can complete it
	UPDATE auth_challenges SET consumed_at = now(), password_hash = NULL WHERE invitation_id = inv.id AND consumed_at IS NULL;
	INSERT INTO auth_challenges (id, purpose, email, invitation_id, password_hash, display_name, secret_hash, expires_at) VALUES (p_challenge, 'REGISTER', e, inv.id, p_pw_hash, nullif(btrim(coalesce(p_name, '')), ''), p_secret_hash, p_expires_at);
	-- password hashes of registrations abandoned more than an hour ago are not kept
	UPDATE auth_challenges SET password_hash = NULL WHERE purpose = 'REGISTER' AND password_hash IS NOT NULL AND expires_at < now() - interval '1 hour';
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.registration_started', 'trader_invitation', inv.id, 'system', 'anonymous', jsonb_build_object('role', inv.role));
	RETURN 'STARTED';
END;
$$;
--> statement-breakpoint
-- A new e-mail code for an open registration: at most 5 sends, at least 60 seconds apart. Failed attempts stay on the invitation (a new code never resets them).
CREATE FUNCTION public.twins_registration_resend(p_challenge uuid, p_secret_hash text, p_expires_at timestamptz) RETURNS TABLE (r_status text, r_email text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	ch record;
	inv record;
BEGIN
	SELECT * INTO ch FROM auth_challenges WHERE id = p_challenge AND purpose = 'REGISTER' FOR UPDATE;
	IF NOT FOUND OR ch.consumed_at IS NOT NULL OR ch.expires_at <= now() OR ch.password_hash IS NULL OR p_secret_hash IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '11 minutes' OR p_expires_at > ch.created_at + interval '2 hours' THEN
		RETURN QUERY SELECT 'INVALID'::text, NULL::text; RETURN;
	END IF;
	SELECT * INTO inv FROM trader_invitations WHERE id = ch.invitation_id;
	IF inv.accepted_at IS NOT NULL OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() OR inv.failed_attempts >= 10 THEN RETURN QUERY SELECT 'INVALID'::text, NULL::text; RETURN; END IF;
	IF ch.sends >= 5 OR ch.last_sent_at > now() - interval '60 seconds' THEN RETURN QUERY SELECT 'TOO_SOON'::text, NULL::text; RETURN; END IF;
	UPDATE auth_challenges SET secret_hash = p_secret_hash, expires_at = p_expires_at, sends = sends + 1, last_sent_at = now() WHERE id = ch.id;
	RETURN QUERY SELECT 'SENT'::text, ch.email;
END;
$$;
--> statement-breakpoint
-- Step 2: the e-mail code. One transaction, both rows locked: the account is created with the INVITATION's role (never the caller's), the verified e-mail and the Trader ID, the invitation is spent
-- and the challenge consumed. Concurrent attempts serialise on the challenge and the invitation, so an invitation creates at most one account.
CREATE FUNCTION public.twins_registration_complete(p_challenge uuid, p_secret_hash text) RETURNS TABLE (r_status text, r_user uuid, r_email text, r_role text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	ch record;
	inv record;
	nid uuid := gen_random_uuid();
BEGIN
	SELECT * INTO ch FROM auth_challenges WHERE id = p_challenge AND purpose = 'REGISTER' FOR UPDATE;
	IF NOT FOUND OR ch.consumed_at IS NOT NULL OR ch.expires_at <= now() OR ch.password_hash IS NULL THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	SELECT * INTO inv FROM trader_invitations WHERE id = ch.invitation_id FOR UPDATE;
	IF inv.accepted_at IS NOT NULL OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() OR inv.failed_attempts >= 10 THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	IF p_secret_hash IS NULL OR ch.secret_hash <> p_secret_hash THEN
		UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ch.id;
		UPDATE trader_invitations SET failed_attempts = failed_attempts + 1 WHERE id = inv.id;
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.registration_code_refused', 'trader_invitation', inv.id, 'system', 'anonymous', jsonb_build_object('failedAttempts', inv.failed_attempts + 1));
		RETURN QUERY SELECT CASE WHEN inv.failed_attempts + 1 >= 10 THEN 'LOCKED' ELSE 'WRONG_CODE' END, NULL::uuid, NULL::text, NULL::text; RETURN;
	END IF;
	IF inv.role = 'ADMIN' AND NOT public.twins_is_super_admin(inv.created_by) THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	IF EXISTS (SELECT 1 FROM users WHERE email = ch.email) THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	PERFORM set_config('twins.privilege_door', 'open', true);
	INSERT INTO users (id, email, password_hash, display_name, role, is_active, email_verified_at, trader_code)
		VALUES (nid, ch.email, ch.password_hash, coalesce(ch.display_name, inv.display_name), inv.role, true, now(), CASE WHEN inv.role = 'TRADER' THEN inv.trader_code END);
	PERFORM set_config('twins.privilege_door', '', true);
	UPDATE trader_invitations SET accepted_at = now(), accepted_user_id = nid WHERE id = inv.id;
	UPDATE auth_challenges SET consumed_at = now(), password_hash = NULL WHERE id = ch.id;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), 'auth.user_created', 'user', nid, 'user', 'self', jsonb_build_object('role', inv.role, 'via', 'invitation', 'invitationId', inv.id, 'emailVerified', true));
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), CASE WHEN inv.role = 'ADMIN' THEN 'admin.invitation_accepted' ELSE 'trader.invitation_accepted' END, 'trader_invitation', inv.id, 'user', nid::text, jsonb_build_object('userId', nid, 'traderCode', inv.trader_code));
	RETURN QUERY SELECT 'CREATED'::text, nid, ch.email, inv.role;
END;
$$;
--> statement-breakpoint
-- ── password recovery (anonymous; the authentication role) ──────────────────────────────────────────────────────────────────────────────
-- A reset link for an ACTIVE account: at most 3 an hour per account; a new link closes the older ones. The caller answers the same whether or not an account exists.
CREATE FUNCTION public.twins_password_reset_start(p_challenge uuid, p_email text, p_secret_hash text, p_expires_at timestamptz) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	u record;
	e text := lower(btrim(coalesce(p_email, '')));
BEGIN
	IF p_secret_hash IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '60 minutes' THEN RETURN false; END IF;
	SELECT id INTO u FROM users WHERE email = e AND is_active;
	IF NOT FOUND THEN RETURN false; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('auth_reset:' || u.id::text));
	IF (SELECT count(*) FROM auth_challenges WHERE user_id = u.id AND purpose = 'RESET' AND created_at > now() - interval '1 hour') >= 3 THEN RETURN false; END IF;
	UPDATE auth_challenges SET consumed_at = now() WHERE user_id = u.id AND purpose = 'RESET' AND consumed_at IS NULL;
	INSERT INTO auth_challenges (id, purpose, email, user_id, secret_hash, expires_at) VALUES (p_challenge, 'RESET', e, u.id, p_secret_hash, p_expires_at);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) VALUES (gen_random_uuid(), 'auth.password_reset_requested', 'user', u.id, 'system', 'anonymous');
	RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_password_reset_lookup(p_secret_hash text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT c.email FROM auth_challenges c JOIN users u ON u.id = c.user_id WHERE c.secret_hash = p_secret_hash AND c.purpose = 'RESET' AND c.consumed_at IS NULL AND c.expires_at > now() AND u.is_active
$$;
--> statement-breakpoint
-- Spends the link: the new password hash, the e-mail counted as verified (the person read the link), EVERY session signed out and every other open link closed, in one transaction.
CREATE FUNCTION public.twins_password_reset_complete(p_secret_hash text, p_pw_hash text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	ch record;
	u record;
	n integer;
BEGIN
	IF p_pw_hash IS NULL OR char_length(p_pw_hash) < 20 THEN RETURN NULL; END IF;
	SELECT * INTO ch FROM auth_challenges WHERE secret_hash = p_secret_hash AND purpose = 'RESET' FOR UPDATE;
	IF NOT FOUND OR ch.consumed_at IS NOT NULL OR ch.expires_at <= now() THEN RETURN NULL; END IF;
	SELECT id INTO u FROM users WHERE id = ch.user_id AND is_active FOR UPDATE;
	IF NOT FOUND THEN RETURN NULL; END IF;
	UPDATE users SET password_hash = p_pw_hash, email_verified_at = coalesce(email_verified_at, now()), updated_at = now() WHERE id = u.id;
	UPDATE auth_challenges SET consumed_at = now() WHERE user_id = u.id AND purpose = 'RESET' AND consumed_at IS NULL;
	UPDATE user_sessions SET revoked_at = now() WHERE user_id = u.id AND revoked_at IS NULL;
	GET DIAGNOSTICS n = ROW_COUNT;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'auth.password_reset', 'user', u.id, 'user', u.id::text, jsonb_build_object('sessionsRevoked', n));
	RETURN u.id;
END;
$$;
--> statement-breakpoint
-- ── trader policy: the capital ceiling ───────────────────────────────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text);
--> statement-breakpoint
CREATE FUNCTION public.twins_set_trader_policy(p_actor uuid, p_target uuid, p_signals boolean, p_sources text[], p_underlyings text[], p_max_risk_pct numeric, p_max_daily_loss numeric, p_max_lots integer, p_paper boolean, p_note text, p_max_capital numeric) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	a record;
	t record;
	v integer;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR p_actor = p_target THEN RETURN NULL; END IF;
	SELECT * INTO a FROM users WHERE id = p_actor;
	IF NOT FOUND OR a.role <> 'ADMIN' OR NOT a.is_active THEN RETURN NULL; END IF;
	SELECT * INTO t FROM users WHERE id = p_target;
	IF NOT FOUND OR t.role <> 'TRADER' THEN RETURN NULL; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('trader_policies:' || p_target::text));
	SELECT coalesce(max(version), 0) + 1 INTO v FROM trader_policies WHERE user_id = p_target;
	INSERT INTO trader_policies (user_id, version, signals_enabled, allowed_sources, allowed_underlyings, max_risk_pct, max_daily_loss, max_lots, paper_allowed, note, created_by, max_capital)
		VALUES (p_target, v, p_signals, p_sources, p_underlyings, p_max_risk_pct, p_max_daily_loss, p_max_lots, p_paper, p_note, p_actor, p_max_capital);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.policy_set', 'user', p_target, 'user', p_actor::text,
		jsonb_build_object('version', v, 'signalsEnabled', p_signals, 'sources', to_jsonb(p_sources), 'underlyings', to_jsonb(p_underlyings), 'maxRiskPct', p_max_risk_pct, 'maxDailyLoss', p_max_daily_loss, 'maxLots', p_max_lots, 'paperAllowed', p_paper, 'maxCapital', p_max_capital));
	RETURN v;
END;
$$;
--> statement-breakpoint
DROP FUNCTION public.twins_distribution_policies();
--> statement-breakpoint
CREATE FUNCTION public.twins_distribution_policies() RETURNS TABLE (d_user_id uuid, d_version integer, d_signals boolean, d_sources text[], d_underlyings text[], d_max_risk_pct numeric, d_max_daily_loss numeric, d_max_lots integer, d_paper boolean, d_max_capital numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT u.id, p.version, p.signals_enabled, p.allowed_sources, p.allowed_underlyings, p.max_risk_pct, p.max_daily_loss, p.max_lots, p.paper_allowed, p.max_capital
	FROM users u LEFT JOIN LATERAL (SELECT * FROM trader_policies tp WHERE tp.user_id = u.id ORDER BY tp.version DESC LIMIT 1) p ON true
	WHERE u.role = 'TRADER' AND u.is_active ORDER BY u.id
$$;
--> statement-breakpoint
-- ── privileges: no new function is callable by PUBLIC; each runtime role gets exactly its doors ─────────────────────────────────────────
REVOKE ALL ON FUNCTION public.twins_new_trader_code(), public.twins_setup_open(), public.twins_setup_issue_code(text, timestamptz), public.twins_setup_complete(text, text, text, text), public.twins_invitation_issue(uuid, text, text, text, text, timestamptz), public.twins_invitation_regenerate(uuid, uuid, text, timestamptz), public.twins_invitation_mark_sent(uuid, uuid), public.twins_invitation_list(uuid), public.twins_registration_start(uuid, text, text, text, text, text, text, timestamptz), public.twins_registration_resend(uuid, text, timestamptz), public.twins_registration_complete(uuid, text), public.twins_password_reset_start(uuid, text, text, timestamptz), public.twins_password_reset_lookup(text), public.twins_password_reset_complete(text, text), public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text, numeric), public.twins_distribution_policies() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_platform_setup_guard() FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
		GRANT EXECUTE ON FUNCTION public.twins_invitation_issue(uuid, text, text, text, text, timestamptz), public.twins_invitation_regenerate(uuid, uuid, text, timestamptz), public.twins_invitation_mark_sent(uuid, uuid), public.twins_invitation_list(uuid), public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text, numeric), public.twins_distribution_policies() TO twins_app;
		GRANT SELECT (trader_code, email_verified_at) ON public.users TO twins_app;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_system') THEN
		GRANT EXECUTE ON FUNCTION public.twins_distribution_policies() TO twins_system;
		GRANT SELECT (trader_code, email_verified_at) ON public.users TO twins_system;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_auth') THEN
		GRANT EXECUTE ON FUNCTION public.twins_setup_open(), public.twins_setup_complete(text, text, text, text), public.twins_registration_start(uuid, text, text, text, text, text, text, timestamptz), public.twins_registration_resend(uuid, text, timestamptz), public.twins_registration_complete(uuid, text), public.twins_password_reset_start(uuid, text, text, timestamptz), public.twins_password_reset_lookup(text), public.twins_password_reset_complete(text, text) TO twins_auth;
		GRANT SELECT (trader_code, email_verified_at) ON public.users TO twins_auth;
	END IF;
END
$$;
