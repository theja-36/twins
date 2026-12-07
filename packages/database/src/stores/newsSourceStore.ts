import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for News & Research Source Management (Stage 10.4, migration 0051). Every call runs under `withUser` (row-level security by the transaction-bound identity). Only FIXED reason codes and counters are stored: no
 * raw provider text, no secret. Approvals are decided by an ADMIN under the admin's own binding; the database guard trigger refuses any decision by anyone else.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export type RunStatus = "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED" | "BLOCKED";
export interface CollectionRunRow { id: string; instanceId: string; sourceId: string; trigger: string; status: RunStatus; startedAt: string; finishedAt: string | null; fetched: number; inserted: number; duplicates: number; rejected: number; errorCode: string | null; provenance: string; externalRunId: string | null; actorId: string | null; costCapUsd: number | null; estimatedCostUsd: number | null; actualCostUsd: number | null;
  /** 0084: what the publisher answered (null on runs before 0084 and runs that never fetched). */ httpStatus: number | null; responseClass: string | null; etag: string | null; lastModified: string | null; retryAfterSeconds: number | null }
const mapRun = (r: Record<string, unknown>): CollectionRunRow => ({ id: r["id"] as string, instanceId: r["instance_id"] as string, sourceId: r["source_id"] as string, trigger: r["trigger"] as string, status: r["status"] as RunStatus, startedAt: iso(r["started_at"]) as string, finishedAt: iso(r["finished_at"]), fetched: Number(r["fetched"]), inserted: Number(r["inserted"]), duplicates: Number(r["duplicates"]), rejected: Number(r["rejected"]), errorCode: (r["error_code"] as string | null) ?? null, provenance: r["provenance"] as string, externalRunId: (r["external_run_id"] as string | null) ?? null, actorId: (r["actor_id"] as string | null) ?? null, costCapUsd: num(r["cost_cap_usd"]), estimatedCostUsd: num(r["estimated_cost_usd"]), actualCostUsd: num(r["actual_cost_usd"]) , httpStatus: num(r["http_status"]), responseClass: (r["response_class"] as string | null) ?? null, etag: (r["etag"] as string | null) ?? null, lastModified: (r["last_modified"] as string | null) ?? null, retryAfterSeconds: num(r["retry_after_seconds"]) });
const RUN_COLS = sql`id, instance_id, source_id, trigger, status, started_at, finished_at, fetched, inserted, duplicates, rejected, error_code, provenance, external_run_id, actor_id, cost_cap_usd, estimated_cost_usd, actual_cost_usd, http_status, response_class, etag, last_modified, retry_after_seconds`;

