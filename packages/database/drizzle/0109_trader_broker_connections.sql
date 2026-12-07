-- Per-trader broker connections (owner decision, 5 Dec 2026: "each trader connects THEIR OWN broker account (Kite/Zerodha, Upstox, Dhan, Groww, Angel One) and chooses Paper or Live;
-- TWINS does not restrict that choice"). The administrator's read-only market-data Kite connection is a different thing (integration hub) and is untouched.
-- Three tables, every one row-level-secured to its trader (owner only, FORCE):
--   trader_broker_connections   one row per connection a trader made (broker, label, status, masked account reference, session expiry). Status moves PENDING -> CONNECTED -> VERIFIED,
--                               and to EXPIRED / ERROR / DISCONNECTED; at most one non-disconnected connection per trader and broker. Never holds a secret.
--   trader_broker_secrets       the ENCRYPTED credentials of one connection: the trader's own API app credentials (api key / secret) and the broker session (access token), each an
--                               AES-256-GCM envelope sealed by the API's key ring (packages/brokers/src/secretCipher.ts, TWINS_SECRET_KEYS; the key ring is never in PostgreSQL) and bound by
--                               additional authenticated data to (trader, connection, version, broker, kind). Mutable ON PURPOSE: disconnecting ERASES the envelopes (set to NULL) instead of
--                               keeping old ciphertext. No route returns these columns; no log line carries them.
--   trader_broker_oauth_states  the one-time `state` of a broker sign-in the trader started (stored as SHA-256 only), so a callback can be matched to the trader and used once, within 15 minutes.
-- Every change is recorded in audit_events by the trader (the application writes it with the change). No secret, token or key is ever written to audit_events.
-- Every key between two of a trader's tables carries the owner column (connection_id, user_id) -> (id, user_id), so a row can never point at another trader's connection.
-- PRECONDITIONS. 0107 applied. LOCKING. New tables only. ROLLBACK (forward-only): a later migration drops them; with no rows nothing changes for any trader.
--> statement-breakpoint
CREATE TABLE public.trader_broker_connections (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	broker text NOT NULL CONSTRAINT trader_broker_connections_broker_check CHECK (broker IN ('kite', 'upstox', 'dhan', 'angelone', 'groww')),
	label text NOT NULL CONSTRAINT trader_broker_connections_label_check CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
	status text NOT NULL DEFAULT 'PENDING' CONSTRAINT trader_broker_connections_status_check CHECK (status IN ('PENDING', 'CONNECTED', 'VERIFIED', 'EXPIRED', 'ERROR', 'DISCONNECTED')),
	account_ref text NULL CONSTRAINT trader_broker_connections_account_ref_check CHECK (account_ref IS NULL OR account_ref ~ '^[*A-Za-z0-9_-]{1,24}$'),
	session_expires_at timestamptz NULL,
	verified_at timestamptz NULL,
	last_error_code text NULL CONSTRAINT trader_broker_connections_error_check CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Za-z0-9_.:-]{1,60}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	disconnected_at timestamptz NULL,
	CONSTRAINT trader_broker_connections_disconnected_check CHECK ((status = 'DISCONNECTED') = (disconnected_at IS NOT NULL)),
	CONSTRAINT trader_broker_connections_owner_key UNIQUE (id, user_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trader_broker_connections_one_active ON public.trader_broker_connections (user_id, broker) WHERE status <> 'DISCONNECTED';
--> statement-breakpoint
CREATE INDEX trader_broker_connections_user ON public.trader_broker_connections (user_id, created_at DESC);
--> statement-breakpoint
ALTER TABLE public.trader_broker_connections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_broker_connections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_broker_connections_owner_only ON public.trader_broker_connections USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TABLE public.trader_broker_secrets (
	connection_id uuid PRIMARY KEY,
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	broker text NOT NULL CONSTRAINT trader_broker_secrets_broker_check CHECK (broker IN ('kite', 'upstox', 'dhan', 'angelone', 'groww')),
	app_version integer NOT NULL DEFAULT 0 CONSTRAINT trader_broker_secrets_app_version_check CHECK (app_version >= 0),
	app_envelope text NULL CONSTRAINT trader_broker_secrets_app_envelope_check CHECK (app_envelope IS NULL OR (app_envelope LIKE 'tw1.%' AND char_length(app_envelope) <= 20000)),
	session_version integer NOT NULL DEFAULT 0 CONSTRAINT trader_broker_secrets_session_version_check CHECK (session_version >= 0),
	session_envelope text NULL CONSTRAINT trader_broker_secrets_session_envelope_check CHECK (session_envelope IS NULL OR (session_envelope LIKE 'tw1.%' AND char_length(session_envelope) <= 20000)),
	key_id text NULL CONSTRAINT trader_broker_secrets_key_id_check CHECK (key_id IS NULL OR key_id ~ '^[A-Za-z0-9_.-]{1,40}$'),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT trader_broker_secrets_owner_fk FOREIGN KEY (connection_id, user_id) REFERENCES public.trader_broker_connections(id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE public.trader_broker_secrets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_broker_secrets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_broker_secrets_owner_only ON public.trader_broker_secrets USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TABLE public.trader_broker_oauth_states (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	connection_id uuid NOT NULL,
	state_sha256 text NOT NULL CONSTRAINT trader_broker_oauth_states_hash_check CHECK (state_sha256 ~ '^[0-9a-f]{64}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	expires_at timestamptz NOT NULL,
	used_at timestamptz NULL,
	CONSTRAINT trader_broker_oauth_states_hash_unique UNIQUE (state_sha256),
	CONSTRAINT trader_broker_oauth_states_window_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes'),
	CONSTRAINT trader_broker_oauth_states_owner_fk FOREIGN KEY (connection_id, user_id) REFERENCES public.trader_broker_connections(id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE public.trader_broker_oauth_states ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.trader_broker_oauth_states FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY trader_broker_oauth_states_owner_only ON public.trader_broker_oauth_states USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
