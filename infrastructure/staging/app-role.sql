-- Least-privilege Postgres role for the RUNTIME services (api, worker, scheduler) - Stage 1 / Task 3 role separation. Idempotent; run as the database
-- OWNER (the role that runs migrations) AFTER every migration, and after the role exists:
--     CREATE ROLE twins_app LOGIN;          -- then set its password WITHOUT it appearing in a command line, history or the repository
--     \password twins_app
--   psql -v app_role=twins_app -f app-role.sql
-- Roles: the OWNER (schema + migrations + the safety-control / audit-verify jobs) is separate from this RUNTIME role and from the approval bot (twins_bot).
-- R2 closure: the API process opens THREE pools - this runtime role for every trader and admin session route, the authentication role for the AuthService store (auth-role.sql, TWINS_AUTH_DATABASE_URL) and the
-- platform role for the shared-service-key routes over the legacy operator book (platform-role.sql, TWINS_PLATFORM_DATABASE_URL). This role holds neither the credential doors nor the operator book.
-- Phase C SE-13: a FOURTH pool runs the trader Telegram bot on its own role (this script, then trader-bot-role.sql; TWINS_TRADER_BOT_DATABASE_URL). The bot's doors are revoked from every role this script is run for.
-- The runtime role can read and append, but it can NOT: UPDATE/DELETE/TRUNCATE any protected audit table, change a runtime safety control, write the
-- audit chain heads, own or alter any table, disable a trigger (needs ownership or the TRIGGER privilege, which it lacks), or create objects.
-- Protected (append-only, hash-chained): audit_events, signal_validations, telegram_messages, options_claims, system_control_events, stop_loss_validations.
-- No DELETE is granted on ANY table: the application never deletes rows. A table that has an event_hash column or a *_no_update_delete trigger is
-- treated as append-only automatically, so a future audit table cannot be left writable by forgetting to list it here.
SELECT set_config('twins.app_role', :'app_role', false);
ALTER ROLE :"app_role" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE :"app_role" SET statement_timeout = '30s';
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"app_role";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"app_role";
REVOKE ALL ON SCHEMA public FROM :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
DO $$
DECLARE
	r text := current_setting('twins.app_role');
	t record;
	-- no access at all: the approval bot's tables (the bot has its own role) and anything only the owner/admin path may touch. twins_control_privileged_roles (migration 0047) is the allowlist of owner roles for risk_control_events: if the runtime role could append to it, it could allow-list itself
	none_for_runtime text[] := ARRAY['platform_super_admins', 'trader_invitations', 'platform_setup', 'auth_challenges', 'account_requests', 'claim_review_cards', 'claim_reviews', 'approval_bot_events', 'approval_bot_state', 'system_control_events', 'audit_chain_heads', 'agent_engine_state_events', 'twins_control_privileged_roles', 'twins_txn_identity', 'news_budget_reservations', 'telegram_webhook_updates', 'ai_budget_reservations', 'access_code_expiry' /* D52 (0085): door-only */,
		-- R2 closure D-R2-4: the credential and session tables belong to the AUTHENTICATION role only (auth-role.sql)
		'user_sessions', 'auth_login_failures',
		-- R2 closure D-R2-1: the legacy operator book (class B). Read only by the platform (service-key) role (platform-role.sql) and written only by the worker / scheduler system role (system-role.sql) and
		-- the approval bot (approval-bot-role.sql). risk_decisions_effective is an owner-rights view over risk_decisions: a SELECT on it would re-open the book, so it is excluded with its table.
		'risk_decisions', 'risk_decisions_effective', 'risk_approvals', 'risk_approval_cards', 'paper_trades', 'paper_trade_events', 'paper_outcomes', 'agent_orchestrator_runs', 'agent_orchestrator_syntheses', 'agent_runs', 'agent_findings', 'agent_evidence_references', 'shadow_observations', 'loss_events', 'circuit_breaker_events',
		-- R2 closure D-R2-3: backtesting is UNAVAILABLE until an approved design separates shared templates, platform benchmarks, user configurations, runs and results (the tables are owner-safe since 0062)
		'backtests', 'backtest_results',
		-- R3 (migration 0063): the reconciliation ledger is written and read ONLY through the administrator doors (twins_budget_reconcile / _reconciliation_log), never directly
		'budget_reconciliations',
		-- D50 (migration 0078): the estimate -> actual cost ledger is written only by the budget door (twins_ai_reconcile_actual) and read only through the analytics doors
		'ai_cost_reconciliations',
		-- 0108: the schedule allow-list is written only by feed-schedule-role.sql as the database OWNER and read only by its bind door; no runtime role may read or extend it
		'twins_schedule_principals'];
	-- column grants only (handled after the loop): users is readable column by column and NEVER password_hash (R2 closure D-R2-4)
	column_only text[] := ARRAY['users'];
	-- read only: the runtime safety controls are changed only through the owner-run safety-control CLI
	read_only text[] := ARRAY['system_controls', 'telegram_intake_outbox_replays', 'agent_engine_state', 'orders', 'fills', 'positions', 'paper_switch', 'paper_switch_events', 'user_decisions', 'user_decision_events', 'risk_control_events', 'marketplace_runtime_reports', 'ops_schedule_runs', 'ops_alerts', 'security_governed_objects']; -- ops_schedule_runs / ops_alerts (R3, 0063): written only by the scheduler under the system role (system-role.sql); the API reads them for the Operations Centre. ops_process_heartbeats keeps the generic SELECT, INSERT, UPDATE: every process upserts its OWN row (the database stamps db_role). -- marketplace_runtime_reports (migration 0056) is written only by the runner's definer door. risk_control_events (migration 0047): the runtime role keeps SELECT only and records a halt ONLY through twins_set_user_halt (SECURITY DEFINER, owned by twins_control_writer); the generic append-only rule below would otherwise give it INSERT. -- the replay log is written only by the owner-run operations CLI (dead-letter replay); orders / fills / positions are the execution tables: no execution service exists and the runtime role gets SELECT only (P1 hardening, migration 0029); risk_approvals is written ONLY by twins_record_risk_approval (SECURITY DEFINER), never by an INSERT of this role
	-- insert only: the approval card is created by the application and then only ever advanced by the approval bot's SECURITY DEFINER functions
	insert_only text[] := ARRAY[]::text[]; -- (risk_approval_cards moved to the platform role, R2 closure D-R2-1)
