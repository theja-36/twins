import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for the open-source marketplace (Stage 10.8, migration 0056). Approvals are platform-wide and written only by an active ADMIN (database guard); installations, jobs and lifecycle history are owner-only
 * (FORCE RLS). The runner claims jobs through the definer door `twins_marketplace_claim_job` and then works as the job's owner.
 */
type X = Pick<Db, "execute">;
type T = Pick<Db, "transaction">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const j = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v));

export interface MarketplaceApprovalRow { id: string; moduleId: string; version: string; artifactSha256: string; permissions: string[]; status: "APPROVED" | "REJECTED" | "REVOKED"; note: string | null; decidedBy: string | null; decidedAt: string; revokedAt: string | null }
const mapA = (r: Record<string, unknown>): MarketplaceApprovalRow => ({ id: r["id"] as string, moduleId: r["module_id"] as string, version: r["version"] as string, artifactSha256: r["artifact_sha256"] as string, permissions: (r["permissions"] ?? []) as string[], status: r["status"] as MarketplaceApprovalRow["status"], note: (r["note"] as string | null) ?? null, decidedBy: r["decided_by"] ? String(r["decided_by"]).slice(0, 8) : null, decidedAt: iso(r["decided_at"]) as string, revokedAt: iso(r["revoked_at"]) });
export async function listMarketplaceApprovals(db: T, userId: string): Promise<MarketplaceApprovalRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from marketplace_approvals order by decided_at desc, id limit 200`)).map(mapA)); }
export async function getMarketplaceApproval(db: T, userId: string, id: string): Promise<MarketplaceApprovalRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from marketplace_approvals where id = ${id}::uuid`))[0]; return r ? mapA(r) : null; }); }
export async function activeMarketplaceApproval(db: T, userId: string, moduleId: string, version: string): Promise<MarketplaceApprovalRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from marketplace_approvals where module_id = ${moduleId} and version = ${version} and status = 'APPROVED'`))[0]; return r ? mapA(r) : null; }); }
export async function insertMarketplaceApproval(db: T, adminId: string, o: { moduleId: string; version: string; artifactSha256: string; permissions: string[]; status: "APPROVED" | "REJECTED"; note: string | null }): Promise<MarketplaceApprovalRow> {
  return withUser(db, adminId, async (tx) => mapA(rowsOf(await x(tx).execute(sql`insert into marketplace_approvals (module_id, version, artifact_sha256, permissions, status, note) values (${o.moduleId}, ${o.version}, ${o.artifactSha256}, ${JSON.stringify(o.permissions)}::jsonb, ${o.status}, ${o.note}) returning *`))[0] as Record<string, unknown>));
}
export async function revokeMarketplaceApproval(db: T, adminId: string, moduleId: string, version: string, note: string | null): Promise<MarketplaceApprovalRow | null> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update marketplace_approvals set status = 'REVOKED', note = coalesce(${note}, note) where module_id = ${moduleId} and version = ${version} and status = 'APPROVED' returning *`))[0]; return r ? mapA(r) : null; });
}

