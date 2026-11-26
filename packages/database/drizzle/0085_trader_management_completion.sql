-- Trader Management completion (owner directive "TWINS — Complete Product Audit, Premium UI/UX Redesign & Full-Stack Completion", 24 November 2026, Part 4; decision D51 in
-- docs/twins/COMPLETE_PRODUCT_AUDIT_AND_REDESIGN.md). ADDITIVE: four new doors, one read door per question, and one widened CHECK. No row is rewritten, no column is added or dropped.
--   1. twins_admin_create_trader     an ACTIVE administrator creates a trader directly (name + e-mail): the same account an approved request creates (D44), through the same internal helper
--                                    (twins_account_from_request, approved_via 'ADMIN_CREATED'), with a new Trader ID and the hash of a new Access Code; the trader belongs to that administrator.
--                                    The administrator's request row is kept (APPROVED at once) so every trader account still has exactly one request behind it.
--   2. twins_access_code_revoke      the trader's own administrator (or the platform owner) invalidates the current Access Code WITHOUT issuing a new one; every session of the trader ends.
--                                    The trader cannot sign in until a new code is issued (twins_access_code_rotate, unchanged). A reason is required and kept in the audit row.
--   3. twins_trader_rename           the trader's own administrator corrects the display name. The e-mail is NOT editable: it is the only delivery address of the Access Code.
--   4. twins_trader_activity         the audit history of ONE trader for their administrator: event type, time, who acted (YOU / TRADER / ADMIN / SYSTEM, never another person's id) and
--                                    a fixed whitelist of non-secret facts (isActive, firstIssue, sessionsRevoked, version, reason, scope, count). No payload is returned as is.
--   5. twins_trader_activity_recent  the newest onboarding and Access Code events across the administrator's own traders and requests (the platform owner: all), for the dashboard.
-- Codes still arrive hashed (domain-separated SHA-256, packages/auth tokens.ts); no door returns a code or a hash. Every door refuses unless the bound user (twins_bound_user_id) is the
-- acting ACTIVE administrator, and acts only on that administrator's own traders (twins_manages_trader). Changing users.is_active stays with the authentication role (R2 D-R2-4): a trader
-- created "suspended" is suspended afterwards through twins_set_user_active by the API, never by these doors.
-- D52 (owner directive of 25 Nov 2026, Part 3.2): an Access Code may carry an EXPIRY chosen by its administrator (none, or 1 hour to 366 days ahead). The expiry lives in its own door-only table
-- (access_code_expiry, forced row-level security, read by nobody directly); the 4-argument rotation door sets or clears it, revocation clears it, and the trader sign-in check
-- (twins_trader_access_check, same signature) refuses an expired code exactly like a wrong one. The 3-argument rotation door keeps its signature and grants and now means "no expiry".
-- D53 (same directive, Part 3.1): an administrator reads one of their own traders' paper accounts and open positions (read-only; each read is audited).
-- PRECONDITIONS. 0084 applied. LOCKING. The CHECK swap takes a short ACCESS EXCLUSIVE lock on account_requests (a few rows) and re-validates them.
--> statement-breakpoint
ALTER TABLE public.account_requests DROP CONSTRAINT account_requests_via_check;
--> statement-breakpoint
ALTER TABLE public.account_requests ADD CONSTRAINT account_requests_via_check CHECK (approved_via IS NULL OR approved_via IN ('ADMIN_APPROVAL', 'OWNER_APPROVAL', 'OWNER_INVITATION', 'ADMIN_CREATED'));
--> statement-breakpoint
CREATE FUNCTION public.twins_admin_create_trader(p_actor uuid, p_request uuid, p_new_user uuid, p_email text, p_name text, p_access_hash text, p_expires_at timestamptz) RETURNS TABLE (r_status text, r_user uuid, r_trader_code text, r_admin_code text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	e text := lower(btrim(coalesce(p_email, '')));
	n text := btrim(coalesce(p_name, ''));
	nid uuid;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	IF p_request IS NULL OR p_new_user IS NULL OR char_length(n) NOT BETWEEN 1 AND 80 OR char_length(e) NOT BETWEEN 3 AND 254 OR e !~ '^[^@[:space:]]{1,64}@[^@[:space:]]{1,189}$'
		OR p_access_hash IS NULL OR p_access_hash !~ '^[0-9a-f]{64}$' OR NOT public.twins_code_expiry_ok(p_expires_at) THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('account_requests:' || e));
	IF EXISTS (SELECT 1 FROM users WHERE email = e) OR EXISTS (SELECT 1 FROM account_requests WHERE email = e AND status IN ('PENDING_VERIFICATION', 'PENDING_APPROVAL')) THEN
		RETURN QUERY SELECT 'DUPLICATE'::text, NULL::uuid, NULL::text, NULL::text; RETURN;
	END IF;
	IF EXISTS (SELECT 1 FROM users WHERE id = p_new_user) OR EXISTS (SELECT 1 FROM account_requests WHERE id = p_request) THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::text, NULL::text; RETURN; END IF;
	INSERT INTO account_requests (id, kind, status, email, display_name, admin_user_id) VALUES (p_request, 'TRADER', 'PENDING_APPROVAL', e, n, p_actor);
	nid := public.twins_account_from_request(p_request, p_actor, 'ADMIN_CREATED', p_new_user, p_access_hash);
	IF nid IS NULL THEN RAISE EXCEPTION 'twins_admin_create_trader: the account could not be created' USING ERRCODE = 'check_violation'; END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.created_by_admin', 'user', nid, 'user', p_actor::text, jsonb_build_object('requestId', p_request));
	IF p_expires_at IS NOT NULL THEN INSERT INTO access_code_expiry (user_id, expires_at, set_by) VALUES (nid, p_expires_at, p_actor); END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.access_code_issued', 'user', nid, 'user', p_actor::text,
		jsonb_build_object('reason', 'created') || CASE WHEN p_expires_at IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('expiresAt', p_expires_at) END);
	RETURN QUERY SELECT 'CREATED'::text, nid, u.trader_code, a.admin_code FROM users u JOIN users a ON a.id = u.owner_admin_id WHERE u.id = nid;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_access_code_revoke(p_actor uuid, p_trader uuid, p_reason text) RETURNS TABLE (r_status text, r_sessions integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	t record;
	n integer;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_manages_trader(p_actor, p_trader) THEN RETURN QUERY SELECT 'NOT_FOUND'::text, 0; RETURN; END IF;
	IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 300 THEN RETURN QUERY SELECT 'INVALID'::text, 0; RETURN; END IF;
	SELECT * INTO t FROM users WHERE id = p_trader FOR UPDATE;
	IF t.access_code_hash IS NULL THEN RETURN QUERY SELECT 'NO_CODE'::text, 0; RETURN; END IF;
	UPDATE users SET access_code_hash = NULL, access_code_issued_at = NULL, updated_at = now() WHERE id = p_trader;
	DELETE FROM access_code_expiry WHERE user_id = p_trader;
	UPDATE user_sessions SET revoked_at = now() WHERE user_id = p_trader AND revoked_at IS NULL;
	GET DIAGNOSTICS n = ROW_COUNT;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state) VALUES (gen_random_uuid(), 'trader.access_code_revoked', 'user', p_trader, 'user', p_actor::text,
		jsonb_build_object('issuedAt', t.access_code_issued_at), jsonb_build_object('sessionsRevoked', n, 'reason', btrim(p_reason)));
	RETURN QUERY SELECT 'REVOKED'::text, n;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_rename(p_actor uuid, p_trader uuid, p_name text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	n text := btrim(coalesce(p_name, ''));
	old text;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR NOT public.twins_manages_trader(p_actor, p_trader) THEN RETURN 'NOT_FOUND'; END IF;
	IF char_length(n) NOT BETWEEN 1 AND 80 OR n ~ '[[:cntrl:]]' THEN RETURN 'INVALID'; END IF;
	SELECT display_name INTO old FROM users WHERE id = p_trader FOR UPDATE;
	IF old IS NOT DISTINCT FROM n THEN RETURN 'UNCHANGED'; END IF;
	UPDATE users SET display_name = n, updated_at = now() WHERE id = p_trader;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, before_state, after_state) VALUES (gen_random_uuid(), 'trader.profile_updated', 'user', p_trader, 'user', p_actor::text,
		jsonb_build_object('displayName', old), jsonb_build_object('displayName', n));
	RETURN 'UPDATED';
