-- G-19 (MISSING_CAPABILITIES_ROADMAP.md; owner directive "TWINS — Phase 2", 26 November 2026, priority 4): the audit trail gets database-level tenant restrictions.
-- Until now audit_events had NO row-level security and the runtime roles hold SELECT: a trader's transaction bound through the API role could read every audit row (the API itself serves the trail
-- to administrators only). ADDITIVE and backward compatible: no column, no row and no existing policy changes.
--   1. The chain trigger reads the chain's last row. It ran as the CALLER, so once reads are restricted it would see only the caller's rows and chain the new row to the wrong predecessor.
--      It now runs as its owner (SECURITY DEFINER, fixed search_path): it always sees the true head of each chain. Its logic is unchanged.
--   2. Row-level security is ENABLED on audit_events but not FORCED: the table owner (migrations, the audit-chain verifier, and every SECURITY DEFINER door that writes an audit row) keeps
--      the whole chain. The runtime roles are subject to the policies:
--        audit_events_insert   any runtime transaction may append (every audited action does); the append-only triggers still refuse UPDATE, DELETE and TRUNCATE.
--        audit_events_read     a transaction bound to an ACTIVE ADMIN reads every row (the Audit Trail, the Operations Centre, Trader Management);
--                              a transaction bound to anyone else reads ONLY the rows they acted in (actor_id = their id);
--                              an UNBOUND transaction (the worker and scheduler system processes: the security monitor, the AI budget alerts) reads every row, as before.
--      RESIDUAL (documented, not hidden): an unbound transaction under the API role also reads every row. The API runs no unbound audit read on a trader route (a static test checks the
--      files that read the table: tests/unit/safety/auditReadSurface.test.ts); every trader request that binds is restricted by the database.
-- AT THE END: the reviewed security baseline is re-recorded (twins_security_rebaseline, audited) and the security alerts this migration itself raised are resolved with a note (see below).
-- PRECONDITIONS. 0086 applied. LOCKING. ALTER TABLE ... ENABLE ROW LEVEL SECURITY takes a short ACCESS EXCLUSIVE lock on audit_events; no rewrite.
-- ROLLBACK (forward-only chain): a later migration drops the two policies, disables row-level security, restores the function to SECURITY INVOKER and re-records the baseline.
--> statement-breakpoint
ALTER FUNCTION public.twins_audit_chain_before_insert() SECURITY DEFINER;
--> statement-breakpoint
ALTER FUNCTION public.twins_audit_chain_before_insert() SET search_path = public, pg_temp;
--> statement-breakpoint
-- a trigger function needs no EXECUTE grant to fire; no role may call this definer function directly
REVOKE ALL ON FUNCTION public.twins_audit_chain_before_insert() FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY audit_events_insert ON public.audit_events FOR INSERT WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY audit_events_read ON public.audit_events FOR SELECT USING (
	(SELECT public.twins_bound_user_id()) IS NULL
	OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT public.twins_bound_user_id()) AND u.role = 'ADMIN' AND u.is_active)
	OR actor_id = (SELECT public.twins_bound_user_id())::text
);
--> statement-breakpoint
-- the audit trail is a GOVERNED object (0081): its row-level security state and its two policies are part of the reviewed security baseline. The security watch has recorded each change above
-- as security.privileged_change (as designed); this records the reviewed baseline so the integrity check (verify-db) passes, with an audited security.baseline_updated row naming the migration.
SELECT public.twins_security_rebaseline('migration 0087 (G-19): row-level security and two policies on audit_events, reviewed in the Phase 2 mission of 26 Nov 2026');
--> statement-breakpoint
-- The watch also OPENED alerts while this migration ran: a WARNING for the privileged change and a CRITICAL "integrity failed" for the moment between enabling row-level security and the
-- rebaseline above. Both are explained by this reviewed migration, so ONLY the alerts first raised inside this transaction are resolved, with a note naming the migration. An alert that was
-- already open before the migration (first seen earlier) is left open. The privileged changes themselves stay in the hash-chained audit trail, which the worker's security monitor reads.
UPDATE public.ops_alerts SET state = 'RESOLVED', resolved_at = clock_timestamp(),
	details = details || jsonb_build_object('resolvedBy', 'migration 0087 (G-19): a reviewed change to the audit trail''s own security; see the security.privileged_change and security.baseline_updated audit rows')
	WHERE state = 'OPEN' AND rule_id IN ('security.privileged_change', 'security.integrity_failed') AND first_seen_at >= now();
