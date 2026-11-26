-- Website governance, Phase 2.1 (owner directive "TWINS — PHASE 2.1: FINAL PRODUCTION READINESS", 21 November 2026; ADR-027; docs/twins/WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md section 9).
-- ADDITIVE except where said. No row is deleted.
--   1. web_terms_evidence: the terms text the DECIDING administrator reviewed, its SHA-256 (verified by the database), the terms page it came from (must be the page the request names), the terms version as
--      shown on the page, when it was reviewed, who recorded it and when. One row per approval, written while the request is still waiting, never changed or deleted. Approving a website's terms is refused
--      by the database unless the deciding administrator's evidence row exists. The approval row carries the decision and any revocation (0080), so evidence -> approval -> revocation is one join.
--   2. news_source_approvals.decided_by_source: where the recorded decider comes from. RECORDED = written by the database at decision time; AUDIT_TRAIL = restored by 0080 from the API's approval audit row;
--      NOT_RECORDED = an approval revoked before 0080 whose approver was never recorded. 0080 kept the REVOKER in decided_by for such rows (it was never the approver): that identity is removed here (it is
--      still in revoked_by, and the correction is audited with the previous value). Nothing is guessed. The check constraint news_appr_decided is replaced accordingly.
--   3. The approval guard is replaced: as 0080, plus the evidence requirement and decided_by_source written by the database and never rewritten.
--   4. Privileged-change detection (what a database SUPERUSER can still do is listed in ADR-027; it is detected, not prevented):
--      security_governed_objects  the reviewed baseline: governed tables (RLS flags), their triggers (ALWAYS, function, function source hash), their row-level security policies, governed functions (source hash, SECURITY DEFINER, settings)
--                                 and the event triggers. Changed only by twins_security_rebaseline(reason), which audits the change.
--      twins_security_integrity() compares the live catalogue with the baseline (read-only; any runtime role may call it; verify-db and the worker's security monitor do).
--      twins_security_watch (ddl_command_end) / twins_security_drop_watch (sql_drop): every CREATE / ALTER / DROP of a governed table, trigger, policy or function is recorded in the hash-chained audit
--                                 trail (security.privileged_change, with the integrity result after the change) and opens an operations alert; a weakened protection opens a CRITICAL alert.
--      All three event triggers (and 0010's twins_audit_ddl_watch) fire ALWAYS, also under session_replication_role = replica. Creating event triggers needs a superuser: without one they are not
--      installed (warning) and the integrity check reports them missing.
-- PRECONDITIONS. 0080 applied. LOCKING. New tables; ADD COLUMN (nullable, no default); one CHECK replaced on news_source_approvals (validated: the table is small). RECOVERY. One transaction.
--> statement-breakpoint

-- ---------- 1. web_terms_evidence ----------
ALTER TABLE public.news_source_approvals ADD CONSTRAINT news_appr_id_user_unique UNIQUE (id, user_id);
--> statement-breakpoint
CREATE TABLE public.web_terms_evidence (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	approval_id uuid NOT NULL,
	user_id uuid NOT NULL,
	instance_id uuid NOT NULL,
	source_url text NOT NULL CONSTRAINT web_terms_source_check CHECK (char_length(source_url) BETWEEN 12 AND 500 AND source_url ~ '^https://' AND source_url !~ '[\x00-\x20]'),
	terms_text text NOT NULL CONSTRAINT web_terms_text_check CHECK (char_length(terms_text) BETWEEN 200 AND 200000 AND terms_text !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'),
	terms_sha256 text NOT NULL CONSTRAINT web_terms_sha_check CHECK (terms_sha256 ~ '^[0-9a-f]{64}$'),
	terms_version text NOT NULL CONSTRAINT web_terms_version_check CHECK (char_length(terms_version) BETWEEN 1 AND 200 AND terms_version !~ '[\x00-\x1f\x7f]'),
	reviewed_at timestamptz NOT NULL,
	recorded_at timestamptz NOT NULL DEFAULT now(),
	recorded_by uuid NOT NULL,
	CONSTRAINT web_terms_evidence_one UNIQUE (approval_id),
	-- owner-carrying keys (R2 tenancy rule): the evidence belongs to the same user as its approval and its connection
	CONSTRAINT web_terms_evidence_approval_fk FOREIGN KEY (approval_id, user_id) REFERENCES public.news_source_approvals (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_terms_evidence_instance_fk FOREIGN KEY (instance_id, user_id) REFERENCES public.integration_instances (id, user_id) ON DELETE RESTRICT,
	CONSTRAINT web_terms_reviewed_check CHECK (reviewed_at <= recorded_at + interval '5 minutes' AND reviewed_at >= recorded_at - interval '30 days')
);
--> statement-breakpoint
CREATE INDEX web_terms_evidence_instance_idx ON public.web_terms_evidence (instance_id, recorded_at DESC);
--> statement-breakpoint
CREATE FUNCTION public.twins_web_terms_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE me uuid := public.twins_bound_user_id(); a record;
BEGIN
	IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'terms evidence is never changed or deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF me IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = me AND u.role = 'ADMIN' AND u.is_active) THEN
		RAISE EXCEPTION 'only an administrator records terms evidence' USING ERRCODE = 'insufficient_privilege'; END IF;
	SELECT n.status, n.kind, n.subject, n.user_id, n.instance_id, n.permitted_input INTO a FROM public.news_source_approvals n WHERE n.id = NEW.approval_id;
	IF NOT FOUND OR a.kind <> 'LICENCE' OR a.subject <> 'web-crawl' THEN RAISE EXCEPTION 'terms evidence belongs to a website terms request' USING ERRCODE = 'check_violation'; END IF;
	IF a.status <> 'PENDING' THEN RAISE EXCEPTION 'terms evidence is recorded with the decision, while the request is waiting' USING ERRCODE = 'check_violation'; END IF;
	IF (a.permitted_input ->> 'termsUrl') IS NULL OR NEW.source_url <> (a.permitted_input ->> 'termsUrl') THEN
		RAISE EXCEPTION 'the evidence must come from the terms page the request names' USING ERRCODE = 'check_violation'; END IF;
	IF NEW.terms_sha256 IS DISTINCT FROM encode(sha256(convert_to(NEW.terms_text, 'UTF8')), 'hex') THEN
		RAISE EXCEPTION 'the SHA-256 does not match the terms text' USING ERRCODE = 'check_violation'; END IF;
	NEW.user_id := a.user_id; NEW.instance_id := a.instance_id; NEW.recorded_by := me; NEW.recorded_at := now();
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER web_terms_evidence_guard BEFORE INSERT ON public.web_terms_evidence FOR EACH ROW EXECUTE FUNCTION public.twins_web_terms_evidence_guard();
--> statement-breakpoint
-- the naming makes app-role.sql treat the table as append-only (SELECT, INSERT; never UPDATE)
CREATE TRIGGER web_terms_evidence_no_update_delete BEFORE UPDATE OR DELETE ON public.web_terms_evidence FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER web_terms_evidence_no_truncate BEFORE TRUNCATE ON public.web_terms_evidence FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.web_terms_evidence ENABLE ALWAYS TRIGGER web_terms_evidence_guard, ENABLE ALWAYS TRIGGER web_terms_evidence_no_update_delete, ENABLE ALWAYS TRIGGER web_terms_evidence_no_truncate;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_web_terms_evidence_guard() FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE public.web_terms_evidence ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.web_terms_evidence FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- the connection's owner reads the evidence of their own requests; any active administrator reads all; only an active administrator writes, as themselves
CREATE POLICY web_terms_ev_read ON public.web_terms_evidence FOR SELECT USING (user_id = (SELECT public.twins_bound_user_id()) OR (SELECT public.twins_web_bound_admin()));
--> statement-breakpoint
CREATE POLICY web_terms_ev_insert ON public.web_terms_evidence FOR INSERT WITH CHECK ((SELECT public.twins_web_bound_admin()) AND recorded_by = (SELECT public.twins_bound_user_id()));
--> statement-breakpoint
COMMENT ON TABLE public.web_terms_evidence IS 'Phase 2.1 (0081): the terms text the deciding administrator reviewed before approving a website''s terms; SHA-256 verified by the database; append-only.';
--> statement-breakpoint

-- ---------- 2. who decided: where the recorded identity comes from; 0080's fallback corrected ----------
ALTER TABLE public.news_source_approvals ADD COLUMN decided_by_source text CONSTRAINT news_appr_decided_source_check CHECK (decided_by_source IS NULL OR decided_by_source IN ('RECORDED', 'AUDIT_TRAIL', 'NOT_RECORDED'));
--> statement-breakpoint
ALTER TABLE public.news_source_approvals DISABLE TRIGGER news_approvals_guard;
--> statement-breakpoint
-- the 0051 rule "decided exactly when not PENDING" is replaced below by one that also admits NOT_RECORDED (dropped first, re-added after the backfill)
ALTER TABLE public.news_source_approvals DROP CONSTRAINT news_appr_decided;
--> statement-breakpoint
-- a request is "revoked before 0080" when 0080 marked it so AND the database never wrote a revocation row for it (every revocation since 0080 writes db.approval.revoked)
CREATE TEMPORARY TABLE twins_0081_history ON COMMIT DROP AS
SELECT a.id, a.decided_by AS shown_by, a.decided_at AS shown_at, ev.actor AS audited_by, ev.created_at AS audited_at
FROM public.news_source_approvals a
LEFT JOIN LATERAL (
	SELECT e.created_at, CASE WHEN e.actor_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN e.actor_id::uuid END AS actor
	FROM public.audit_events e WHERE e.event_type = 'NEWS_APPROVAL_APPROVED' AND e.entity_type = 'news_source_approval' AND e.entity_id = a.id ORDER BY e.created_at DESC LIMIT 1
) ev ON true
WHERE a.status = 'REVOKED' AND a.revocation_reason = 'revoked before migration 0080'
	AND NOT EXISTS (SELECT 1 FROM public.audit_events r WHERE r.event_type = 'db.approval.revoked' AND r.entity_type = 'news_source_approval' AND r.entity_id = a.id);
--> statement-breakpoint
UPDATE public.news_source_approvals a SET decided_by_source = 'RECORDED' WHERE a.status <> 'PENDING' AND NOT EXISTS (SELECT 1 FROM twins_0081_history h WHERE h.id = a.id);
--> statement-breakpoint
-- the approval audit row names a user: that is who approved (as 0080 restored it)
UPDATE public.news_source_approvals a SET decided_by_source = 'AUDIT_TRAIL', decided_by = h.audited_by, decided_at = h.audited_at FROM twins_0081_history h WHERE h.id = a.id AND h.audited_by IS NOT NULL;
--> statement-breakpoint
-- no approval audit row: the approver was never recorded. decided_* held the revoker (still in revoked_by): removed, never replaced by a guess
UPDATE public.news_source_approvals a SET decided_by_source = 'NOT_RECORDED', decided_by = NULL, decided_at = NULL FROM twins_0081_history h WHERE h.id = a.id AND h.audited_by IS NULL;
--> statement-breakpoint
INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
SELECT gen_random_uuid(), 'db.approval.history_corrected', 'news_source_approval', h.id, 'system', 'migration_0081',
	jsonb_build_object('decidedBySource', CASE WHEN h.audited_by IS NULL THEN 'NOT_RECORDED' ELSE 'AUDIT_TRAIL' END, 'previousDecidedBy', h.shown_by, 'previousDecidedAt', h.shown_at, 'decidedBy', h.audited_by, 'decidedAt', h.audited_at,
		'reason', CASE WHEN h.audited_by IS NULL THEN 'revoked before 0080 and no approval audit row exists: the approver was never recorded; the revoker shown as approver by 0080 is removed (it stays in revoked_by)' ELSE 'revoked before 0080: the approver comes from the approval audit row' END)
FROM twins_0081_history h;
--> statement-breakpoint
ALTER TABLE public.news_source_approvals ADD CONSTRAINT news_appr_decided CHECK (
	(status = 'PENDING' AND decided_at IS NULL AND decided_by_source IS NULL)
	OR (status <> 'PENDING' AND decided_by_source IN ('RECORDED', 'AUDIT_TRAIL') AND decided_at IS NOT NULL)
	OR (status = 'REVOKED' AND decided_by_source = 'NOT_RECORDED' AND decided_at IS NULL AND decided_by IS NULL));
--> statement-breakpoint

-- ---------- 3. the approval guard: 0080's rules + evidence + decided_by_source ----------
CREATE OR REPLACE FUNCTION public.twins_news_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE me uuid := public.twins_bound_user_id(); adm boolean; second boolean;
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'approvals are never deleted' USING ERRCODE = 'check_violation'; END IF;
	IF TG_OP = 'INSERT' THEN
		-- a request is born PENDING and undecided (a direct INSERT of an already-approved row is refused)
		IF NEW.status <> 'PENDING' OR NEW.decided_at IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.decided_by_source IS NOT NULL OR NEW.note IS NOT NULL OR NEW.revoked_at IS NOT NULL OR NEW.revoked_by IS NOT NULL OR NEW.revocation_reason IS NOT NULL THEN
			RAISE EXCEPTION 'an approval request is created PENDING and undecided' USING ERRCODE = 'insufficient_privilege'; END IF;
		NEW.requested_at := now();
		RETURN NEW;
	END IF;
	IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.instance_id <> OLD.instance_id OR NEW.kind <> OLD.kind OR NEW.subject <> OLD.subject OR NEW.permitted_input <> OLD.permitted_input OR NEW.output_map <> OLD.output_map
		OR NEW.max_items IS DISTINCT FROM OLD.max_items OR NEW.max_cost_usd IS DISTINCT FROM OLD.max_cost_usd OR NEW.timeout_secs IS DISTINCT FROM OLD.timeout_secs OR NEW.requested_at <> OLD.requested_at THEN
		RAISE EXCEPTION 'an approval request never changes after it is made' USING ERRCODE = 'check_violation'; END IF;
	-- a decision is permanent: who decided, when, the note, and where the recorded decider comes from
	IF OLD.decided_by_source IS NOT NULL AND (NEW.decided_at IS DISTINCT FROM OLD.decided_at OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.note IS DISTINCT FROM OLD.note OR NEW.decided_by_source IS DISTINCT FROM OLD.decided_by_source) THEN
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
		IF NEW.status = 'APPROVED' AND OLD.kind = 'LICENCE' AND OLD.subject = 'web-crawl' THEN
			IF me = OLD.user_id THEN
				SELECT p.require_second_admin INTO second FROM public.web_governance_policy p WHERE p.id = 1;
				IF coalesce(second, true) THEN RAISE EXCEPTION 'a second administrator must approve a website''s terms (website governance policy)' USING ERRCODE = 'insufficient_privilege'; END IF;
			END IF;
			-- 0081: the deciding administrator's reviewed terms text must be on record first
			IF NOT EXISTS (SELECT 1 FROM public.web_terms_evidence ev WHERE ev.approval_id = OLD.id AND ev.recorded_by = me) THEN
				RAISE EXCEPTION 'approving a website''s terms needs the reviewed terms text recorded by the deciding administrator' USING ERRCODE = 'check_violation'; END IF;
		END IF;
		NEW.decided_at := now(); NEW.decided_by := me; NEW.decided_by_source := 'RECORDED'; NEW.revoked_at := NULL; NEW.revoked_by := NULL; NEW.revocation_reason := NULL;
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
ALTER TABLE public.news_source_approvals ENABLE ALWAYS TRIGGER news_approvals_guard;
--> statement-breakpoint

-- ---------- 4. privileged-change detection ----------
CREATE FUNCTION public.twins_security_governed_tables() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT ARRAY['audit_chain_heads', 'audit_events', 'news_source_approvals', 'security_governed_objects', 'web_crawl_jobs', 'web_governance_policy', 'web_governance_policy_history', 'web_page_observations',
		'web_source_rule_versions', 'web_source_state', 'web_terms_evidence']::text[]
$$;
--> statement-breakpoint
-- the identity and admin checks the governance rests on, the review doors and the security machinery itself (besides every function a governed table's trigger calls)
CREATE FUNCTION public.twins_security_governed_functions() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT ARRAY['public.twins_bound_user_id()', 'public.twins_is_super_admin(uuid)', 'public.twins_is_active_admin(uuid)', 'public.twins_web_bound_admin()', 'public.twins_web_review_sites()',
		'public.twins_audit_ddl_watch()', 'public.twins_security_governed_tables()', 'public.twins_security_governed_functions()', 'public.twins_security_integrity()', 'public.twins_security_rebaseline(text)',
		'public.twins_security_record(text,jsonb)', 'public.twins_security_watch()', 'public.twins_security_drop_watch()', 'public.twins_security_objects_guard()']::text[]
$$;
--> statement-breakpoint
CREATE TABLE public.security_governed_objects (
	kind text NOT NULL CONSTRAINT security_gov_kind_check CHECK (kind IN ('TABLE', 'TRIGGER', 'POLICY', 'FUNCTION', 'EVENT_TRIGGER')),
	name text NOT NULL CONSTRAINT security_gov_name_check CHECK (char_length(name) BETWEEN 1 AND 300),
	expected jsonb NOT NULL CONSTRAINT security_gov_expected_check CHECK (jsonb_typeof(expected) = 'object'),
	baselined_at timestamptz NOT NULL DEFAULT now(),
	PRIMARY KEY (kind, name)
);
--> statement-breakpoint
CREATE FUNCTION public.twins_security_objects_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF coalesce(current_setting('twins.security_rebaseline', true), '') <> 'on' THEN
		RAISE EXCEPTION 'the security baseline changes only through twins_security_rebaseline(reason)' USING ERRCODE = 'insufficient_privilege'; END IF;
	RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint
CREATE TRIGGER security_governed_objects_guard BEFORE INSERT OR UPDATE OR DELETE ON public.security_governed_objects FOR EACH ROW EXECUTE FUNCTION public.twins_security_objects_guard();
--> statement-breakpoint
CREATE TRIGGER security_governed_objects_no_truncate BEFORE TRUNCATE ON public.security_governed_objects FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.security_governed_objects ENABLE ALWAYS TRIGGER security_governed_objects_guard, ENABLE ALWAYS TRIGGER security_governed_objects_no_truncate;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_security_objects_guard() FROM PUBLIC;
--> statement-breakpoint
COMMENT ON TABLE public.security_governed_objects IS 'Phase 2.1 (0081): the reviewed security baseline the integrity check compares the catalogue with. Changed only by twins_security_rebaseline(reason), which is audited.';
--> statement-breakpoint
-- the catalogue as it is now, in the baseline's shape (one row per governed object)
CREATE FUNCTION public.twins_security_current() RETURNS TABLE (kind text, name text, state jsonb) LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	SELECT 'TABLE', c.relname::text, jsonb_build_object('rls', c.relrowsecurity, 'force', c.relforcerowsecurity, 'owner', pg_get_userbyid(c.relowner))
	FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname = ANY (public.twins_security_governed_tables())
	UNION ALL
	SELECT 'TRIGGER', c.relname || '.' || t.tgname, jsonb_build_object('enabled', t.tgenabled::text, 'function', t.tgfoid::regprocedure::text, 'source', md5(p.prosrc), 'definition', md5(pg_get_triggerdef(t.oid)))
	FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid
	WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace AND c.relname = ANY (public.twins_security_governed_tables())
	UNION ALL
	SELECT 'POLICY', c.relname || '.' || po.polname, jsonb_build_object('command', po.polcmd::text, 'permissive', po.polpermissive, 'roles', (SELECT coalesce(string_agg(y.x, ',' ORDER BY y.x), '') FROM (SELECT CASE WHEN r = 0 THEN 'public' ELSE pg_get_userbyid(r)::text END AS x FROM unnest(po.polroles) r) y),
		'using', md5(coalesce(pg_get_expr(po.polqual, po.polrelid), '')), 'check', md5(coalesce(pg_get_expr(po.polwithcheck, po.polrelid), '')))
	FROM pg_policy po JOIN pg_class c ON c.oid = po.polrelid WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (public.twins_security_governed_tables())
	UNION ALL
	SELECT 'FUNCTION', p.oid::regprocedure::text, jsonb_build_object('source', md5(p.prosrc), 'definer', p.prosecdef, 'config', coalesce(array_to_string(p.proconfig, ';'), ''), 'owner', pg_get_userbyid(p.proowner))
	FROM pg_proc p WHERE p.oid::regprocedure::text = ANY (public.twins_security_governed_functions())
	UNION ALL
	SELECT 'EVENT_TRIGGER', e.evtname::text, jsonb_build_object('enabled', e.evtenabled::text, 'event', e.evtevent::text, 'function', e.evtfoid::regprocedure::text, 'source', md5(p.prosrc))
	FROM pg_event_trigger e JOIN pg_proc p ON p.oid = e.evtfoid WHERE e.evtname IN ('twins_audit_ddl_watch', 'twins_security_watch', 'twins_security_drop_watch')
$$;
--> statement-breakpoint
-- read-only: every governed object as the baseline expects it; every trigger of a governed table fires ALWAYS; no trigger outside the baseline; the event triggers present and ALWAYS
CREATE FUNCTION public.twins_security_integrity() RETURNS TABLE (check_name text, ok boolean, detail text) LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
	WITH cur AS (SELECT * FROM public.twins_security_current()), base AS (SELECT kind, name, expected FROM public.security_governed_objects)
	SELECT 'baseline_present', EXISTS (SELECT 1 FROM base), CASE WHEN EXISTS (SELECT 1 FROM base) THEN (SELECT count(*)::text || ' governed objects' FROM base) ELSE 'no baseline: run twins_security_rebaseline' END
	UNION ALL
	SELECT lower(b.kind) || ':' || b.name, c.state IS NOT NULL AND c.state = b.expected,
		CASE WHEN c.state IS NULL THEN 'missing' WHEN c.state = b.expected THEN 'as reviewed' ELSE 'changed: ' || left((SELECT string_agg(k || '=' || coalesce(c.state ->> k, 'null'), ', ' ORDER BY k) FROM jsonb_object_keys(b.expected) k WHERE c.state -> k IS DISTINCT FROM b.expected -> k), 250) END
	FROM base b LEFT JOIN cur c ON c.kind = b.kind AND c.name = b.name
	UNION ALL
	SELECT 'unreviewed:' || lower(c.kind) || ':' || c.name, false, 'not in the reviewed baseline'
	FROM cur c WHERE c.kind IN ('TRIGGER', 'POLICY', 'EVENT_TRIGGER') AND NOT EXISTS (SELECT 1 FROM base b WHERE b.kind = c.kind AND b.name = c.name)
	UNION ALL
	SELECT 'always:' || c.name, false, 'enabled=' || (c.state ->> 'enabled') || ' (must be A: fires ALWAYS)'
	FROM cur c WHERE c.kind IN ('TRIGGER', 'EVENT_TRIGGER') AND (c.state ->> 'enabled') <> 'A'
	UNION ALL
	SELECT 'event_trigger:' || x.n, false, 'missing'
	FROM unnest(ARRAY['twins_audit_ddl_watch', 'twins_security_watch', 'twins_security_drop_watch']) x(n) WHERE NOT EXISTS (SELECT 1 FROM cur c WHERE c.kind = 'EVENT_TRIGGER' AND c.name = x.n)
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_security_rebaseline(p_reason text) RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer; before_md5 text; after_md5 text;
BEGIN
	IF p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 10 AND 300 OR p_reason ~ '[\x00-\x1f]' THEN RAISE EXCEPTION 'a rebaseline says why (10 to 300 characters)' USING ERRCODE = 'check_violation'; END IF;
	SELECT md5(coalesce(string_agg(kind || name || expected::text, '|' ORDER BY kind, name), '')) INTO before_md5 FROM public.security_governed_objects;
	PERFORM set_config('twins.security_rebaseline', 'on', true);
	DELETE FROM public.security_governed_objects;
	INSERT INTO public.security_governed_objects (kind, name, expected) SELECT c.kind, c.name, c.state FROM public.twins_security_current() c;
	GET DIAGNOSTICS n = ROW_COUNT;
	PERFORM set_config('twins.security_rebaseline', 'off', true);
	SELECT md5(string_agg(kind || name || expected::text, '|' ORDER BY kind, name)) INTO after_md5 FROM public.security_governed_objects;
	INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
	VALUES (gen_random_uuid(), 'security.baseline_updated', 'schema', NULL, 'system', session_user,
		jsonb_build_object('reason', p_reason, 'objects', n, 'baselineBefore', before_md5, 'baselineAfter', after_md5, 'sessionUser', session_user, 'currentUser', current_user,
			'unchanged', before_md5 = after_md5));
	RETURN n;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_security_rebaseline(text) FROM PUBLIC;
--> statement-breakpoint
-- (public is on the path because the audit trail's chain triggers resolve their payload helpers through the caller's path)
-- one record per privileged change: the hash-chained audit row (skipped, with a warning, when the audit trail's own chain triggers are not firing: such a row would sit outside the chain) and the alert
CREATE FUNCTION public.twins_security_record(p_type text, p_changes jsonb) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fails text[]; chain_ok boolean; meta jsonb;
BEGIN
	SELECT coalesce(array_agg(i.check_name || ' (' || i.detail || ')' ORDER BY i.check_name), ARRAY[]::text[]) INTO fails FROM (SELECT * FROM public.twins_security_integrity() x WHERE NOT x.ok LIMIT 20) i;
	SELECT count(*) = 2 INTO chain_ok FROM pg_trigger t WHERE t.tgrelid = 'public.audit_events'::regclass AND t.tgname IN ('audit_events_chain_before_insert', 'audit_events_chain_after_insert') AND t.tgenabled = 'A';
	meta := jsonb_build_object('changes', p_changes, 'statement', left(current_query(), 1000), 'sessionUser', session_user, 'currentUser', current_user,
		'applicationName', nullif(current_setting('application_name', true), ''), 'clientAddr', inet_client_addr()::text, 'replicationRole', current_setting('session_replication_role'),
		'integrityFailures', to_jsonb(fails));
	IF chain_ok THEN
		INSERT INTO public.audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) VALUES (gen_random_uuid(), p_type, 'schema', NULL, 'system', session_user, meta);
	ELSE
		RAISE WARNING 'twins: % not written to the audit trail (its chain triggers are not firing); the integrity check and the alert report it', p_type;
	END IF;
	INSERT INTO public.ops_alerts (rule_id, subject, severity, state, summary, details, delivery_state)
	VALUES ('security.privileged_change', 'database', 'WARNING', 'OPEN', 'A privileged change touched website governance or audit protections: review it.',
		jsonb_build_object('lastTag', left(coalesce(p_changes -> 0 ->> 'tag', ''), 60), 'lastObject', left(coalesce(p_changes -> 0 ->> 'object', ''), 200), 'changes', jsonb_array_length(p_changes), 'recordedInAudit', chain_ok), 'NOT_CONFIGURED')
	ON CONFLICT (rule_id, subject) WHERE state = 'OPEN' DO UPDATE SET last_seen_at = now(), occurrences = public.ops_alerts.occurrences + 1, details = EXCLUDED.details;
	IF array_length(fails, 1) > 0 OR NOT chain_ok THEN
		INSERT INTO public.ops_alerts (rule_id, subject, severity, state, summary, details, delivery_state)
		VALUES ('security.integrity_failed', 'database', 'CRITICAL', 'OPEN', 'A database protection no longer matches the reviewed baseline.',
			jsonb_build_object('failures', coalesce(array_length(fails, 1), 0), 'first', left(coalesce(fails[1], 'audit chain triggers not firing'), 250), 'recordedInAudit', chain_ok), 'NOT_CONFIGURED')
		ON CONFLICT (rule_id, subject) WHERE state = 'OPEN' DO UPDATE SET last_seen_at = now(), occurrences = public.ops_alerts.occurrences + 1, details = EXCLUDED.details, severity = 'CRITICAL';
	END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_security_record(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.twins_security_watch() RETURNS event_trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE c record; tbl oid; changes jsonb := '[]'::jsonb; gov text[] := public.twins_security_governed_tables(); fns text[] := public.twins_security_governed_functions();
BEGIN
	FOR c IN SELECT * FROM pg_event_trigger_ddl_commands() LOOP
		tbl := NULL;
		IF c.classid = 'pg_class'::regclass THEN tbl := c.objid;
		ELSIF c.classid = 'pg_trigger'::regclass THEN SELECT t.tgrelid INTO tbl FROM pg_trigger t WHERE t.oid = c.objid;
		ELSIF c.classid = 'pg_policy'::regclass THEN SELECT p.polrelid INTO tbl FROM pg_policy p WHERE p.oid = c.objid;
		END IF;
		IF (tbl IS NOT NULL AND EXISTS (SELECT 1 FROM pg_class x WHERE x.oid = tbl AND x.relnamespace = 'public'::regnamespace AND x.relname = ANY (gov)))
			OR (c.classid = 'pg_proc'::regclass AND (c.objid::regprocedure::text = ANY (fns)
				OR EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class x ON x.oid = t.tgrelid WHERE t.tgfoid = c.objid AND NOT t.tgisinternal AND x.relnamespace = 'public'::regnamespace AND x.relname = ANY (gov)))) THEN
			changes := changes || jsonb_build_array(jsonb_build_object('tag', c.command_tag, 'type', c.object_type, 'object', c.object_identity));
		END IF;
	END LOOP;
	IF jsonb_array_length(changes) > 0 THEN PERFORM public.twins_security_record('security.privileged_change', changes); END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.twins_security_drop_watch() RETURNS event_trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE d record; changes jsonb := '[]'::jsonb; gov text[] := public.twins_security_governed_tables(); fns text[] := public.twins_security_governed_functions();
BEGIN
	FOR d IN SELECT * FROM pg_event_trigger_dropped_objects() LOOP
		IF (d.object_type IN ('table', 'trigger', 'policy', 'rule') AND d.address_names[1] = 'public' AND d.address_names[2] = ANY (gov))
			OR (d.object_type = 'function' AND (d.object_identity = ANY (fns) OR EXISTS (SELECT 1 FROM public.security_governed_objects b WHERE b.kind = 'TRIGGER' AND b.expected ->> 'function' = d.object_identity))) THEN
			changes := changes || jsonb_build_array(jsonb_build_object('tag', 'DROP', 'type', d.object_type, 'object', d.object_identity));
		END IF;
	END LOOP;
	IF jsonb_array_length(changes) > 0 THEN PERFORM public.twins_security_record('security.privileged_change', changes); END IF;
END
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.twins_security_integrity(), public.twins_security_current(), public.twins_security_governed_tables(), public.twins_security_governed_functions() TO PUBLIC;
--> statement-breakpoint
-- the event triggers (superuser only, as 0010's DDL watch), then the reviewed baseline. Both watches are created AFTER every governed object of this migration exists, so this migration's own DDL is
-- recorded by 0010's watch only; the baseline row of this deployment is the audited security.baseline_updated event.
DO $$
BEGIN
	IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
		CREATE EVENT TRIGGER twins_security_watch ON ddl_command_end
			WHEN TAG IN ('ALTER TABLE', 'CREATE TRIGGER', 'ALTER TRIGGER', 'CREATE FUNCTION', 'ALTER FUNCTION', 'CREATE POLICY', 'ALTER POLICY', 'CREATE RULE')
			EXECUTE FUNCTION public.twins_security_watch();
		CREATE EVENT TRIGGER twins_security_drop_watch ON sql_drop EXECUTE FUNCTION public.twins_security_drop_watch();
		ALTER EVENT TRIGGER twins_security_watch ENABLE ALWAYS;
		ALTER EVENT TRIGGER twins_security_drop_watch ENABLE ALWAYS;
		IF EXISTS (SELECT 1 FROM pg_event_trigger WHERE evtname = 'twins_audit_ddl_watch') THEN ALTER EVENT TRIGGER twins_audit_ddl_watch ENABLE ALWAYS; END IF;
	ELSE
		RAISE WARNING 'twins_security_watch / twins_security_drop_watch NOT installed: creating an event trigger needs a superuser. twins_security_integrity() reports them missing.';
	END IF;
END
$$;
--> statement-breakpoint
SELECT public.twins_security_rebaseline('migration 0081: initial reviewed baseline (Phase 2.1)');
