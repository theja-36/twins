-- Telegram channel registry and capture status (owner directive "TWINS — COMPLETE DATA INTEGRATION, TELEGRAM INTELLIGENCE & WEB NEWS COLLECTION SYSTEM", 21 November 2026; ADR-030;
-- docs/twins/DATA_PLATFORM_2026-11-21.md). ADDITIVE: two new tables, one guard function; no existing row is changed.
--   telegram_channels       the channels the platform's authorised Telegram account may read, each with ONE purpose: SIGNAL (the existing signal intake: parser, claims, candidates) or NEWS
--                           (the news evidence ledger; never the signal parser). Managed by administrators in the Integration Hub (every change audited by the API); read by the capture client
--                           through the internal capture endpoints and by the API / worker intake gates. Platform-level like the evidence ledger (one Telegram account per deployment),
--                           so no row-level security; the runtime roles get SELECT, INSERT, UPDATE through app-role.sql.
--                           Rules held by the database (twins_telegram_channel_guard): never deleted (removal is the REMOVED state); id, purpose, creation fields immutable; the Telegram chat id
--                           is set once (a channel registered by @username learns it at verification) and never changed; a REMOVED channel stays REMOVED (register it again instead).
--                           One live registration per chat id and per username (partial unique indexes ignore REMOVED rows), so a channel cannot be both a signal and a news channel.
--   telegram_capture_state  ONE row: what the capture client last reported (authorisation state, flood-wait end, last error code, last contact). Never a secret, a phone number or a code.
-- The intake gates approve a chat when the existing TWINS_TELEGRAM_ALLOWED_CHAT_IDS lists it OR it is registered here and ACTIVE (a PAUSED, DISCONNECTED, REMOVED or unverified channel
-- is not ingested). PRECONDITIONS. 0082 applied. LOCKING. New tables only. RECOVERY. One transaction.
--> statement-breakpoint
CREATE TABLE public.telegram_channels (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	chat_id text CONSTRAINT telegram_ch_chat_check CHECK (chat_id IS NULL OR chat_id ~ '^-100[0-9]{9,13}$'),
	username text CONSTRAINT telegram_ch_username_check CHECK (username IS NULL OR username ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$'),
	title text CONSTRAINT telegram_ch_title_check CHECK (title IS NULL OR (char_length(title) BETWEEN 1 AND 128 AND title !~ '[\x00-\x1f\x7f]')),
	purpose text NOT NULL CONSTRAINT telegram_ch_purpose_check CHECK (purpose IN ('SIGNAL', 'NEWS')),
	state text NOT NULL DEFAULT 'PENDING_VERIFICATION' CONSTRAINT telegram_ch_state_check CHECK (state IN ('PENDING_VERIFICATION', 'ACTIVE', 'PAUSED', 'DISCONNECTED', 'ACCESS_DENIED', 'REMOVED')),
	source_class text NOT NULL DEFAULT 'UNVERIFIED' CONSTRAINT telegram_ch_class_check CHECK (source_class IN ('UNVERIFIED')),
	verify_requested_at timestamptz,
	verified_at timestamptz,
	verification jsonb NOT NULL DEFAULT '{}'::jsonb,
	backfill_state text NOT NULL DEFAULT 'NONE' CONSTRAINT telegram_ch_backfill_check CHECK (backfill_state IN ('NONE', 'REQUESTED', 'RUNNING', 'DONE', 'FAILED')),
	backfill_max_messages integer CONSTRAINT telegram_ch_bf_msgs_check CHECK (backfill_max_messages IS NULL OR backfill_max_messages BETWEEN 1 AND 500),
	backfill_max_days integer CONSTRAINT telegram_ch_bf_days_check CHECK (backfill_max_days IS NULL OR backfill_max_days BETWEEN 1 AND 30),
	backfill_requested_at timestamptz,
	backfill_result jsonb NOT NULL DEFAULT '{}'::jsonb,
	last_error_code text CONSTRAINT telegram_ch_err_check CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{2,60}$'),
	last_error_at timestamptz,
	note text CONSTRAINT telegram_ch_note_check CHECK (note IS NULL OR (char_length(note) <= 500 AND note !~ '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')),
	created_by uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	created_at timestamptz NOT NULL DEFAULT now(),
	state_changed_by uuid REFERENCES public.users (id) ON DELETE RESTRICT,
	state_changed_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT telegram_ch_identity_check CHECK (chat_id IS NOT NULL OR username IS NOT NULL),
	CONSTRAINT telegram_ch_active_needs_chat CHECK (state NOT IN ('ACTIVE', 'PAUSED') OR chat_id IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX telegram_channels_live_chat ON public.telegram_channels (chat_id) WHERE chat_id IS NOT NULL AND state <> 'REMOVED';
--> statement-breakpoint
CREATE UNIQUE INDEX telegram_channels_live_username ON public.telegram_channels (lower(username)) WHERE username IS NOT NULL AND state <> 'REMOVED';
--> statement-breakpoint
CREATE INDEX telegram_channels_state ON public.telegram_channels (state, purpose);
--> statement-breakpoint
CREATE FUNCTION public.twins_telegram_channel_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a telegram channel is never deleted (set it REMOVED)' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.id <> OLD.id OR NEW.purpose <> OLD.purpose OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
		RAISE EXCEPTION 'a telegram channel keeps its id, purpose and creation record' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.chat_id IS NOT NULL AND NEW.chat_id IS DISTINCT FROM OLD.chat_id THEN RAISE EXCEPTION 'a telegram channel keeps its chat id' USING ERRCODE = 'check_violation'; END IF;
	IF OLD.state = 'REMOVED' AND NEW.state <> 'REMOVED' THEN RAISE EXCEPTION 'a removed telegram channel stays removed (register it again)' USING ERRCODE = 'check_violation'; END IF;
	NEW.updated_at := now();
	RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_channel_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER telegram_channels_guard BEFORE UPDATE OR DELETE ON public.telegram_channels FOR EACH ROW EXECUTE FUNCTION public.twins_telegram_channel_guard();
--> statement-breakpoint
CREATE TRIGGER telegram_channels_no_truncate BEFORE TRUNCATE ON public.telegram_channels FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.telegram_channels ENABLE ALWAYS TRIGGER telegram_channels_guard, ENABLE ALWAYS TRIGGER telegram_channels_no_truncate;
--> statement-breakpoint
CREATE TABLE public.telegram_capture_state (
	id smallint PRIMARY KEY DEFAULT 1 CONSTRAINT telegram_cap_one CHECK (id = 1),
	authorization_state text NOT NULL DEFAULT 'NOT_CONNECTED' CONSTRAINT telegram_cap_auth_check CHECK (authorization_state IN ('NOT_CONNECTED', 'WAITING_FOR_LOGIN', 'READY', 'LOGGED_OUT', 'FLOOD_WAIT', 'ERROR')),
	flood_wait_until timestamptz,
	last_error_code text CONSTRAINT telegram_cap_err_check CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_]{2,60}$'),
	client_version text CONSTRAINT telegram_cap_ver_check CHECK (client_version IS NULL OR client_version ~ '^[A-Za-z0-9._-]{1,40}$'),
	channels_watched integer NOT NULL DEFAULT 0 CONSTRAINT telegram_cap_watch_check CHECK (channels_watched BETWEEN 0 AND 500),
	last_seen_at timestamptz,
	updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO public.telegram_capture_state (id) VALUES (1);
--> statement-breakpoint
COMMENT ON TABLE public.telegram_channels IS 'ADR-030 (0083): Telegram channels the authorised account may read, each SIGNAL or NEWS. Never deleted; purpose and chat id fixed; changes audited by the API.';
--> statement-breakpoint
COMMENT ON TABLE public.telegram_capture_state IS 'ADR-030 (0083): one row, the capture client''s last report (authorisation state, flood wait, last error code). Never a secret.';
