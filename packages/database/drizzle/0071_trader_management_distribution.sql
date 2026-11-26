-- Owner directive "Complete product transformation" (19 November 2026): decisions D27 (distribution) and D28 (SUPER_ADMIN), recorded in docs/twins/PRODUCT_COMPLETION_LEDGER_2026-11-19.md.
-- Three things, all for an ADMINISTRATOR managing TRADERS; nothing here sizes, approves or orders anything:
--   1. platform_super_admins     the platform-owner flag on an administrator (D28). users.role keeps ADMIN / TRADER, so every existing `role = 'ADMIN'` rule keeps working; a super-admin is an ADMIN
--                                listed here. The three user doors are re-defined so that ONLY a super-admin creates, promotes, demotes, suspends or reactivates an ADMINISTRATOR (an ADMIN still manages traders).
--                                The earliest-created active ADMIN is seeded as the first super-admin, and a bootstrapped first administrator becomes one.
--   2. trader_policies           what an administrator allows ONE trader, append-only versions: whether they receive opportunities at all, which origins and underlyings, ceilings on the trader's own risk
--                                policy (a trader can never loosen past them), and paper permission. Written only through twins_set_trader_policy (an active ADMIN, a TRADER target, audited).
--   3. distribution_events       one row per (candidate, trader) the distribution step decided: DISTRIBUTED or WITHHELD with the reason and the policy version. Written by the worker inside the TRADER's own
--                                bound transaction; append-only; read by that trader and by administrators.
-- Grants: the three new tables get the role scripts' generic append-only grants (SELECT, INSERT); the new definer functions are granted explicitly below. No existing table, column or policy changes.
-- Rollback (forward-only chain): a later migration drops the three tables and the three new functions and restores the 0040 bodies of the doors (kept in 0040).

CREATE TABLE public.platform_super_admins (
	user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE RESTRICT,
	granted_by text NOT NULL CONSTRAINT platform_super_admins_granted_by_check CHECK (char_length(granted_by) BETWEEN 1 AND 80),
	granted_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TRIGGER platform_super_admins_no_update_delete BEFORE UPDATE OR DELETE ON public.platform_super_admins FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER platform_super_admins_no_truncate BEFORE TRUNCATE ON public.platform_super_admins FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.platform_super_admins ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.platform_super_admins FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Nobody reads or writes the table directly: the flag is read through twins_is_super_admin and written only by the definer doors below.
CREATE POLICY platform_super_admins_none ON public.platform_super_admins FOR SELECT USING (false);
--> statement-breakpoint
INSERT INTO public.platform_super_admins (user_id, granted_by)
	SELECT id, 'migration 0071: earliest active administrator' FROM public.users WHERE role = 'ADMIN' AND is_active ORDER BY created_at, id LIMIT 1;
--> statement-breakpoint
CREATE FUNCTION public.twins_is_super_admin(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT EXISTS (SELECT 1 FROM public.platform_super_admins s JOIN public.users u ON u.id = s.user_id WHERE s.user_id = p_user AND u.role = 'ADMIN' AND u.is_active)
$$;
--> statement-breakpoint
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
			IF EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN' AND is_active) THEN RAISE EXCEPTION 'twins_create_user: an administrator already exists' USING ERRCODE = 'insufficient_privilege'; END IF;
			first_admin := true;
		ELSE
			SELECT * INTO a FROM users WHERE id = p_actor;
			IF uid IS NULL OR uid <> p_actor OR NOT FOUND OR a.role <> 'ADMIN' OR NOT a.is_active THEN RAISE EXCEPTION 'twins_create_user: only an active administrator can create an administrator' USING ERRCODE = 'insufficient_privilege'; END IF;
			IF NOT public.twins_is_super_admin(p_actor) THEN RAISE EXCEPTION 'twins_create_user: only the platform owner (super-admin) can create an administrator' USING ERRCODE = 'insufficient_privilege'; END IF;
		END IF;
	END IF;
	IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN RETURN NULL; END IF;
	PERFORM set_config('twins.privilege_door', 'open', true);
	INSERT INTO users (id, email, password_hash, display_name, role, is_active) VALUES (nid, p_email, p_hash, p_name, p_role, true);
	PERFORM set_config('twins.privilege_door', '', true);
	IF first_admin THEN INSERT INTO platform_super_admins (user_id, granted_by) VALUES (nid, 'bootstrap: first administrator'); END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), 'auth.user_created', 'user', nid, 'user', coalesce(p_actor::text, 'self'), jsonb_build_object('role', p_role, 'superAdmin', first_admin));
	RETURN nid;