END;
$$;
--> statement-breakpoint
-- The whitelist of facts an activity row may carry (never a code, hash, e-mail, token or another person's id). Internal: granted to no role.
CREATE FUNCTION public.twins_activity_facts(p_before jsonb, p_after jsonb, p_meta jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
	SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
		SELECT k, v FROM jsonb_each(CASE WHEN jsonb_typeof(p_meta) = 'object' THEN p_meta ELSE '{}'::jsonb END || CASE WHEN jsonb_typeof(p_after) = 'object' THEN p_after ELSE '{}'::jsonb END) AS x(k, v)
		WHERE k IN ('isActive', 'firstIssue', 'sessionsRevoked', 'version', 'reason', 'scope', 'count', 'displayName', 'expiresAt')
			AND jsonb_typeof(v) IN ('boolean', 'number', 'string') AND (jsonb_typeof(v) <> 'string' OR char_length(v #>> '{}') <= 300)
		UNION ALL
		SELECT 'wasActive', p_before -> 'isActive' WHERE jsonb_typeof(p_before -> 'isActive') = 'boolean'
	) f
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_activity(p_actor uuid, p_trader uuid, p_limit integer) RETURNS TABLE (a_at timestamptz, a_type text, a_actor text, a_facts jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_manages_trader(p_actor, p_trader) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RETURN; END IF;
	RETURN QUERY SELECT e.created_at, e.event_type,
		CASE WHEN e.actor_type = 'user' AND e.actor_id = p_actor::text THEN 'YOU' WHEN e.actor_type = 'user' AND e.actor_id = p_trader::text THEN 'TRADER' WHEN e.actor_type = 'user' THEN 'ADMIN' ELSE 'SYSTEM' END,
		public.twins_activity_facts(e.before_state, e.after_state, e.metadata)
	FROM audit_events e
	WHERE (e.entity_type = 'user' AND e.entity_id = p_trader AND (e.event_type LIKE 'trader.%' OR e.event_type IN ('auth.user_created', 'auth.active_changed', 'auth.trader_login', 'auth.sessions_revoked', 'auth.logout')))
		OR (e.entity_type = 'account_request' AND e.entity_id = (SELECT r.id FROM account_requests r WHERE r.user_id = p_trader) AND e.event_type LIKE 'trader.request_%')
	ORDER BY e.created_at DESC, e.chain_index DESC NULLS LAST LIMIT p_limit;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_activity_recent(p_actor uuid, p_limit integer) RETURNS TABLE (a_at timestamptz, a_type text, a_actor text, a_trader uuid, a_name text, a_facts jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	sa boolean;
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_is_active_admin(p_actor) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RETURN; END IF;
	sa := public.twins_is_super_admin(p_actor);
	RETURN QUERY
	WITH mine AS (SELECT u.id, u.display_name FROM users u WHERE u.role = 'TRADER' AND (u.owner_admin_id = p_actor OR sa)),
	     reqs AS (SELECT r.id, r.user_id, r.display_name FROM account_requests r WHERE r.kind = 'TRADER' AND (r.admin_user_id = p_actor OR sa))
	SELECT e.created_at, e.event_type,
		CASE WHEN e.actor_type = 'user' AND e.actor_id = p_actor::text THEN 'YOU' WHEN e.actor_type = 'user' AND e.actor_id = coalesce(m.id, q.user_id)::text THEN 'TRADER' WHEN e.actor_type = 'user' THEN 'ADMIN' ELSE 'SYSTEM' END,
		coalesce(m.id, q.user_id), coalesce(m.display_name, q.display_name),
		public.twins_activity_facts(e.before_state, e.after_state, e.metadata)
	FROM audit_events e
	LEFT JOIN mine m ON e.entity_type = 'user' AND e.entity_id = m.id
	LEFT JOIN reqs q ON e.entity_type = 'account_request' AND e.entity_id = q.id
	WHERE (m.id IS NOT NULL AND e.event_type IN ('trader.created_by_admin', 'trader.access_code_issued', 'trader.access_code_rotated', 'trader.access_code_revoked', 'auth.active_changed', 'trader.profile_updated'))
		OR (q.id IS NOT NULL AND e.event_type IN ('trader.request_created', 'trader.request_approved', 'trader.request_rejected'))
	ORDER BY e.created_at DESC, e.chain_index DESC NULLS LAST LIMIT p_limit;
END;
$$;
--> statement-breakpoint
-- ── D52: Access Code expiry ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.access_code_expiry (
	user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE RESTRICT,
	expires_at timestamp with time zone NOT NULL,
	set_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	set_at timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.access_code_expiry ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.access_code_expiry FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY access_code_expiry_none ON public.access_code_expiry FOR SELECT USING (false);
--> statement-breakpoint
-- An expiry is NULL (none) or between one hour and 366 days ahead. Internal: granted to no role.
CREATE FUNCTION public.twins_code_expiry_ok(p_expires_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
	SELECT p_expires_at IS NULL OR (p_expires_at >= now() + interval '59 minutes' AND p_expires_at <= now() + interval '366 days')
$$;
--> statement-breakpoint
-- A new Access Code with an optional expiry: everything twins_access_code_rotate (0075) did, plus the expiry. The old code stops working at once, every session ends, and the audit row records
-- whether it was the first code and when the new one expires (never the code or its hash).
CREATE FUNCTION public.twins_access_code_rotate(p_actor uuid, p_trader uuid, p_access_hash text, p_expires_at timestamptz) RETURNS TABLE (r_status text, r_trader_code text, r_admin_code text, r_email text, r_name text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid := public.twins_bound_user_id();
	t record;
	n integer;
BEGIN
	IF uid IS NULL OR uid <> p_actor OR p_access_hash IS NULL OR p_access_hash !~ '^[0-9a-f]{64}$' OR NOT public.twins_manages_trader(p_actor, p_trader) THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, NULL::text, NULL::text, NULL::text; RETURN; END IF;
	IF NOT public.twins_code_expiry_ok(p_expires_at) THEN RETURN QUERY SELECT 'INVALID'::text, NULL::text, NULL::text, NULL::text, NULL::text; RETURN; END IF;
	SELECT * INTO t FROM users WHERE id = p_trader FOR UPDATE;
	IF NOT t.is_active THEN RETURN QUERY SELECT 'SUSPENDED'::text, NULL::text, NULL::text, NULL::text, NULL::text; RETURN; END IF;
	UPDATE users SET access_code_hash = p_access_hash, access_code_issued_at = now(), trader_code = coalesce(trader_code, public.twins_new_trader_code()), owner_admin_id = coalesce(owner_admin_id, p_actor), updated_at = now() WHERE id = p_trader;
	PERFORM public.twins_close_password_path(p_trader);
	DELETE FROM access_code_expiry WHERE user_id = p_trader;
	IF p_expires_at IS NOT NULL THEN INSERT INTO access_code_expiry (user_id, expires_at, set_by) VALUES (p_trader, p_expires_at, p_actor); END IF;
	UPDATE user_sessions SET revoked_at = now() WHERE user_id = p_trader AND revoked_at IS NULL;
	GET DIAGNOSTICS n = ROW_COUNT;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.access_code_rotated', 'user', p_trader, 'user', p_actor::text,
		jsonb_build_object('sessionsRevoked', n, 'firstIssue', t.access_code_hash IS NULL) || CASE WHEN p_expires_at IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('expiresAt', p_expires_at) END);
	RETURN QUERY SELECT 'ISSUED'::text, u.trader_code, a.admin_code, u.email, coalesce(u.display_name, '') FROM users u JOIN users a ON a.id = u.owner_admin_id WHERE u.id = p_trader;
END;
$$;
--> statement-breakpoint
-- The 0075 signature keeps its grants and callers; it now means "a new code with no expiry" (and clears an earlier expiry, so a new code never inherits one).
CREATE OR REPLACE FUNCTION public.twins_access_code_rotate(p_actor uuid, p_trader uuid, p_access_hash text) RETURNS TABLE (r_status text, r_trader_code text, r_admin_code text, r_email text, r_name text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	-- the same bound-user rule as the 4-argument door, checked here as well (every door the API role can call proves its own caller)
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor THEN RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, NULL::text, NULL::text, NULL::text; RETURN; END IF;
	RETURN QUERY SELECT * FROM public.twins_access_code_rotate(p_actor, p_trader, p_access_hash, NULL::timestamptz);
END;
$$;
--> statement-breakpoint
-- Trader sign-in (0075 rules unchanged) and, since D52, an expired code is refused exactly like a wrong one.
CREATE OR REPLACE FUNCTION public.twins_trader_access_check(p_admin_code text, p_trader_code text, p_access_hash text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	t record;
BEGIN
	SELECT u.id, u.is_active, u.access_code_hash INTO t FROM users u JOIN users a ON a.id = u.owner_admin_id
		WHERE u.trader_code = upper(btrim(coalesce(p_trader_code, ''))) AND u.role = 'TRADER' AND a.role = 'ADMIN' AND a.admin_code = upper(btrim(coalesce(p_admin_code, '')));
	IF NOT FOUND OR NOT t.is_active OR t.access_code_hash IS NULL OR p_access_hash IS NULL OR t.access_code_hash <> p_access_hash THEN RETURN NULL; END IF;
	IF EXISTS (SELECT 1 FROM access_code_expiry e WHERE e.user_id = t.id AND e.expires_at <= now()) THEN RETURN NULL; END IF;
	UPDATE users SET email_verified_at = now() WHERE id = t.id AND email_verified_at IS NULL;
	RETURN t.id;
END;
$$;
--> statement-breakpoint
-- The expiry of each of the bound administrator's traders' codes (the platform owner: all). No code or hash.
CREATE FUNCTION public.twins_access_code_expiries(p_actor uuid) RETURNS TABLE (e_user uuid, e_expires_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_is_active_admin(p_actor) THEN RETURN; END IF;
	RETURN QUERY SELECT e.user_id, e.expires_at FROM access_code_expiry e JOIN users u ON u.id = e.user_id
		WHERE u.role = 'TRADER' AND u.access_code_hash IS NOT NULL AND (u.owner_admin_id = p_actor OR public.twins_is_super_admin(p_actor));
END;
$$;
--> statement-breakpoint
-- ── D53 (owner directive of 25 Nov 2026, Part 3.1 "view associated portfolios and positions"): an administrator reads ONE of their OWN traders' paper accounts and open paper positions,
-- read-only. Every read is audited ('trader.portfolio_viewed', visible in that trader's activity). Only the administrator who manages the trader (or the platform owner) gets rows.
CREATE FUNCTION public.twins_trader_accounts_summary(p_actor uuid, p_trader uuid) RETURNS TABLE (a_id uuid, a_name text, a_mode text, a_active boolean, a_open_positions integer, a_closed_positions integer, a_open_orders integer, a_last_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_manages_trader(p_actor, p_trader) THEN RETURN; END IF;
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) VALUES (gen_random_uuid(), 'trader.portfolio_viewed', 'user', p_trader, 'user', p_actor::text);
	RETURN QUERY SELECT a.id, a.name, a.trading_mode::text, a.is_active,
		(SELECT count(*) FROM positions p WHERE p.account_id = a.id AND p.closed_at IS NULL)::integer,
		(SELECT count(*) FROM positions p WHERE p.account_id = a.id AND p.closed_at IS NOT NULL)::integer,
		(SELECT count(*) FROM orders o WHERE o.account_id = a.id AND o.status IN ('pending', 'submitted', 'partially_filled'))::integer,
		greatest(a.updated_at, (SELECT max(p.updated_at) FROM positions p WHERE p.account_id = a.id), (SELECT max(o.updated_at) FROM orders o WHERE o.account_id = a.id))
	FROM accounts a WHERE a.user_id = p_trader ORDER BY a.created_at, a.id LIMIT 50;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_open_positions(p_actor uuid, p_trader uuid, p_limit integer) RETURNS TABLE (o_account uuid, o_symbol text, o_exchange text, o_quantity numeric, o_average_price numeric, o_opened_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
	IF public.twins_bound_user_id() IS DISTINCT FROM p_actor OR NOT public.twins_manages_trader(p_actor, p_trader) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RETURN; END IF;
	RETURN QUERY SELECT p.account_id, i.symbol, i.exchange::text, p.quantity, p.average_price, p.opened_at
	FROM positions p JOIN accounts a ON a.id = p.account_id LEFT JOIN instruments i ON i.id = p.instrument_id
	WHERE a.user_id = p_trader AND p.closed_at IS NULL ORDER BY p.opened_at DESC, p.id LIMIT p_limit;
END;
$$;
--> statement-breakpoint
COMMENT ON FUNCTION public.twins_admin_create_trader(uuid, uuid, uuid, text, text, text, timestamptz) IS '0085 (D51): an active administrator creates a trader directly; same account shape as an approved request; returns the Trader ID, never the code.';
--> statement-breakpoint
COMMENT ON FUNCTION public.twins_access_code_revoke(uuid, uuid, text) IS '0085 (D51): invalidates a trader''s Access Code without issuing a new one; ends every session; audited with a reason.';
--> statement-breakpoint
-- ── privileges: nothing new is callable by PUBLIC; the runtime role gets exactly the new doors (the facts helper belongs to no role) ──────────────────────────────────────
REVOKE ALL ON FUNCTION public.twins_trader_accounts_summary(uuid, uuid), public.twins_trader_open_positions(uuid, uuid, integer), public.twins_code_expiry_ok(timestamptz), public.twins_access_code_rotate(uuid, uuid, text, timestamptz), public.twins_access_code_expiries(uuid), public.twins_admin_create_trader(uuid, uuid, uuid, text, text, text, timestamptz), public.twins_access_code_revoke(uuid, uuid, text), public.twins_trader_rename(uuid, uuid, text), public.twins_activity_facts(jsonb, jsonb, jsonb), public.twins_trader_activity(uuid, uuid, integer), public.twins_trader_activity_recent(uuid, integer) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
		GRANT EXECUTE ON FUNCTION public.twins_trader_accounts_summary(uuid, uuid), public.twins_trader_open_positions(uuid, uuid, integer), public.twins_access_code_rotate(uuid, uuid, text, timestamptz), public.twins_access_code_expiries(uuid), public.twins_admin_create_trader(uuid, uuid, uuid, text, text, text, timestamptz), public.twins_access_code_revoke(uuid, uuid, text), public.twins_trader_rename(uuid, uuid, text), public.twins_trader_activity(uuid, uuid, integer), public.twins_trader_activity_recent(uuid, integer) TO twins_app;
	END IF;
END
$$;