/** Idempotent: the same (instance, key) returns the EXISTING run with created=false, so a retried request can never start a second (paid) run. */
export async function startCollectionRun(db: Pick<Db, "transaction">, userId: string, o: { instanceId: string; sourceId: string; idempotencyKey: string; trigger?: "MANUAL" | "SCHEDULE"; actorId?: string | null; costCapUsd?: number | null }): Promise<{ run: CollectionRunRow; created: boolean } | null> {
  return withUser(db, userId, async (tx) => {
    const ins = rowsOf(await x(tx).execute(sql`insert into news_collection_runs (id, user_id, instance_id, source_id, trigger, idempotency_key, actor_id, cost_cap_usd) values (gen_random_uuid(), ${userId}::uuid, ${o.instanceId}::uuid, ${o.sourceId}, ${o.trigger ?? "MANUAL"}, ${o.idempotencyKey}, ${o.actorId ?? null}, ${o.costCapUsd ?? null}) on conflict (instance_id, idempotency_key) do nothing returning ${RUN_COLS}`));
    if (ins[0]) return { run: mapRun(ins[0]), created: true };
    const ex = rowsOf(await x(tx).execute(sql`select ${RUN_COLS} from news_collection_runs where instance_id = ${o.instanceId}::uuid and idempotency_key = ${o.idempotencyKey} and user_id = ${userId}::uuid`));
    return ex[0] ? { run: mapRun(ex[0]), created: false } : null;
  });
}
export async function finishCollectionRun(db: Pick<Db, "transaction">, userId: string, runId: string, o: { status: Exclude<RunStatus, "RUNNING">; fetched: number; inserted: number; duplicates: number; rejected: number; errorCode: string | null; provenance: string; externalRunId?: string | null; estimatedCostUsd?: number | null; actualCostUsd?: number | null;
  /** 0084: the publisher's answer (feeds); omitted = not recorded */ fetch?: { httpStatus: number | null; responseClass: string; etag: string | null; lastModified: string | null; retryAfterSeconds: number | null } }): Promise<CollectionRunRow | null> {
  const f = o.fetch;
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`update news_collection_runs set status = ${o.status}, finished_at = now(), fetched = ${o.fetched}, inserted = ${o.inserted}, duplicates = ${o.duplicates}, rejected = ${o.rejected}, error_code = ${o.errorCode}, provenance = ${o.provenance}, external_run_id = ${o.externalRunId ?? null}, estimated_cost_usd = ${o.estimatedCostUsd ?? null}, actual_cost_usd = ${o.actualCostUsd ?? null},
      http_status = ${f?.httpStatus ?? null}, response_class = ${f?.responseClass ?? null}, etag = ${f?.etag ?? null}, last_modified = ${f?.lastModified ?? null}, retry_after_seconds = ${f?.retryAfterSeconds ?? null} where id = ${runId}::uuid and user_id = ${userId}::uuid and status = 'RUNNING' returning ${RUN_COLS}`));
    return r[0] ? mapRun(r[0]) : null;
  });
}
/** Records the provider's run id on a RUNNING run, so an unfinished run can be refreshed later (and survives a restart). */
export async function attachExternalRun(db: Pick<Db, "transaction">, userId: string, runId: string, externalRunId: string): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update news_collection_runs set external_run_id = ${externalRunId} where id = ${runId}::uuid and user_id = ${userId}::uuid and status = 'RUNNING' and external_run_id is null`); });
}
export async function getCollectionRun(db: Pick<Db, "transaction">, userId: string, runId: string): Promise<CollectionRunRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select ${RUN_COLS} from news_collection_runs where id = ${runId}::uuid and user_id = ${userId}::uuid`)); return r[0] ? mapRun(r[0]) : null; });
}
export async function addCollectionItems(db: Pick<Db, "transaction">, userId: string, runId: string, items: ReadonlyArray<{ evidenceId: string; outcome: "INSERTED" | "DUPLICATE" }>): Promise<void> {
  if (!items.length) return;
  await withUser(db, userId, async (tx) => { for (const i of items) await x(tx).execute(sql`insert into news_collection_items (run_id, user_id, news_evidence_id, outcome) values (${runId}::uuid, ${userId}::uuid, ${i.evidenceId}::uuid, ${i.outcome}) on conflict do nothing`); });
}
export async function addIngestErrors(db: Pick<Db, "transaction">, userId: string, runId: string, errors: ReadonlyArray<{ ref: string | null; reason: string }>): Promise<void> {
  if (!errors.length) return;
  await withUser(db, userId, async (tx) => { for (const e of errors.slice(0, 200)) await x(tx).execute(sql`insert into news_ingest_errors (id, user_id, run_id, item_ref, reason) values (gen_random_uuid(), ${userId}::uuid, ${runId}::uuid, ${e.ref ? e.ref.slice(0, 120) : null}, ${e.reason}) `); });
}
export async function listCollectionRuns(db: Pick<Db, "transaction">, userId: string, instanceId: string, limit = 30): Promise<CollectionRunRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ${RUN_COLS} from news_collection_runs where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid order by started_at desc, id limit ${limit}`)).map(mapRun));
}
/**
 * The facts a source's LIFECYCLE is derived from (apps/api/src/news/sourceLifecycle.ts), for several connections at once, all read under the owner's binding: the last connection test (its kind,
 * time and recorded details: the provider's evidence fields), whether the connection was ever turned on, the newest finished collection, the newest collection that succeeded, and the newest one
 * that actually STORED evidence (the only proof of data received). Nothing is inferred.
 */
export interface SourceFacts { instanceId: string; lastTest: { passed: boolean; at: string; detail: Record<string, unknown> } | null; everEnabled: boolean; lastRun: CollectionRunRow | null; lastSuccessAt: string | null; lastDataAt: string | null; validators: { etag: string | null; lastModified: string | null } }
export async function sourceFacts(db: Pick<Db, "transaction">, userId: string, instanceIds: readonly string[]): Promise<Map<string, SourceFacts>> {
  const out = new Map<string, SourceFacts>(); if (!instanceIds.length) return out;
  const ids = sql.join(instanceIds.map((i) => sql`${i}::uuid`), sql`, `);
  return withUser(db, userId, async (tx) => {
    const tests = rowsOf(await x(tx).execute(sql`select distinct on (instance_id) instance_id, kind, created_at, detail from integration_events where user_id = ${userId}::uuid and instance_id in (${ids}) and kind in ('TEST_PASSED', 'TEST_FAILED') order by instance_id, created_at desc, id desc`));
    const enabled = rowsOf(await x(tx).execute(sql`select distinct instance_id from integration_events where user_id = ${userId}::uuid and instance_id in (${ids}) and dimension = 'ADMIN' and to_state = 'ENABLED'`));
    const last = rowsOf(await x(tx).execute(sql`select distinct on (instance_id) ${RUN_COLS} from news_collection_runs where user_id = ${userId}::uuid and instance_id in (${ids}) and status <> 'RUNNING' and status <> 'BLOCKED' order by instance_id, started_at desc, id desc`));
    const agg = rowsOf(await x(tx).execute(sql`select instance_id, max(finished_at) filter (where status in ('SUCCEEDED', 'PARTIAL')) as ok_at, max(finished_at) filter (where inserted > 0) as data_at from news_collection_runs where user_id = ${userId}::uuid and instance_id in (${ids}) group by instance_id`));
    const val = rowsOf(await x(tx).execute(sql`select distinct on (instance_id) instance_id, etag, last_modified from news_collection_runs where user_id = ${userId}::uuid and instance_id in (${ids}) and status in ('SUCCEEDED', 'PARTIAL') and (etag is not null or last_modified is not null)
      and started_at > coalesce((select max(e.created_at) from integration_events e where e.user_id = ${userId}::uuid and e.instance_id = news_collection_runs.instance_id and e.kind = 'CONFIG_CHANGED'), '-infinity'::timestamptz)
      order by instance_id, started_at desc, id desc`)); // validators belong to the address they were sent for: none survive a settings change
    for (const id of instanceIds) {
      const t = tests.find((r) => r["instance_id"] === id), l = last.find((r) => r["id"] !== undefined && r["instance_id"] === id), a = agg.find((r) => r["instance_id"] === id), v = val.find((r) => r["instance_id"] === id);
      out.set(id, { instanceId: id, lastTest: t ? { passed: t["kind"] === "TEST_PASSED", at: iso(t["created_at"]) as string, detail: (t["detail"] ?? {}) as Record<string, unknown> } : null,
        everEnabled: enabled.some((r) => r["instance_id"] === id), lastRun: l ? mapRun(l) : null, lastSuccessAt: a ? iso(a["ok_at"]) : null, lastDataAt: a ? iso(a["data_at"]) : null,
        validators: { etag: v ? ((v["etag"] as string | null) ?? null) : null, lastModified: v ? ((v["last_modified"] as string | null) ?? null) : null } });
    }
    return out;
  });
}
export async function listIngestErrors(db: Pick<Db, "transaction">, userId: string, instanceId: string, limit = 100): Promise<Array<{ runId: string; at: string; ref: string | null; reason: string }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select e.run_id, e.created_at, e.item_ref, e.reason from news_ingest_errors e join news_collection_runs r on r.id = e.run_id and r.user_id = e.user_id where r.instance_id = ${instanceId}::uuid and e.user_id = ${userId}::uuid order by e.created_at desc, e.id limit ${limit}`)).map((r) => ({ runId: r["run_id"] as string, at: iso(r["created_at"]) as string, ref: (r["item_ref"] as string | null) ?? null, reason: r["reason"] as string })));
}
/** (Windows use the DATABASE clock, the same clock that stamps `started_at`, so they can never disagree with a run's own timestamp.) Month-to-date and today's run counts and spend for ONE user across all their sources. `committedUsd` = the actual cost when the provider reported it, otherwise the run's hard cap (a conservative reservation). */
export async function newsUsage(db: Pick<Db, "transaction">, userId: string): Promise<{ runsToday: number; monthActualUsd: number; monthReservedUsd: number; monthCommittedUsd: number }> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select
      count(*) filter (where started_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' and actor_id is not null) as runs_today,
      coalesce(sum(actual_cost_usd) filter (where started_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'), 0) as actual,
      coalesce(sum(coalesce(cost_cap_usd, 0)) filter (where actual_cost_usd is null and actor_id is not null and (external_run_id is not null or status = 'RUNNING') and status <> 'BLOCKED' and started_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'), 0) as reserved
      from news_collection_runs where user_id = ${userId}::uuid and started_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'`)); // R2-E: every aggregate above is already limited to this month (the day bound lies inside it); the same bound in WHERE lets news_runs_user_started_idx (0058) read only this month's rows - identical result (checked over 2,001 users / 254,057 older rows)
    const a = Number(r[0]?.["actual"] ?? 0), res = Number(r[0]?.["reserved"] ?? 0);
    return { runsToday: Number(r[0]?.["runs_today"] ?? 0), monthActualUsd: a, monthReservedUsd: res, monthCommittedUsd: a + res };
  });
}

export interface ApprovalRow { id: string; instanceId: string; kind: "LICENCE" | "ACTOR"; subject: string; permittedInput: Record<string, unknown>; outputMap: Record<string, string>; maxItems: number | null; maxCostUsd: number | null; timeoutSecs: number | null; status: "PENDING" | "APPROVED" | "REJECTED" | "REVOKED"; requestedAt: string; decidedAt: string | null; note: string | null; /** The deciding administrator (set by the database); services turn it into "you" / a short reference before it leaves the API. */ decidedBy: string | null; /** 0080: a revocation is recorded separately, so revoking never erases who approved */ revokedAt: string | null; revokedBy: string | null; revocationReason: string | null ; /** 0081: where the recorded decider comes from (RECORDED at decision time; AUDIT_TRAIL restored by 0080; NOT_RECORDED: an approval revoked before 0080 whose approver was never recorded) */ decidedBySource: "RECORDED" | "AUDIT_TRAIL" | "NOT_RECORDED" | null }
const mapAppr = (r: Record<string, unknown>): ApprovalRow => ({ id: r["id"] as string, instanceId: r["instance_id"] as string, kind: r["kind"] as ApprovalRow["kind"], subject: r["subject"] as string, permittedInput: (r["permitted_input"] ?? {}) as Record<string, unknown>, outputMap: (r["output_map"] ?? {}) as Record<string, string>, maxItems: num(r["max_items"]), maxCostUsd: num(r["max_cost_usd"]), timeoutSecs: num(r["timeout_secs"]), status: r["status"] as ApprovalRow["status"], requestedAt: iso(r["requested_at"]) as string, decidedAt: iso(r["decided_at"]), note: (r["note"] as string | null) ?? null, decidedBy: (r["decided_by"] as string | null) ?? null, revokedAt: iso(r["revoked_at"]), revokedBy: (r["revoked_by"] as string | null) ?? null, revocationReason: (r["revocation_reason"] as string | null) ?? null , decidedBySource: (r["decided_by_source"] as ApprovalRow["decidedBySource"]) ?? null });
const APPR_COLS = sql`id, instance_id, kind, subject, permitted_input, output_map, max_items, max_cost_usd, timeout_secs, status, requested_at, decided_at, note, decided_by, revoked_at, revoked_by, revocation_reason, decided_by_source`;
export async function requestApproval(db: Pick<Db, "transaction">, userId: string, o: { instanceId: string; kind: "LICENCE" | "ACTOR"; subject: string; permittedInput?: Record<string, unknown>; outputMap?: Record<string, string>; maxItems?: number; maxCostUsd?: number; timeoutSecs?: number }): Promise<{ approval: ApprovalRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ins = rowsOf(await x(tx).execute(sql`insert into news_source_approvals (id, user_id, instance_id, kind, subject, permitted_input, output_map, max_items, max_cost_usd, timeout_secs) values (gen_random_uuid(), ${userId}::uuid, ${o.instanceId}::uuid, ${o.kind}, ${o.subject}, ${JSON.stringify(o.permittedInput ?? {})}::jsonb, ${JSON.stringify(o.outputMap ?? {})}::jsonb, ${o.maxItems ?? null}, ${o.maxCostUsd ?? null}, ${o.timeoutSecs ?? null}) on conflict do nothing returning ${APPR_COLS}`));
    if (ins[0]) return { approval: mapAppr(ins[0]), created: true };
    const ex = rowsOf(await x(tx).execute(sql`select ${APPR_COLS} from news_source_approvals where instance_id = ${o.instanceId}::uuid and kind = ${o.kind} and subject = ${o.subject} and status in ('PENDING', 'APPROVED') and user_id = ${userId}::uuid`));
    return { approval: mapAppr(ex[0] as Record<string, unknown>), created: false };
  });
}
export async function listApprovals(db: Pick<Db, "transaction">, userId: string, instanceId: string): Promise<ApprovalRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ${APPR_COLS} from news_source_approvals where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid order by requested_at desc, id limit 100`)).map(mapAppr));
}
export async function getApprovedApproval(db: Pick<Db, "transaction">, userId: string, instanceId: string, kind: "LICENCE" | "ACTOR", subject: string): Promise<ApprovalRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select ${APPR_COLS} from news_source_approvals where instance_id = ${instanceId}::uuid and kind = ${kind} and subject = ${subject} and status = 'APPROVED' and user_id = ${userId}::uuid`)); return r[0] ? mapAppr(r[0]) : null; });
}
export async function revokeApproval(db: Pick<Db, "transaction">, userId: string, approvalId: string, reason = "revoked by its owner"): Promise<ApprovalRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update news_source_approvals set status = 'REVOKED', revocation_reason = ${reason.slice(0, 500)} where id = ${approvalId}::uuid and user_id = ${userId}::uuid and status = 'APPROVED' returning ${APPR_COLS}`)); return r[0] ? mapAppr(r[0]) : null; });
}
/** ADMIN: the most recent decided website-terms requests of every administrator (approved, rejected, revoked), with who decided and who revoked (0080). */
export async function listRecentWebTermsForAdmin(db: Pick<Db, "transaction">, adminId: string, limit = 50): Promise<AdminApprovalRow[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select ${APPR_COLS}, substr(user_id::text, 1, 8) as requester_ref, (user_id = ${adminId}::uuid) as requested_by_self from news_source_approvals where kind = 'LICENCE' and subject = 'web-crawl' and status <> 'PENDING' order by coalesce(revoked_at, decided_at) desc, id limit ${Math.min(Math.max(limit, 1), 100)}`))
    .map((r) => ({ ...mapAppr(r), requesterRef: r["requester_ref"] as string, requestedBySelf: r["requested_by_self"] === true })));
}
/** The current website of a website connection, as the 0080 review door shows it to an ACTIVE ADMIN (raw settings; the services normalise them). */
export interface ReviewSiteRow { instanceId: string; ownerId: string; name: string; startUrl: string | null; allowedDomains: string | null; adminState: string; disconnected: boolean }
export async function webReviewSites(db: Pick<Db, "transaction">, adminId: string): Promise<ReviewSiteRow[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_web_review_sites()`)).map((r) => ({ instanceId: r["instance_id"] as string, ownerId: r["owner_id"] as string, name: r["name"] as string, startUrl: (r["start_url"] ?? null) as string | null, allowedDomains: (r["allowed_domains"] ?? null) as string | null, adminState: r["admin_state"] as string, disconnected: r["disconnected"] === true })));
}
export interface AdminApprovalRow extends ApprovalRow { requesterRef: string; /** true when the administrator reading the queue made this request (one administrator may own a website connection and also decide its terms) */ requestedBySelf: boolean }
/** ADMIN only (the policy admits only an active ADMIN bound to this transaction; any other caller sees nothing). The requester is shown as a short opaque reference, never an email. */
export async function listPendingApprovalsForAdmin(db: Pick<Db, "transaction">, adminId: string): Promise<AdminApprovalRow[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select ${APPR_COLS}, substr(user_id::text, 1, 8) as requester_ref, (user_id = ${adminId}::uuid) as requested_by_self from news_source_approvals where status = 'PENDING' order by requested_at, id limit 100`)).map((r) => ({ ...mapAppr(r), requesterRef: r["requester_ref"] as string, requestedBySelf: r["requested_by_self"] === true })));
}
/** ADMIN only: one approval, read under the same administrator policy as the queue (null when it does not exist or the caller is not an active ADMIN). */
export async function getApprovalForAdmin(db: Pick<Db, "transaction">, adminId: string, approvalId: string): Promise<(ApprovalRow & { requestedBySelf: boolean }) | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select ${APPR_COLS}, (user_id = ${adminId}::uuid) as requested_by_self from news_source_approvals where id = ${approvalId}::uuid`)); return r[0] ? { ...mapAppr(r[0]), requestedBySelf: r[0]["requested_by_self"] === true } : null; });
}
export async function decideApproval(db: Pick<Db, "transaction">, adminId: string, approvalId: string, decision: "APPROVED" | "REJECTED", note: string | null): Promise<ApprovalRow | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update news_source_approvals set status = ${decision}, note = ${note} where id = ${approvalId}::uuid and status = 'PENDING' returning ${APPR_COLS}`)); return r[0] ? mapAppr(r[0]) : null; });
}

