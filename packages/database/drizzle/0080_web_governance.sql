-- Website governance, Phase 2 (owner directive "TWINS — PHASE 2", 21 November 2026; docs/twins/WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md section 8). ADDITIVE: new columns, two new tables, new guard functions and one
-- door; two CHECK constraints are widened (a new rule-version status); the two guarded tables' guard triggers are re-pointed at dedicated functions. No row is deleted; existing rows are backfilled where a new
-- column needs a value (see each step).
--   1. web_governance_policy (+ _history): the platform owner's switch "a second administrator must approve a website's terms and extraction rules". Defaults to TRUE. Only the platform owner changes it,
--      with a reason; every version is kept (append-only history) and audited by the database itself.
--   2. news_source_approvals: a request is born PENDING and undecided; a decision (who, when, note) is never rewritten; a revocation is recorded in its OWN columns (who, when, why), so revoking never erases who
--      approved. Rows revoked before 0080 had the revoker written over the approver: that is moved to the new columns and the approver restored from the audit trail where it is recorded.
--   3. web_source_rule_versions: every version records the website it was written for (start page, allowed domains) and cannot be approved without it; a change of website INVALIDATES the approved and
--      draft versions (new status, with who / when / why); the second-administrator rule applies to approvals; any active administrator may read and decide (never edit) another administrator's versions.
--   4. twins_web_review_sites(): a door that shows an ACTIVE ADMINISTRATOR the current website (name, start page, allowed domains, state) of every website connection, so a request made for an older
--      website can be recognised and refused. Owned by twins_web_door; EXECUTE is granted by app-role.sql.
--   5. Database-written audit rows for every approval / rule decision, revocation and invalidation, and every policy change (actor = the transaction's bound identity, whatever path made the change).
-- Runtime roles get table grants from app-role.sql's generic rule (SELECT, INSERT, UPDATE; append-only history: SELECT, INSERT); the auth and platform roles get nothing.

-- ---------- 1. the owner's governance policy ----------
CREATE TABLE public.web_governance_policy (
	id smallint PRIMARY KEY DEFAULT 1 CONSTRAINT web_gov_policy_singleton CHECK (id = 1),
	require_second_admin boolean NOT NULL DEFAULT true,
	version integer NOT NULL DEFAULT 1 CONSTRAINT web_gov_policy_version_check CHECK (version >= 1),
	change_reason text CONSTRAINT web_gov_policy_reason_check CHECK (change_reason IS NULL OR (char_length(change_reason) BETWEEN 10 AND 500 AND change_reason !~ '[\x00-\x1f]')),
	updated_at timestamptz NOT NULL DEFAULT now(),
	updated_by uuid
);
--> statement-breakpoint
INSERT INTO public.web_governance_policy (id, require_second_admin, change_reason) VALUES (1, true, 'initial policy (migration 0080): a second administrator approves website terms and rules');
--> statement-breakpoint
CREATE TABLE public.web_governance_policy_history (
	version integer PRIMARY KEY CONSTRAINT web_gov_history_version_check CHECK (version >= 1),
	require_second_admin boolean NOT NULL,
	change_reason text,
	changed_by uuid,
	changed_at timestamptz NOT NULL
);
--> statement-breakpoint
INSERT INTO public.web_governance_policy_history (version, require_second_admin, change_reason, changed_by, changed_at) SELECT version, require_second_admin, change_reason, updated_by, updated_at FROM public.web_governance_policy;
--> statement-breakpoint
CREATE FUNCTION public.twins_web_governance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'the website governance policy is never deleted' USING ERRCODE = '42501'; END IF;
	IF TG_OP = 'INSERT' THEN RAISE EXCEPTION 'the website governance policy exists once' USING ERRCODE = '42501'; END IF;
	IF NOT coalesce(public.twins_is_super_admin(public.twins_bound_user_id()), false) THEN RAISE EXCEPTION 'only the platform owner changes the website governance policy' USING ERRCODE = '42501'; END IF;
	IF NEW.id <> OLD.id THEN RAISE EXCEPTION 'the website governance policy keeps its identity' USING ERRCODE = '42501'; END IF;
	IF NEW.change_reason IS NULL OR NEW.change_reason IS NOT DISTINCT FROM OLD.change_reason THEN RAISE EXCEPTION 'say why the policy changes (10 to 500 characters)' USING ERRCODE = '42501'; END IF;
	NEW.version := OLD.version + 1; NEW.updated_by := public.twins_bound_user_id(); NEW.updated_at := now();
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER web_governance_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON public.web_governance_policy FOR EACH ROW EXECUTE FUNCTION public.twins_web_governance_guard();
--> statement-breakpoint
CREATE TRIGGER web_governance_policy_no_truncate BEFORE TRUNCATE ON public.web_governance_policy FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE FUNCTION public.twins_web_governance_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF pg_trigger_depth() < 2 THEN RAISE EXCEPTION 'the website governance history is written only by a policy change' USING ERRCODE = '42501'; END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER web_governance_history_guard BEFORE INSERT ON public.web_governance_policy_history FOR EACH ROW EXECUTE FUNCTION public.twins_web_governance_history_guard();
--> statement-breakpoint
CREATE TRIGGER web_governance_policy_history_no_update_delete BEFORE UPDATE OR DELETE ON public.web_governance_policy_history FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER web_governance_policy_history_no_truncate BEFORE TRUNCATE ON public.web_governance_policy_history FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
-- every version is kept, and the change is audited by the database (the actor is the bound identity)
CREATE FUNCTION public.twins_web_governance_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO public.web_governance_policy_history (version, require_second_admin, change_reason, changed_by, changed_at) VALUES (NEW.version, NEW.require_second_admin, NEW.change_reason, NEW.updated_by, NEW.updated_at);
	INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
	VALUES (gen_random_uuid(), 'db.web_governance.policy_changed', 'web_governance_policy', NULL, 'user', coalesce(NEW.updated_by::text, session_user),
		jsonb_build_object('version', NEW.version, 'requireSecondAdmin', NEW.require_second_admin, 'previous', OLD.require_second_admin, 'reason', NEW.change_reason));
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER web_governance_policy_record AFTER UPDATE ON public.web_governance_policy FOR EACH ROW EXECUTE FUNCTION public.twins_web_governance_record();
--> statement-breakpoint
ALTER TABLE public.web_governance_policy ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_governance_policy FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_governance_policy_history ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_governance_policy_history FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- the policy is not secret: every runtime role reads it (the guards of the governed tables read it as the caller); only the platform owner can change it (the guard says so too)
CREATE POLICY web_gov_policy_read ON public.web_governance_policy FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY web_gov_policy_owner ON public.web_governance_policy FOR UPDATE USING (coalesce(public.twins_is_super_admin((SELECT public.twins_bound_user_id())), false)) WITH CHECK (coalesce(public.twins_is_super_admin((SELECT public.twins_bound_user_id())), false));
--> statement-breakpoint
CREATE POLICY web_gov_history_read ON public.web_governance_policy_history FOR SELECT USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active));
--> statement-breakpoint
CREATE POLICY web_gov_history_insert ON public.web_governance_policy_history FOR INSERT WITH CHECK (true);
--> statement-breakpoint