BEGIN
	FOR t IN SELECT c.relname AS name, c.relkind AS kind,
	               (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'event_hash' AND NOT a.attisdropped)
	                OR EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND NOT g.tgisinternal AND g.tgname LIKE '%\_no\_update\_delete')) AS append_only
	           FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') LOOP
		IF t.name = ANY (none_for_runtime) OR t.name = ANY (column_only) THEN
			CONTINUE;
		ELSIF t.kind = 'v' THEN
			EXECUTE format('GRANT SELECT ON %I TO %I', t.name, r); -- views (e.g. signal_validation_eligibility) are read-only
		ELSIF t.name = ANY (read_only) THEN
			EXECUTE format('GRANT SELECT ON %I TO %I', t.name, r);
		ELSIF t.name = ANY (insert_only) THEN
			EXECUTE format('GRANT SELECT, INSERT ON %I TO %I', t.name, r);
		ELSIF t.append_only THEN
			EXECUTE format('GRANT SELECT, INSERT ON %I TO %I', t.name, r);
		ELSE
			EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO %I', t.name, r);
		END IF;
	END LOOP;
	-- R2 closure D-R2-4: the credential doors (migration 0060) are the authentication role's only; revoked from this role whenever they exist
	IF to_regprocedure('public.twins_auth_credential(text)') IS NOT NULL THEN
		EXECUTE format('REVOKE EXECUTE ON FUNCTION twins_auth_credential(text), twins_auth_set_password(uuid, text), twins_auth_rehash(uuid, text, text) FROM %I', r);
	END IF;
	-- R3 (migration 0063): the budget-reconciliation doors (each refuses unless an ACTIVE ADMIN is bound) and the two aggregate doors (counts only: no user, run or instance). Granted whenever they exist.
	-- D27/D28 (migration 0071): the super-admin flag read (an administrator carrying it manages administrators), the trader-policy door (refuses unless an ACTIVE ADMIN is bound, for a TRADER target) and the
	-- worker's distribution view (active traders and their latest policy: ids and policy fields only). Granted whenever they exist.
	IF to_regprocedure('public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_is_super_admin(uuid), twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text), twins_distribution_policies() TO %I', r);
	END IF;
	-- D39 (migration 0074): the trader-policy door gains the capital ceiling (the 10-argument form is dropped by that migration).
	IF to_regprocedure('public.twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text, numeric)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_is_super_admin(uuid), twins_set_trader_policy(uuid, uuid, boolean, text[], text[], numeric, numeric, integer, boolean, text, numeric), twins_distribution_policies() TO %I', r);
	END IF;
	-- Phase 2 (migration 0088): the inbox retry door (identifiers only: notification, trader, channel, attempt, error code; the retry itself runs in the trader's own bound transaction) and the
	-- recommendation reassignment door (refuses unless an ACTIVE ADMIN managing BOTH traders is bound). Granted whenever they exist.
	IF to_regprocedure('public.twins_reassign_recommendation(uuid, uuid, uuid, uuid, text)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_due_inbox_retries(integer), twins_reassign_recommendation(uuid, uuid, uuid, uuid, text) TO %I', r);
	END IF;
	-- Phase 10 step 43 (migration 0101): the trader Telegram doors (redeem a one-time link code from a private chat; the active link of a chat for its own Telegram user; the active links). Phase C SE-13
	-- (migration 0106): only the trader bot calls them, and it runs on its OWN role (trader-bot-role.sql grants them there). REVOKED from the role this script is run for, whenever they exist; earlier
	-- versions of this script granted them here.
	IF to_regprocedure('public.twins_telegram_link_redeem(text, bigint, bigint, text)') IS NOT NULL THEN
		EXECUTE format('REVOKE EXECUTE ON FUNCTION twins_telegram_link_redeem(text, bigint, bigint, text), twins_telegram_link_for_chat(bigint, bigint), twins_telegram_active_links() FROM %I', r);
	END IF;
	-- Phase 10 step 44 (migration 0102): which hub connection runs the trader Telegram bot (identifiers only: instance, owner, credential version). Granted whenever it exists.
	IF to_regprocedure('public.twins_trader_bot_source()') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_trader_bot_source() TO %I', r);
	END IF;
	-- Step 45 security review, finding 4 (migration 0105): the bot runs outside any request, so it binds a trader ONLY through that trader's active Telegram link (chat AND Telegram user; never a
	-- named user, never an administrator), lists the links with their Telegram user, and reads the sealed credential of THE bot connection only. twins_bind_system_user stays revoked (F5).
	-- Phase C SE-13 (migration 0106): the two identifiers are not secret and the list door enumerates them, so a role holding these doors could act as ANY linked trader without a session. They
	-- belong to the trader bot's own role only (trader-bot-role.sql, run AFTER this script for that role); this script REVOKES them from the role it is run for (the API role and the system role).
	IF to_regprocedure('public.twins_bind_telegram_link(bigint, bigint)') IS NOT NULL THEN
		EXECUTE format('REVOKE EXECUTE ON FUNCTION twins_bind_telegram_link(bigint, bigint), twins_telegram_active_link_identities(), twins_trader_bot_credential() FROM %I', r);
	END IF;
	-- Final-audit completion (migration 0108, gaps B-18 / I-8 / I-9): the API's two schedules (owner market feed, RSS collection) run outside any request and bind ONLY a user the deployment
	-- named for them, through twins_bind_schedule_principal. That door belongs to the feed-schedule role only (feed-schedule-role.sql, run AFTER this script for that role); this script REVOKES
	-- it from the role it is run for, so the API role (an injection on an HTTP route, say) can never bind the feed owner without a session (F5).
	IF to_regprocedure('public.twins_bind_schedule_principal(uuid, text)') IS NOT NULL THEN
		EXECUTE format('REVOKE EXECUTE ON FUNCTION twins_bind_schedule_principal(uuid, text) FROM %I', r);
	END IF;
	-- Phase 8 step 10 (migration 0091, GR-05): the administrator's review door (refuses unless an ACTIVE ADMIN is bound as themself) and the identifier-only review read the worker's distribution
	-- step uses. Granted whenever they exist.
	IF to_regprocedure('public.twins_review_candidate(uuid, uuid, text, text)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_review_candidate(uuid, uuid, text, text), twins_candidate_reviews(uuid[]) TO %I', r);
	END IF;
	-- D34/D35 (migration 0074): invitations with a one-time code and a Trader ID; each door requires an ACTIVE ADMIN bound to the transaction (a SUPER_ADMIN for an ADMIN invitation).
	-- D41-D46 (migration 0075): account requests (an administrator lists and decides those addressed to them; the platform owner the ADMIN ones), Access Code rotation, and the ownership
	-- test; each door requires an ACTIVE ADMIN bound to the transaction. Granted whenever they exist.
	IF to_regprocedure('public.twins_request_list(uuid)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_request_list(uuid), twins_trader_request_decide(uuid, uuid, boolean, text, uuid, text), twins_admin_request_decide(uuid, uuid, boolean, text, uuid), twins_access_code_rotate(uuid, uuid, text), twins_manages_trader(uuid, uuid) TO %I', r);
	END IF;
	-- D51/D52 (migration 0085): an administrator creates a trader directly, issues an Access Code with an optional expiry, revokes it, corrects a trader's name and reads their own traders' activity; each door requires the ACTIVE
	-- ADMIN bound to the transaction and acts only on that administrator's traders. The facts helper (twins_activity_facts) belongs to no role. Granted whenever they exist.
	IF to_regprocedure('public.twins_admin_create_trader(uuid, uuid, uuid, text, text, text, timestamp with time zone)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_trader_accounts_summary(uuid, uuid), twins_trader_open_positions(uuid, uuid, integer), twins_access_code_rotate(uuid, uuid, text, timestamptz), twins_access_code_expiries(uuid), twins_admin_create_trader(uuid, uuid, uuid, text, text, text, timestamptz), twins_access_code_revoke(uuid, uuid, text), twins_trader_rename(uuid, uuid, text), twins_trader_activity(uuid, uuid, integer), twins_trader_activity_recent(uuid, integer) TO %I', r);
	END IF;
	IF to_regprocedure('public.twins_invitation_issue(uuid, text, text, text, text, timestamp with time zone)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_invitation_issue(uuid, text, text, text, text, timestamptz), twins_invitation_regenerate(uuid, uuid, text, timestamptz), twins_invitation_mark_sent(uuid, uuid) TO %I', r);
	END IF;
	-- D29/D30 (migration 0072): trader groups and invitations, written only through doors that require an ACTIVE ADMIN bound to the transaction. Granted whenever they exist.
	IF to_regprocedure('public.twins_invitation_list(uuid)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_trader_group_create(uuid, text, text), twins_trader_group_member(uuid, uuid, uuid, boolean), twins_invitation_create(uuid, text, text, text, timestamptz), twins_invitation_revoke(uuid, uuid), twins_invitation_list(uuid) TO %I', r);
	END IF;
	-- D49 (migration 0077): the policy reservation door, the spend/analytics doors (each refuses unless an ACTIVE ADMIN is bound) and the gateway door (THE OpenRouter connection, sealed). Granted whenever they exist.
	IF to_regprocedure('public.twins_ai_reserve_policy(uuid, numeric, numeric)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_ai_reserve_policy(uuid, numeric, numeric), twins_ai_spend_summary(), twins_ai_agent_spend(), twins_ai_usage_analytics(timestamptz, timestamptz, text, text), twins_ai_recent_requests(integer, boolean), twins_ai_gateway() TO %I', r);
	END IF;
	-- D50 (migration 0078): per-agent spend, budget history and the estimate -> actual reconciliation doors (each refuses unless an ACTIVE ADMIN is bound)
	IF to_regprocedure('public.twins_ai_reconcile_actual(uuid, text, numeric, integer)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_ai_agent_budget_spend(), twins_ai_monthly_history(integer), twins_ai_reconcile_candidates(integer), twins_ai_reconcile_actual(uuid, text, numeric, integer) TO %I', r);
	END IF;
	-- Website governance (migration 0080): the review door shows an ACTIVE ADMIN the current website of every website connection (names and settings only), so outdated terms / rules requests are refused
	IF to_regprocedure('public.twins_web_review_sites()') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_web_review_sites(), twins_web_bound_admin() TO %I', r);
	END IF;
	IF to_regprocedure('public.twins_budget_reconcile(text, uuid, text, numeric, text, text, text, text)') IS NOT NULL THEN
		EXECUTE format('GRANT EXECUTE ON FUNCTION twins_budget_uncertain_list(integer), twins_budget_reconcile(text, uuid, text, numeric, text, text, text, text), twins_budget_reconciliation_log(integer), twins_budget_uncertain_summary(), twins_ops_integration_summary() TO %I', r);
	END IF;