/** 0081: the terms text the deciding administrator reviewed (one row per website terms approval; SHA-256 verified by the database; append-only). */
export interface TermsEvidenceRow { id: string; approvalId: string; instanceId: string; sourceUrl: string; termsSha256: string; termsVersion: string; reviewedAt: string; recordedAt: string; recordedBy: string; chars: number; termsText?: string }
const mapEvidence = (r: Record<string, unknown>): TermsEvidenceRow => ({ id: r["id"] as string, approvalId: r["approval_id"] as string, instanceId: r["instance_id"] as string, sourceUrl: r["source_url"] as string, termsSha256: r["terms_sha256"] as string, termsVersion: r["terms_version"] as string,
  reviewedAt: iso(r["reviewed_at"]) as string, recordedAt: iso(r["recorded_at"]) as string, recordedBy: r["recorded_by"] as string, chars: Number(r["chars"] ?? 0), ...(typeof r["terms_text"] === "string" ? { termsText: r["terms_text"] } : {}) });
const EV_COLS = sql`id, approval_id, instance_id, source_url, terms_sha256, terms_version, reviewed_at, recorded_at, recorded_by, char_length(terms_text) as chars`;
export interface TermsEvidenceInput { sourceUrl: string; termsText: string; termsSha256: string; termsVersion: string; reviewedAt: string }
/** ADMIN: records the reviewed terms text and approves the website terms request IN ONE TRANSACTION (the database refuses the approval without the decider's evidence row, and the evidence once the request is decided). */
export async function approveWebTermsWithEvidence(db: Pick<Db, "transaction">, adminId: string, approvalId: string, note: string | null, ev: TermsEvidenceInput): Promise<{ approval: ApprovalRow; evidence: TermsEvidenceRow } | null> {
  return withUser(db, adminId, async (tx) => {
    const e = rowsOf(await x(tx).execute(sql`insert into web_terms_evidence (approval_id, user_id, instance_id, source_url, terms_text, terms_sha256, terms_version, reviewed_at, recorded_by) select ${approvalId}::uuid, a.user_id, a.instance_id, ${ev.sourceUrl}, ${ev.termsText}, ${ev.termsSha256}, ${ev.termsVersion}, ${ev.reviewedAt}::timestamptz, ${adminId}::uuid from news_source_approvals a where a.id = ${approvalId}::uuid and a.status = 'PENDING' returning ${EV_COLS}`));
    if (!e[0]) return null;
    const r = rowsOf(await x(tx).execute(sql`update news_source_approvals set status = 'APPROVED', note = ${note} where id = ${approvalId}::uuid and status = 'PENDING' returning ${APPR_COLS}`));
    return r[0] ? { approval: mapAppr(r[0]), evidence: mapEvidence(e[0]) } : null;
  });
}
/** The evidence rows of the given approvals that the caller may read (the connection's owner, or an active administrator). Without the text unless `withText`. */
export async function listTermsEvidence(db: Pick<Db, "transaction">, userId: string, approvalIds: readonly string[], o: { withText?: boolean } = {}): Promise<TermsEvidenceRow[]> {
  if (!approvalIds.length) return [];
  const ids = `{${approvalIds.filter((i) => /^[0-9a-f-]{36}$/.test(i)).join(",")}}`;
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(o.withText ? sql`select ${EV_COLS}, terms_text from web_terms_evidence where approval_id = any (${ids}::uuid[]) order by recorded_at desc limit 200` : sql`select ${EV_COLS} from web_terms_evidence where approval_id = any (${ids}::uuid[]) order by recorded_at desc limit 200`)).map(mapEvidence));
}
/** The database-written audit references of an approval (decision, revocation, corrections): type, time and the chained event hash, so a reader can check them against the hash-chained trail. */
export async function approvalAuditRefs(db: Pick<Db, "transaction">, userId: string, approvalId: string): Promise<Array<{ eventType: string; at: string; eventHash: string | null; chainIndex: number | null }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select event_type, created_at, event_hash, chain_index from audit_events where entity_type = 'news_source_approval' and entity_id = ${approvalId}::uuid order by chain_index limit 50`)).map((r) => ({ eventType: r["event_type"] as string, at: iso(r["created_at"]) as string, eventHash: (r["event_hash"] as string | null) ?? null, chainIndex: r["chain_index"] === null || r["chain_index"] === undefined ? null : Number(r["chain_index"]) })));
}

/** Platform-wide paid-run budget (migration 0052). All three go through SECURITY DEFINER functions that take one global advisory lock, so concurrent callers serialise and the ceiling cannot be passed by a race. */
export type BudgetReserveResult = "RESERVED" | "ALREADY" | "EXCEEDED" | "DENIED";
export type BudgetSettleResult = "SETTLED" | "RELEASED" | "NOOP" | "DENIED";
export async function reservePlatformBudget(db: Pick<Db, "transaction">, userId: string, o: { runId: string; capUsd: number; ceilingUsd: number }): Promise<BudgetReserveResult> {
  return withUser(db, userId, async (tx) => String(rowsOf(await x(tx).execute(sql`select twins_news_reserve_budget(${o.runId}::uuid, ${o.capUsd}::numeric, ${o.ceilingUsd}::numeric) as r`))[0]?.["r"] ?? "DENIED") as BudgetReserveResult);
}
/** `release: true` = the run provably never started. `actualUsd: null` (not release) = the provider reported no cost: the reservation keeps counting at its cap. */
export async function settlePlatformBudget(db: Pick<Db, "transaction">, userId: string, o: { runId: string; actualUsd: number | null; release: boolean }): Promise<BudgetSettleResult> {
  return withUser(db, userId, async (tx) => String(rowsOf(await x(tx).execute(sql`select twins_news_settle_budget(${o.runId}::uuid, ${o.actualUsd}::numeric, ${o.release}) as r`))[0]?.["r"] ?? "DENIED") as BudgetSettleResult);
}
export async function platformBudgetUsage(db: Pick<Db, "transaction">, userId: string): Promise<{ actualUsd: number; reservedUsd: number }> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select actual_usd, reserved_usd from twins_news_platform_usage()`))[0]; return { actualUsd: Number(r?.["actual_usd"] ?? 0), reservedUsd: Number(r?.["reserved_usd"] ?? 0) }; });
}