-- ---------- 2. approvals: immutable decisions, separate revocation ----------
ALTER TABLE public.news_source_approvals
	ADD COLUMN revoked_at timestamptz,
	ADD COLUMN revoked_by uuid,
	ADD COLUMN revocation_reason text CONSTRAINT news_appr_revocation_reason_check CHECK (revocation_reason IS NULL OR (char_length(revocation_reason) BETWEEN 1 AND 500 AND revocation_reason !~ '[\x00-\x1f]'));
--> statement-breakpoint
ALTER TABLE public.news_source_approvals DISABLE TRIGGER news_approvals_guard;
--> statement-breakpoint
-- rows revoked before 0080: decided_* held the revoker. Move it to revoked_*, and restore who approved (and when) from the API's audit row where one is recorded (otherwise decided_* keeps the revocation).
UPDATE public.news_source_approvals a
SET revoked_at = a.decided_at, revoked_by = a.decided_by, revocation_reason = 'revoked before migration 0080',
	decided_at = coalesce(ev.created_at, a.decided_at), decided_by = coalesce(ev.actor, a.decided_by)
FROM public.news_source_approvals b
LEFT JOIN LATERAL (
	SELECT e.created_at, CASE WHEN e.actor_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN e.actor_id::uuid END AS actor
	FROM public.audit_events e WHERE e.event_type = 'NEWS_APPROVAL_APPROVED' AND e.entity_type = 'news_source_approval' AND e.entity_id = b.id ORDER BY e.created_at DESC LIMIT 1
) ev ON true
WHERE a.id = b.id AND a.status = 'REVOKED';
--> statement-breakpoint
DROP TRIGGER news_approvals_guard ON public.news_source_approvals;
--> statement-breakpoint
ALTER TABLE public.news_source_approvals ADD CONSTRAINT news_appr_revoked CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL));
--> statement-breakpoint
CREATE FUNCTION public.twins_news_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE me uuid := public.twins_bound_user_id(); adm boolean; second boolean;
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'approvals are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF TG_OP = 'INSERT' THEN
		-- a request is born PENDING and undecided (a direct INSERT of an already-approved row is refused)
		IF NEW.status <> 'PENDING' OR NEW.decided_at IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.note IS NOT NULL OR NEW.revoked_at IS NOT NULL OR NEW.revoked_by IS NOT NULL OR NEW.revocation_reason IS NOT NULL THEN
			RAISE EXCEPTION 'an approval request is created PENDING and undecided' USING ERRCODE = 'insufficient_privilege'; END IF;
		NEW.requested_at := now();
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.kind <> OLD.kind OR NEW.subject <> OLD.subject OR NEW.permitted_input <> OLD.permitted_input OR NEW.output_map <> OLD.output_map
		OR NEW.max_items IS DISTINCT FROM OLD.max_items OR NEW.max_cost_usd IS DISTINCT FROM OLD.max_cost_usd OR NEW.timeout_secs IS DISTINCT FROM OLD.timeout_secs OR NEW.requested_at <> OLD.requested_at THEN
		RAISE EXCEPTION 'an approval request never changes after it is made' USING ERRCODE = 'check_violation'; END IF;
	-- a decision is permanent: who decided, when, and the note
	IF OLD.decided_at IS NOT NULL AND (NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.note IS DISTINCT FROM OLD.note) THEN
		RAISE EXCEPTION 'a decision is never rewritten' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by OR NEW.revocation_reason IS DISTINCT FROM OLD.revocation_reason) THEN
		RAISE EXCEPTION 'a revocation is never rewritten' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF NEW.status = OLD.status THEN
		IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'an approval changes only by a decision or a revocation' USING ERRCODE = 'insufficient_privilege'; END IF;
		RETURN NEW;
	END IF;
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = me AND u.role = 'ADMIN' AND u.is_active) INTO adm;
	IF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
		IF NOT adm THEN RAISE EXCEPTION 'only an administrator decides an approval' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.status = 'APPROVED' AND OLD.kind = 'LICENCE' AND OLD.subject = 'web-crawl' AND me = OLD.user_id THEN
			SELECT p.require_second_admin INTO second FROM public.web_governance_policy p WHERE p.id = 1;
			IF coalesce(second, true) THEN RAISE EXCEPTION 'a second administrator must approve a website''s terms (website governance policy)' USING ERRCODE = 'insufficient_privilege'; END IF;
		END IF;
		NEW.decided_at := now(); NEW.decided_by := me; NEW.revoked_at := NULL; NEW.revoked_by := NULL; NEW.revocation_reason := NULL;
		RETURN NEW;
	END IF;
	IF OLD.status = 'APPROVED' AND NEW.status = 'REVOKED' THEN
		-- the owner may withdraw their own approval; any active administrator may revoke one
		IF NOT adm AND OLD.user_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
		IF NEW.revocation_reason IS NULL THEN RAISE EXCEPTION 'a revocation says why' USING ERRCODE = 'check_violation'; END IF;
		NEW.revoked_at := now(); NEW.revoked_by := me;
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'illegal approval status change' USING ERRCODE = 'check_violation';
END
$$;
--> statement-breakpoint
CREATE TRIGGER news_approvals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.news_source_approvals FOR EACH ROW EXECUTE FUNCTION public.twins_news_approval_guard();
--> statement-breakpoint

