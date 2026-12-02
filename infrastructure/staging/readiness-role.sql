-- Phase C (readiness): lets a RUNTIME role read the migration ledger, so GET /health/ready can tell "migrations at this code's head" (apps/api/src/readiness.ts).
-- Idempotent; run as the database OWNER after migrations and after app-role.sql, like the other role scripts:
--   psql -v app_role=twins_app -f readiness-role.sql
-- What it grants: USAGE on schema drizzle and SELECT on drizzle.__drizzle_migrations ONLY (id, file hash, applied time; no business data, no credential). Nothing else in that schema,
-- and no write of any kind. Without this grant the readiness check fails CLOSED (503 not_ready), never "probably at head".
SELECT set_config('twins.readiness_role', :'app_role', false);
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    EXECUTE format('GRANT USAGE ON SCHEMA drizzle TO %I', current_setting('twins.readiness_role'));
    EXECUTE format('REVOKE ALL ON drizzle.__drizzle_migrations FROM %I', current_setting('twins.readiness_role'));
    EXECUTE format('GRANT SELECT ON drizzle.__drizzle_migrations TO %I', current_setting('twins.readiness_role'));
  END IF;
END $$;