END;
$$;
--> statement-breakpoint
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
	UPDATE users SET role = p_value, updated_at = now() WHERE id = p_target;
	PERFORM set_config('twins.privilege_door', '', true);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state) VALUES (gen_random_uuid(), 'auth.role_changed', 'user', p_target, 'user', p_actor::text, jsonb_build_object('role', t.role), jsonb_build_object('role', p_value));
	RETURN true;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.twins_set_user_active(p_actor uuid, p_target uuid, p_value boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	a record;
	t record;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR p_actor = p_target THEN RETURN false; END IF;
	SELECT * INTO a FROM users WHERE id = p_actor;
	IF NOT FOUND OR a.role <> 'ADMIN' OR NOT a.is_active THEN RETURN false; END IF;
	SELECT * INTO t FROM users WHERE id = p_target FOR UPDATE;
	IF NOT FOUND THEN RETURN false; END IF;
	-- D28: suspending or reactivating an administrator is the platform owner's alone
	IF t.role = 'ADMIN' AND NOT public.twins_is_super_admin(p_actor) THEN RETURN false; END IF;
	IF t.role = 'ADMIN' AND t.is_active AND NOT p_value AND (SELECT count(*) FROM users WHERE role = 'ADMIN' AND is_active) <= 1 THEN RETURN false; END IF;
	PERFORM set_config('twins.privilege_door', 'open', true);
	UPDATE users SET is_active = p_value, updated_at = now() WHERE id = p_target;
	PERFORM set_config('twins.privilege_door', '', true);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state) VALUES (gen_random_uuid(), 'auth.active_changed', 'user', p_target, 'user', p_actor::text, jsonb_build_object('isActive', t.is_active), jsonb_build_object('isActive', p_value));
	RETURN true;
