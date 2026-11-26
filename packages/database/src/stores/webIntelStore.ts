import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for Web Intelligence (migration 0079). Every owner call runs under `withUser` (row-level security by the transaction-bound identity). The two cross-user calls (`webReconcile`, `webDueSources`) go
 * through the worker-only SECURITY DEFINER doors and return ids only. Only fixed codes, counters, hashes and URLs are stored: never page content, never a secret.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
type D = Pick<Db, "transaction">;
/** A text[] literal for parameters (values are allowlist entries: lower-case host names, never quotes or braces). */
const pgTextArray = (a: readonly string[]): string => `{${a.map((v) => `"${v.replace(/["\\]/g, "")}"`).join(",")}}`;

export type RuleStatus = "DRAFT" | "APPROVED" | "SUPERSEDED" | "REJECTED" | "INVALIDATED";
export interface RuleVersionRow { id: string; instanceId: string; version: number; status: RuleStatus; rules: Record<string, unknown>; rulesSha256: string; baseline: Record<string, unknown> | null; note: string | null; basedOnVersion: number | null; createdAt: string; createdBy: string | null; decidedAt: string | null; decidedBy: string | null; decisionNote: string | null; supersededAt: string | null; /** 0080: the website this version was written for (start page, allowed domains) */ siteStartUrl: string | null; siteAllowedDomains: string[] | null; invalidatedAt: string | null; invalidatedBy: string | null; invalidationReason: string | null; userId: string }
const mapVersion = (r: Record<string, unknown>): RuleVersionRow => ({ id: r["id"] as string, instanceId: r["instance_id"] as string, version: Number(r["version"]), status: r["status"] as RuleStatus, rules: (r["rules"] ?? {}) as Record<string, unknown>, rulesSha256: r["rules_sha256"] as string, baseline: (r["baseline"] ?? null) as Record<string, unknown> | null, note: (r["note"] ?? null) as string | null, basedOnVersion: num(r["based_on_version"]), createdAt: iso(r["created_at"]) as string, createdBy: (r["created_by"] ?? null) as string | null, decidedAt: iso(r["decided_at"]), decidedBy: (r["decided_by"] ?? null) as string | null, decisionNote: (r["decision_note"] ?? null) as string | null, supersededAt: iso(r["superseded_at"]) , siteStartUrl: (r["site_start_url"] ?? null) as string | null, siteAllowedDomains: (r["site_allowed_domains"] ?? null) as string[] | null, invalidatedAt: iso(r["invalidated_at"]), invalidatedBy: (r["invalidated_by"] ?? null) as string | null, invalidationReason: (r["invalidation_reason"] ?? null) as string | null, userId: r["user_id"] as string });

