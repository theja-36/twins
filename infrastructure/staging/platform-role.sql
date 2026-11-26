-- Least-privilege Postgres role for the API's PLATFORM (shared service key) routes (R2 closure, decision D-R2-1). Idempotent; run as the database OWNER after every migration, and after the role exists:
--     CREATE ROLE twins_platform LOGIN;   \password twins_platform
--   psql -v platform_role=twins_platform -f platform-role.sql
-- The API opens a SEPARATE, small pool with this role (TWINS_PLATFORM_DATABASE_URL) and uses it ONLY for the routes authenticated by the shared service key (TWINS_API_KEY) or the admin key
-- (TWINS_ADMIN_API_KEY), and for the admin session's legacy notification feed: risk decisions and approvals, approval cards, the legacy paper book, agent status, intelligence, notifications, the live
-- feeds and the paper switch. Trader and admin SESSION routes never use it, and the ordinary runtime roles (app-role.sql) no longer hold the legacy operator book at all.
--
-- What it can do, and nothing else:
--   * READ the legacy operator book (class B: risk decisions sized against the single platform capital, approvals and cards, the legacy paper book, agent runs on legacy decisions, breaker and loss
--     ledgers), the legacy platform-global intake it is derived from (class A: Telegram messages and sources, signals, claims, validations, stop-loss evidence), the shared historical archive the
--     intelligence routes read, and the platform controls (system controls, paper switch, agent engine state, blackout calendar, intake outbox counts);
--   * WRITE only: an approval card (INSERT), an approve / reject through twins_record_risk_approval (which re-checks eligibility inside the database), the paper switch through twins_paper_set_switch (audited),
--     and an audit_events row for each of those operations;
--   * it holds NO privilege on any user-owned or row-level-secured table, cannot bind or name a user, is NOBYPASSRLS,
--     and is a member of no role - so it can never become a general row-level-security bypass.
SELECT set_config('twins.platform_role', :'platform_role', false);
ALTER ROLE :"platform_role" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE :"platform_role" SET statement_timeout = '30s';
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"platform_role";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"platform_role";
REVOKE ALL ON SCHEMA public FROM :"platform_role";
GRANT USAGE ON SCHEMA public TO :"platform_role";
-- class B: the legacy operator book (read)
GRANT SELECT ON risk_decisions, risk_decisions_effective, risk_approvals, risk_approval_cards, paper_trades, paper_trade_events, paper_outcomes,
	agent_orchestrator_runs, agent_orchestrator_syntheses, agent_runs, agent_findings, agent_evidence_references, shadow_observations, loss_events, circuit_breaker_events TO :"platform_role";
-- class A: the platform-global legacy intake those decisions derive from (read)
GRANT SELECT ON signals, signal_validations, signal_validation_eligibility, options_claims, stop_loss_validations, telegram_messages, telegram_sources, telegram_intake_outbox, instruments TO :"platform_role";
-- the shared historical archive read by the source-intelligence routes (read)
DO $$
DECLARE r text := current_setting('twins.platform_role'); t text;
BEGIN
	FOR t IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname LIKE 'historical\_%' LOOP
		EXECUTE format('GRANT SELECT ON %I TO %I', t, r);
	END LOOP;
END
$$;
-- platform controls and registry (read)
GRANT SELECT ON system_controls, paper_switch, paper_switch_events, agent_engine_state, agent_definitions, event_blackout_windows TO :"platform_role";
-- writes: an approval card, and the audit trail of every state-changing platform operation
GRANT INSERT ON risk_approval_cards TO :"platform_role";
-- G-19 (0087): APPEND only (the role never reads the audit trail; the chain trigger runs as its owner)
REVOKE SELECT ON audit_events FROM :"platform_role";
GRANT INSERT ON audit_events TO :"platform_role";
-- doors: the approval record (re-checks eligibility in the database), the research assessment it relies on, the audited paper switch
GRANT EXECUTE ON FUNCTION twins_record_risk_approval(uuid, uuid, text, text, jsonb, text, timestamptz), twins_research_assessment(uuid, uuid, integer), twins_agent_evidence_fp(uuid, text), twins_paper_set_switch(boolean, text, text) TO :"platform_role";
-- never a user identity
REVOKE EXECUTE ON FUNCTION twins_bind_session(text), twins_bind_system_user(uuid) FROM :"platform_role";