END;
$$;
--> statement-breakpoint
CREATE TABLE public.trader_policies (
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	version integer NOT NULL CONSTRAINT trader_policies_version_check CHECK (version >= 1),
	signals_enabled boolean NOT NULL,
	allowed_sources text[] CONSTRAINT trader_policies_sources_check CHECK (allowed_sources IS NULL OR (cardinality(allowed_sources) BETWEEN 1 AND 2 AND allowed_sources <@ ARRAY['TELEGRAM', 'INDEPENDENT']::text[])),
	allowed_underlyings text[] CONSTRAINT trader_policies_underlyings_check CHECK (allowed_underlyings IS NULL OR (cardinality(allowed_underlyings) BETWEEN 1 AND 100)),
	max_risk_pct numeric CONSTRAINT trader_policies_risk_pct_check CHECK (max_risk_pct IS NULL OR (max_risk_pct > 0 AND max_risk_pct <= 100)),
	max_daily_loss numeric CONSTRAINT trader_policies_daily_loss_check CHECK (max_daily_loss IS NULL OR max_daily_loss > 0),
	max_lots integer CONSTRAINT trader_policies_max_lots_check CHECK (max_lots IS NULL OR max_lots >= 1),
	paper_allowed boolean NOT NULL,
	note text NOT NULL CONSTRAINT trader_policies_note_check CHECK (char_length(btrim(note)) BETWEEN 3 AND 400),
	created_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT trader_policies_pk PRIMARY KEY (user_id, version)
);
--> statement-breakpoint
CREATE TRIGGER trader_policies_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_policies FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_policies_no_truncate BEFORE TRUNCATE ON public.trader_policies FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_policies ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_policies FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Read: the trader the policy is about, or an active administrator. Write: only through twins_set_trader_policy (no insert policy, so no direct insert succeeds).
CREATE POLICY trader_policies_read ON public.trader_policies FOR SELECT USING (user_id = (SELECT public.twins_bound_user_id()) OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE FUNCTION public.twins_set_trader_policy(p_actor uuid, p_target uuid, p_signals boolean, p_sources text[], p_underlyings text[], p_max_risk_pct numeric, p_max_daily_loss numeric, p_max_lots integer, p_paper boolean, p_note text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
	INSERT INTO trader_policies (user_id, version, signals_enabled, allowed_sources, allowed_underlyings, max_risk_pct, max_daily_loss, max_lots, paper_allowed, note, created_by)
		VALUES (p_target, v, p_signals, p_sources, p_underlyings, p_max_risk_pct, p_max_daily_loss, p_max_lots, p_paper, p_note, p_actor);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.policy_set', 'user', p_target, 'user', p_actor::text,
		jsonb_build_object('version', v, 'signalsEnabled', p_signals, 'sources', to_jsonb(p_sources), 'underlyings', to_jsonb(p_underlyings), 'maxRiskPct', p_max_risk_pct, 'maxDailyLoss', p_max_daily_loss, 'maxLots', p_max_lots, 'paperAllowed', p_paper));
	RETURN v;
END;
$$;
--> statement-breakpoint
-- For the worker's distribution step: every active TRADER with their latest policy (NULL columns when an administrator has set none). Ids and policy fields only.
CREATE FUNCTION public.twins_distribution_policies() RETURNS TABLE (d_user_id uuid, d_version integer, d_signals boolean, d_sources text[], d_underlyings text[], d_max_risk_pct numeric, d_max_daily_loss numeric, d_max_lots integer, d_paper boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT u.id, p.version, p.signals_enabled, p.allowed_sources, p.allowed_underlyings, p.max_risk_pct, p.max_daily_loss, p.max_lots, p.paper_allowed
	FROM users u LEFT JOIN LATERAL (SELECT * FROM trader_policies tp WHERE tp.user_id = u.id ORDER BY tp.version DESC LIMIT 1) p ON true
	WHERE u.role = 'TRADER' AND u.is_active ORDER BY u.id
$$;
--> statement-breakpoint
CREATE TABLE public.distribution_events (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	candidate_id uuid NOT NULL REFERENCES public.opportunity_candidates (id) ON DELETE RESTRICT,
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	outcome text NOT NULL CONSTRAINT distribution_events_outcome_check CHECK (outcome IN ('DISTRIBUTED', 'WITHHELD')),
	reason text NOT NULL CONSTRAINT distribution_events_reason_check CHECK (reason ~ '^[a-z_]{3,60}$'),
	policy_version integer,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT distribution_events_unique UNIQUE (candidate_id, user_id)
);
--> statement-breakpoint
CREATE INDEX distribution_events_user_idx ON public.distribution_events (user_id, created_at DESC);
--> statement-breakpoint
CREATE TRIGGER distribution_events_no_update_delete BEFORE UPDATE OR DELETE ON public.distribution_events FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER distribution_events_no_truncate BEFORE TRUNCATE ON public.distribution_events FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.distribution_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.distribution_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY distribution_events_read ON public.distribution_events FOR SELECT USING (user_id = (SELECT public.twins_bound_user_id()) OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE POLICY distribution_events_insert_own ON public.distribution_events FOR INSERT WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_is_super_admin(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_distribution_policies() FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
		GRANT EXECUTE ON FUNCTION public.twins_is_super_admin(uuid), public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text), public.twins_distribution_policies() TO twins_app;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_system') THEN
		GRANT EXECUTE ON FUNCTION public.twins_is_super_admin(uuid), public.twins_distribution_policies() TO twins_system;
	END IF;
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_auth') THEN
		GRANT EXECUTE ON FUNCTION public.twins_is_super_admin(uuid) TO twins_auth;
	END IF;
END
$$;
