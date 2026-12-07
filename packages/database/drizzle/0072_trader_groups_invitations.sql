-- Owner directive "Continuation & complete implementation" (19 November 2026), Phase 01: trader groups and invitations. Decisions D29 and D30 in docs/twins/PRODUCT_COMPLETION_LEDGER_2026-11-19.md.
--   1. trader_groups / trader_group_members   named groups of traders an ACTIVE ADMINISTRATOR creates; membership is changed only through an audited door. A group is a way to apply ONE policy to
--                                              many traders (each member gets their own next trader_policies version through the existing door): distribution keeps deciding per trader.
--   2. trader_invitations                      a one-time link an administrator hands to a new trader. Only the SHA-256 of the token is stored; the token itself is shown once to the administrator.
--                                              Accepting creates a TRADER account with the invited e-mail and the trader's OWN password (the administrator never knows it), then the link is spent.
-- Every write goes through a SECURITY DEFINER door that checks the bound actor and writes an audit event. No existing table, column or policy changes.
-- Rollback (forward-only chain): a later migration drops the three tables and the seven functions; nothing else references them.

CREATE TABLE public.trader_groups (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	name text NOT NULL CONSTRAINT trader_groups_name_check CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
	description text CONSTRAINT trader_groups_description_check CHECK (description IS NULL OR char_length(btrim(description)) BETWEEN 1 AND 200),
	created_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT trader_groups_name_unique UNIQUE (name)
);
--> statement-breakpoint
CREATE TRIGGER trader_groups_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_groups FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_groups_no_truncate BEFORE TRUNCATE ON public.trader_groups FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TABLE public.trader_group_members (
	group_id uuid NOT NULL REFERENCES public.trader_groups (id) ON DELETE RESTRICT,
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	added_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	added_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT trader_group_members_pk PRIMARY KEY (group_id, user_id)
);
--> statement-breakpoint
CREATE INDEX trader_group_members_user_idx ON public.trader_group_members (user_id);
--> statement-breakpoint
CREATE TABLE public.trader_invitations (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	email text NOT NULL CONSTRAINT trader_invitations_email_check CHECK (email = lower(btrim(email)) AND email ~ '^[^@\s]{1,64}@[^@\s]{1,189}$'),
	display_name text CONSTRAINT trader_invitations_name_check CHECK (display_name IS NULL OR char_length(btrim(display_name)) BETWEEN 1 AND 80),
	token_hash text NOT NULL CONSTRAINT trader_invitations_token_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
	created_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	expires_at timestamp with time zone NOT NULL,
	accepted_at timestamp with time zone,
	accepted_user_id uuid REFERENCES public.users (id) ON DELETE RESTRICT,
	revoked_at timestamp with time zone,
	revoked_by uuid REFERENCES public.users (id) ON DELETE RESTRICT,
	CONSTRAINT trader_invitations_token_unique UNIQUE (token_hash),
	CONSTRAINT trader_invitations_window_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 days'),
	CONSTRAINT trader_invitations_state_check CHECK (NOT (accepted_at IS NOT NULL AND revoked_at IS NOT NULL) AND ((accepted_at IS NULL) = (accepted_user_id IS NULL)) AND ((revoked_at IS NULL) = (revoked_by IS NULL)))
);
--> statement-breakpoint
-- at most one OPEN invitation per e-mail
CREATE UNIQUE INDEX trader_invitations_open_email ON public.trader_invitations (email) WHERE accepted_at IS NULL AND revoked_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER trader_invitations_no_delete BEFORE DELETE ON public.trader_invitations FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_invitations_no_truncate BEFORE TRUNCATE ON public.trader_invitations FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_groups ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_groups FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_group_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_group_members FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_invitations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_invitations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Groups and memberships: read by an active administrator only (a trader is never told which groups exist). No write policy: the doors below are the only writers.
CREATE POLICY trader_groups_read_admin ON public.trader_groups FOR SELECT USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE POLICY trader_group_members_read_admin ON public.trader_group_members FOR SELECT USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
-- Invitations: no direct read or write at all (the token hash never leaves the database); administrators list them through twins_invitation_list.
CREATE POLICY trader_invitations_none ON public.trader_invitations FOR SELECT USING (false);
--> statement-breakpoint
CREATE FUNCTION public.twins_is_active_admin(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.role = 'ADMIN' AND u.is_active)
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_group_create(p_actor uuid, p_name text, p_description text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	gid uuid;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN NULL; END IF;
	IF EXISTS (SELECT 1 FROM trader_groups WHERE name = btrim(p_name)) THEN RETURN NULL; END IF;
	INSERT INTO trader_groups (name, description, created_by) VALUES (btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), p_actor) RETURNING id INTO gid;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.group_created', 'trader_group', gid, 'user', p_actor::text, jsonb_build_object('name', btrim(p_name)));
	RETURN gid;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_group_member(p_actor uuid, p_group uuid, p_user uuid, p_add boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	n integer;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN false; END IF;
	IF NOT EXISTS (SELECT 1 FROM trader_groups WHERE id = p_group) THEN RETURN false; END IF;
	IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_user AND role = 'TRADER') THEN RETURN false; END IF;
	IF p_add THEN
		INSERT INTO trader_group_members (group_id, user_id, added_by) VALUES (p_group, p_user, p_actor) ON CONFLICT DO NOTHING;
	ELSE
		DELETE FROM trader_group_members WHERE group_id = p_group AND user_id = p_user;
	END IF;
	GET DIAGNOSTICS n = ROW_COUNT;
	IF n = 0 THEN RETURN true; END IF; -- already in that state: nothing changed, nothing audited
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), CASE WHEN p_add THEN 'trader.group_member_added' ELSE 'trader.group_member_removed' END, 'trader_group', p_group, 'user', p_actor::text, jsonb_build_object('userId', p_user));
	RETURN true;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_invitation_create(p_actor uuid, p_email text, p_name text, p_token_hash text, p_expires_at timestamptz) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	iid uuid;
	e text := lower(btrim(p_email));
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN NULL; END IF;
	IF EXISTS (SELECT 1 FROM users WHERE email = e) THEN RETURN NULL; END IF; -- an account already exists for that e-mail
	IF EXISTS (SELECT 1 FROM trader_invitations WHERE email = e AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()) THEN RETURN NULL; END IF;
	-- an expired open invitation for the same e-mail is closed (revoked by the system's own clock) so the partial unique index admits the new one
	UPDATE trader_invitations SET revoked_at = now(), revoked_by = p_actor WHERE email = e AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now();
	INSERT INTO trader_invitations (email, display_name, token_hash, created_by, expires_at) VALUES (e, nullif(btrim(coalesce(p_name, '')), ''), p_token_hash, p_actor, p_expires_at) RETURNING id INTO iid;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.invitation_created', 'trader_invitation', iid, 'user', p_actor::text, jsonb_build_object('expiresAt', p_expires_at));
	RETURN iid;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_invitation_revoke(p_actor uuid, p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN false; END IF;
	UPDATE trader_invitations SET revoked_at = now(), revoked_by = p_actor WHERE id = p_id AND accepted_at IS NULL AND revoked_at IS NULL;
	IF NOT FOUND THEN RETURN false; END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) VALUES (gen_random_uuid(), 'trader.invitation_revoked', 'trader_invitation', p_id, 'user', p_actor::text);
	RETURN true;
END;
$$;
--> statement-breakpoint
-- The administrator's list: no token hash, ever.
CREATE FUNCTION public.twins_invitation_list(p_actor uuid) RETURNS TABLE (i_id uuid, i_email text, i_name text, i_created_by uuid, i_created_at timestamptz, i_expires_at timestamptz, i_accepted_at timestamptz, i_revoked_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN; END IF;
	RETURN QUERY SELECT id, email, display_name, created_by, created_at, expires_at, accepted_at, revoked_at FROM trader_invitations ORDER BY created_at DESC, id LIMIT 500;
END;
$$;
--> statement-breakpoint
-- The person holding the link: the e-mail it was made for, only while it is open and unexpired (so the password policy can refuse a password built from the address). Nothing for anything else.
CREATE FUNCTION public.twins_invitation_lookup(p_token_hash text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT email FROM trader_invitations WHERE token_hash = p_token_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
$$;
--> statement-breakpoint
-- Accepting: creates the TRADER account with the invited e-mail and the trader's own password hash, then spends the link, in ONE transaction. NULL when the link is unknown, spent, revoked or expired,
-- or an account already exists for the e-mail.
CREATE FUNCTION public.twins_invitation_accept(p_token_hash text, p_password_hash text, p_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	inv record;
	nid uuid;
BEGIN
	SELECT * INTO inv FROM trader_invitations WHERE token_hash = p_token_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE;
	IF NOT FOUND THEN RETURN NULL; END IF;
	nid := public.twins_create_user(inv.email, p_password_hash, coalesce(nullif(btrim(coalesce(p_name, '')), ''), inv.display_name), 'TRADER', NULL);
	IF nid IS NULL THEN RETURN NULL; END IF;
	UPDATE trader_invitations SET accepted_at = now(), accepted_user_id = nid WHERE id = inv.id;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.invitation_accepted', 'trader_invitation', inv.id, 'user', nid::text, jsonb_build_object('userId', nid));
	RETURN nid;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_is_active_admin(uuid), public.twins_trader_group_create(uuid, text, text), public.twins_trader_group_member(uuid, uuid, uuid, boolean), public.twins_invitation_create(uuid, text, text, text, timestamptz), public.twins_invitation_revoke(uuid, uuid), public.twins_invitation_list(uuid), public.twins_invitation_lookup(text), public.twins_invitation_accept(text, text, text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
		GRANT EXECUTE ON FUNCTION public.twins_trader_group_create(uuid, text, text), public.twins_trader_group_member(uuid, uuid, uuid, boolean), public.twins_invitation_create(uuid, text, text, text, timestamptz), public.twins_invitation_revoke(uuid, uuid), public.twins_invitation_list(uuid) TO twins_app;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_auth') THEN
		GRANT EXECUTE ON FUNCTION public.twins_invitation_lookup(text), public.twins_invitation_accept(text, text, text) TO twins_auth;
	END IF;
END
$$;