export async function listRuleVersions(db: D, userId: string, instanceId: string): Promise<RuleVersionRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from web_source_rule_versions where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid order by version desc limit 200`)).map(mapVersion));
}
export async function getRuleVersion(db: D, userId: string, versionId: string): Promise<RuleVersionRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from web_source_rule_versions where id = ${versionId}::uuid and user_id = ${userId}::uuid`))[0]; return r ? mapVersion(r) : null; });
}
export async function approvedRuleVersion(db: D, userId: string, instanceId: string): Promise<RuleVersionRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from web_source_rule_versions where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and status = 'APPROVED'`))[0]; return r ? mapVersion(r) : null; });
}
/** A new DRAFT version numbered after the highest existing one. Only one draft may be open per source (DRAFT_EXISTS). */
export async function proposeRuleVersion(db: D, userId: string, o: { instanceId: string; rules: Record<string, unknown>; rulesSha256: string; baseline: Record<string, unknown> | null; note: string | null; basedOnVersion: number | null; site: { startUrl: string; allowedDomains: string[] } }): Promise<{ ok: true; version: RuleVersionRow } | { ok: false; code: "DRAFT_EXISTS" }> {
  return withUser(db, userId, async (tx) => {
    const open = rowsOf(await x(tx).execute(sql`select id from web_source_rule_versions where instance_id = ${o.instanceId}::uuid and user_id = ${userId}::uuid and status = 'DRAFT'`));
    if (open.length) return { ok: false as const, code: "DRAFT_EXISTS" as const };
    const r = rowsOf(await x(tx).execute(sql`insert into web_source_rule_versions (user_id, instance_id, version, rules, rules_sha256, baseline, note, based_on_version, site_start_url, site_allowed_domains)
      select ${userId}::uuid, ${o.instanceId}::uuid, coalesce(max(version), 0) + 1, ${JSON.stringify(o.rules)}::jsonb, ${o.rulesSha256}, ${o.baseline === null ? null : JSON.stringify(o.baseline)}::jsonb, ${o.note}, ${o.basedOnVersion}, ${o.site.startUrl}, ${pgTextArray(o.site.allowedDomains)}::text[]
      from web_source_rule_versions where instance_id = ${o.instanceId}::uuid and user_id = ${userId}::uuid returning *`))[0];
    return { ok: true as const, version: mapVersion(r as Record<string, unknown>) };
  });
}
/**
 * An administrator's decision on the open DRAFT. APPROVED supersedes the current approved version in the SAME transaction (the database allows one approved version per source) and, because reviewing new rules is
 * exactly what a structure hold asks for, clears a STRUCTURE_CHANGED / EXTRACTION_FAILING hold and makes the source due now. A block hold (robots, access, challenge, policy) is NOT cleared by new rules.
 */
export async function decideRuleVersion(db: D, userId: string, o: { instanceId: string; versionId: string; decision: "APPROVED" | "REJECTED"; note: string | null }): Promise<RuleVersionRow | null> {
  return withUser(db, userId, async (tx) => {
    const cur = rowsOf(await x(tx).execute(sql`select id from web_source_rule_versions where id = ${o.versionId}::uuid and instance_id = ${o.instanceId}::uuid and user_id = ${userId}::uuid and status = 'DRAFT' for update`))[0];
    if (!cur) return null;
    if (o.decision === "APPROVED") await x(tx).execute(sql`update web_source_rule_versions set status = 'SUPERSEDED' where instance_id = ${o.instanceId}::uuid and user_id = ${userId}::uuid and status = 'APPROVED'`);
    const r = rowsOf(await x(tx).execute(sql`update web_source_rule_versions set status = ${o.decision}, decision_note = ${o.note} where id = ${o.versionId}::uuid and user_id = ${userId}::uuid and status = 'DRAFT' returning *`))[0];
    if (r && o.decision === "APPROVED") {
      await x(tx).execute(sql`insert into web_source_state (instance_id, user_id, next_due_at) values (${o.instanceId}::uuid, ${userId}::uuid, now()) on conflict (instance_id) do nothing`);
      await x(tx).execute(sql`update web_source_state set hold = 'NONE', hold_since = null, hold_job_id = null, hold_detail = null, next_due_at = now() where instance_id = ${o.instanceId}::uuid and user_id = ${userId}::uuid and hold in ('STRUCTURE_CHANGED', 'EXTRACTION_FAILING')`);
    }
    return r ? mapVersion(r) : null;
  });
}

/** 0080: when a connection's website changes, its approved and draft versions are INVALIDATED (by the owner; the reason is recorded). Returns the versions changed. */
export async function invalidateRuleVersions(db: D, userId: string, instanceId: string, reason: string): Promise<RuleVersionRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`update web_source_rule_versions set status = 'INVALIDATED', invalidation_reason = ${reason.slice(0, 500)} where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and status in ('APPROVED', 'DRAFT') returning *`)).map(mapVersion));
}
export interface AdminRuleVersionRow extends RuleVersionRow { ownerRef: string; ownProposal: boolean; ownConnection: boolean }
/** ADMIN (0080 read policy): the draft versions of every administrator's website connections, oldest first, for a second administrator to decide. */
export async function listDraftRuleVersionsForAdmin(db: D, adminId: string): Promise<AdminRuleVersionRow[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select v.*, substr(v.user_id::text, 1, 8) as owner_ref, (v.created_by = ${adminId}::uuid) as own_proposal, (v.user_id = ${adminId}::uuid) as own_connection from web_source_rule_versions v where v.status = 'DRAFT' order by v.created_at, v.id limit 100`))
    .map((r) => ({ ...mapVersion(r), ownerRef: r["owner_ref"] as string, ownProposal: r["own_proposal"] === true, ownConnection: r["own_connection"] === true })));
}
export async function getRuleVersionForAdmin(db: D, adminId: string, versionId: string): Promise<AdminRuleVersionRow | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select v.*, substr(v.user_id::text, 1, 8) as owner_ref, (v.created_by = ${adminId}::uuid) as own_proposal, (v.user_id = ${adminId}::uuid) as own_connection from web_source_rule_versions v where v.id = ${versionId}::uuid`))[0]; return r ? { ...mapVersion(r), ownerRef: r["owner_ref"] as string, ownProposal: r["own_proposal"] === true, ownConnection: r["own_connection"] === true } : null; });
}
/**
 * ADMIN: a second administrator's decision on another administrator's DRAFT (0080). APPROVED supersedes that connection's approved version in the same transaction. A hold on the source is left for its owner
 * to resume (the source state is the owner's; this path does not touch it).
 */
export async function decideRuleVersionAsAdmin(db: D, adminId: string, o: { versionId: string; decision: "APPROVED" | "REJECTED"; note: string | null }): Promise<RuleVersionRow | null> {
  return withUser(db, adminId, async (tx) => {
    const cur = rowsOf(await x(tx).execute(sql`select id, instance_id, user_id from web_source_rule_versions where id = ${o.versionId}::uuid and status = 'DRAFT' for update`))[0];
    if (!cur) return null;
    if (o.decision === "APPROVED") await x(tx).execute(sql`update web_source_rule_versions set status = 'SUPERSEDED' where instance_id = ${cur["instance_id"] as string}::uuid and user_id = ${cur["user_id"] as string}::uuid and status = 'APPROVED'`);
    const r = rowsOf(await x(tx).execute(sql`update web_source_rule_versions set status = ${o.decision}, decision_note = ${o.note} where id = ${o.versionId}::uuid and status = 'DRAFT' returning *`))[0];
    return r ? mapVersion(r) : null;
  });
}

export type WebJobStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "DEAD_LETTER" | "CANCELLED";
export interface CrawlJobRow { id: string; instanceId: string; ruleVersionId: string; trigger: "MANUAL" | "SCHEDULE" | "REPLAY"; idempotencyKey: string; replayOf: string | null; status: WebJobStatus; outcome: string | null; attemptCount: number; maxAttempts: number; availableAt: string; enqueuedAt: string | null; lockedAt: string | null; lockedBy: string | null; leaseExpiresAt: string | null; finishedAt: string | null; lastError: string | null; lastRunId: string | null; stats: Record<string, unknown>; createdAt: string; updatedAt: string }
const mapJob = (r: Record<string, unknown>): CrawlJobRow => ({ id: r["id"] as string, instanceId: r["instance_id"] as string, ruleVersionId: r["rule_version_id"] as string, trigger: r["trigger"] as CrawlJobRow["trigger"], idempotencyKey: r["idempotency_key"] as string, replayOf: (r["replay_of"] ?? null) as string | null, status: r["status"] as WebJobStatus, outcome: (r["outcome"] ?? null) as string | null, attemptCount: Number(r["attempt_count"]), maxAttempts: Number(r["max_attempts"]), availableAt: iso(r["available_at"]) as string, enqueuedAt: iso(r["enqueued_at"]), lockedAt: iso(r["locked_at"]), lockedBy: (r["locked_by"] ?? null) as string | null, leaseExpiresAt: iso(r["lease_expires_at"]), finishedAt: iso(r["finished_at"]), lastError: (r["last_error"] ?? null) as string | null, lastRunId: (r["last_run_id"] ?? null) as string | null, stats: (r["stats"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string, updatedAt: iso(r["updated_at"]) as string });

/** Idempotent: the same (source, key) returns the existing job; while a job is open for the source (one at a time) the open job is returned with `reason: OPEN_JOB`. */
export async function createCrawlJob(db: D, userId: string, o: { instanceId: string; ruleVersionId: string; trigger: CrawlJobRow["trigger"]; idempotencyKey: string; replayOf?: string | null; maxAttempts?: number }): Promise<{ job: CrawlJobRow; created: boolean; reason: "CREATED" | "SAME_KEY" | "OPEN_JOB" }> {
  return withUser(db, userId, async (tx) => {
    const ins = rowsOf(await x(tx).execute(sql`insert into web_crawl_jobs (user_id, instance_id, rule_version_id, trigger, idempotency_key, replay_of, max_attempts, requested_by) values (${userId}::uuid, ${o.instanceId}::uuid, ${o.ruleVersionId}::uuid, ${o.trigger}, ${o.idempotencyKey}, ${o.replayOf ?? null}::uuid, ${o.maxAttempts ?? 4}, ${userId}::uuid) on conflict do nothing returning *`))[0];
    if (ins) return { job: mapJob(ins), created: true, reason: "CREATED" as const };
    const same = rowsOf(await x(tx).execute(sql`select * from web_crawl_jobs where instance_id = ${o.instanceId}::uuid and idempotency_key = ${o.idempotencyKey} and user_id = ${userId}::uuid`))[0];
    if (same) return { job: mapJob(same), created: false, reason: "SAME_KEY" as const };
    const open = rowsOf(await x(tx).execute(sql`select * from web_crawl_jobs where instance_id = ${o.instanceId}::uuid and user_id = ${userId}::uuid and status in ('PENDING', 'PROCESSING', 'FAILED')`))[0];
    if (open) return { job: mapJob(open), created: false, reason: "OPEN_JOB" as const };
    throw new Error("web crawl job neither inserted nor found");
  });
}
export async function getCrawlJob(db: D, userId: string, jobId: string): Promise<CrawlJobRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from web_crawl_jobs where id = ${jobId}::uuid and user_id = ${userId}::uuid`))[0]; return r ? mapJob(r) : null; });
}
export async function listCrawlJobs(db: D, userId: string, o: { instanceId?: string; limit?: number; status?: WebJobStatus } = {}): Promise<CrawlJobRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from web_crawl_jobs where user_id = ${userId}::uuid ${o.instanceId ? sql`and instance_id = ${o.instanceId}::uuid` : sql``} ${o.status ? sql`and status = ${o.status}` : sql``} order by created_at desc, id limit ${Math.min(o.limit ?? 50, 200)}`)).map(mapJob));
}
export async function markCrawlJobEnqueued(db: D, userId: string, jobId: string): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update web_crawl_jobs set enqueued_at = now() where id = ${jobId}::uuid and user_id = ${userId}::uuid and status in ('PENDING', 'FAILED')`); });
}
/** Atomic claim: exactly one worker moves a due PENDING/FAILED job to PROCESSING with a lease, and the attempt is counted. Undefined when not claimable. */
export async function claimCrawlJob(db: D, userId: string, jobId: string, workerId: string, leaseSeconds: number): Promise<CrawlJobRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update web_crawl_jobs set status = 'PROCESSING', locked_at = now(), locked_by = ${workerId}, lease_expires_at = now() + make_interval(secs => ${leaseSeconds}), attempt_count = attempt_count + 1, enqueued_at = null
    where id = ${jobId}::uuid and user_id = ${userId}::uuid and status in ('PENDING', 'FAILED') and available_at <= now() and attempt_count < max_attempts returning *`))[0]; return r ? mapJob(r) : null; });
}
export async function renewCrawlLease(db: D, userId: string, jobId: string, workerId: string, leaseSeconds: number): Promise<boolean> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`update web_crawl_jobs set lease_expires_at = now() + make_interval(secs => ${leaseSeconds}) where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'PROCESSING' and locked_by = ${workerId} returning id`)).length === 1);
}
export async function completeCrawlJob(db: D, userId: string, jobId: string, workerId: string, o: { outcome: string; stats: Record<string, unknown>; runId: string | null }): Promise<boolean> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`update web_crawl_jobs set status = 'COMPLETED', outcome = ${o.outcome}, finished_at = now(), locked_at = null, locked_by = null, lease_expires_at = null, last_error = null, stats = ${JSON.stringify(o.stats)}::jsonb, last_run_id = ${o.runId}::uuid
    where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'PROCESSING' and locked_by = ${workerId} returning id`)).length === 1);
}
/** PROCESSING -> FAILED (due again after `delayMs`) or DEAD_LETTER (attempts spent, or permanent). Undefined when the lease was lost. */
export async function failCrawlJob(db: D, userId: string, jobId: string, workerId: string, o: { code: string; outcome: string | null; permanent: boolean; delayMs: number; stats: Record<string, unknown>; runId: string | null }): Promise<"FAILED" | "DEAD_LETTER" | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`update web_crawl_jobs set status = case when ${o.permanent} or attempt_count >= max_attempts then 'DEAD_LETTER' else 'FAILED' end,
      finished_at = case when ${o.permanent} or attempt_count >= max_attempts then now() else null end, available_at = now() + make_interval(secs => ${Math.max(0, Math.round(o.delayMs / 1000))}), enqueued_at = null,
      outcome = ${o.outcome}, last_error = ${o.code.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 60)}, locked_at = null, locked_by = null, lease_expires_at = null, stats = ${JSON.stringify(o.stats)}::jsonb, last_run_id = coalesce(${o.runId}::uuid, last_run_id)
      where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'PROCESSING' and locked_by = ${workerId} returning status`))[0];
    return r ? (r["status"] as "FAILED" | "DEAD_LETTER") : null;
  });
}
/** A safety refusal after the claim (intake paused, kill switch) is not a failure: PROCESSING -> PENDING with the attempt given back. */
export async function releaseCrawlJob(db: D, userId: string, jobId: string, workerId: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`update web_crawl_jobs set status = 'PENDING', locked_at = null, locked_by = null, lease_expires_at = null, attempt_count = attempt_count - 1, enqueued_at = null where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'PROCESSING' and locked_by = ${workerId} returning id`)).length === 1);
}
export async function cancelCrawlJob(db: D, userId: string, jobId: string): Promise<CrawlJobRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update web_crawl_jobs set status = 'CANCELLED', finished_at = now(), outcome = 'CANCELLED' where id = ${jobId}::uuid and user_id = ${userId}::uuid and status in ('PENDING', 'FAILED') returning *`))[0]; return r ? mapJob(r) : null; });
}
/** "Retry now": a FAILED job waiting for its backoff becomes due immediately (its attempt count is unchanged, so the dead-letter bound still holds). */
export async function retryCrawlJobNow(db: D, userId: string, jobId: string): Promise<CrawlJobRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update web_crawl_jobs set available_at = now(), enqueued_at = null where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'FAILED' returning *`))[0]; return r ? mapJob(r) : null; });
}

export interface ObservationInput { instanceId: string; jobId: string; runId: string | null; attempt: number; url: string; urlSha256: string; kind: string; fetchedAt: string; httpStatus: number | null; bodySha256: string | null; contentSha256: string | null; bytes: number | null; etag: string | null; lastModified: string | null; ruleVersion: number; extractorVersion: string; status: string; reason: string | null; newsEvidenceId: string | null; publishedAt: string | null; fields: Record<string, unknown>; durationMs: number | null }
export async function recordObservations(db: D, userId: string, rows: readonly ObservationInput[]): Promise<number> {
  if (!rows.length) return 0;
  return withUser(db, userId, async (tx) => {
    let n = 0;
    for (const o of rows.slice(0, 1000)) {
      await x(tx).execute(sql`insert into web_page_observations (user_id, instance_id, job_id, run_id, attempt, url, url_sha256, kind, fetched_at, http_status, body_sha256, content_sha256, bytes, etag, last_modified, rule_version, extractor_version, status, reason, news_evidence_id, published_at, fields, duration_ms)
        values (${userId}::uuid, ${o.instanceId}::uuid, ${o.jobId}::uuid, ${o.runId}::uuid, ${o.attempt}, ${o.url}, ${o.urlSha256}, ${o.kind}, ${o.fetchedAt}::timestamptz, ${o.httpStatus}, ${o.bodySha256}, ${o.contentSha256}, ${o.bytes}, ${o.etag}, ${o.lastModified}, ${o.ruleVersion}, ${o.extractorVersion}, ${o.status}, ${o.reason}, ${o.newsEvidenceId}::uuid, ${o.publishedAt}::timestamptz, ${JSON.stringify(o.fields)}::jsonb, ${o.durationMs})`);
      n++;
    }
    return n;
  });
}
export interface ObservationRow { id: string; jobId: string; runId: string | null; attempt: number; url: string; kind: string; fetchedAt: string; httpStatus: number | null; bodySha256: string | null; contentSha256: string | null; bytes: number | null; etag: string | null; lastModified: string | null; ruleVersion: number; extractorVersion: string; status: string; reason: string | null; newsEvidenceId: string | null; publishedAt: string | null; fields: Record<string, unknown>; durationMs: number | null }
const mapObs = (r: Record<string, unknown>): ObservationRow => ({ id: r["id"] as string, jobId: r["job_id"] as string, runId: (r["run_id"] ?? null) as string | null, attempt: Number(r["attempt"]), url: r["url"] as string, kind: r["kind"] as string, fetchedAt: iso(r["fetched_at"]) as string, httpStatus: num(r["http_status"]), bodySha256: (r["body_sha256"] ?? null) as string | null, contentSha256: (r["content_sha256"] ?? null) as string | null, bytes: num(r["bytes"]), etag: (r["etag"] ?? null) as string | null, lastModified: (r["last_modified"] ?? null) as string | null, ruleVersion: Number(r["rule_version"]), extractorVersion: r["extractor_version"] as string, status: r["status"] as string, reason: (r["reason"] ?? null) as string | null, newsEvidenceId: (r["news_evidence_id"] ?? null) as string | null, publishedAt: iso(r["published_at"]), fields: (r["fields"] ?? {}) as Record<string, unknown>, durationMs: num(r["duration_ms"]) });
export async function listObservations(db: D, userId: string, jobId: string, limit = 500): Promise<ObservationRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from web_page_observations where job_id = ${jobId}::uuid and user_id = ${userId}::uuid order by fetched_at, id limit ${Math.min(limit, 1000)}`)).map(mapObs));
}
/** What the crawler already knows about each URL of a source (incremental crawling): newest validators and content hash, the first evidence row, and when the URL was first seen. */
export async function knownWebPages(db: D, userId: string, instanceId: string, limit = 5000): Promise<Array<{ url: string; urlSha256: string; etag: string | null; lastModified: string | null; contentSha256: string | null; evidenceId: string | null; firstSeenAt: string }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select url_sha256, (array_agg(url order by fetched_at desc))[1] url,
      (array_agg(etag order by fetched_at desc) filter (where etag is not null))[1] etag, (array_agg(last_modified order by fetched_at desc) filter (where last_modified is not null))[1] last_modified,
      (array_agg(content_sha256 order by fetched_at desc) filter (where content_sha256 is not null))[1] content_sha256, (array_agg(news_evidence_id order by fetched_at) filter (where news_evidence_id is not null))[1] evidence_id, min(fetched_at) first_seen
    from web_page_observations where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and http_status is not null group by url_sha256 order by max(fetched_at) desc limit ${limit}`))
    .map((r) => ({ url: r["url"] as string, urlSha256: r["url_sha256"] as string, etag: (r["etag"] ?? null) as string | null, lastModified: (r["last_modified"] ?? null) as string | null, contentSha256: (r["content_sha256"] ?? null) as string | null, evidenceId: (r["evidence_id"] ?? null) as string | null, firstSeenAt: iso(r["first_seen"]) as string })));
}

export type WebHold = "NONE" | "STRUCTURE_CHANGED" | "EXTRACTION_FAILING" | "BLOCKED_BY_SITE" | "ACCESS_DENIED" | "ROBOTS_DISALLOWED" | "POLICY_BLOCKED";
export interface SourceStateRow { instanceId: string; hold: WebHold; holdSince: string | null; holdJobId: string | null; holdDetail: string | null; nextDueAt: string | null; lastJobAt: string | null; lastSuccessAt: string | null; consecutiveFailures: number; updatedAt: string }
const mapState = (r: Record<string, unknown>): SourceStateRow => ({ instanceId: r["instance_id"] as string, hold: r["hold"] as WebHold, holdSince: iso(r["hold_since"]), holdJobId: (r["hold_job_id"] ?? null) as string | null, holdDetail: (r["hold_detail"] ?? null) as string | null, nextDueAt: iso(r["next_due_at"]), lastJobAt: iso(r["last_job_at"]), lastSuccessAt: iso(r["last_success_at"]), consecutiveFailures: Number(r["consecutive_failures"]), updatedAt: iso(r["updated_at"]) as string });
export async function getSourceState(db: D, userId: string, instanceId: string): Promise<SourceStateRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from web_source_state where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid`))[0]; return r ? mapState(r) : null; });
}
/** After a job: success clears the failure streak and schedules the next run; a hold is set with its reason (scheduling stops until an administrator acts); a retryable failure only counts. */
/**
 * Phase 3 (circuit breaker on the schedule): after a FAILED job the next due time is the source's frequency × 2^(failures before this one), at most 24 hours; a success resets it. Computed in the
 * same UPDATE as the failure count, so concurrent writers cannot double-count. `failureBaseMinutes` is the source's frequency; without it a failure keeps `nextDueAt` as given.
 */