-- ---------- 3. rule versions: bound to the website; invalidated when it changes ----------
ALTER TABLE public.web_source_rule_versions
	ADD COLUMN site_start_url text CONSTRAINT web_rules_site_start_check CHECK (site_start_url IS NULL OR (char_length(site_start_url) BETWEEN 9 AND 300 AND site_start_url ~ '^https://' AND site_start_url !~ '[\x00-\x20]')),
	ADD COLUMN site_allowed_domains text[] CONSTRAINT web_rules_site_domains_check CHECK (site_allowed_domains IS NULL OR (cardinality(site_allowed_domains) BETWEEN 1 AND 10)),
	ADD COLUMN invalidated_at timestamptz,
	ADD COLUMN invalidated_by uuid,
	ADD COLUMN invalidation_reason text CONSTRAINT web_rules_invalidation_reason_check CHECK (invalidation_reason IS NULL OR (char_length(invalidation_reason) BETWEEN 1 AND 500 AND invalidation_reason !~ '[\x00-\x1f]'));
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions DISABLE TRIGGER web_rules_guard;
--> statement-breakpoint
-- versions written before 0080 are bound to the website their connection points at now (their start page and allowlist as configured)
UPDATE public.web_source_rule_versions v
SET site_start_url = CASE WHEN (i.config->>'start_url') ~ '^https://' AND char_length(i.config->>'start_url') BETWEEN 9 AND 300 AND (i.config->>'start_url') !~ '[\x00-\x20]' THEN i.config->>'start_url' END,
	site_allowed_domains = NULLIF(ARRAY(SELECT DISTINCT lower(btrim(d)) FROM unnest(string_to_array(coalesce(i.config->>'allowed_domains', ''), ',')) AS d WHERE btrim(d) <> '' ORDER BY 1), '{}'::text[])
