import { sql } from "drizzle-orm";
import { activeMarketplaceApproval, claimMarketplaceJob, finishMarketplaceJob, getMarketplaceApproval, getMarketplaceInstallation, getMarketplaceJob, heartbeatMarketplaceJob, recordMarketplaceRecovery, reportMarketplaceRuntime, type MarketplaceInstallationRow, type MarketplaceJobRow } from "@twins/database";
import { ArtifactError, inspectArchive, sha256, type InspectionReport } from "../artifacts.js";
import { digestOf, moduleById, validateCatalogueModule, versionOf, type CatalogueModule } from "../catalogue.js";
import { buildReferenceArtifact } from "../referenceModule.js";
import { ModuleInputError, encodeInput, parseHealth, parseSeriesOutput, validateOperationInput } from "../moduleInterface.js";
import type { DockerDriver, Preflight } from "./dockerDriver.js";

type Db = Parameters<typeof getMarketplaceJob>[0] & { execute: (q: unknown) => Promise<unknown> };
type Finish = Parameters<typeof finishMarketplaceJob>[4];
/**
 * Thrown to stop processing a job IMMEDIATELY without touching it any further: the lease was lost to another runner, or the process is going away. The job is left exactly as the database has it, and a
 * later claim (after the lease expires) reconciles it. Tests use the same signal to simulate a process crash at a chosen point.
 */
export class RunnerAbort extends Error { constructor(readonly reason: string) { super(reason); this.name = "RunnerAbort"; } }
type Decision = { decision: "RETRY" | "COMPLETE" | "RECOVERY_REQUIRED"; code: string; detail: Record<string, string | number | boolean | null>; finish?: Finish };
const volumeName = (installationId: string, version: string): string => `twins-mod-${installationId}-${version}`;

/**
 * The MARKETPLACE RUNNER (Stage 10.8; leases and crash recovery Stage 10.9): a separate process (scripts/ops/marketplace-runner.ts) under the SYSTEM database role. It is the only holder of container-runtime access. For each claimed job it re-derives
 * everything from the catalogue and the database (never from the request): the module, the version, the pinned digest, the ACTIVE approval for exactly that digest and permission set, the declared operation.
 * It acquires the artifact (first-party builds only, today: no third-party candidate is installable), verifies the digest, inspects the archive, stages it into a fresh volume through a no-network container,
 * re-verifies every staged file, and only then records the installation. Every failure path removes what it created. Every container run checks the isolation policy against `docker inspect` first.
 */
