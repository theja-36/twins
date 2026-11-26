-- Approval and notification engine (owner directive "TWINS — Full Advanced Trading Intelligence Platform Completion Mission", 26 November 2026, sections 6 and 9; spec docs/twins/APPROVAL_AND_EXECUTION_SPEC.md).
-- Until now an approval request for a trader was only written to the worker log (services/worker/src/index.ts "decision.approval_requested"): no trader was ever told, and nothing recorded
-- delivery, viewing or acknowledgement. ADDITIVE: three new tables; no existing table, column, policy or row changes.
--   1. trader_notifications            one row per (trader, dedupe key): the in-app inbox item for an approval request, the exact card the trader was shown and its fingerprint (version binding),
--                                      expiry and a FORWARD-ONLY life cycle DELIVERED -> VIEWED -> ACKNOWLEDGED -> ACTIONED, or EXPIRED / CANCELLED. Identity, card and fingerprint never change.
--   2. trader_notification_deliveries  append-only: one row per delivery attempt and channel (IN_APP, TELEGRAM_BOT, WHATSAPP_BUSINESS, EMAIL) with its outcome. An external channel with no live
--                                      adapter is recorded SKIPPED_NOT_CONFIGURED, never as sent.
--   3. approval_link_tokens            single-use approval links for external channels: only the domain-separated SHA-256 of the token is stored. Redeeming needs the trader's own session too.
--                                      The only change ever allowed is the one-time consumption (consumed_at, consumed_outcome), enforced by trigger.
-- Row-level security (forced): each table has the canonical owner policy (FOR ALL, user_id = the bound user) and every key between them carries user_id (composite foreign keys), so no row can
-- point at another trader's row. An ACTIVE administrator may additionally READ notifications and deliveries (the same rule as distribution_events), never the tokens.
-- Grants come from the role scripts' generic rules (infrastructure/staging/app-role.sql): deliveries are append-only (SELECT, INSERT); the other two get SELECT, INSERT, UPDATE; nobody gets DELETE.
-- PRECONDITIONS. 0085 applied. LOCKING. New tables only. ROLLBACK (forward-only chain): a later migration drops the three tables and the two trigger functions.
--> statement-breakpoint
CREATE TABLE public.trader_notifications (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	kind text NOT NULL CONSTRAINT trader_notifications_kind_check CHECK (kind IN ('APPROVAL_REQUEST')),
	decision_id uuid NOT NULL,
	dedupe_key text NOT NULL CONSTRAINT trader_notifications_dedupe_check CHECK (dedupe_key ~ '^[a-z][a-z0-9_-]{1,40}:[0-9a-f-]{36}$'),
	title text NOT NULL CONSTRAINT trader_notifications_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
	card jsonb NOT NULL CONSTRAINT trader_notifications_card_check CHECK (jsonb_typeof(card) = 'object' AND octet_length(card::text) <= 8192),
	fingerprint text NOT NULL CONSTRAINT trader_notifications_fingerprint_check CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
	engine_version text NOT NULL CONSTRAINT trader_notifications_engine_check CHECK (engine_version ~ '^[a-z0-9-]{3,40}$'),
	status text NOT NULL DEFAULT 'DELIVERED' CONSTRAINT trader_notifications_status_check CHECK (status IN ('DELIVERED', 'VIEWED', 'ACKNOWLEDGED', 'ACTIONED', 'EXPIRED', 'CANCELLED')),
	outcome text CONSTRAINT trader_notifications_outcome_check CHECK (outcome IS NULL OR outcome ~ '^[A-Z][A-Z_]{2,40}$'),
	expires_at timestamp with time zone NOT NULL,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	viewed_at timestamp with time zone,
	acknowledged_at timestamp with time zone,
	closed_at timestamp with time zone,
	CONSTRAINT trader_notifications_unique UNIQUE (user_id, dedupe_key),
	CONSTRAINT trader_notifications_owner_unique UNIQUE (id, user_id),
	CONSTRAINT trader_notifications_decision_owner_fk FOREIGN KEY (decision_id, user_id) REFERENCES public.user_decisions (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT trader_notifications_expiry_check CHECK (expires_at > created_at),
	CONSTRAINT trader_notifications_closed_check CHECK ((status IN ('ACTIONED', 'EXPIRED', 'CANCELLED')) = (closed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX trader_notifications_user_idx ON public.trader_notifications (user_id, created_at DESC, id);
--> statement-breakpoint
CREATE INDEX trader_notifications_decision_idx ON public.trader_notifications (decision_id);
--> statement-breakpoint
CREATE FUNCTION public.twins_trader_notification_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'trader_notifications rows are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF TG_OP = 'INSERT' THEN
		IF NEW.status <> 'DELIVERED' OR NEW.outcome IS NOT NULL OR NEW.viewed_at IS NOT NULL OR NEW.acknowledged_at IS NOT NULL OR NEW.closed_at IS NOT NULL THEN
			RAISE EXCEPTION 'a notification starts DELIVERED, unread and open' USING ERRCODE = 'check_violation';
		END IF;
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.kind <> OLD.kind OR NEW.decision_id <> OLD.decision_id OR NEW.dedupe_key <> OLD.dedupe_key OR NEW.title <> OLD.title
		OR NEW.card <> OLD.card OR NEW.fingerprint <> OLD.fingerprint OR NEW.engine_version <> OLD.engine_version OR NEW.expires_at <> OLD.expires_at OR NEW.created_at <> OLD.created_at THEN
		RAISE EXCEPTION 'a notification''s identity, card, fingerprint and expiry never change' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF NEW.status = OLD.status THEN
		IF NEW.outcome IS DISTINCT FROM OLD.outcome OR NEW.viewed_at IS DISTINCT FROM OLD.viewed_at OR NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at OR NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
			RAISE EXCEPTION 'a notification changes only by moving to a later state' USING ERRCODE = 'insufficient_privilege';
		END IF;
		RETURN NEW;
	END IF;
	IF NOT ((OLD.status = 'DELIVERED' AND NEW.status IN ('VIEWED', 'ACKNOWLEDGED', 'ACTIONED', 'EXPIRED', 'CANCELLED'))
		OR (OLD.status = 'VIEWED' AND NEW.status IN ('ACKNOWLEDGED', 'ACTIONED', 'EXPIRED', 'CANCELLED'))
		OR (OLD.status = 'ACKNOWLEDGED' AND NEW.status IN ('ACTIONED', 'EXPIRED', 'CANCELLED'))) THEN
		RAISE EXCEPTION 'notification state % cannot become %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
	END IF;
	IF NEW.status = 'ACTIONED' AND NEW.expires_at <= now() THEN RAISE EXCEPTION 'an expired notification cannot be actioned' USING ERRCODE = 'check_violation'; END IF;
	IF (OLD.viewed_at IS NOT NULL AND NEW.viewed_at IS DISTINCT FROM OLD.viewed_at) OR (OLD.acknowledged_at IS NOT NULL AND NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at) THEN
		RAISE EXCEPTION 'a recorded view or acknowledgement time never changes' USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trader_notifications_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trader_notifications FOR EACH ROW EXECUTE FUNCTION public.twins_trader_notification_guard();
--> statement-breakpoint
CREATE TRIGGER trader_notifications_no_truncate BEFORE TRUNCATE ON public.trader_notifications FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_notifications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_notifications_owner ON public.trader_notifications USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY trader_notifications_admin_read ON public.trader_notifications FOR SELECT USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE TABLE public.trader_notification_deliveries (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	notification_id uuid NOT NULL,
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	channel text NOT NULL CONSTRAINT trader_notification_deliveries_channel_check CHECK (channel IN ('IN_APP', 'TELEGRAM_BOT', 'WHATSAPP_BUSINESS', 'EMAIL')),
	attempt integer NOT NULL CONSTRAINT trader_notification_deliveries_attempt_check CHECK (attempt BETWEEN 1 AND 10),
	outcome text NOT NULL CONSTRAINT trader_notification_deliveries_outcome_check CHECK (outcome IN ('DELIVERED', 'SENT', 'FAILED', 'SKIPPED_NOT_CONFIGURED')),
	error_code text CONSTRAINT trader_notification_deliveries_error_check CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]{2,60}$'),
	provider_ref text CONSTRAINT trader_notification_deliveries_ref_check CHECK (provider_ref IS NULL OR char_length(provider_ref) BETWEEN 1 AND 120),
	next_retry_at timestamp with time zone,
	at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT trader_notification_deliveries_unique UNIQUE (notification_id, channel, attempt),
	CONSTRAINT trader_notification_deliveries_owner_fk FOREIGN KEY (notification_id, user_id) REFERENCES public.trader_notifications (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT trader_notification_deliveries_in_app_check CHECK (channel <> 'IN_APP' OR outcome = 'DELIVERED'),
	CONSTRAINT trader_notification_deliveries_error_shape_check CHECK ((outcome IN ('FAILED', 'SKIPPED_NOT_CONFIGURED')) = (error_code IS NOT NULL)),
	CONSTRAINT trader_notification_deliveries_retry_check CHECK (next_retry_at IS NULL OR outcome = 'FAILED')
);
--> statement-breakpoint
CREATE INDEX trader_notification_deliveries_notification_idx ON public.trader_notification_deliveries (notification_id, at);
--> statement-breakpoint
CREATE INDEX trader_notification_deliveries_retry_idx ON public.trader_notification_deliveries (next_retry_at) WHERE next_retry_at IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER trader_notification_deliveries_no_update_delete BEFORE UPDATE OR DELETE ON public.trader_notification_deliveries FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER trader_notification_deliveries_no_truncate BEFORE TRUNCATE ON public.trader_notification_deliveries FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.trader_notification_deliveries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_notification_deliveries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_notification_deliveries_owner ON public.trader_notification_deliveries USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE POLICY trader_notification_deliveries_admin_read ON public.trader_notification_deliveries FOR SELECT USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE TABLE public.approval_link_tokens (
	token_hash text PRIMARY KEY CONSTRAINT approval_link_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
	notification_id uuid NOT NULL,
	user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
	channel text NOT NULL CONSTRAINT approval_link_tokens_channel_check CHECK (channel IN ('TELEGRAM_BOT', 'WHATSAPP_BUSINESS', 'EMAIL')),
	fingerprint text NOT NULL CONSTRAINT approval_link_tokens_fingerprint_check CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
	expires_at timestamp with time zone NOT NULL,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	consumed_at timestamp with time zone,
	consumed_outcome text CONSTRAINT approval_link_tokens_outcome_check CHECK (consumed_outcome IS NULL OR consumed_outcome ~ '^[A-Z][A-Z_]{2,40}$'),
	CONSTRAINT approval_link_tokens_expiry_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
	CONSTRAINT approval_link_tokens_consumed_check CHECK ((consumed_at IS NULL) = (consumed_outcome IS NULL)),
	CONSTRAINT approval_link_tokens_owner_fk FOREIGN KEY (notification_id, user_id) REFERENCES public.trader_notifications (id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX approval_link_tokens_notification_idx ON public.approval_link_tokens (notification_id);
--> statement-breakpoint
CREATE FUNCTION public.twins_approval_link_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'approval link tokens are never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF OLD.consumed_at IS NOT NULL THEN RAISE EXCEPTION 'an approval link is used at most once' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF NEW.token_hash <> OLD.token_hash OR NEW.notification_id <> OLD.notification_id OR NEW.user_id <> OLD.user_id OR NEW.channel <> OLD.channel OR NEW.fingerprint <> OLD.fingerprint
		OR NEW.expires_at <> OLD.expires_at OR NEW.created_at <> OLD.created_at OR NEW.consumed_at IS NULL THEN
		RAISE EXCEPTION 'an approval link changes only by being consumed' USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER approval_link_tokens_guard BEFORE UPDATE OR DELETE ON public.approval_link_tokens FOR EACH ROW EXECUTE FUNCTION public.twins_approval_link_guard();
--> statement-breakpoint
CREATE TRIGGER approval_link_tokens_no_truncate BEFORE TRUNCATE ON public.approval_link_tokens FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.approval_link_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.approval_link_tokens FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY approval_link_tokens_owner ON public.approval_link_tokens USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_trader_notification_guard() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_approval_link_guard() FROM PUBLIC;
