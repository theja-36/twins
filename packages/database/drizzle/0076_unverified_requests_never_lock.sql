-- 0076 (D48): an unverified account request never locks an e-mail address.
--
-- The defect (found on the local instance, 20 Nov 2026): an ADMINISTRATOR request waiting for its e-mail code (PENDING_VERIFICATION) held its address for 24 hours, although its code
-- stops working after 10 minutes and only the browser tab that started the request can ask for a new one. A second "Create account" with the same address was then treated as a
-- duplicate: it was answered exactly like a new request (no enumeration), but nothing was created and no code was sent (only the "already has an account or a waiting request"
-- notice). Any code typed on that screen was refused ("expired, start again"), and starting again repeated the same dead end until the 24 hours had passed.
--
-- Now:
--   - a new ADMINISTRATOR request REPLACES an unverified request for the same address: the old one is closed (EXPIRED, its password hash and code hash erased) and audited, and the new
--     one gets a fresh code. The old request's code can never confirm the new one (codes are salted with the request id). Nobody can take over a request this way: confirming still needs
--     the code sent to the address;
--   - a TRADER request is blocked by an unverified request only while that request's code still works; a dead one is closed the same way;
--   - an existing account, or a request waiting for a decision (PENDING_APPROVAL), is still a DUPLICATE, answered exactly like a new request.
-- Both doors keep their names, arguments, owners and EXECUTE grants (CREATE OR REPLACE). No table, column, row or grant changes; existing requests are closed only when a new request for
-- the same address arrives.
CREATE OR REPLACE FUNCTION public.twins_admin_request_create(p_id uuid, p_email text, p_name text, p_pw_hash text, p_secret_hash text, p_expires_at timestamptz) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	e text := lower(btrim(coalesce(p_email, '')));
	n text := btrim(coalesce(p_name, ''));
	old record;
BEGIN
	IF char_length(n) NOT BETWEEN 1 AND 80 OR char_length(e) NOT BETWEEN 3 AND 254 OR p_pw_hash IS NULL OR p_secret_hash IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '11 minutes' THEN RETURN 'INVALID'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('account_requests:' || e));
	IF EXISTS (SELECT 1 FROM users WHERE email = e) OR EXISTS (SELECT 1 FROM account_requests WHERE email = e AND status = 'PENDING_APPROVAL') THEN
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'account.request_duplicate', 'account_request', NULL, 'system', 'anonymous', jsonb_build_object('kind', 'ADMIN'));
		RETURN 'DUPLICATE';
	END IF;
	-- an unverified request holds nothing: the new request replaces it
	FOR old IN SELECT id FROM account_requests WHERE email = e AND status = 'PENDING_VERIFICATION' FOR UPDATE LOOP
		UPDATE account_requests SET status = 'EXPIRED', password_hash = NULL, verify_hash = NULL WHERE id = old.id;
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'account.request_closed', 'account_request', old.id, 'system', 'anonymous', jsonb_build_object('reason', 'replaced', 'by', p_id));
	END LOOP;
	INSERT INTO account_requests (id, kind, status, email, display_name, password_hash, verify_hash, verify_expires_at, verify_sends, verify_last_sent_at) VALUES (p_id, 'ADMIN', 'PENDING_VERIFICATION', e, n, p_pw_hash, p_secret_hash, p_expires_at, 1, now());
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) VALUES (gen_random_uuid(), 'admin.request_created', 'account_request', p_id, 'system', 'anonymous');
	RETURN 'CREATED';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.twins_trader_request_create(p_id uuid, p_admin_code text, p_email text, p_name text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	e text := lower(btrim(coalesce(p_email, '')));
	n text := btrim(coalesce(p_name, ''));
	adm uuid;
	old record;
BEGIN
	IF char_length(n) NOT BETWEEN 1 AND 80 OR char_length(e) NOT BETWEEN 3 AND 254 THEN RETURN 'INVALID'; END IF;
	SELECT id INTO adm FROM users WHERE admin_code = upper(btrim(coalesce(p_admin_code, ''))) AND role = 'ADMIN' AND is_active;
	IF NOT FOUND THEN RETURN 'ADMIN_UNKNOWN'; END IF;
	PERFORM pg_advisory_xact_lock(hashtext('account_requests:' || e));
	-- an unverified request whose code no longer works (or that is a day old) holds nothing
	FOR old IN SELECT id FROM account_requests WHERE email = e AND status = 'PENDING_VERIFICATION' AND (verify_expires_at IS NULL OR verify_expires_at <= now() OR created_at < now() - interval '24 hours') FOR UPDATE LOOP
		UPDATE account_requests SET status = 'EXPIRED', password_hash = NULL, verify_hash = NULL WHERE id = old.id;
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'account.request_closed', 'account_request', old.id, 'system', 'anonymous', jsonb_build_object('reason', 'code_expired', 'by', p_id));
	END LOOP;
	IF EXISTS (SELECT 1 FROM users WHERE email = e) OR EXISTS (SELECT 1 FROM account_requests WHERE email = e AND status IN ('PENDING_VERIFICATION', 'PENDING_APPROVAL')) THEN
		INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'account.request_duplicate', 'account_request', NULL, 'system', 'anonymous', jsonb_build_object('kind', 'TRADER'));
		RETURN 'DUPLICATE';
	END IF;
	IF (SELECT count(*) FROM account_requests WHERE admin_user_id = adm AND status = 'PENDING_APPROVAL') >= 500 THEN RETURN 'TOO_MANY'; END IF;
	INSERT INTO account_requests (id, kind, status, email, display_name, admin_user_id) VALUES (p_id, 'TRADER', 'PENDING_APPROVAL', e, n, adm);
	INSERT INTO audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, after_state) VALUES (gen_random_uuid(), 'trader.request_created', 'account_request', p_id, 'system', 'anonymous', jsonb_build_object('adminId', adm));
	RETURN 'CREATED';
END;
$$;