END
$$;
-- R2 closure D-R2-1: the HB-04 research-assessment reads, the research doors and the risk-approval door moved to the platform role (platform-role.sql, the API's service-key routes) and the system role
-- (system-role.sql, the worker's legacy cycle and start-up probe). Earlier versions of this script granted them here; they are revoked explicitly so a re-run removes them.
REVOKE EXECUTE ON FUNCTION twins_research_assessment(uuid, uuid, integer), twins_agent_evidence_fp(uuid, text), twins_record_risk_approval(uuid, uuid, text, text, jsonb, text, timestamptz) FROM :"app_role";
-- Stage 07: the only doors to user_decisions / user_decision_events (the runtime role has no direct write on them). Each function acts only for the user bound to the transaction.
GRANT EXECUTE ON FUNCTION twins_create_user_decision(jsonb), twins_end_user_decision(uuid, text, text, text), twins_invalidate_decision(uuid, text, jsonb, text), twins_record_decision_approval(uuid, text, jsonb, text, text) TO :"app_role";
-- R2 closure D-R2-4: users is readable column by column, NEVER password_hash; the runtime role writes no column of users. Sign-in, sessions, password changes, user creation and the role/active doors belong to the
-- authentication role (auth-role.sql); the doors earlier versions granted here are revoked explicitly. A runtime role that can still read the hash refuses to start (checkAuthBoundary).
GRANT SELECT (id, email, display_name, role, is_active, created_at, updated_at) ON users TO :"app_role";
-- D34 (migration 0074): the public Trader ID and when the e-mail was verified (neither is a secret); written only by the database doors
DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'trader_code') THEN EXECUTE format('GRANT SELECT (trader_code, email_verified_at) ON users TO %I', current_setting('twins.app_role')); END IF; END $$;
-- D41-D43 (migration 0075): the Admin ID, the trader's administrator and when its Access Code was issued (never the Access Code's hash)
DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'admin_code') THEN EXECUTE format('GRANT SELECT (admin_code, owner_admin_id, access_code_issued_at) ON users TO %I', current_setting('twins.app_role')); END IF; END $$;
-- Phase 3.1 (migration 0082): news_evidence is append-only (its trigger name ends in _no_update_delete, so the loop above granted SELECT, INSERT); event clustering may set the event link and
-- nothing else (the trigger also refuses moving a linked row to another event)
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.news_evidence') AND tgname = 'news_evidence_no_update_delete') THEN EXECUTE format('GRANT UPDATE (news_event_id) ON news_evidence TO %I', current_setting('twins.app_role')); END IF; END $$;
REVOKE EXECUTE ON FUNCTION twins_create_user(text, text, text, text, uuid), twins_set_user_role(uuid, uuid, text), twins_set_user_active(uuid, uuid, boolean), twins_clear_login_failures(text) FROM :"app_role";
-- (the credential doors of migration 0060 are revoked inside the DO block above, only when they exist, so this script stays runnable against any migrated database and keeps a single DO block)
-- Stage 02: accounts and broker_connections are row-level protected; the worker / scheduler cycles list accounts across users only through these identifier-only definer functions.
GRANT EXECUTE ON FUNCTION twins_list_active_accounts(), twins_list_active_account_users(integer) TO :"app_role";
-- the paper switch door moved to the platform role with the admin-key route that is its only caller (R2 closure D-R2-1)
REVOKE EXECUTE ON FUNCTION twins_paper_set_switch(boolean, text, text) FROM :"app_role";

