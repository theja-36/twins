-- R4.1 (frontend-first credential management): NON-SECRET credential metadata and two proof times on each integration connection, so the Integration Hub can show what is stored, when it stops
-- working and when it was last proven, without ever reading a credential.
--
-- Forward-only and additive: five columns on public.integration_instances. Every new column is nullable or has a constant default, so PostgreSQL 16 adds them without rewriting the table
-- (a brief ACCESS EXCLUSIVE lock for the catalogue change; the CHECK constraints scan the existing rows once, and this table holds at most a few rows per user). Safe to apply online.
-- No table, role, policy, trigger or function is created or changed: the columns inherit the owner-only FORCE row-level security and the guard trigger of migration 0050, and the
-- runtime role's existing table privileges (app-role.sql is not changed).
--
-- ONE GRANT IS NARROWED (least privilege). Migration 0057 gave the NOLOGIN door role twins_telegram_door a TABLE-wide SELECT on integration_instances (its webhook lookup reads config,
-- admin_state and disconnected_at of connections that have a Telegram webhook). A table-wide grant would silently extend to the new columns. It is replaced by a column grant naming exactly
-- the eighteen columns that existed before this migration, so the door reads what it could read before and none of the new metadata. twins_usage_reader already holds a column grant (0063)
-- and is unaffected. No role gains anything.
--
--   credential_fields        which secret fields the ACTIVE credential holds: { "<field key>": "<last four characters, or empty>" }. The last four characters are recorded only for a field the
--                            provider manifest marks as safe to hint AND only when the value has at least 24 characters; otherwise the value is the empty string. Never the credential itself.
--                            Cleared ('{}') when credentials are revoked or the connection is disconnected.
--   credential_expires_at    when the active credential stops working, if known; credential_expiry_basis says how it is known:
--                              PROVIDER_REPORTED         the provider stated it (for example Dhan's tokenValidity);
--                              DOCUMENTED_DAILY_CUTOFF   the provider documents a daily expiry time (Kite 06:00 IST, Upstox 03:30 IST) and this is the first such time after the latest proof.
--   last_verified_at         the last connection test in which the provider accepted the credential.
--   last_data_at             the last time data receipt was actually proven for this connection (a test or a verification with a fresh exchange timestamp). Never set by a login alone.
ALTER TABLE public.integration_instances
	ADD COLUMN credential_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
	ADD COLUMN credential_expires_at timestamptz,
	ADD COLUMN credential_expiry_basis text,
	ADD COLUMN last_verified_at timestamptz,
	ADD COLUMN last_data_at timestamptz;
--> statement-breakpoint
ALTER TABLE public.integration_instances
	ADD CONSTRAINT integration_instances_credential_fields_check CHECK (jsonb_typeof(credential_fields) = 'object' AND pg_column_size(credential_fields) <= 1024),
	ADD CONSTRAINT integration_instances_expiry_basis_check CHECK (credential_expiry_basis IS NULL OR credential_expiry_basis IN ('PROVIDER_REPORTED', 'DOCUMENTED_DAILY_CUTOFF')),
	ADD CONSTRAINT integration_instances_expiry_pair_check CHECK ((credential_expires_at IS NULL) = (credential_expiry_basis IS NULL));
--> statement-breakpoint
REVOKE SELECT ON public.integration_instances FROM twins_telegram_door;
--> statement-breakpoint
GRANT SELECT (id, user_id, provider_id, name, scope, config, config_state, auth_state, connectivity_state, ingestion_state, quality_state, admin_state, disconnected_at, last_test_at, last_test_ok, last_error_code, created_at, updated_at) ON public.integration_instances TO twins_telegram_door;
