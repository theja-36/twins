-- Step 45 security review (docs/twins/STEP45_SECURITY_REVIEW.md), findings 4, 3 and 9. Fixes in the repository; nothing here grants the API role the system binding door (F5, migration 0049, stays closed).
--
-- FINDING 4 (the Telegram trader bot cannot work under the deployed roles). The bot (apps/api/src/traderBot.ts) runs inside the API process OUTSIDE any request, so withUser had no session token
-- and fell back to twins_bind_system_user, which the API role may not call: under twins_app the supervisor logged `token_unreadable` and every per-trader read or write would have failed. Three
-- narrow SECURITY DEFINER doors replace that fallback for the bot only:
--   twins_bind_telegram_link(chat, telegram user)  binds the ONE trader whose ACTIVE trader-Telegram link (0101) is that chat AND that Telegram user, for an ACTIVE account of role TRADER, and nobody
--                                                  else: no user id is ever accepted, an unlinked, revoked or mismatched pair binds nobody (insufficient_privilege), an administrator is never bound,
--                                                  and a transaction already bound to someone else is refused, exactly as the two 0049 doors. The binding row says via = 'TELEGRAM_LINK'.
--   twins_telegram_active_link_identities()        the outbound pass's list (as 0101's twins_telegram_active_links, plus the linked Telegram user, TRADER accounts only), so each trader's pass binds
--                                                  through the door above. Identifiers only.
--   twins_trader_bot_credential()                  the ACTIVE sealed credential (ciphertext envelope + version) of THE connection twins_trader_bot_source() (0102) names, and nothing else: no other
--                                                  provider, owner, instance or version can be read through it. The envelope is opened only in the API process (vault keys), with AAD bound to the
--                                                  owner, instance, version and provider, as every hub credential is.
--   twins_txn_identity.via gains 'TELEGRAM_LINK' (its CHECK constraint is replaced; the table is UNLOGGED and holds only live transactions' identities).
--
-- FINDING 3 (tenancy between administrators, decision D42). Database policies let ANY active administrator read every trader's notifications, deliveries and reassignments, and the whole audit
-- trail. They now follow the per-administrator rule used elsewhere: the platform owner (twins_is_super_admin) reads every row, as before; another administrator reads the rows of the traders they
-- manage (twins_manages_trader, users.owner_admin_id). Replaced (DROP POLICY / CREATE POLICY, same names):
--   trader_notifications_admin_read, trader_notification_deliveries_admin_read (0086), distribution_reassignments_read (0088; the trader's own branch unchanged),
--   audit_events_read (0087): unbound (system processes) and the platform owner read every row, as before; a bound person reads the rows they acted in, as before; a bound ACTIVE administrator also
--                     reads the rows acted in by, or about (entity 'user'), the traders they own.
-- candidate_admin_reviews_read (0091) is deliberately NOT changed: a review is of a platform-wide candidate (no trader in the row) and the review queue must see every review to know what is still
-- awaiting one (the gate is global). Recorded as an owner decision in docs/twins/STEP45_SECURITY_FIXES.md.
--
-- FINDING 9 (audit attribution). audit_events_insert was WITH CHECK (true). A transaction bound through a person's own credential (via SESSION or TELEGRAM_LINK) may now append only rows whose
-- actor_id is that person. Unbound inserts (the worker, scheduler, authentication and platform roles, the API's system rows) and SYSTEM-role bindings (the worker and scheduler acting for a user,
-- the owner-run operator CLIs) are unchanged; definer doors and triggers run as the table owner, which row-level security does not restrict (not forced). The hash chain is untouched: the chain
-- trigger is unchanged and a refused insert rolls back with its statement.
--
-- AT THE END: audit_events is a governed object (0081): the reviewed security baseline is re-recorded (twins_security_rebaseline, audited) and only the security alerts raised inside this
-- transaction are resolved with a note, exactly as 0087 did.
-- Grants of the three doors come from the role script (infrastructure/staging/app-role.sql, guarded by to_regprocedure).
-- PRECONDITIONS. 0102 applied (0103-0104 are independent). LOCKING. ALTER TABLE on twins_txn_identity (ACCESS EXCLUSIVE, a tiny unlogged table, held for the statement) and short ACCESS EXCLUSIVE
-- locks on the four tables whose policies are replaced; no rewrite, no data change.
-- ROLLBACK (forward-only chain): a later migration drops the three doors, restores the four policies and the insert policy to their 0086/0087/0088 text, restores the via CHECK (after no 'TELEGRAM_LINK'
-- row remains, which is at most one transaction later) and re-records the baseline.
--> statement-breakpoint
ALTER TABLE public.twins_txn_identity DROP CONSTRAINT twins_txn_identity_via_check;
--> statement-breakpoint
ALTER TABLE public.twins_txn_identity ADD CONSTRAINT twins_txn_identity_via_check CHECK (via IN ('SESSION', 'SYSTEM', 'TELEGRAM_LINK'));
--> statement-breakpoint
-- DOOR 1: bind the trader of an active link, by the (chat, Telegram user) pair only.
CREATE FUNCTION public.twins_bind_telegram_link(p_chat bigint, p_tg_user bigint) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
	uid uuid;
	prev uuid;
BEGIN
	IF p_chat IS NULL OR p_chat <= 0 OR p_tg_user IS NULL OR p_tg_user <= 0 THEN RAISE EXCEPTION 'twins_bind_telegram_link: not linked' USING ERRCODE = 'insufficient_privilege'; END IF;
	SELECT l.user_id INTO uid FROM public.trader_telegram_links l JOIN public.users u ON u.id = l.user_id AND u.is_active AND u.role = 'TRADER'
		WHERE l.chat_id = p_chat AND l.telegram_user_id = p_tg_user AND l.revoked_at IS NULL;
	IF uid IS NULL THEN RAISE EXCEPTION 'twins_bind_telegram_link: not linked' USING ERRCODE = 'insufficient_privilege'; END IF;
	prev := public.twins_bound_user_id();
	IF prev IS NOT NULL THEN
		IF prev = uid THEN RETURN uid; END IF; -- the same user again is a no-op; a different one is never allowed
		RAISE EXCEPTION 'twins_bind_telegram_link: this transaction is already bound to another user' USING ERRCODE = 'insufficient_privilege';
	END IF;
	-- purge identities of finished transactions; SKIP LOCKED so two concurrent binders never wait on each other's deletes (as the 0049 doors)
	DELETE FROM public.twins_txn_identity WHERE ctid = ANY (ARRAY(SELECT t.ctid FROM public.twins_txn_identity t WHERE t.xid < pg_snapshot_xmin(pg_current_snapshot()) OR t.boot <> pg_postmaster_start_time() FOR UPDATE SKIP LOCKED));
	INSERT INTO public.twins_txn_identity (xid, user_id, via) VALUES (pg_current_xact_id(), uid, 'TELEGRAM_LINK');
	RETURN uid;
END;
$$;
--> statement-breakpoint
-- DOOR 2: the outbound pass's links, with the Telegram user each was linked by (TRADER accounts only, as door 1). Identifiers only.
CREATE FUNCTION public.twins_telegram_active_link_identities() RETURNS TABLE (r_user uuid, r_link uuid, r_chat bigint, r_tg_user bigint, r_linked_at timestamp with time zone) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT l.user_id, l.id, l.chat_id, l.telegram_user_id, l.linked_at FROM public.trader_telegram_links l JOIN public.users u ON u.id = l.user_id AND u.is_active AND u.role = 'TRADER'
	WHERE l.revoked_at IS NULL ORDER BY l.linked_at, l.id LIMIT 1000
$$;
--> statement-breakpoint
-- DOOR 3: the sealed credential of THE bot connection (0102) and nothing else.
CREATE FUNCTION public.twins_trader_bot_credential() RETURNS TABLE (r_instance uuid, r_user uuid, r_version integer, r_envelope text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
	SELECT s.r_instance, s.r_user, c.version, c.envelope
	FROM public.twins_trader_bot_source() s
	JOIN public.integration_credentials c ON c.instance_id = s.r_instance AND c.user_id = s.r_user AND c.version = s.r_version AND c.status = 'ACTIVE'
	JOIN public.integration_instances i ON i.id = s.r_instance AND i.user_id = s.r_user AND i.provider_id = 'telegram-signals'
	LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_bind_telegram_link(bigint, bigint) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_telegram_active_link_identities() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.twins_trader_bot_credential() FROM PUBLIC;
--> statement-breakpoint
-- FINDING 3: the per-trader admin reads follow D42.
DROP POLICY trader_notifications_admin_read ON public.trader_notifications;
--> statement-breakpoint
CREATE POLICY trader_notifications_admin_read ON public.trader_notifications FOR SELECT USING (
	coalesce(public.twins_is_super_admin((SELECT public.twins_bound_user_id())), false)
	OR coalesce(public.twins_manages_trader((SELECT public.twins_bound_user_id()), user_id), false)
);
--> statement-breakpoint
DROP POLICY trader_notification_deliveries_admin_read ON public.trader_notification_deliveries;
--> statement-breakpoint
CREATE POLICY trader_notification_deliveries_admin_read ON public.trader_notification_deliveries FOR SELECT USING (
	coalesce(public.twins_is_super_admin((SELECT public.twins_bound_user_id())), false)
	OR coalesce(public.twins_manages_trader((SELECT public.twins_bound_user_id()), user_id), false)
);
--> statement-breakpoint
DROP POLICY distribution_reassignments_read ON public.distribution_reassignments;
--> statement-breakpoint
CREATE POLICY distribution_reassignments_read ON public.distribution_reassignments FOR SELECT USING (
	from_user_id = (SELECT public.twins_bound_user_id()) OR to_user_id = (SELECT public.twins_bound_user_id())
	OR coalesce(public.twins_is_super_admin((SELECT public.twins_bound_user_id())), false)
	OR coalesce(public.twins_manages_trader((SELECT public.twins_bound_user_id()), from_user_id), false)
	OR coalesce(public.twins_manages_trader((SELECT public.twins_bound_user_id()), to_user_id), false)
);
--> statement-breakpoint
-- FINDINGS 3 and 9: the audit trail.
DROP POLICY audit_events_read ON public.audit_events;
--> statement-breakpoint
CREATE POLICY audit_events_read ON public.audit_events FOR SELECT USING (
	(SELECT public.twins_bound_user_id()) IS NULL
	OR actor_id = (SELECT public.twins_bound_user_id())::text
	OR coalesce(public.twins_is_super_admin((SELECT public.twins_bound_user_id())), false)
	OR (EXISTS (SELECT 1 FROM public.users a WHERE a.id = (SELECT public.twins_bound_user_id()) AND a.role = 'ADMIN' AND a.is_active)
		AND (actor_id IN (SELECT t.id::text FROM public.users t WHERE t.role = 'TRADER' AND t.owner_admin_id = (SELECT public.twins_bound_user_id()))
			OR (entity_type = 'user' AND entity_id IN (SELECT t.id FROM public.users t WHERE t.role = 'TRADER' AND t.owner_admin_id = (SELECT public.twins_bound_user_id())))))
);
--> statement-breakpoint
DROP POLICY audit_events_insert ON public.audit_events;
--> statement-breakpoint
CREATE POLICY audit_events_insert ON public.audit_events FOR INSERT WITH CHECK (
	actor_id = (SELECT public.twins_bound_user_id())::text
	OR NOT EXISTS (SELECT 1 FROM public.twins_txn_identity i WHERE i.xid = pg_current_xact_id_if_assigned() AND i.boot = pg_postmaster_start_time() AND i.via <> 'SYSTEM')
);
--> statement-breakpoint
SELECT public.twins_security_rebaseline('migration 0105 (step 45 security review, findings 3 and 9): audit_events_read scoped per administrator, audit_events_insert requires the bound person as actor');
--> statement-breakpoint
UPDATE public.ops_alerts SET state = 'RESOLVED', resolved_at = clock_timestamp(),
	details = details || jsonb_build_object('resolvedBy', 'migration 0105 (step 45 security review): a reviewed change to the audit trail''s own policies; see the security.privileged_change and security.baseline_updated audit rows')
	WHERE state = 'OPEN' AND rule_id IN ('security.privileged_change', 'security.integrity_failed') AND first_seen_at >= now();