-- Risk-control hardening (migration 0047, amends ADR-015): the one door through which the planning cycle records a USER-scope halt. Not executable by PUBLIC; the runtime role has no direct INSERT on risk_control_events (read_only above).
REVOKE ALL ON FUNCTION twins_set_user_halt(text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION twins_set_user_halt(text, text, timestamptz) TO :"app_role";

-- F5 (migration 0049): the acting user is bound by the DATABASE. THIS role (the API) may bind only the owner of a live session token; it can NOT name a user (twins_bind_system_user is for the separate system role, system-role.sql).
-- twins_txn_identity is written only by those two doors: it is in none_for_runtime above, and the PUBLIC SELECT (RLS-limited to the caller's own transaction) is what lets policies read the bound user.
REVOKE ALL ON FUNCTION twins_bind_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION twins_bind_system_user(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION twins_bind_system_user(uuid) FROM :"app_role";
GRANT EXECUTE ON FUNCTION twins_bind_session(text) TO :"app_role";

-- Stage 10 (migrations 0052-0057; Stage 10.10 defect D-01): the integration doors the API calls. The migrations granted these only when this role ALREADY existed, so a role created after migrating could call
-- none of them (AI usage, budgets, Telegram webhook, admin aggregates failed with 42501). Granted here explicitly, like every other door. The four marketplace RUNNER doors are NOT granted (system-role.sql only).
GRANT EXECUTE ON FUNCTION twins_news_reserve_budget(uuid, numeric, numeric), twins_news_settle_budget(uuid, numeric, boolean), twins_news_platform_usage() TO :"app_role";
GRANT EXECUTE ON FUNCTION twins_telegram_webhook_lookup(text), twins_telegram_webhook_record(text, bigint, text) TO :"app_role";
GRANT EXECUTE ON FUNCTION twins_ai_reserve(uuid, numeric, numeric, numeric, numeric, numeric), twins_ai_settle(uuid, numeric, numeric, numeric, boolean), twins_ai_budget_usage(), twins_ai_platform_breakdown() TO :"app_role";
GRANT EXECUTE ON FUNCTION twins_expert_usage(), twins_marketplace_usage(), twins_marketplace_queue_state() TO :"app_role";
