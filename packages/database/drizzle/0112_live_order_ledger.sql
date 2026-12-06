-- The LIVE order ledger, persisted (packages/execution/src/live/ledger.ts described it as "a database-backed one needs its own migration"). Owner decision, 5 Dec 2026: per-trader live trading.
--   live_order_tickets  a previewed live order: the exact terms the trader saw (their SHA-256 is what they confirm), the broker connection, and the preview's checks. State PREVIEWED ->
--                       SUBMITTED / EXPIRED / REFUSED. A ticket expires 120 seconds after its preview; a confirmation of an expired or changed ticket is refused.
--   live_orders         one row per order TWINS asked a broker to place for a trader: the idempotency key (sent as the broker's order tag), the request, and the CURRENT state, broker order id,
--                       filled quantity and average price. The state is never changed without an event saying why (the application writes both in one transaction).
--   live_order_events   APPEND-ONLY events, each chained to the previous one of its order by SHA-256 (the same scheme as the in-memory ledger: verifyLiveChain). Never updated or deleted.
-- All three are owner-only (FORCE row-level security). An order is unique per trader and key (a retry finds the existing order, never a second one).
-- PRECONDITIONS. 0109 applied. LOCKING. New tables only. ROLLBACK (forward-only).
--> statement-breakpoint
CREATE TABLE public.live_order_tickets (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	connection_id uuid NOT NULL,
	decision_id uuid NULL,
	approval_ref text NOT NULL CONSTRAINT live_order_tickets_approval_check CHECK (char_length(approval_ref) BETWEEN 1 AND 80),
	origin text NOT NULL CONSTRAINT live_order_tickets_origin_check CHECK (origin IN ('TRADER', 'AUTO')),
	terms jsonb NOT NULL,
	terms_sha256 text NOT NULL CONSTRAINT live_order_tickets_hash_check CHECK (terms_sha256 ~ '^[0-9a-f]{64}$'),
	preview jsonb NOT NULL,
	state text NOT NULL DEFAULT 'PREVIEWED' CONSTRAINT live_order_tickets_state_check CHECK (state IN ('PREVIEWED', 'SUBMITTED', 'EXPIRED', 'REFUSED')),
	live_order_id uuid NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	expires_at timestamptz NOT NULL,
	decided_at timestamptz NULL,
	CONSTRAINT live_order_tickets_window_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
	CONSTRAINT live_order_tickets_connection_owner_fk FOREIGN KEY (connection_id, user_id) REFERENCES public.trader_broker_connections(id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX live_order_tickets_user ON public.live_order_tickets (user_id, created_at DESC);
--> statement-breakpoint
ALTER TABLE public.live_order_tickets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.live_order_tickets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY live_order_tickets_owner_only ON public.live_order_tickets USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TABLE public.live_orders (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	connection_id uuid NOT NULL,
	decision_ref text NOT NULL CONSTRAINT live_orders_decision_check CHECK (char_length(decision_ref) BETWEEN 1 AND 80),
	approval_ref text NOT NULL CONSTRAINT live_orders_approval_check CHECK (char_length(approval_ref) BETWEEN 1 AND 80),
	order_key text NOT NULL CONSTRAINT live_orders_key_check CHECK (order_key ~ '^[A-Za-z0-9]{1,20}$'),
	preview_sha256 text NOT NULL CONSTRAINT live_orders_preview_check CHECK (preview_sha256 ~ '^[0-9a-f]{64}$'),
	adapter_kind text NOT NULL CONSTRAINT live_orders_kind_check CHECK (adapter_kind IN ('MOCK', 'BROKER')),
	adapter_name text NOT NULL CONSTRAINT live_orders_adapter_check CHECK (adapter_name ~ '^[a-z0-9-]{1,30}$'),
	request jsonb NOT NULL,
	state text NOT NULL CONSTRAINT live_orders_state_check CHECK (state IN ('SUBMITTING', 'UNKNOWN', 'OPEN', 'PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'REJECTED', 'NOT_PLACED')),
	broker_order_id text NULL CONSTRAINT live_orders_broker_id_check CHECK (broker_order_id IS NULL OR broker_order_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
	filled_quantity integer NOT NULL DEFAULT 0 CONSTRAINT live_orders_filled_check CHECK (filled_quantity >= 0),
	average_price numeric(14, 4) NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	updated_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT live_orders_key_unique UNIQUE (user_id, order_key),
	CONSTRAINT live_orders_owner_key UNIQUE (id, user_id),
	CONSTRAINT live_orders_connection_owner_fk FOREIGN KEY (connection_id, user_id) REFERENCES public.trader_broker_connections(id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX live_orders_user_open ON public.live_orders (user_id, state);
--> statement-breakpoint
ALTER TABLE public.live_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.live_orders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY live_orders_owner_only ON public.live_orders USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TABLE public.live_order_events (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	live_order_id uuid NOT NULL,
	user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	seq integer NOT NULL CONSTRAINT live_order_events_seq_check CHECK (seq >= 1),
	at timestamptz NOT NULL,
	event_type text NOT NULL CONSTRAINT live_order_events_type_check CHECK (event_type ~ '^[A-Z_]{3,40}$'),
	detail jsonb NOT NULL,
	prev_hash text NOT NULL CONSTRAINT live_order_events_prev_check CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
	hash text NOT NULL CONSTRAINT live_order_events_hash_check CHECK (hash ~ '^[0-9a-f]{64}$'),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT live_order_events_seq_unique UNIQUE (live_order_id, seq),
	CONSTRAINT live_order_events_owner_fk FOREIGN KEY (live_order_id, user_id) REFERENCES public.live_orders(id, user_id) ON DELETE RESTRICT
);
--> statement-breakpoint
ALTER TABLE public.live_order_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.live_order_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY live_order_events_owner_only ON public.live_order_events USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
CREATE TRIGGER live_order_events_no_update_delete BEFORE UPDATE OR DELETE ON public.live_order_events FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER live_order_events_no_truncate BEFORE TRUNCATE ON public.live_order_events FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