FROM public.integration_instances i WHERE i.id = v.instance_id AND i.user_id = v.user_id;
--> statement-breakpoint
DROP TRIGGER web_rules_guard ON public.web_source_rule_versions;
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions DROP CONSTRAINT web_rules_status_check;
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions ADD CONSTRAINT web_rules_status_check CHECK (status IN ('DRAFT', 'APPROVED', 'SUPERSEDED', 'REJECTED', 'INVALIDATED'));
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions DROP CONSTRAINT web_rules_decided_check;
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions ADD CONSTRAINT web_rules_decided_check CHECK ((decided_at IS NULL) = (decided_by IS NULL) AND (status <> 'DRAFT' OR decided_at IS NULL) AND (status NOT IN ('APPROVED', 'SUPERSEDED', 'REJECTED') OR decided_at IS NOT NULL));
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions ADD CONSTRAINT web_rules_invalidated_check CHECK ((status = 'INVALIDATED') = (invalidated_at IS NOT NULL) AND (invalidated_at IS NULL) = (invalidated_by IS NULL) AND (invalidated_at IS NULL) = (invalidation_reason IS NULL));
--> statement-breakpoint
CREATE FUNCTION public.twins_web_rules_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE me uuid := public.twins_bound_user_id(); adm boolean; second boolean;
BEGIN
	IF TG_OP IN ('DELETE', 'TRUNCATE') THEN RAISE EXCEPTION 'web_source_rule_versions rows are never deleted' USING ERRCODE = '42501'; END IF;
	IF TG_OP = 'INSERT' THEN
		IF NEW.status <> 'DRAFT' OR NEW.decided_at IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.decision_note IS NOT NULL OR NEW.superseded_at IS NOT NULL OR NEW.invalidated_at IS NOT NULL OR NEW.invalidated_by IS NOT NULL OR NEW.invalidation_reason IS NOT NULL THEN
			RAISE EXCEPTION 'a rule version is created as DRAFT' USING ERRCODE = '42501'; END IF;
		IF NEW.site_start_url IS NULL OR NEW.site_allowed_domains IS NULL THEN RAISE EXCEPTION 'a rule version names the website it is for (start page and allowed domains)' USING ERRCODE = '42501'; END IF;
		NEW.created_by := me; NEW.created_at := now();
		IF NEW.created_by IS NULL THEN RAISE EXCEPTION 'a rule version needs a bound user' USING ERRCODE = '42501'; END IF;
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.version <> OLD.version OR NEW.rules <> OLD.rules OR NEW.rules_sha256 <> OLD.rules_sha256
		OR NEW.baseline IS DISTINCT FROM OLD.baseline OR NEW.note IS DISTINCT FROM OLD.note OR NEW.based_on_version IS DISTINCT FROM OLD.based_on_version OR NEW.created_at <> OLD.created_at OR NEW.created_by IS DISTINCT FROM OLD.created_by
		OR NEW.site_start_url IS DISTINCT FROM OLD.site_start_url OR NEW.site_allowed_domains IS DISTINCT FROM OLD.site_allowed_domains THEN
		RAISE EXCEPTION 'a rule version never changes after it is written (propose a new version)' USING ERRCODE = '42501'; END IF;
	IF OLD.decided_at IS NOT NULL AND (NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decision_note IS DISTINCT FROM OLD.decision_note) THEN
		RAISE EXCEPTION 'a decision is recorded once' USING ERRCODE = '42501'; END IF;
	IF OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at THEN RAISE EXCEPTION 'a decision is recorded once' USING ERRCODE = '42501'; END IF;
	IF OLD.invalidated_at IS NOT NULL AND (NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at OR NEW.invalidated_by IS DISTINCT FROM OLD.invalidated_by OR NEW.invalidation_reason IS DISTINCT FROM OLD.invalidation_reason) THEN
		RAISE EXCEPTION 'an invalidation is recorded once' USING ERRCODE = '42501'; END IF;
	IF NEW.status = OLD.status THEN
		IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'a decision is recorded once' USING ERRCODE = '42501'; END IF;
		RETURN NEW;
	END IF;
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = me AND u.role = 'ADMIN' AND u.is_active) INTO adm;
	IF OLD.status = 'DRAFT' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
		IF NOT adm THEN RAISE EXCEPTION 'only an administrator approves or rejects extraction rules' USING ERRCODE = '42501'; END IF;
		IF NEW.status = 'APPROVED' THEN
			IF OLD.site_start_url IS NULL OR OLD.site_allowed_domains IS NULL THEN RAISE EXCEPTION 'a rule version that names no website cannot be approved' USING ERRCODE = '42501'; END IF;
			IF me = OLD.created_by THEN
				SELECT p.require_second_admin INTO second FROM public.web_governance_policy p WHERE p.id = 1;
				IF coalesce(second, true) THEN RAISE EXCEPTION 'a second administrator must approve extraction rules (website governance policy)' USING ERRCODE = '42501'; END IF;
			END IF;
		END IF;
		NEW.decided_at := now(); NEW.decided_by := me; NEW.superseded_at := NULL; NEW.invalidated_at := NULL; NEW.invalidated_by := NULL; NEW.invalidation_reason := NULL; RETURN NEW;
	END IF;
	IF OLD.status = 'APPROVED' AND NEW.status = 'SUPERSEDED' THEN
		IF NOT adm THEN RAISE EXCEPTION 'only an administrator replaces approved extraction rules' USING ERRCODE = '42501'; END IF;
		NEW.superseded_at := now(); RETURN NEW;
	END IF;
	IF OLD.status IN ('DRAFT', 'APPROVED') AND NEW.status = 'INVALIDATED' THEN
		-- the connection's owner (when its website changes) or any active administrator; the decision columns are kept as they were
		IF NOT adm AND OLD.user_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501'; END IF;
		IF NEW.invalidation_reason IS NULL THEN RAISE EXCEPTION 'an invalidation says why' USING ERRCODE = '42501'; END IF;
		NEW.invalidated_at := now(); NEW.invalidated_by := me; RETURN NEW;
	END IF;
	RAISE EXCEPTION 'rule version transition % -> % is not allowed', OLD.status, NEW.status USING ERRCODE = '42501';
