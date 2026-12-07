-- Phase 10 step 43 (owner request 28 November 2026: "the trader can connect Telegram to receive signals, approve or reject them, and get the profit updates"; owner choice "Telegram first").
-- A trader links THEIR OWN Telegram chat to their TWINS account with a one-time code shown only in their signed-in session; the platform's Telegram bot (the owner's Integration Hub connection,
-- its token sealed in the vault) then sends that trader's approval requests with Approve / Reject buttons and their paper position results. ADDITIVE: three new tables and three doors.
--   1. trader_telegram_link_codes  one row per code a trader asked for: only the domain-separated SHA-256 of the code is stored; valid at most 30 minutes; used at most once (the only change ever
--                                  allowed is the one-time use, enforced by trigger).
--   2. trader_telegram_links       the trader's linked chat: at most ONE active link per trader and ONE per chat (partial unique indexes). The only change ever allowed is the one-time revocation
--                                  (revoked_at with its reason), enforced by trigger; a new link is a new row.
--   3. trader_telegram_messages    append-only: one row per result message sent or failed (POSITION_OPENED, POSITION_CLOSED), unique per (link, dedupe key), so a result is sent at most once.
-- The approval requests themselves stay in the inbox (0086): a Telegram send is a TELEGRAM_BOT delivery attempt of the inbox item, and its buttons carry a single-use approval link token (0086),
-- redeemed through the SAME approval service as the in-app inbox (every revalidation and the card fingerprint). The linked chat stands in for the signed-in session: it was bound with a code only
-- that session could show, and a button press is accepted only from that chat and that Telegram user.
-- Row-level security (forced): each table has the canonical owner policy (FOR ALL, user_id = the bound user). The bot reaches across traders ONLY through three SECURITY DEFINER doors that return
-- identifiers: redeem a code (binding the chat), the active link of a chat, and the list of active links. Grants of the doors come from the role script (infrastructure/staging/app-role.sql);
-- table grants from its generic rules (messages append-only: SELECT, INSERT; the other two SELECT, INSERT, UPDATE; nobody gets DELETE).
-- PRECONDITIONS. 0100 applied. LOCKING. New tables only. ROLLBACK (forward-only chain): a later migration drops the three tables, the two guard functions and the three doors.
--> statement-breakpoint
CREATE TABLE public.trader_telegram_link_codes (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	code_hash text NOT NULL CONSTRAINT trader_telegram_link_codes_hash_check CHECK (code_hash ~ '^[0-9a-f]{64}$'),
	expires_at timestamp with time zone NOT NULL,
	used_at timestamp with time zone,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT trader_telegram_link_codes_hash_unique UNIQUE (code_hash),
	CONSTRAINT trader_telegram_link_codes_expiry_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 minutes')
);
--> statement-breakpoint
CREATE INDEX trader_telegram_link_codes_user_idx ON public.trader_telegram_link_codes (user_id, created_at DESC);
--> statement-breakpoint
CREATE FUNCTION public.twins_telegram_link_code_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'trader_telegram_link_codes rows are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF TG_OP = 'INSERT' THEN
		IF NEW.used_at IS NOT NULL THEN RAISE EXCEPTION 'a link code starts unused' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.code_hash <> OLD.code_hash OR NEW.expires_at <> OLD.expires_at OR NEW.created_at <> OLD.created_at THEN
		RAISE EXCEPTION 'a link code''s identity, hash and expiry never change' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF OLD.used_at IS NOT NULL OR NEW.used_at IS NULL THEN RAISE EXCEPTION 'a link code is used once, and never unused' USING ERRCODE = 'insufficient_privilege'; END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trader_telegram_link_codes_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trader_telegram_link_codes FOR EACH ROW EXECUTE FUNCTION public.twins_telegram_link_code_guard();