export type InstallStatus = "PENDING" | "INSTALLED" | "FAILED" | "UNINSTALLED";
export interface MarketplaceInstallationRow { id: string; moduleId: string; version: string | null; artifactSha256: string | null; approvalId: string | null; previousVersion: string | null; previousSha256: string | null; previousApprovalId: string | null; status: InstallStatus; enabled: boolean; inspection: Record<string, unknown> | null; lastHealth: Record<string, unknown> | null; createdAt: string; updatedAt: string }
const mapI = (r: Record<string, unknown>): MarketplaceInstallationRow => ({ id: r["id"] as string, moduleId: r["module_id"] as string, version: (r["version"] as string | null) ?? null, artifactSha256: (r["artifact_sha256"] as string | null) ?? null, approvalId: (r["approval_id"] as string | null) ?? null, previousVersion: (r["previous_version"] as string | null) ?? null, previousSha256: (r["previous_sha256"] as string | null) ?? null, previousApprovalId: (r["previous_approval_id"] as string | null) ?? null, status: r["status"] as InstallStatus, enabled: r["enabled"] === true, inspection: (r["inspection"] ?? null) as Record<string, unknown> | null, lastHealth: (r["last_health"] ?? null) as Record<string, unknown> | null, createdAt: iso(r["created_at"]) as string, updatedAt: iso(r["updated_at"]) as string });
export type JobKind = "INSTALL" | "UPDATE" | "ROLLBACK" | "UNINSTALL" | "HEALTH" | "EXECUTE";
export type JobStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "BLOCKED" | "RECOVERY_REQUIRED" | "CANCELLED";
export interface MarketplaceJobRow { id: string; installationId: string; kind: JobKind; idempotencyKey: string; targetVersion: string | null; targetSha256: string | null; approvalId: string | null; operation: string | null; input: unknown; status: JobStatus; result: Record<string, unknown> | null; errorCode: string | null; runnerId: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null; attempts: number; maxAttempts: number; leaseExpiresAt: string | null; heartbeatAt: string | null; phase: string | null; recovery: Array<Record<string, unknown>> }
const mapJ = (r: Record<string, unknown>): MarketplaceJobRow => ({ id: r["id"] as string, installationId: r["installation_id"] as string, kind: r["kind"] as JobKind, idempotencyKey: r["idempotency_key"] as string, targetVersion: (r["target_version"] as string | null) ?? null, targetSha256: (r["target_sha256"] as string | null) ?? null, approvalId: (r["approval_id"] as string | null) ?? null, operation: (r["operation"] as string | null) ?? null, input: r["input"] ?? null, status: r["status"] as JobStatus, result: (r["result"] ?? null) as Record<string, unknown> | null, errorCode: (r["error_code"] as string | null) ?? null, runnerId: (r["runner_id"] as string | null) ?? null, createdAt: iso(r["created_at"]) as string, startedAt: iso(r["started_at"]), finishedAt: iso(r["finished_at"]), attempts: Number(r["attempts"] ?? 0), maxAttempts: Number(r["max_attempts"] ?? 3), leaseExpiresAt: iso(r["lease_expires_at"]), heartbeatAt: iso(r["heartbeat_at"]), phase: (r["phase"] as string | null) ?? null, recovery: (r["recovery"] ?? []) as Array<Record<string, unknown>> });
export interface LifecycleEventRow { id: string; installationId: string; jobId: string | null; event: string; detail: Record<string, unknown>; createdAt: string }
const mapE = (r: Record<string, unknown>): LifecycleEventRow => ({ id: r["id"] as string, installationId: r["installation_id"] as string, jobId: (r["job_id"] as string | null) ?? null, event: r["event"] as string, detail: (r["detail"] ?? {}) as Record<string, unknown>, createdAt: iso(r["created_at"]) as string });