END
$$;
--> statement-breakpoint
CREATE TRIGGER web_rules_guard BEFORE INSERT OR UPDATE OR DELETE ON public.web_source_rule_versions FOR EACH ROW EXECUTE FUNCTION public.twins_web_rules_guard();
--> statement-breakpoint
-- any active administrator may READ and DECIDE (the guard allows nothing else) another administrator's rule versions, so a second administrator can approve them. The check is a no-argument helper about the
-- transaction's OWN bound identity: these policies are evaluated for every role that reads the table (the worker's door role too, which has no access to users), and it reveals nothing about anyone else.
CREATE FUNCTION public.twins_web_bound_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.twins_bound_user_id() AND u.role = 'ADMIN' AND u.is_active)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_web_bound_admin() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.twins_web_bound_admin() TO twins_web_door;
--> statement-breakpoint
-- every role that can read the rule versions now (the runtime roles) may evaluate it; app-role.sql grants it on every later run
DO $$
DECLARE r text;
BEGIN
	FOR r IN SELECT DISTINCT pg_get_userbyid(a.grantee) FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = 'public.web_source_rule_versions'::regclass AND a.grantee <> c.relowner AND a.grantee <> 0 LOOP
		EXECUTE format('GRANT EXECUTE ON FUNCTION public.twins_web_bound_admin() TO %I', r);
	END LOOP;
END
$$;
--> statement-breakpoint
CREATE POLICY web_rules_admin_read ON public.web_source_rule_versions FOR SELECT USING ((SELECT public.twins_web_bound_admin()));
--> statement-breakpoint
CREATE POLICY web_rules_admin_decide ON public.web_source_rule_versions FOR UPDATE USING ((SELECT public.twins_web_bound_admin())) WITH CHECK ((SELECT public.twins_web_bound_admin()));
--> statement-breakpoint