export async function recordJobOnSource(db: D, userId: string, instanceId: string, o: { success: boolean; hold: Exclude<WebHold, "NONE"> | null; holdDetail: string | null; jobId: string; nextDueAt: Date | null; failureBaseMinutes?: number }): Promise<void> {
  await withUser(db, userId, async (tx) => {
    await x(tx).execute(sql`insert into web_source_state (instance_id, user_id) values (${instanceId}::uuid, ${userId}::uuid) on conflict (instance_id) do nothing`);
    await x(tx).execute(sql`update web_source_state set last_job_at = now(),
      last_success_at = case when ${o.success} then now() else last_success_at end, consecutive_failures = case when ${o.success} then 0 else consecutive_failures + 1 end,
      next_due_at = case when ${o.nextDueAt ? o.nextDueAt.toISOString() : null}::timestamptz is null then null
        when ${o.success} or ${o.failureBaseMinutes ?? null}::int is null then ${o.nextDueAt ? o.nextDueAt.toISOString() : null}::timestamptz
        else now() + least(interval '24 hours', make_interval(mins => ${o.failureBaseMinutes ?? 0}::int) * power(2, least(consecutive_failures, 6))::int) end,
      hold = coalesce(${o.hold}, hold), hold_since = case when ${o.hold}::text is not null and hold = 'NONE' then now() else hold_since end,
      hold_job_id = case when ${o.hold}::text is not null then ${o.jobId}::uuid else hold_job_id end, hold_detail = case when ${o.hold}::text is not null then ${o.holdDetail} else hold_detail end
      where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid`);
  });
}
/** An administrator's explicit "resume": the hold is lifted and the source is due now. Returns the previous hold (null when there was none). */
export async function resumeSource(db: D, userId: string, instanceId: string): Promise<WebHold | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select hold from web_source_state where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid for update`))[0];
    if (!r || r["hold"] === "NONE") return null;
    await x(tx).execute(sql`update web_source_state set hold = 'NONE', hold_since = null, hold_job_id = null, hold_detail = null, next_due_at = now(), consecutive_failures = 0 where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid`);
    return r["hold"] as WebHold;
  });
}
export async function ensureSourceState(db: D, userId: string, instanceId: string): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`insert into web_source_state (instance_id, user_id, next_due_at) values (${instanceId}::uuid, ${userId}::uuid, now()) on conflict (instance_id) do nothing`); });
}

/** Health analytics for one source over the last 30 days (jobs, outcomes, durations, evidence, failures by reason, evidence per day for 14 days). Aggregates only. */
export async function webSourceHealth(db: D, userId: string, instanceId: string): Promise<{ jobs: Record<string, number>; outcomes: Record<string, number>; successRate: number | null; avgDurationMs: number | null; p95DurationMs: number | null; pagesFetched: number; bytes: number; requests: number; evidenceNew: number; evidenceDuplicate: number; reasons: Array<{ reason: string; n: number }>; perDay: Array<{ day: string; evidence: number; failed: number }>; lastSuccessAt: string | null }> {
  return withUser(db, userId, async (tx) => {
    const j = rowsOf(await x(tx).execute(sql`select status, outcome, (stats->>'durationMs')::numeric dur, coalesce((stats->>'pagesFetched')::int, 0) pages, coalesce((stats->>'bytes')::bigint, 0) bytes, coalesce((stats->>'requests')::int, 0) reqs, finished_at
      from web_crawl_jobs where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and created_at > now() - interval '30 days'`));
    const jobs: Record<string, number> = {}, outcomes: Record<string, number> = {}; let pages = 0, bytes = 0, requests = 0; const durs: number[] = []; let last: string | null = null;
    for (const r of j) { jobs[r["status"] as string] = (jobs[r["status"] as string] ?? 0) + 1; if (r["outcome"]) outcomes[r["outcome"] as string] = (outcomes[r["outcome"] as string] ?? 0) + 1; pages += Number(r["pages"]); bytes += Number(r["bytes"]); requests += Number(r["reqs"]); if (r["dur"] !== null && r["dur"] !== undefined) durs.push(Number(r["dur"])); const fin = iso(r["finished_at"]); if (r["status"] === "COMPLETED" && ["SUCCEEDED", "PARTIAL", "NO_NEW_ITEMS"].includes(String(r["outcome"])) && fin !== null && (last === null || fin > last)) last = fin; }
    const finished = j.filter((r) => ["COMPLETED", "DEAD_LETTER"].includes(r["status"] as string) || r["status"] === "FAILED"), ok = j.filter((r) => r["status"] === "COMPLETED" && ["SUCCEEDED", "PARTIAL", "NO_NEW_ITEMS"].includes(String(r["outcome"])));
    durs.sort((a, b) => a - b);
    const o = rowsOf(await x(tx).execute(sql`select count(*) filter (where status = 'EVIDENCE_NEW')::int n_new, count(*) filter (where status = 'EVIDENCE_DUPLICATE')::int n_dup from web_page_observations where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and fetched_at > now() - interval '30 days'`))[0] ?? {};
    const reasons = rowsOf(await x(tx).execute(sql`select coalesce(reason, status) reason, count(*)::int n from web_page_observations where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and fetched_at > now() - interval '30 days'
      and status in ('EXTRACTION_FAILED', 'REJECTED', 'ROBOTS_DISALLOWED', 'POLICY_BLOCKED', 'FETCH_FAILED', 'ACCESS_DENIED', 'BLOCKED_BY_SITE', 'RATE_LIMITED', 'NOT_HTML') group by 1 order by 2 desc, 1 limit 20`)).map((r) => ({ reason: r["reason"] as string, n: Number(r["n"]) }));
    const perDay = rowsOf(await x(tx).execute(sql`select to_char(d, 'YYYY-MM-DD') as day, (select count(*)::int from web_page_observations o where o.instance_id = ${instanceId}::uuid and o.user_id = ${userId}::uuid and o.status = 'EVIDENCE_NEW' and o.fetched_at >= d and o.fetched_at < d + interval '1 day') as evidence,
      (select count(*)::int from web_crawl_jobs w where w.instance_id = ${instanceId}::uuid and w.user_id = ${userId}::uuid and w.status in ('FAILED', 'DEAD_LETTER') and w.updated_at >= d and w.updated_at < d + interval '1 day') as failed
      from generate_series(date_trunc('day', now() at time zone 'UTC') - interval '13 days', date_trunc('day', now() at time zone 'UTC'), interval '1 day') d order by d`)).map((r) => ({ day: r["day"] as string, evidence: Number(r["evidence"]), failed: Number(r["failed"]) }));
    return { jobs, outcomes, successRate: finished.length ? Math.round((ok.length / finished.length) * 1000) / 1000 : null, avgDurationMs: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null, p95DurationMs: durs.length ? (durs[Math.min(durs.length - 1, Math.floor(durs.length * 0.95))] as number) : null,
      pagesFetched: pages, bytes, requests, evidenceNew: Number(o["n_new"] ?? 0), evidenceDuplicate: Number(o["n_dup"] ?? 0), reasons, perDay, lastSuccessAt: last };
  });
}
/** Queue visibility for one owner: jobs by status, the oldest due job's wait, and how many are leased right now. */
export async function webQueueSummary(db: D, userId: string): Promise<{ byStatus: Record<string, number>; oldestDueSeconds: number | null; processing: number; deadLetters: number }> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select status, count(*)::int n, extract(epoch from (now() - min(available_at) filter (where status in ('PENDING', 'FAILED') and available_at <= now())))::int oldest from web_crawl_jobs where user_id = ${userId}::uuid group by status`));
    const byStatus: Record<string, number> = {}; let oldest: number | null = null;
    for (const x0 of r) { byStatus[x0["status"] as string] = Number(x0["n"]); if (x0["oldest"] !== null && x0["oldest"] !== undefined) oldest = Math.max(oldest ?? 0, Number(x0["oldest"])); }
    return { byStatus, oldestDueSeconds: oldest, processing: byStatus["PROCESSING"] ?? 0, deadLetters: byStatus["DEAD_LETTER"] ?? 0 };
  });
}
/** The collection runs (news_collection_runs) of one job's attempts, newest first. */
export async function crawlJobRuns(db: D, userId: string, jobId: string): Promise<Array<{ id: string; status: string; startedAt: string; finishedAt: string | null; fetched: number; inserted: number; duplicates: number; rejected: number; errorCode: string | null; provenance: string }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select id, status, started_at, finished_at, fetched, inserted, duplicates, rejected, error_code, provenance from news_collection_runs where user_id = ${userId}::uuid and idempotency_key like ${`webjob:${jobId}:%`} order by started_at desc limit 20`))
    .map((r) => ({ id: r["id"] as string, status: r["status"] as string, startedAt: iso(r["started_at"]) as string, finishedAt: iso(r["finished_at"]), fetched: Number(r["fetched"]), inserted: Number(r["inserted"]), duplicates: Number(r["duplicates"]), rejected: Number(r["rejected"]), errorCode: (r["error_code"] ?? null) as string | null, provenance: r["provenance"] as string })));
}

// ---------- worker-only doors (no bound user; ids out) ----------
export async function webReconcile(db: Pick<Db, "execute">, o: { redeliverSeconds: number; limit: number }): Promise<Array<{ jobId: string; ownerId: string; attempt: number; action: "LEASE_RECOVERED" | "DEAD_LETTERED" | "ENQUEUE" }>> {
  return rowsOf(await db.execute(sql`select job_id, owner_id, attempt, action from public.twins_web_reconcile(${o.redeliverSeconds}, ${o.limit})`)).map((r) => ({ jobId: r["job_id"] as string, ownerId: r["owner_id"] as string, attempt: Number(r["attempt"]), action: r["action"] as "ENQUEUE" }));
}
export async function webDueSources(db: Pick<Db, "execute">, limit: number): Promise<Array<{ instanceId: string; ownerId: string; dueAt: string }>> {
  return rowsOf(await db.execute(sql`select instance_id, owner_id, due_at from public.twins_web_due_sources(${limit})`)).map((r) => ({ instanceId: r["instance_id"] as string, ownerId: r["owner_id"] as string, dueAt: iso(r["due_at"]) as string }));
}