export class MarketplaceRunner {
  private cached: Preflight | null = null; private cachedAt = 0;
  private readonly leaseSeconds: number;
  private reconcile: { at: string; removed: number; checked: number } | null = null;
  constructor(private readonly d: { db: Db; driver: DockerDriver; runnerId: string; now?: () => number; preflightTtlMs?: number; leaseSeconds?: number; acquire?: (m: CatalogueModule, version: string) => Promise<Buffer> }) {
    if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(d.runnerId)) throw new Error("invalid runner id");
    this.leaseSeconds = d.leaseSeconds ?? 60;
  }
  private now(): number { return (this.d.now ?? Date.now)(); }

  /** Real preflight, cached briefly; every report is persisted so the UI can show READY / BLOCKED honestly. */
  async preflight(force = false): Promise<Preflight> {
    if (!force && this.cached && this.now() - this.cachedAt < (this.d.preflightTtlMs ?? 60_000)) return this.cached;
    const p = await this.d.driver.preflight(); this.cached = p; this.cachedAt = this.now();
    await reportMarketplaceRuntime(this.d.db as never, this.d.runnerId, p.status, { checks: p.checks, rootless: p.rootless, engine: p.engine, limits: this.d.driver.limits, checkedAt: p.checkedAt, reconcile: this.reconcile, leaseSeconds: this.leaseSeconds });
    return p;
  }

  /** Orphan reconciliation (start-up and periodically): containers older than any legitimate run are removed; the result is reported with the next preflight. */
  async reconcileOrphans(minAgeSeconds = 600): Promise<{ removed: number; checked: number }> {
    const r = await this.d.driver.sweepOrphans(minAgeSeconds); this.reconcile = { at: new Date(this.now()).toISOString(), ...r }; return r;
  }
  /** Renews this runner's lease and records the phase; a lost lease aborts the job without touching it. */
  private async beat(jobId: string, phase: string | null): Promise<void> {
    if (!(await heartbeatMarketplaceJob(this.d.db as never, jobId, this.d.runnerId, phase, this.leaseSeconds))) throw new RunnerAbort("LEASE_LOST");
  }

  /**
   * Claims and processes ONE job (QUEUED, or RUNNING with an expired lease = a crashed runner). Returns its id, or null when nothing is claimable.
   * A RECOVERED job is never blindly repeated: the runner first reconciles the database record with the actual container runtime and decides RETRY (safe to redo), COMPLETE (the work is verifiably done) or
   * RECOVERY_REQUIRED (the state is ambiguous: held for review). RunnerAbort propagates (the job is left for a later claim).
   */
  async processOnce(): Promise<string | null> {
    const c = await claimMarketplaceJob(this.d.db as never, this.d.runnerId, this.leaseSeconds); if (!c) return null;
    const { jobId, ownerId } = c;
    const job = await getMarketplaceJob(this.d.db, ownerId, jobId); const inst = job ? await getMarketplaceInstallation(this.d.db, ownerId, job.installationId) : null;
    if (!job || !inst) return jobId;
    const timer = setInterval(() => { void heartbeatMarketplaceJob(this.d.db as never, jobId, this.d.runnerId, null, this.leaseSeconds).catch(() => undefined); }, Math.max(1000, (this.leaseSeconds * 1000) / 3));
    try {
      let out: Finish | null = null;
      if (c.recovered) {
        await this.beat(jobId, "RECONCILING");
        const d = await this.decide(ownerId, job, inst, c.lastPhase);
        if (!(await recordMarketplaceRecovery(this.d.db as never, jobId, this.d.runnerId, d.decision, { code: d.code, lastPhase: c.lastPhase, attempt: c.attempt, ...d.detail }))) throw new RunnerAbort("LEASE_LOST");
        await this.audit(ownerId, `MARKETPLACE_JOB_RECOVERY_${d.decision}`, jobId, { kind: job.kind, moduleId: inst.moduleId, code: d.code, lastPhase: c.lastPhase, attempt: c.attempt });
        if (d.decision === "RECOVERY_REQUIRED") return jobId;
        if (d.decision === "COMPLETE") out = d.finish ?? null;
      }
      if (!out) {
        try { out = await this.handle(ownerId, job, inst); } catch (e) {
          if (e instanceof RunnerAbort) throw e;
          out = { status: "FAILED", result: null, errorCode: e instanceof ArtifactError || e instanceof ModuleInputError ? e.code : "RUNNER_ERROR", ...(job.kind === "INSTALL" ? { installation: { status: "FAILED" }, event: { event: "INSTALL_FAILED", detail: { code: "RUNNER_ERROR" } } } : {}) };
        }
      }
      await this.beat(jobId, "FINISHING"); // never finish a job whose lease another runner now holds
      if (!(await finishMarketplaceJob(this.d.db, ownerId, jobId, this.d.runnerId, out))) throw new RunnerAbort("LEASE_LOST");
      await this.audit(ownerId, `MARKETPLACE_JOB_${out.status}`, jobId, { kind: job.kind, moduleId: inst.moduleId, errorCode: out.errorCode, attempt: c.attempt, recovered: c.recovered });
      // after an UPDATE commits, the version before the kept previous one is no longer referenced by the database: remove it now (a crash here only leaves an unreferenced volume, removed at uninstall)
      if (job.kind === "UPDATE" && out.status === "SUCCEEDED" && inst.previousVersion && inst.previousVersion !== job.targetVersion) await this.d.driver.removeVolume(volumeName(inst.id, inst.previousVersion));
      return jobId;
    } finally { clearInterval(timer); }
  }

  /**
   * Recovery decision for a job whose previous runner died. Steps: (1) the runtime must be inspectable (else RECOVERY_REQUIRED: never guess); (2) every container of the job is removed and the removal verified;
   * (3) per kind: EXECUTE / HEALTH are pure computations whose result was never recorded, so they are safely RETRIED; ROLLBACK and UNINSTALL are idempotent and RETRIED; INSTALL / UPDATE inspect the target volume:
   * absent -> RETRY; present with this installation's labels and EXACTLY the approved files -> COMPLETE without re-staging; present but partial -> removed (nothing references it yet) and RETRIED;
   * present with another identity -> RECOVERY_REQUIRED.
   */
  private async decide(owner: string, job: MarketplaceJobRow, inst: MarketplaceInstallationRow, lastPhase: string | null): Promise<Decision> {
    const pf = await this.preflight(true);
    if (pf.status !== "READY") return { decision: "RECOVERY_REQUIRED", code: "RUNTIME_UNAVAILABLE_DURING_RECOVERY", detail: {} };
    const cleaned = await this.d.driver.removeJobContainers(job.id);
    if (!cleaned.verified) return { decision: "RECOVERY_REQUIRED", code: "CONTAINERS_NOT_RECONCILED", detail: { containersFound: cleaned.removed } };
    const base = { containersRemoved: cleaned.removed, lastPhase };
    if (job.kind === "EXECUTE" || job.kind === "HEALTH") return { decision: "RETRY", code: "SIDE_EFFECT_FREE", detail: base };
    if (job.kind === "ROLLBACK" || job.kind === "UNINSTALL") return { decision: "RETRY", code: "IDEMPOTENT", detail: base };
    const m = moduleById(inst.moduleId), version = job.targetVersion, sha = job.targetSha256;
    if (!m || !version || !sha) return { decision: "RECOVERY_REQUIRED", code: "JOB_TARGET_UNKNOWN", detail: base };
    if (inst.version === version && inst.artifactSha256 === sha && inst.status === "INSTALLED") return { decision: "RECOVERY_REQUIRED", code: "DATABASE_ALREADY_AT_TARGET", detail: base }; // cannot happen through finish (atomic); never guess
    const vol = volumeName(inst.id, version), labels = await this.d.driver.volumeLabels(vol);
    if (!labels) return { decision: "RETRY", code: "NOTHING_STAGED", detail: base };
    if (labels["twins.installation"] !== inst.id || labels["twins.version"] !== version || labels["twins.module"] !== m.id) return { decision: "RECOVERY_REQUIRED", code: "VOLUME_IDENTITY_MISMATCH", detail: base };
    let v: { archive: Buffer; report: InspectionReport };
    try { v = await this.verifiedArtifact(m, version, sha); } catch { return { decision: "RECOVERY_REQUIRED", code: "ARTIFACT_UNVERIFIABLE", detail: base }; }
    const check = await this.d.driver.verifyStaged(vol, v.report.files, { "twins.job": job.id });
    if (!check.ok) { const gone = await this.d.driver.removeVolume(vol); return gone ? { decision: "RETRY", code: "PARTIAL_STAGING_REMOVED", detail: base } : { decision: "RECOVERY_REQUIRED", code: "PARTIAL_STAGING_NOT_REMOVED", detail: base }; }
    const refused = await this.approved(owner, m, version, sha, job.approvalId);
    if (refused) { await this.d.driver.removeVolume(vol); return { decision: "RETRY", code: `STAGED_BUT_${refused}`, detail: base }; } // the retry will BLOCK on the approval and clean up
    return { decision: "COMPLETE", code: "STAGING_VERIFIED", detail: base, finish: this.installed(job, inst, m, version, sha, vol, v.report, true) };
  }
  private audit(userId: string, eventType: string, entityId: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> {
    return this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, 'marketplace_job', ${entityId}::uuid, 'system', ${`marketplace-runner:${this.d.runnerId}`}, ${JSON.stringify(meta)}::jsonb)`);
  }

  private async handle(owner: string, job: MarketplaceJobRow, inst: MarketplaceInstallationRow): Promise<Finish> {
    const blocked = (code: string, extra: Partial<Finish> = {}): Finish => ({ status: "BLOCKED", result: null, errorCode: code, ...extra });
    const m = moduleById(inst.moduleId);
    if (!m) return blocked("MODULE_NOT_IN_CATALOGUE");
    const pf = await this.preflight();
    if (pf.status !== "READY") return blocked("RUNTIME_BLOCKED", { result: { checks: pf.checks.filter((x) => !x.ok) }, ...(job.kind === "INSTALL" ? { installation: { status: "FAILED" }, event: { event: "INSTALL_BLOCKED", detail: { code: "RUNTIME_BLOCKED" } } } : {}) });
    switch (job.kind) {
      case "INSTALL": case "UPDATE": return this.install(owner, job, inst, m);
      case "ROLLBACK": return this.rollback(owner, inst, m);
      case "UNINSTALL": return this.uninstall(inst, job.id);
      case "HEALTH": return this.health(inst, job);
      case "EXECUTE": return this.execute(owner, job, inst, m);
    }
  }

  /** Approval + catalogue + digest re-check for one exact artifact. */
  private async approved(owner: string, m: CatalogueModule, version: string, sha: string, approvalId: string | null): Promise<string | null> {
    if (m.installability !== "INSTALLABLE" || validateCatalogueModule(m).length) return "MODULE_NOT_INSTALLABLE";
    const v = versionOf(m, version); if (!v || digestOf(v) !== sha) return "ARTIFACT_NOT_IN_CATALOGUE";
    const a = approvalId ? await getMarketplaceApproval(this.d.db, owner, approvalId) : null, active = await activeMarketplaceApproval(this.d.db, owner, m.id, version);
    if (!a || !active || a.id !== active.id || a.status !== "APPROVED" || a.artifactSha256 !== sha) return "APPROVAL_NOT_ACTIVE";
    if ([...a.permissions].sort().join(",") !== [...m.permissions].sort().join(",")) return "APPROVAL_PERMISSIONS_MISMATCH";
    return null;
  }
  private async acquire(m: CatalogueModule, version: string): Promise<Buffer> {
    if (this.d.acquire) return this.d.acquire(m, version);
    if (m.firstParty && (version === "1.0.0" || version === "1.1.0")) return buildReferenceArtifact(version);
    throw new ArtifactError("ARTIFACT_SOURCE_UNAVAILABLE");
  }
  private async verifiedArtifact(m: CatalogueModule, version: string, sha: string): Promise<{ archive: Buffer; report: InspectionReport }> {
    const archive = await this.acquire(m, version);
    if (sha256(archive) !== sha) throw new ArtifactError("ARTIFACT_DIGEST_MISMATCH");
    const v = versionOf(m, version) as NonNullable<ReturnType<typeof versionOf>>;
    return { archive, report: inspectArchive(archive, { id: m.id, version, entrypoint: m.entrypoint, operations: v.operations, permissions: m.permissions, network: m.network }) };
  }

  private async install(owner: string, job: MarketplaceJobRow, inst: MarketplaceInstallationRow, m: CatalogueModule): Promise<Finish> {
    const isUpdate = job.kind === "UPDATE", version = job.targetVersion as string, sha = job.targetSha256 as string;
    const failInst = isUpdate ? {} : { installation: { status: "FAILED" as const } };
    const refused = await this.approved(owner, m, version, sha, job.approvalId);
    if (refused) return { status: "BLOCKED", result: null, errorCode: refused, ...failInst, event: { event: `${job.kind}_BLOCKED`, detail: { code: refused, version } } };
    if (isUpdate && (inst.status !== "INSTALLED" || inst.version === version)) return { status: "BLOCKED", result: null, errorCode: inst.version === version ? "ALREADY_ON_VERSION" : "NOT_INSTALLED" };
    let v: { archive: Buffer; report: InspectionReport };
    try { v = await this.verifiedArtifact(m, version, sha); } catch (e) { const code = e instanceof ArtifactError ? e.code : "ARTIFACT_FAILED"; return { status: "FAILED", result: null, errorCode: code, ...failInst, event: { event: `${job.kind}_FAILED`, detail: { code, version } } }; }
    await this.beat(job.id, "ARTIFACT_VERIFIED");
    const vol = volumeName(inst.id, version), labels = { "twins.marketplace": "module", "twins.installation": inst.id, "twins.module": m.id, "twins.version": version };
    await this.beat(job.id, "STAGING");
    const staged = await this.d.driver.stage(vol, labels, v.archive, v.report.files, { "twins.job": job.id });
    // a volume that already existed is never touched here (it may be another job's); only a volume this job created is removed on failure
    if (!staged.ok) { if (staged.created) await this.d.driver.removeVolume(vol); return { status: "FAILED", result: null, errorCode: staged.code, ...failInst, event: { event: `${job.kind}_FAILED`, detail: { code: staged.code, version } } }; }
    await this.beat(job.id, "STAGED");
    return this.installed(job, inst, m, version, sha, vol, v.report, false);
  }
  /** The success record of an INSTALL / UPDATE whose files are staged and verified (also used when recovery finds the staging complete). */
  private installed(job: MarketplaceJobRow, inst: MarketplaceInstallationRow, m: CatalogueModule, version: string, sha: string, vol: string, report: InspectionReport, recovered: boolean): Finish {
    const inspection = { files: report.files, sbom: report.sbom, totalBytes: report.totalBytes, stagedVolume: vol, runtime: m.runtime };
    if (job.kind === "INSTALL") return { status: "SUCCEEDED", result: { version, sha256: sha, files: report.files.length, recovered }, errorCode: null, installation: { status: "INSTALLED", enabled: false, version, artifactSha256: sha, approvalId: job.approvalId, inspection }, event: { event: "INSTALLED", detail: { version, sha256: sha, files: report.files.length, recovered } } };
    // update: the new version becomes current (DISABLED until the owner enables it again); the old one is kept for rollback. The volume of the version before that is removed AFTER the database commit
    // (see processOnce: never before, so a crash cannot leave the database pointing at a removed volume).
    return { status: "SUCCEEDED", result: { from: inst.version, to: version, sha256: sha, recovered }, errorCode: null, installation: { enabled: false, version, artifactSha256: sha, approvalId: job.approvalId, previousVersion: inst.version, previousSha256: inst.artifactSha256, previousApprovalId: inst.approvalId, inspection }, event: { event: "UPDATED", detail: { from: inst.version, to: version, sha256: sha, recovered } } };
  }

  private async rollback(owner: string, inst: MarketplaceInstallationRow, m: CatalogueModule): Promise<Finish> {
    if (inst.status !== "INSTALLED" || !inst.previousVersion || !inst.previousSha256) return { status: "BLOCKED", result: null, errorCode: "NO_PREVIOUS_VERSION" };
    const pv = inst.previousVersion, ps = inst.previousSha256;
    const active = await activeMarketplaceApproval(this.d.db, owner, m.id, pv);
    const refused = await this.approved(owner, m, pv, ps, active?.id ?? null);
    if (refused) return { status: "BLOCKED", result: null, errorCode: refused, event: { event: "ROLLBACK_BLOCKED", detail: { code: refused, version: pv } } };
    // the kept volume must still hold exactly the approved files: re-stage-verify by rebuilding the inspection and checking the volume is present
    const v = await this.verifiedArtifact(m, pv, ps);
    if (!(await this.d.driver.volumeExists(volumeName(inst.id, pv)))) return { status: "FAILED", result: null, errorCode: "PREVIOUS_VOLUME_MISSING" };
    const check = await this.d.driver.verifyStaged(volumeName(inst.id, pv), v.report.files); // the kept files must still be exactly the approved ones
    if (!check.ok) return { status: "FAILED", result: null, errorCode: "PREVIOUS_VOLUME_ALTERED" };
    return { status: "SUCCEEDED", result: { from: inst.version, to: pv }, errorCode: null, installation: { enabled: false, version: pv, artifactSha256: ps, approvalId: active?.id ?? null, previousVersion: inst.version, previousSha256: inst.artifactSha256, previousApprovalId: inst.approvalId, inspection: { files: v.report.files, sbom: v.report.sbom, totalBytes: v.report.totalBytes, stagedVolume: volumeName(inst.id, pv), runtime: m.runtime } }, event: { event: "ROLLED_BACK", detail: { from: inst.version, to: pv } } };
  }

  private async uninstall(inst: MarketplaceInstallationRow, jobId: string): Promise<Finish> {
    await this.beat(jobId, "CLEANUP");
    const c = await this.d.driver.cleanup(inst.id);
    if (!c.verified) return { status: "FAILED", result: { cleanup: c }, errorCode: "CLEANUP_UNVERIFIED", event: { event: "UNINSTALL_FAILED", detail: { code: "CLEANUP_UNVERIFIED" } } };
    return { status: "SUCCEEDED", result: { cleanup: c }, errorCode: null, installation: { status: "UNINSTALLED", enabled: false }, event: { event: "UNINSTALLED", detail: { containersRemoved: c.containersRemoved, volumesRemoved: c.volumesRemoved, verified: true } } };
  }

  private async health(inst: MarketplaceInstallationRow, job: MarketplaceJobRow): Promise<Finish> {
    if (inst.status !== "INSTALLED" || !inst.version) return { status: "BLOCKED", result: null, errorCode: "NOT_INSTALLED" };
    await this.beat(job.id, "CONTAINER_RUN");
    const r = await this.d.driver.runContainer(`twins-run-${job.id}`, { "twins.marketplace": "run", "twins.installation": inst.id, "twins.job": job.id }, volumeName(inst.id, inst.version), ["/bin/sh", "/module/run.sh", "health"], "");
    const ok = r.error === null && r.exitCode === 0 && parseHealth(r.stdout, inst.moduleId, inst.version);
    const h = { ok, at: new Date(this.now()).toISOString(), durationMs: r.durationMs, code: ok ? null : r.error ?? (r.timedOut ? "TIMEOUT" : "HEALTH_MISMATCH"), version: inst.version };
    return { status: ok ? "SUCCEEDED" : "FAILED", result: h, errorCode: h.code, installation: { lastHealth: h } };
  }

  private async execute(owner: string, job: MarketplaceJobRow, inst: MarketplaceInstallationRow, m: CatalogueModule): Promise<Finish> {
    if (inst.status !== "INSTALLED" || !inst.version || !inst.artifactSha256) return { status: "BLOCKED", result: null, errorCode: "NOT_INSTALLED" };
    if (!inst.enabled) return { status: "BLOCKED", result: null, errorCode: "MODULE_DISABLED" };
    const refused = await this.approved(owner, m, inst.version, inst.artifactSha256, inst.approvalId); if (refused) return { status: "BLOCKED", result: null, errorCode: refused };
    const v = versionOf(m, inst.version) as NonNullable<ReturnType<typeof versionOf>>;
    const input = validateOperationInput(job.operation ?? "", v.operations, job.input);
    await this.beat(job.id, "CONTAINER_RUN");
    const r = await this.d.driver.runContainer(`twins-run-${job.id}`, { "twins.marketplace": "run", "twins.installation": inst.id, "twins.job": job.id }, volumeName(inst.id, inst.version), ["/bin/sh", "/module/run.sh", job.operation as string], encodeInput(input));
    const base = { durationMs: r.durationMs, exitCode: r.exitCode, timedOut: r.timedOut, oomKilled: r.oomKilled, version: inst.version };
    if (r.error) return { status: "FAILED", result: { ...base, violations: r.violations }, errorCode: r.error };
    if (r.timedOut) return { status: "FAILED", result: base, errorCode: "TIMEOUT" };
    if (r.overflow) return { status: "FAILED", result: base, errorCode: "OUTPUT_TOO_LARGE" };
    if (r.oomKilled) return { status: "FAILED", result: base, errorCode: "MEMORY_LIMIT" };
    if (r.exitCode !== 0) return { status: "FAILED", result: base, errorCode: "MODULE_EXIT_NONZERO" };
    try { return { status: "SUCCEEDED", result: { ...base, operation: job.operation, output: parseSeriesOutput(r.stdout, input.values.length), label: "MODULE_COMPUTED" }, errorCode: null }; }
    catch (e) { return { status: "FAILED", result: base, errorCode: e instanceof ModuleInputError ? e.code : "OUTPUT_PROTOCOL_VIOLATION" }; }
  }
}
