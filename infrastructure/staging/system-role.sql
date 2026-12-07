-- F5 (migration 0049): the SYSTEM role is the worker and scheduler identity. It is the only runtime role that may bind a transaction to a named user (twins_bind_system_user), which the background cycles need because they
-- act for each user without an HTTP request. The API role (twins_app) must NEVER hold this: a compromised API process could then act as any user. Idempotent; run as the database OWNER, AFTER app-role.sql for the same role:
--     CREATE ROLE twins_system LOGIN;  \password twins_system
--     psql -v app_role=twins_system -f app-role.sql      -- the same table/function grants as the API role
--     psql -v system_role=twins_system -f system-role.sql
-- Net effect for the system role: it may bind a named user, and it can no longer bind by session token (it has no token to present).
REVOKE ALL ON FUNCTION twins_bind_system_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION twins_bind_system_user(uuid) TO :"system_role";
REVOKE EXECUTE ON FUNCTION twins_bind_session(text) FROM :"system_role";
-- Stage 10.8/10.9 (migrations 0056, 0057): the marketplace RUNNER is a separate process under this system role. These are its only cross-user doors: claim the next queued or lease-expired job (id + owner
-- only), renew its lease and record its phase, record a recovery decision, and record the isolation preflight. The doors are owned by twins_marketplace_door (NOLOGIN, no BYPASSRLS). The API role is never granted them.
-- The runner is also the only component with container-runtime access; the API host needs none.
REVOKE ALL ON FUNCTION twins_marketplace_claim_job(text, integer), twins_marketplace_heartbeat(uuid, text, text, integer), twins_marketplace_record_recovery(uuid, text, text, jsonb), twins_marketplace_report_runtime(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION twins_marketplace_claim_job(text, integer), twins_marketplace_heartbeat(uuid, text, text, integer), twins_marketplace_record_recovery(uuid, text, text, jsonb), twins_marketplace_report_runtime(text, text, jsonb) TO :"system_role";

-- R2 closure D-R2-1: app-role.sql no longer grants the legacy operator book (class B) to a runtime role, because the API's session routes must never reach it. The worker and scheduler run the legacy cycle
-- (risk decisions, sizing, portfolio and breaker gates, agent runs, shadow observations, the legacy paper loop) under THIS role, so they get the book back here with exactly the privileges the generic rule gave
-- them before (append-only tables: SELECT, INSERT; others: SELECT, INSERT, UPDATE; risk_approvals: SELECT only - it is written only by twins_record_risk_approval; the bot's own tables: nothing).
-- Run this script AFTER app-role.sql for the same role (app-role.sql revokes all table privileges first).
SELECT set_config('twins.system_role', :'system_role', false);
DO $$
DECLARE
	r text := current_setting('twins.system_role');
	t record;
	book text[] := ARRAY['risk_decisions', 'risk_approval_cards', 'paper_trades', 'paper_trade_events', 'paper_outcomes', 'agent_orchestrator_runs', 'agent_orchestrator_syntheses', 'agent_runs', 'agent_findings', 'agent_evidence_references', 'shadow_observations', 'loss_events', 'circuit_breaker_events'];
BEGIN
	FOR t IN SELECT c.relname AS name,
	               (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'event_hash' AND NOT a.attisdropped)
	                OR EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND NOT g.tgisinternal AND g.tgname LIKE '%\_no\_update\_delete')) AS append_only
	           FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname = ANY (book) LOOP
		IF t.name = 'risk_approval_cards' OR t.append_only THEN EXECUTE format('GRANT SELECT, INSERT ON %I TO %I', t.name, r);
		ELSE EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO %I', t.name, r); END IF;
	END LOOP;
	EXECUTE format('GRANT SELECT ON risk_approvals, risk_decisions_effective TO %I', r);
	-- R3 (migration 0063): the scheduler records schedule runs and operational alerts (app-role.sql leaves them read-only for the API) and prunes the three ops tables through the bounded retention door
	IF to_regclass('public.ops_schedule_runs') IS NOT NULL THEN
		EXECUTE format('GRANT SELECT, INSERT, UPDATE ON ops_schedule_runs, ops_alerts TO %I', r);
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_ops_prune(integer) TO %I', r);
	END IF;
END
$$;
-- HB-04: the research-assessment check of the worker's start-up probe and legacy paper loop
GRANT EXECUTE ON FUNCTION twins_research_assessment(uuid, uuid, integer), twins_agent_evidence_fp(uuid, text) TO :"system_role";
-- Web Intelligence (migration 0079): the crawl scheduler and reconciler doors (owned by the NOLOGIN door role twins_web_door; they return job / source ids and owners only, never content). Worker only: the API
-- role is never granted them. Granted whenever they exist.
DO $$
BEGIN
	IF to_regprocedure('public.twins_web_reconcile(integer, integer)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_web_reconcile(integer, integer), twins_web_due_sources(integer) TO %I', current_setting('twins.system_role'));
	END IF;
END
$$;
-- 5 Dec 2026 (0113, track T3): the live reconciliation loop (services/worker liveReconcile, which runs as the system role) lists the traders to reconcile through this door (user ids only).
-- Worker only: the API role is never granted it (r2TenancySweep). Granted whenever it exists, so the script also applies to a database before 0113.
DO $$
BEGIN
	IF to_regprocedure('public.twins_live_trader_users(integer)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_live_trader_users(integer) TO %I', current_setting('twins.system_role'));
	END IF;
END
$$;