-- ---------- 4. the review door: the current website of every website connection, for an active administrator ----------
GRANT SELECT (name, config) ON public.integration_instances TO twins_web_door;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.twins_is_active_admin(uuid) TO twins_web_door;
--> statement-breakpoint
CREATE FUNCTION public.twins_web_review_sites() RETURNS TABLE (instance_id uuid, owner_id uuid, name text, start_url text, allowed_domains text, admin_state text, disconnected boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
	SELECT i.id, i.user_id, i.name, i.config->>'start_url', i.config->>'allowed_domains', i.admin_state, i.disconnected_at IS NOT NULL
	FROM public.integration_instances i
	WHERE i.provider_id = 'web-crawler' AND public.twins_is_active_admin(public.twins_bound_user_id())
	ORDER BY i.id LIMIT 500
$$;
--> statement-breakpoint
ALTER FUNCTION public.twins_web_review_sites() OWNER TO twins_web_door;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_web_review_sites() FROM PUBLIC;
--> statement-breakpoint

-- ---------- 5. the database's own audit rows for decisions, revocations and invalidations ----------
CREATE FUNCTION public.twins_web_governance_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE me uuid := public.twins_bound_user_id();
BEGIN
	IF NEW.status = OLD.status THEN RETURN NULL; END IF;
	IF TG_TABLE_NAME = 'news_source_approvals' THEN
		INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
		VALUES (gen_random_uuid(), 'db.approval.' || lower(NEW.status), 'news_source_approval', NEW.id, 'user', coalesce(me::text, session_user),
			jsonb_build_object('kind', NEW.kind, 'subject', left(NEW.subject, 80), 'from', OLD.status, 'to', NEW.status, 'instanceId', NEW.instance_id, 'ownRequest', me IS NOT DISTINCT FROM NEW.user_id,
				'reason', CASE WHEN NEW.status = 'REVOKED' THEN left(NEW.revocation_reason, 200) END));
	ELSE
		INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
		VALUES (gen_random_uuid(), 'db.web_rules.' || lower(NEW.status), 'web_source_rule_version', NEW.id, 'user', coalesce(me::text, session_user),
			jsonb_build_object('version', NEW.version, 'from', OLD.status, 'to', NEW.status, 'instanceId', NEW.instance_id, 'rulesSha256', NEW.rules_sha256, 'ownProposal', me IS NOT DISTINCT FROM NEW.created_by,
				'reason', CASE WHEN NEW.status = 'INVALIDATED' THEN left(NEW.invalidation_reason, 200) END));
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER news_approvals_audit AFTER UPDATE ON public.news_source_approvals FOR EACH ROW EXECUTE FUNCTION public.twins_web_governance_audit();
--> statement-breakpoint
CREATE TRIGGER web_rules_audit AFTER UPDATE ON public.web_source_rule_versions FOR EACH ROW EXECUTE FUNCTION public.twins_web_governance_audit();
--> statement-breakpoint
-- ---------- 6. every guard and every database-written audit row fires even under session_replication_role = replica (as 0079's guards do; 0051 left the approvals guard at ORIGIN) ----------
ALTER TABLE public.news_source_approvals ENABLE ALWAYS TRIGGER news_approvals_guard, ENABLE ALWAYS TRIGGER news_approvals_audit;
--> statement-breakpoint
ALTER TABLE public.web_source_rule_versions ENABLE ALWAYS TRIGGER web_rules_guard, ENABLE ALWAYS TRIGGER web_rules_audit;
--> statement-breakpoint
ALTER TABLE public.web_governance_policy ENABLE ALWAYS TRIGGER web_governance_policy_guard, ENABLE ALWAYS TRIGGER web_governance_policy_no_truncate, ENABLE ALWAYS TRIGGER web_governance_policy_record;
--> statement-breakpoint
ALTER TABLE public.web_governance_policy_history ENABLE ALWAYS TRIGGER web_governance_history_guard, ENABLE ALWAYS TRIGGER web_governance_policy_history_no_update_delete, ENABLE ALWAYS TRIGGER web_governance_policy_history_no_truncate;
--> statement-breakpoint
COMMENT ON TABLE public.web_governance_policy IS 'Website governance (0080): the platform owner''s switch requiring a second administrator to approve website terms and extraction rules; every version in web_governance_policy_history.';
--> statement-breakpoint
COMMENT ON FUNCTION public.twins_web_review_sites() IS 'Website governance (0080): the current website of every website connection, for an active administrator reviewing terms and rules requests (ids, names and settings only).';