export async function listMarketplaceInstallations(db: T, userId: string): Promise<MarketplaceInstallationRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from marketplace_installations where user_id = ${userId}::uuid order by created_at desc limit 50`)).map(mapI)); }
export async function getMarketplaceInstallation(db: T, userId: string, id: string): Promise<MarketplaceInstallationRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from marketplace_installations where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; return r ? mapI(r) : null; }); }
export async function listInstallationJobs(db: T, userId: string, installationId: string, limit = 30): Promise<MarketplaceJobRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from marketplace_jobs where installation_id = ${installationId}::uuid and user_id = ${userId}::uuid order by created_at desc, id limit ${limit}`)).map(mapJ)); }
export async function listInstallationEvents(db: T, userId: string, installationId: string, limit = 50): Promise<LifecycleEventRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from marketplace_lifecycle_events where installation_id = ${installationId}::uuid and user_id = ${userId}::uuid order by created_at desc, id limit ${limit}`)).map(mapE)); }
export async function getMarketplaceJob(db: T, userId: string, id: string): Promise<MarketplaceJobRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from marketplace_jobs where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; return r ? mapJ(r) : null; }); }

/** Creates the installation row (PENDING, disabled) and its INSTALL job in ONE transaction. Idempotent on the job key: a repeat returns the original pair. */
export async function createInstallation(db: T, userId: string, o: { moduleId: string; version: string; sha256: string; approvalId: string; idempotencyKey: string }): Promise<{ installation: MarketplaceInstallationRow; job: MarketplaceJobRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const prior = rowsOf(await x(tx).execute(sql`select * from marketplace_jobs where user_id = ${userId}::uuid and idempotency_key = ${o.idempotencyKey}`))[0];
    if (prior) { const job = mapJ(prior); const inst = rowsOf(await x(tx).execute(sql`select * from marketplace_installations where id = ${job.installationId}::uuid`))[0] as Record<string, unknown>; return { installation: mapI(inst), job, created: false }; }
    const inst = rowsOf(await x(tx).execute(sql`insert into marketplace_installations (user_id, module_id) values (${userId}::uuid, ${o.moduleId}) returning *`))[0] as Record<string, unknown>;
    const job = rowsOf(await x(tx).execute(sql`insert into marketplace_jobs (user_id, installation_id, kind, idempotency_key, target_version, target_sha256, approval_id) values (${userId}::uuid, ${inst["id"] as string}::uuid, 'INSTALL', ${o.idempotencyKey}, ${o.version}, ${o.sha256}, ${o.approvalId}::uuid) returning *`))[0] as Record<string, unknown>;
    await x(tx).execute(sql`insert into marketplace_lifecycle_events (user_id, installation_id, job_id, event, detail) values (${userId}::uuid, ${inst["id"] as string}::uuid, ${job["id"] as string}::uuid, 'INSTALL_REQUESTED', ${JSON.stringify({ version: o.version, sha256: o.sha256, approvalId: o.approvalId })}::jsonb)`);
    return { installation: mapI(inst), job: mapJ(job), created: true };
  });
}
/** Queues a job for an existing installation. Idempotent on the key. */
export async function enqueueMarketplaceJob(db: T, userId: string, o: { installationId: string; kind: Exclude<JobKind, "INSTALL">; idempotencyKey: string; targetVersion?: string | null; targetSha256?: string | null; approvalId?: string | null; operation?: string | null; input?: unknown }): Promise<{ job: MarketplaceJobRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ins = rowsOf(await x(tx).execute(sql`insert into marketplace_jobs (user_id, installation_id, kind, idempotency_key, target_version, target_sha256, approval_id, operation, input) values (${userId}::uuid, ${o.installationId}::uuid, ${o.kind}, ${o.idempotencyKey}, ${o.targetVersion ?? null}, ${o.targetSha256 ?? null}, ${o.approvalId ?? null}::uuid, ${o.operation ?? null}, ${j(o.input)}::jsonb) on conflict (user_id, idempotency_key) do nothing returning *`))[0];
    if (ins) {
      if (o.kind !== "EXECUTE" && o.kind !== "HEALTH") await x(tx).execute(sql`insert into marketplace_lifecycle_events (user_id, installation_id, job_id, event, detail) values (${userId}::uuid, ${o.installationId}::uuid, ${ins["id"] as string}::uuid, ${`${o.kind}_REQUESTED`}, ${JSON.stringify({ targetVersion: o.targetVersion ?? null })}::jsonb)`);
      return { job: mapJ(ins), created: true };
    }
    return { job: mapJ(rowsOf(await x(tx).execute(sql`select * from marketplace_jobs where user_id = ${userId}::uuid and idempotency_key = ${o.idempotencyKey}`))[0] as Record<string, unknown>), created: false };
  });
}
export async function setInstallationEnabled(db: T, userId: string, id: string, enabled: boolean): Promise<MarketplaceInstallationRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`update marketplace_installations set enabled = ${enabled} where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'INSTALLED' and enabled <> ${enabled} returning *`))[0];
    if (r) await x(tx).execute(sql`insert into marketplace_lifecycle_events (user_id, installation_id, event, detail) values (${userId}::uuid, ${id}::uuid, ${enabled ? "ENABLED" : "DISABLED"}, '{}'::jsonb)`);
    return r ? mapI(r) : null;
  });
}

// ---- runner side (system role; binds the job's owner) ----
/** Claims the oldest queued job, or a RUNNING job whose lease expired (recovered = true: the runner must reconcile before acting). Bounded: exhausted reclaims become RECOVERY_REQUIRED in the database. */
export async function claimMarketplaceJob(db: Pick<Db, "execute">, runnerId: string, leaseSeconds: number): Promise<{ jobId: string; ownerId: string; recovered: boolean; lastPhase: string | null; attempt: number } | null> {
  const r = rowsOf(await db.execute(sql`select * from twins_marketplace_claim_job(${runnerId}, ${leaseSeconds}::int)`))[0];
  return r ? { jobId: r["job_id"] as string, ownerId: r["owner_id"] as string, recovered: r["recovered"] === true, lastPhase: (r["last_phase"] as string | null) ?? null, attempt: Number(r["attempt"]) } : null;
}
/** Renews the lease and records the phase. false = the lease is lost: the caller must stop and must not finish the job. */
export async function heartbeatMarketplaceJob(db: Pick<Db, "execute">, jobId: string, runnerId: string, phase: string | null, leaseSeconds: number): Promise<boolean> {
  return rowsOf(await db.execute(sql`select twins_marketplace_heartbeat(${jobId}::uuid, ${runnerId}, ${phase}, ${leaseSeconds}::int) as ok`))[0]?.["ok"] === true;
}
export async function recordMarketplaceRecovery(db: Pick<Db, "execute">, jobId: string, runnerId: string, decision: "RESUME" | "RETRY" | "COMPLETE" | "RECOVERY_REQUIRED", detail: Record<string, string | number | boolean | null>): Promise<boolean> {
  return rowsOf(await db.execute(sql`select twins_marketplace_record_recovery(${jobId}::uuid, ${runnerId}, ${decision}, ${JSON.stringify(detail)}::jsonb) as ok`))[0]?.["ok"] === true;
}
/** The owner cancels a job that has not started. Returns null when it is no longer QUEUED. */
export async function cancelMarketplaceJob(db: T, userId: string, jobId: string): Promise<MarketplaceJobRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`update marketplace_jobs set status = 'CANCELLED', error_code = 'CANCELLED_BY_OWNER', finished_at = now() where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'QUEUED' returning *`))[0];
    if (!r) return null; const job = mapJ(r);
    await x(tx).execute(sql`insert into marketplace_lifecycle_events (user_id, installation_id, job_id, event, detail) values (${userId}::uuid, ${job.installationId}::uuid, ${jobId}::uuid, 'JOB_CANCELLED', ${JSON.stringify({ kind: job.kind })}::jsonb)`);
    // an INSTALL cancelled before it ran leaves no runtime state: the pending installation is closed
    if (job.kind === "INSTALL") await x(tx).execute(sql`update marketplace_installations set status = 'FAILED' where id = ${job.installationId}::uuid and user_id = ${userId}::uuid and status = 'PENDING'`);
    return job;
  });
}
export interface MarketplaceQueueState { queued: number; running: number; expiredLeases: number; recoveryRequired: number; failed24h: number; succeeded24h: number; oldestQueuedAt: string | null; lastHeartbeatAt: string | null }
export async function marketplaceQueueState(db: T, adminId: string): Promise<MarketplaceQueueState> {
  return withUser(db, adminId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from twins_marketplace_queue_state()`))[0] ?? {}; return { queued: Number(r["queued"] ?? 0), running: Number(r["running"] ?? 0), expiredLeases: Number(r["expired_leases"] ?? 0), recoveryRequired: Number(r["recovery_required"] ?? 0), failed24h: Number(r["failed_24h"] ?? 0), succeeded24h: Number(r["succeeded_24h"] ?? 0), oldestQueuedAt: iso(r["oldest_queued_at"]), lastHeartbeatAt: iso(r["last_heartbeat_at"]) }; });
}
export async function reportMarketplaceRuntime(db: Pick<Db, "execute">, runnerId: string, status: "READY" | "BLOCKED", report: Record<string, unknown>): Promise<void> { await db.execute(sql`select twins_marketplace_report_runtime(${runnerId}, ${status}, ${JSON.stringify(report)}::jsonb)`); }
export async function latestMarketplaceRuntime(db: T, userId: string): Promise<{ runnerId: string; status: "READY" | "BLOCKED"; report: Record<string, unknown>; reportedAt: string } | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from marketplace_runtime_reports order by reported_at desc, id limit 1`))[0]; return r ? { runnerId: r["runner_id"] as string, status: r["status"] as "READY" | "BLOCKED", report: r["report"] as Record<string, unknown>, reportedAt: iso(r["reported_at"]) as string } : null; });
}
/** Finishes a RUNNING job and applies its installation change + lifecycle event atomically. */
export async function finishMarketplaceJob(db: T, userId: string, jobId: string, runnerId: string, o: { status: "SUCCEEDED" | "FAILED" | "BLOCKED"; result: Record<string, unknown> | null; errorCode: string | null; installation?: Partial<{ status: InstallStatus; enabled: boolean; version: string | null; artifactSha256: string | null; approvalId: string | null; previousVersion: string | null; previousSha256: string | null; previousApprovalId: string | null; inspection: Record<string, unknown> | null; lastHealth: Record<string, unknown> | null }>; event?: { event: string; detail: Record<string, unknown> } }): Promise<MarketplaceJobRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`update marketplace_jobs set status = ${o.status}, result = ${j(o.result)}::jsonb, error_code = ${o.errorCode}, finished_at = now() where id = ${jobId}::uuid and user_id = ${userId}::uuid and status = 'RUNNING' and runner_id = ${runnerId} returning *`))[0];
    if (!r) return null; // the lease was lost to another runner (or the job was closed): this runner's result is discarded
    const job = mapJ(r), u = o.installation;
    if (u && Object.keys(u).length) {
      const has = (k: keyof NonNullable<typeof u>) => Object.prototype.hasOwnProperty.call(u, k);
      await x(tx).execute(sql`update marketplace_installations set
        status = case when ${has("status")} then ${u.status ?? null} else status end,
        enabled = case when ${has("enabled")} then ${u.enabled ?? false} else enabled end,
        version = case when ${has("version")} then ${u.version ?? null} else version end,
        artifact_sha256 = case when ${has("artifactSha256")} then ${u.artifactSha256 ?? null} else artifact_sha256 end,
        approval_id = case when ${has("approvalId")} then ${u.approvalId ?? null}::uuid else approval_id end,
        previous_version = case when ${has("previousVersion")} then ${u.previousVersion ?? null} else previous_version end,
        previous_sha256 = case when ${has("previousSha256")} then ${u.previousSha256 ?? null} else previous_sha256 end,
        previous_approval_id = case when ${has("previousApprovalId")} then ${u.previousApprovalId ?? null}::uuid else previous_approval_id end,
        inspection = case when ${has("inspection")} then ${j(u.inspection ?? null)}::jsonb else inspection end,
        last_health = case when ${has("lastHealth")} then ${j(u.lastHealth ?? null)}::jsonb else last_health end
        where id = ${job.installationId}::uuid and user_id = ${userId}::uuid`);
    }
    if (o.event) await x(tx).execute(sql`insert into marketplace_lifecycle_events (user_id, installation_id, job_id, event, detail) values (${userId}::uuid, ${job.installationId}::uuid, ${jobId}::uuid, ${o.event.event}, ${JSON.stringify(o.event.detail)}::jsonb)`);
    return job;
  });
}
export async function marketplaceUsage(db: T, userId: string): Promise<Array<{ moduleId: string; kind: string; status: string; count: number }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_marketplace_usage()`)).map((r) => ({ moduleId: r["module_id"] as string, kind: r["kind"] as string, status: r["status"] as string, count: Number(r["n"]) })));
}