--> statement-breakpoint
CREATE TRIGGER trader_telegram_link_codes_no_truncate BEFORE TRUNCATE ON public.trader_telegram_link_codes FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_telegram_link_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_telegram_link_codes FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_telegram_link_codes_owner ON public.trader_telegram_link_codes USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TABLE public.trader_telegram_links (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	chat_id bigint NOT NULL CONSTRAINT trader_telegram_links_chat_check CHECK (chat_id > 0),
	telegram_user_id bigint NOT NULL CONSTRAINT trader_telegram_links_tg_user_check CHECK (telegram_user_id > 0),
	username text CONSTRAINT trader_telegram_links_username_check CHECK (username IS NULL OR username ~ '^[A-Za-z0-9_]{1,64}$'),
	linked_at timestamp with time zone NOT NULL DEFAULT now(),
	revoked_at timestamp with time zone,
	revoked_reason text CONSTRAINT trader_telegram_links_reason_check CHECK (revoked_reason IS NULL OR revoked_reason IN ('TRADER_UNLINKED', 'RELINKED', 'CHAT_STOPPED')),
	CONSTRAINT trader_telegram_links_revocation_check CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
	CONSTRAINT trader_telegram_links_owner_unique UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trader_telegram_links_one_per_user ON public.trader_telegram_links (user_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX trader_telegram_links_one_per_chat ON public.trader_telegram_links (chat_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE FUNCTION public.twins_telegram_link_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'trader_telegram_links rows are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF TG_OP = 'INSERT' THEN
		IF NEW.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'a link starts active' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.chat_id <> OLD.chat_id OR NEW.telegram_user_id <> OLD.telegram_user_id OR NEW.username IS DISTINCT FROM OLD.username OR NEW.linked_at <> OLD.linked_at THEN
		RAISE EXCEPTION 'a link''s identity, chat and Telegram user never change' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN RAISE EXCEPTION 'a link is revoked once, and never restored' USING ERRCODE = 'insufficient_privilege'; END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trader_telegram_links_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trader_telegram_links FOR EACH ROW EXECUTE FUNCTION public.twins_telegram_link_guard();
--> statement-breakpoint
CREATE TRIGGER trader_telegram_links_no_truncate BEFORE TRUNCATE ON public.trader_telegram_links FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_telegram_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_telegram_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_telegram_links_owner ON public.trader_telegram_links USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TABLE public.trader_telegram_messages (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	link_id uuid NOT NULL,
	kind text NOT NULL CONSTRAINT trader_telegram_messages_kind_check CHECK (kind IN ('POSITION_OPENED', 'POSITION_CLOSED')),
	dedupe_key text NOT NULL CONSTRAINT trader_telegram_messages_dedupe_check CHECK (dedupe_key ~ '^[a-z][a-z0-9_-]{1,40}:[0-9a-f-]{36}$'),
	position_id uuid,
	outcome text NOT NULL CONSTRAINT trader_telegram_messages_outcome_check CHECK (outcome IN ('SENT', 'FAILED')),
	telegram_message_id bigint,
	error_code text CONSTRAINT trader_telegram_messages_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{2,60}$'),
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT trader_telegram_messages_unique UNIQUE (link_id, dedupe_key),
	CONSTRAINT trader_telegram_messages_link_owner_fk FOREIGN KEY (link_id, user_id) REFERENCES public.trader_telegram_links (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT trader_telegram_messages_sent_check CHECK ((outcome = 'SENT') = (telegram_message_id IS NOT NULL AND error_code IS NULL))
);
--> statement-breakpoint
CREATE TRIGGER trader_telegram_messages_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_telegram_messages FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_telegram_messages_no_truncate BEFORE TRUNCATE ON public.trader_telegram_messages FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_telegram_messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_telegram_messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_telegram_messages_owner ON public.trader_telegram_messages USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- DOOR 1: redeem a one-time code from a private chat. An unknown, used or expired code, or one of an inactive account, is INVALID and changes nothing. Otherwise the code is used, any active link of
-- that trader or on that chat is revoked (RELINKED), and the new link is written. Returns identifiers only.
CREATE FUNCTION public.twins_telegram_link_redeem(p_code_hash text, p_chat bigint, p_tg_user bigint, p_username text) RETURNS TABLE (r_status text, r_user uuid, r_link uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_code uuid; v_user uuid; v_link uuid;
BEGIN
	IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' OR p_chat IS NULL OR p_chat <= 0 OR p_tg_user IS NULL OR p_tg_user <= 0 OR (p_username IS NOT NULL AND p_username !~ '^[A-Za-z0-9_]{1,64}$') THEN
		RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::uuid; RETURN;
	END IF;
	SELECT k.id, k.user_id INTO v_code, v_user FROM trader_telegram_link_codes k JOIN users u ON u.id = k.user_id AND u.is_active
		WHERE k.code_hash = p_code_hash AND k.used_at IS NULL AND k.expires_at > now() FOR UPDATE OF k;
	IF v_code IS NULL THEN RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::uuid; RETURN; END IF;
	UPDATE trader_telegram_link_codes SET used_at = now() WHERE id = v_code;
	UPDATE trader_telegram_links SET revoked_at = now(), revoked_reason = 'RELINKED' WHERE revoked_at IS NULL AND (user_id = v_user OR chat_id = p_chat);
	INSERT INTO trader_telegram_links (user_id, chat_id, telegram_user_id, username) VALUES (v_user, p_chat, p_tg_user, p_username) RETURNING id INTO v_link;
	RETURN QUERY SELECT 'LINKED'::text, v_user, v_link;
END;
$$;
--> statement-breakpoint
-- DOOR 2: the active link on a chat, only for an active account and only when the Telegram user is the one who linked it. Identifiers only.
CREATE FUNCTION public.twins_telegram_link_for_chat(p_chat bigint, p_tg_user bigint) RETURNS TABLE (r_user uuid, r_link uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT l.user_id, l.id FROM trader_telegram_links l JOIN users u ON u.id = l.user_id AND u.is_active
	WHERE l.chat_id = p_chat AND l.telegram_user_id = p_tg_user AND l.revoked_at IS NULL
$$;
--> statement-breakpoint
-- DOOR 3: every active link of an active account, for the bot's outbound pass: the trader, the link, the chat and when it was linked (nothing is sent about anything older). Identifiers only.
CREATE FUNCTION public.twins_telegram_active_links() RETURNS TABLE (r_user uuid, r_link uuid, r_chat bigint, r_linked_at timestamp with time zone) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT l.user_id, l.id, l.chat_id, l.linked_at FROM trader_telegram_links l JOIN users u ON u.id = l.user_id AND u.is_active WHERE l.revoked_at IS NULL ORDER BY l.linked_at, l.id LIMIT 1000
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_link_redeem(text, bigint, bigint, text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_link_for_chat(bigint, bigint) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_active_links() FROM PUBLIC;
