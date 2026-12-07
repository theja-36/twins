-- Phase 2.1 (migration 0081): READ-ONLY report on the approval history against the hash-chained audit trail. Runs in a READ ONLY transaction that is rolled back; prints counts and the first 8
-- characters of ids only (no names, no e-mail, no terms text). Usage (owner connection, e.g. docker exec -i <pg container> psql -U <owner> -d <db> -f - < scripts/ops/approval-history-report.sql).
-- Every "issue_*" line is an inconsistency; a clean history prints none. Nothing is changed and no identity is inferred.
\pset format unaligned
\pset tuples_only on
\pset fieldsep ' | '
BEGIN TRANSACTION READ ONLY;
SELECT 'approvals_total', count(*) FROM news_source_approvals;
SELECT 'by_status_and_source', status || ' / ' || coalesce(decided_by_source, '-'), count(*) FROM news_source_approvals GROUP BY 2 ORDER BY 2;
SELECT 'revoked_before_0080', count(*) FROM news_source_approvals WHERE revocation_reason = 'revoked before migration 0080';
SELECT 'approval_audit_rows', event_type, count(*) FROM audit_events WHERE entity_type = 'news_source_approval' GROUP BY 2 ORDER BY 2;
-- a decided row whose decision has no audit row at all (API or database written)
SELECT 'issue_decided_without_audit', left(a.id::text, 8), a.status, coalesce(a.decided_by_source, '-') FROM news_source_approvals a
WHERE a.status <> 'PENDING' AND a.decided_by_source IS DISTINCT FROM 'NOT_RECORDED'
	AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.entity_type = 'news_source_approval' AND e.entity_id = a.id
		AND e.event_type IN ('NEWS_APPROVAL_APPROVED', 'NEWS_APPROVAL_REJECTED', 'db.approval.approved', 'db.approval.rejected', 'db.approval.history_corrected'));
-- the recorded decider differs from the actor of the decision's audit row
SELECT 'issue_decider_differs_from_audit', left(a.id::text, 8), e.event_type FROM news_source_approvals a
JOIN audit_events e ON e.entity_type = 'news_source_approval' AND e.entity_id = a.id AND e.event_type IN ('NEWS_APPROVAL_APPROVED', 'NEWS_APPROVAL_REJECTED')
WHERE a.decided_by IS NOT NULL AND e.actor_id IS DISTINCT FROM a.decided_by::text;
-- a revoked row whose revocation is neither database-audited (since 0080) nor marked as revoked before 0080
SELECT 'issue_revocation_without_audit', left(a.id::text, 8) FROM news_source_approvals a
WHERE a.status = 'REVOKED' AND a.revocation_reason IS DISTINCT FROM 'revoked before migration 0080'
	AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.entity_type = 'news_source_approval' AND e.entity_id = a.id AND e.event_type = 'db.approval.revoked');
-- a revoked row that still shows the revoker as the approver without the audit trail saying so (the 0051 overwrite)
SELECT 'issue_revoker_shown_as_approver', left(a.id::text, 8), coalesce(a.decided_by_source, '-') FROM news_source_approvals a
WHERE a.status = 'REVOKED' AND a.decided_by IS NOT NULL AND a.decided_by = a.revoked_by
	AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.entity_type = 'news_source_approval' AND e.entity_id = a.id AND e.event_type IN ('NEWS_APPROVAL_APPROVED', 'db.approval.approved') AND e.actor_id = a.decided_by::text);
-- approver never recorded (NOT_RECORDED): listed, not an error; the revocation is on record
SELECT 'approver_not_recorded', left(a.id::text, 8), left(coalesce(a.revoked_by::text, '-'), 8) FROM news_source_approvals a WHERE a.decided_by_source = 'NOT_RECORDED';
-- an approval audit row whose approval does not exist (approvals are never deleted)
SELECT 'issue_audit_without_row', e.event_type, left(e.entity_id::text, 8) FROM audit_events e
WHERE e.entity_type = 'news_source_approval' AND NOT EXISTS (SELECT 1 FROM news_source_approvals a WHERE a.id = e.entity_id);
-- a website terms approval decided since 0081 without the decider's evidence
SELECT 'issue_web_terms_without_evidence', left(a.id::text, 8), a.status FROM news_source_approvals a
WHERE a.kind = 'LICENCE' AND a.subject = 'web-crawl' AND a.status IN ('APPROVED', 'REVOKED') AND a.decided_by_source = 'RECORDED'
	AND a.decided_at > coalesce((SELECT min(e.created_at) FROM audit_events e WHERE e.event_type = 'security.baseline_updated'), 'infinity'::timestamptz)
	AND NOT EXISTS (SELECT 1 FROM web_terms_evidence v WHERE v.approval_id = a.id AND v.recorded_by = a.decided_by);
SELECT 'web_terms_evidence_rows', count(*) FROM web_terms_evidence;
SELECT 'web_terms_evidence_hash_mismatch', count(*) FROM web_terms_evidence WHERE terms_sha256 <> encode(sha256(convert_to(terms_text, 'UTF8')), 'hex');
ROLLBACK;
