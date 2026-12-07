-- Evidence and entity immutability, Phase 3.1 (owner instruction "Fix the gaps" after the Phase 3 post-deployment audit, 21 November 2026; ADR-029; docs/twins/PHASE3_1_GAP_CLOSURE_2026-11-21.md).
-- ADDITIVE. No row is changed or deleted. Before this migration the runtime roles (twins_app, twins_system) could UPDATE news_evidence and every entity table, so "evidence is immutable" held only in
-- application code. After it:
--   1. news_evidence: what a source published (source, URL, headline, excerpt, times, dedupe hash, raw payload) is never changed or deleted. The ONLY change allowed is the event link news_event_id:
--      set once from empty (event clustering), or emptied by the foreign key's own ON DELETE SET NULL when its event row is deleted (recognised by pg_trigger_depth() > 1: the referential action
--      runs inside a trigger). Moving a linked row to another event, or emptying its link directly (which would allow a move in two steps), is refused.
--   2. entities, entity_aliases, entity_relationships: append-only. UPDATE, DELETE and TRUNCATE are refused (twins_audit_forbid_change, as the other append-only evidence tables). The registry only ever
--      inserts (ON CONFLICT DO NOTHING); a correction is an owner-reviewed migration, never a runtime write.
--   All triggers fire ALWAYS (also under session_replication_role = replica). Their names end in _no_update_delete, so infrastructure/staging/app-role.sql grants the runtime roles SELECT and INSERT
--   only on these four tables, and then UPDATE (news_event_id) on news_evidence alone. The same grants are tightened here for the runtime roles that exist, so the protection holds before the role
--   scripts run again. Disabling or dropping one of these triggers is DDL that 0010's watch records in the hash-chained audit trail; verify-db and the worker's security monitor report a missing or
--   disabled guard (these tables are deliberately NOT added to 0081's governed baseline: widening it would itself be a privileged change that opens a security alert on every clean deployment).
-- PRECONDITIONS. 0081 applied. LOCKING. CREATE TRIGGER takes a brief SHARE ROW EXCLUSIVE lock on four tables (no rewrite, no scan). RECOVERY. One transaction.
--> statement-breakpoint
CREATE FUNCTION public.twins_news_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'news evidence is never deleted' USING ERRCODE = 'insufficient_privilege'; END IF;
	IF (to_jsonb(NEW) - 'news_event_id') IS DISTINCT FROM (to_jsonb(OLD) - 'news_event_id') THEN
		RAISE EXCEPTION 'news evidence is never changed: only its event link may be set' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF OLD.news_event_id IS NOT NULL AND NEW.news_event_id IS DISTINCT FROM OLD.news_event_id THEN
		IF NEW.news_event_id IS NULL AND pg_trigger_depth() > 1 THEN RETURN NEW; END IF; -- its event row was deleted: the foreign key's ON DELETE SET NULL
		RAISE EXCEPTION 'an evidence row linked to an event keeps that link (it is never moved or unlinked)' USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_news_evidence_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER news_evidence_no_update_delete BEFORE UPDATE OR DELETE ON public.news_evidence FOR EACH ROW EXECUTE FUNCTION public.twins_news_evidence_guard();
--> statement-breakpoint
CREATE TRIGGER news_evidence_no_truncate BEFORE TRUNCATE ON public.news_evidence FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER entities_no_update_delete BEFORE UPDATE OR DELETE ON public.entities FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER entities_no_truncate BEFORE TRUNCATE ON public.entities FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER entity_aliases_no_update_delete BEFORE UPDATE OR DELETE ON public.entity_aliases FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER entity_aliases_no_truncate BEFORE TRUNCATE ON public.entity_aliases FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER entity_relationships_no_update_delete BEFORE UPDATE OR DELETE ON public.entity_relationships FOR EACH ROW EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER entity_relationships_no_truncate BEFORE TRUNCATE ON public.entity_relationships FOR EACH STATEMENT EXECUTE FUNCTION public.twins_audit_forbid_change();
--> statement-breakpoint
ALTER TABLE public.news_evidence ENABLE ALWAYS TRIGGER news_evidence_no_update_delete, ENABLE ALWAYS TRIGGER news_evidence_no_truncate;
--> statement-breakpoint
ALTER TABLE public.entities ENABLE ALWAYS TRIGGER entities_no_update_delete, ENABLE ALWAYS TRIGGER entities_no_truncate;
--> statement-breakpoint
ALTER TABLE public.entity_aliases ENABLE ALWAYS TRIGGER entity_aliases_no_update_delete, ENABLE ALWAYS TRIGGER entity_aliases_no_truncate;
--> statement-breakpoint
ALTER TABLE public.entity_relationships ENABLE ALWAYS TRIGGER entity_relationships_no_update_delete, ENABLE ALWAYS TRIGGER entity_relationships_no_truncate;
--> statement-breakpoint
-- the runtime roles that exist now: SELECT and INSERT, plus the event link on news_evidence (a table-level REVOKE also revokes column grants, so the column grant comes after it)
DO $$
DECLARE r text;
BEGIN
	FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('twins_app', 'twins_system') LOOP
		EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.news_evidence, public.entities, public.entity_aliases, public.entity_relationships FROM %I', r);
		IF has_table_privilege(r, 'public.news_evidence', 'INSERT') THEN EXECUTE format('GRANT UPDATE (news_event_id) ON public.news_evidence TO %I', r); END IF;
	END LOOP;
END
$$;
--> statement-breakpoint
COMMENT ON TRIGGER news_evidence_no_update_delete ON public.news_evidence IS 'Phase 3.1 (0082): what a source published is never changed or deleted; only the event link may be set once (or emptied by the foreign key when its event is deleted).';
--> statement-breakpoint
COMMENT ON TRIGGER entity_relationships_no_update_delete ON public.entity_relationships IS 'Phase 3.1 (0082): entity links are append-only; a correction is an owner-reviewed migration.';
