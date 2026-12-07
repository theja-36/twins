-- HAND-WRITTEN (Stage 10.5: Telegram connections). Additive: two tables and two SECURITY DEFINER functions for the PUBLIC webhook path.
--
-- telegram_connections      per-connection webhook state: an unguessable public reference (part of the webhook path), the per-connection webhook SECRET sealed with the same envelope cipher as credentials (never returned), and intake counters.
-- telegram_webhook_updates  one row per verified update id per connection (replay classification and intake health); written only by the definer function.
-- The webhook endpoint has no user session (Telegram calls it), so it reaches these tables ONLY through the two functions below, which look a connection up by its public reference and record counters. Neither returns or accepts a user id.
--> statement-breakpoint
CREATE TABLE public.telegram_connections (
	instance_id uuid PRIMARY KEY,
	user_id uuid NOT NULL,
	public_ref text NOT NULL CONSTRAINT telegram_conn_ref_check CHECK (public_ref ~ '^[0-9a-f]{32}$'),
	secret_envelope text NOT NULL CONSTRAINT telegram_conn_env_check CHECK (char_length(secret_envelope) BETWEEN 40 AND 4096),
	key_id text NOT NULL CONSTRAINT telegram_conn_key_check CHECK (key_id ~ '^[A-Za-z0-9_.-]{1,40}$'),
	webhook_state text NOT NULL DEFAULT 'NOT_REGISTERED' CONSTRAINT telegram_conn_state_check CHECK (webhook_state IN ('NOT_REGISTERED', 'REGISTERED', 'REMOVED')),
	registered_at timestamptz,
	removed_at timestamptz,
	last_update_at timestamptz,
	last_update_id bigint,
	accepted_count integer NOT NULL DEFAULT 0 CONSTRAINT telegram_conn_acc_check CHECK (accepted_count >= 0),
	replay_count integer NOT NULL DEFAULT 0 CONSTRAINT telegram_conn_rep_check CHECK (replay_count >= 0),
	ignored_count integer NOT NULL DEFAULT 0 CONSTRAINT telegram_conn_ign_check CHECK (ignored_count >= 0),
	rejected_count integer NOT NULL DEFAULT 0 CONSTRAINT telegram_conn_rej_check CHECK (rejected_count >= 0),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT telegram_conn_unique_ref UNIQUE (public_ref),
	CONSTRAINT telegram_conn_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE public.telegram_webhook_updates (
	instance_id uuid NOT NULL REFERENCES public.telegram_connections (instance_id) ON DELETE RESTRICT,
	update_id bigint NOT NULL,
	outcome text NOT NULL CONSTRAINT telegram_upd_outcome_check CHECK (outcome IN ('ACCEPTED', 'IGNORED', 'REJECTED')),
	received_at timestamptz NOT NULL DEFAULT now(),
	PRIMARY KEY (instance_id, update_id)
);
--> statement-breakpoint
CREATE FUNCTION public.twins_telegram_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_TABLE_NAME = 'telegram_connections' THEN
		IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'telegram connections are never deleted' USING ERRCODE = 'check_violation'; END IF;
		IF NEW.instance_id <> OLD.instance_id OR NEW.user_id <> OLD.user_id OR NEW.public_ref <> OLD.public_ref OR NEW.created_at <> OLD.created_at THEN RAISE EXCEPTION 'a telegram connection keeps its owner and reference' USING ERRCODE = 'check_violation'; END IF;
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'append-only table' USING ERRCODE = 'check_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER telegram_connections_guard BEFORE UPDATE OR DELETE ON public.telegram_connections FOR EACH ROW EXECUTE FUNCTION public.twins_telegram_guard();
--> statement-breakpoint
CREATE TRIGGER telegram_webhook_updates_no_update_delete BEFORE UPDATE OR DELETE ON public.telegram_webhook_updates FOR EACH ROW EXECUTE FUNCTION public.twins_telegram_guard();
--> statement-breakpoint
ALTER TABLE public.telegram_connections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.telegram_webhook_updates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY telegram_conn_owner_only ON public.telegram_connections USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
-- The webhook's lookup: by public reference only. Returns what verification needs (the SEALED secret, never plaintext) and whether the connection is currently allowed to ingest.
CREATE FUNCTION public.twins_telegram_webhook_lookup(p_ref text) RETURNS TABLE (instance_id uuid, user_id uuid, secret_envelope text, key_id text, config jsonb, active boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT c.instance_id, c.user_id, c.secret_envelope, c.key_id, i.config,
	       (c.webhook_state = 'REGISTERED' AND i.admin_state = 'ENABLED' AND i.disconnected_at IS NULL)
	FROM public.telegram_connections c JOIN public.integration_instances i ON i.id = c.instance_id AND i.user_id = c.user_id
	WHERE c.public_ref = p_ref AND p_ref ~ '^[0-9a-f]{32}$';
$$;
--> statement-breakpoint
-- Records one VERIFIED update. NEW = first time this update id is seen for the connection; REPLAY = already seen (counted, nothing else changes). Counters are bounded and updated atomically.
CREATE FUNCTION public.twins_telegram_webhook_record(p_ref text, p_update_id bigint, p_outcome text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inst uuid; n integer;
BEGIN
	IF p_outcome NOT IN ('ACCEPTED', 'IGNORED', 'REJECTED') OR p_update_id IS NULL OR p_update_id < 0 THEN RETURN 'DENIED'; END IF;
	SELECT instance_id INTO inst FROM public.telegram_connections WHERE public_ref = p_ref AND p_ref ~ '^[0-9a-f]{32}$' FOR UPDATE;
	IF inst IS NULL THEN RETURN 'DENIED'; END IF;
	INSERT INTO public.telegram_webhook_updates (instance_id, update_id, outcome) VALUES (inst, p_update_id, p_outcome) ON CONFLICT DO NOTHING;
	GET DIAGNOSTICS n = ROW_COUNT;
	IF n = 0 THEN UPDATE public.telegram_connections SET replay_count = replay_count + 1 WHERE instance_id = inst; RETURN 'REPLAY'; END IF;
	UPDATE public.telegram_connections SET last_update_at = now(), last_update_id = GREATEST(COALESCE(last_update_id, 0), p_update_id),
		accepted_count = accepted_count + (p_outcome = 'ACCEPTED')::int, ignored_count = ignored_count + (p_outcome = 'IGNORED')::int, rejected_count = rejected_count + (p_outcome = 'REJECTED')::int WHERE instance_id = inst;
	RETURN 'NEW';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_webhook_lookup(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_webhook_record(text, bigint, text) FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twins_app') THEN
	GRANT EXECUTE ON FUNCTION public.twins_telegram_webhook_lookup(text), public.twins_telegram_webhook_record(text, bigint, text) TO twins_app;
END IF; END $$;
