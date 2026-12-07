import { sql } from "drizzle-orm";
import { PlatformError } from "@twins/types";
import { activeMarketplaceApproval, cancelMarketplaceJob, createInstallation, marketplaceQueueState, enqueueMarketplaceJob, getMarketplaceInstallation, getMarketplaceJob, insertMarketplaceApproval, latestMarketplaceRuntime, listInstallationEvents, listInstallationJobs, listMarketplaceApprovals, listMarketplaceInstallations, marketplaceUsage, revokeMarketplaceApproval, setInstallationEnabled, type MarketplaceApprovalRow, type MarketplaceInstallationRow, type MarketplaceJobRow } from "@twins/database";
import { GRANTABLE_PERMISSIONS, MARKETPLACE, NEVER_GRANTED, OPERATIONS, PERMISSION_TEXT, RUNTIME_IMAGES, digestOf, moduleById, validateCatalogueModule, versionOf, type CatalogueModule } from "./catalogue.js";
import { ModuleInputError, validateOperationInput } from "./moduleInterface.js";

const KEY = /^[A-Za-z0-9_.:-]{8,128}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (m: string, d?: string[]): PlatformError => new PlatformError("VALIDATION", m, d);
const code = (e: unknown): string | undefined => { let x: unknown = e; for (let i = 0; i < 4 && x && typeof x === "object"; i++) { const c = (x as { code?: unknown }).code; if (typeof c === "string") return c; x = (x as { cause?: unknown }).cause; } return undefined; };
class Window { private readonly hits = new Map<string, number[]>(); constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {} allow(k: string): boolean { const t = this.now(), l = (this.hits.get(k) ?? []).filter((x) => t - x < this.windowMs); if (l.length >= this.max) { this.hits.set(k, l); return false; } l.push(t); this.hits.set(k, l); return true; } }
export interface MarketplaceDeps { db: Parameters<typeof listMarketplaceApprovals>[0] & { execute: (q: unknown) => Promise<unknown> }; now?: () => Date; maxInstallations?: number; rate?: { max: number; windowMs: number }; runtimeStaleMs?: number }

/**
 * Marketplace API logic (Stage 10.8). The API process NEVER touches the container runtime: it validates typed requests against the static catalogue and the database, and writes job rows. The browser can only
 * name catalogue ids, versions from the catalogue, its own installation ids, a declared operation and its typed numeric input. Digests, images, permissions and commands are always taken from the catalogue.
 */
export class MarketplaceService {
  private readonly now: () => Date; private readonly rate: Window;
  constructor(private readonly d: MarketplaceDeps) { this.now = d.now ?? (() => new Date()); const r = d.rate ?? { max: 30, windowMs: 60_000 }; this.rate = new Window(r.max, r.windowMs, () => this.now().getTime()); }
  private audit(userId: string, eventType: string, entityType: string, entityId: string | null, meta: Record<string, string | number | boolean | null>): Promise<unknown> {
    return this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, ${entityType}, ${entityId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
  }
  private view(m: CatalogueModule, approvals: MarketplaceApprovalRow[]) {
    return {
      id: m.id, name: m.name, summary: m.summary, category: m.category, publisher: m.publisher, firstParty: m.firstParty, sourceUrl: m.sourceUrl, registry: m.registry, licence: m.licence, maintenance: m.maintenance,
      runtime: m.runtime ? { id: m.runtime, description: RUNTIME_IMAGES[m.runtime].description, image: RUNTIME_IMAGES[m.runtime].ref } : null, runtimeNeeded: m.runtimeNeeded,
      permissions: m.permissions.map((p) => ({ id: p, description: PERMISSION_TEXT[p] })), requestedPermissions: m.requestedPermissions, network: m.network,
      versions: m.versions.map((v) => { const a = approvals.find((x) => x.moduleId === m.id && x.version === v.version && x.status === "APPROVED") ?? null; return { version: v.version, sha256: digestOf(v), sha512Integrity: v.artifact.kind === "registry" ? v.artifact.sha512Integrity ?? null : null, bytes: v.artifact.bytes ?? null, artifactUrl: v.artifact.kind === "registry" ? v.artifact.url : null, source: v.artifact.kind, operations: v.operations.map((o) => ({ id: o, title: OPERATIONS[o]?.title ?? o, description: OPERATIONS[o]?.description ?? "" })), releasedAt: v.releasedAt, approval: a ? { id: a.id, decidedAt: a.decidedAt, permissions: a.permissions } : null }; }),
      installability: m.installability, reasons: m.reasons, evidence: m.evidence, dependencies: m.dependencies, policyViolations: validateCatalogueModule(m),
    };
  }
  private async runtime(userId: string) {
    const r = await latestMarketplaceRuntime(this.d.db, userId);
    if (!r) return { status: "NOT_RUNNING" as const, reportedAt: null, checks: [], engine: null, rootless: null, limits: null, reconcile: null, runnerId: null, detail: "No marketplace runner has reported. Installs and runs stay queued until one does." };
    const stale = this.now().getTime() - new Date(r.reportedAt).getTime() > (this.d.runtimeStaleMs ?? 15 * 60_000);
    return { status: stale ? ("NOT_RUNNING" as const) : r.status, reportedAt: r.reportedAt, checks: (r.report["checks"] ?? []) as unknown[], engine: (r.report["engine"] ?? null) as string | null, rootless: (r.report["rootless"] ?? null) as boolean | null, limits: (r.report["limits"] ?? null) as Record<string, unknown> | null, reconcile: (r.report["reconcile"] ?? null) as { at: string; removed: number; checked: number } | null, runnerId: r.runnerId.split(":")[0] ?? null, detail: stale ? "The last runner report is stale; the runner is not running." : null };
  }
  private inst(i: MarketplaceInstallationRow) { return { id: i.id, moduleId: i.moduleId, version: i.version, sha256: i.artifactSha256, approvalId: i.approvalId, previousVersion: i.previousVersion, status: i.status, enabled: i.enabled, lastHealth: i.lastHealth, sbom: (i.inspection?.["sbom"] ?? null) as unknown, files: (i.inspection?.["files"] ?? []) as unknown[], createdAt: i.createdAt, updatedAt: i.updatedAt }; }
  private jobView(j: MarketplaceJobRow) {
    const lease = j.status !== "RUNNING" ? null : j.leaseExpiresAt && new Date(j.leaseExpiresAt).getTime() >= this.now().getTime() ? "HELD" : "EXPIRED";
    return { id: j.id, installationId: j.installationId, kind: j.kind, status: j.status, targetVersion: j.targetVersion, operation: j.operation, input: j.input, result: j.result, errorCode: j.errorCode, createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt,
      attempts: j.attempts, maxAttempts: j.maxAttempts, phase: j.phase, lease, heartbeatAt: j.heartbeatAt, recovery: j.recovery.slice(-5).map((r) => ({ at: String(r["at"] ?? ""), decision: String(r["decision"] ?? ""), code: r["code"] === undefined || r["code"] === null ? null : String(r["code"]) })) };
  }

  async catalogue(userId: string) {
    const approvals = await listMarketplaceApprovals(this.d.db, userId), mine = await listMarketplaceInstallations(this.d.db, userId);
    return { modules: MARKETPLACE.map((m) => this.view(m, approvals)), installations: mine.map((i) => this.inst(i)), runtime: await this.runtime(userId), policy: { grantable: GRANTABLE_PERMISSIONS.map((p) => ({ id: p, description: PERMISSION_TEXT[p] })), neverGranted: [...NEVER_GRANTED] } };
  }
  async detail(userId: string, id: unknown) {
    const i = await this.mine(userId, id);
    return { installation: this.inst(i), jobs: (await listInstallationJobs(this.d.db, userId, i.id)).map((j) => this.jobView(j)), events: await listInstallationEvents(this.d.db, userId, i.id) };
  }
  /** The owner cancels a job that has not started (QUEUED). A job a runner already holds is never interrupted from the API: it finishes or is reconciled. */
  async cancel(userId: string, id: unknown) {
    if (typeof id !== "string" || !UUID.test(id)) throw new PlatformError("NOT_FOUND", "not found");
    const j = await getMarketplaceJob(this.d.db, userId, id); if (!j) throw new PlatformError("NOT_FOUND", "not found");
    if (j.status !== "QUEUED") throw new PlatformError("CONFLICT", "only a job that has not started can be cancelled", ["not_queued"]);
    const r = await cancelMarketplaceJob(this.d.db, userId, id); if (!r) throw new PlatformError("CONFLICT", "the job started before it could be cancelled", ["not_queued"]);
    await this.audit(userId, "MARKETPLACE_JOB_CANCELLED", "marketplace_job", id, { kind: r.kind }); return { job: this.jobView(r) };
  }
  async getJob(userId: string, id: unknown) { if (typeof id !== "string" || !UUID.test(id)) throw new PlatformError("NOT_FOUND", "not found"); const j = await getMarketplaceJob(this.d.db, userId, id); if (!j) throw new PlatformError("NOT_FOUND", "not found"); return { job: this.jobView(j) }; }
  private async mine(userId: string, id: unknown): Promise<MarketplaceInstallationRow> { if (typeof id !== "string" || !UUID.test(id)) throw new PlatformError("NOT_FOUND", "not found"); const i = await getMarketplaceInstallation(this.d.db, userId, id); if (!i) throw new PlatformError("NOT_FOUND", "not found"); return i; }
  private key(k: unknown): string { if (typeof k !== "string" || !KEY.test(k)) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)"); return k; }
  private async approvedVersion(userId: string, moduleId: unknown, version: unknown) {
    const m = moduleById(moduleId); if (!m) throw new PlatformError("NOT_FOUND", "unknown module");
    if (m.installability !== "INSTALLABLE") throw new PlatformError("CONFLICT", m.reasons[0] ?? "this module is not installable", ["not_installable"]);
    if (validateCatalogueModule(m).length) throw new PlatformError("CONFLICT", "this catalogue entry fails the marketplace policy", ["policy_violation"]);
    const v = versionOf(m, version); if (!v) throw bad("version must be one of the catalogue versions");
    const sha = digestOf(v) as string, a = await activeMarketplaceApproval(this.d.db, userId, m.id, v.version);
    if (!a || a.artifactSha256 !== sha) throw new PlatformError("CONFLICT", "an administrator has not approved this exact version", ["approval_required"]);
    return { m, v, sha, approval: a };
  }

  async install(userId: string, b: { moduleId: unknown; version: unknown; idempotencyKey: unknown }) {
    const key = this.key(b.idempotencyKey), { m, v, sha, approval } = await this.approvedVersion(userId, b.moduleId, b.version);
    const live = (await listMarketplaceInstallations(this.d.db, userId)).filter((i) => i.status !== "UNINSTALLED");
    if (live.length >= (this.d.maxInstallations ?? 5) && !live.some((i) => i.moduleId === m.id)) throw new PlatformError("CONFLICT", "installation limit reached; uninstall a module first", ["limit"]);
    try {
      const r = await createInstallation(this.d.db, userId, { moduleId: m.id, version: v.version, sha256: sha, approvalId: approval.id, idempotencyKey: key });
      if (r.created) await this.audit(userId, "MARKETPLACE_INSTALL_REQUESTED", "marketplace_installation", r.installation.id, { moduleId: m.id, version: v.version, sha256: sha });
      return { installation: this.inst(r.installation), job: this.jobView(r.job), created: r.created };
    } catch (e) { if (code(e) === "23505") throw new PlatformError("CONFLICT", "this module is already installed; update or uninstall it instead", ["already_installed"]); throw e; }
  }
  async setEnabled(userId: string, id: unknown, enabled: unknown) {
    if (typeof enabled !== "boolean") throw bad("enabled must be true or false");
    const i = await this.mine(userId, id);
    if (i.status !== "INSTALLED") throw new PlatformError("CONFLICT", "only an installed module can be enabled or disabled", ["not_installed"]);
    if (enabled) { const a = i.version ? await activeMarketplaceApproval(this.d.db, userId, i.moduleId, i.version) : null; if (!a || a.id !== i.approvalId || a.artifactSha256 !== i.artifactSha256) throw new PlatformError("CONFLICT", "the approval for this version is no longer active", ["approval_revoked"]); }
    const r = await setInstallationEnabled(this.d.db, userId, i.id, enabled);
    if (r) await this.audit(userId, enabled ? "MARKETPLACE_MODULE_ENABLED" : "MARKETPLACE_MODULE_DISABLED", "marketplace_installation", i.id, { moduleId: i.moduleId, version: i.version });
    return { installation: this.inst(r ?? i) };
  }
  async job(userId: string, id: unknown, b: { kind: unknown; idempotencyKey: unknown; version?: unknown; operation?: unknown; input?: unknown }) {
    const key = this.key(b.idempotencyKey), i = await this.mine(userId, id);
    if (i.status === "UNINSTALLED") throw new PlatformError("CONFLICT", "this module is uninstalled", ["uninstalled"]);
    const allow = (keys: string[]) => { for (const k of ["version", "operation", "input"]) if (!keys.includes(k) && (b as Record<string, unknown>)[k] !== undefined) throw bad(`${k} is not accepted for ${String(b.kind)}`); };
    let o: Parameters<typeof enqueueMarketplaceJob>[2];
    switch (b.kind) {
      case "UPDATE": { allow(["version"]); if (i.status !== "INSTALLED") throw new PlatformError("CONFLICT", "install the module first", ["not_installed"]); const { v, sha, approval } = await this.approvedVersion(userId, i.moduleId, b.version); if (v.version === i.version) throw new PlatformError("CONFLICT", "already on this version", ["same_version"]); o = { installationId: i.id, kind: "UPDATE", idempotencyKey: key, targetVersion: v.version, targetSha256: sha, approvalId: approval.id }; break; }
      case "ROLLBACK": allow([]); if (!i.previousVersion) throw new PlatformError("CONFLICT", "there is no previous version to roll back to", ["no_previous"]); o = { installationId: i.id, kind: "ROLLBACK", idempotencyKey: key, targetVersion: i.previousVersion }; break;
      case "UNINSTALL": allow([]); o = { installationId: i.id, kind: "UNINSTALL", idempotencyKey: key }; break;
      case "HEALTH": allow([]); if (i.status !== "INSTALLED") throw new PlatformError("CONFLICT", "install the module first", ["not_installed"]); o = { installationId: i.id, kind: "HEALTH", idempotencyKey: key }; break;
      case "EXECUTE": {
        allow(["operation", "input"]);
        if (i.status !== "INSTALLED" || !i.version) throw new PlatformError("CONFLICT", "install the module first", ["not_installed"]);
        if (!i.enabled) throw new PlatformError("CONFLICT", "enable the module first", ["disabled"]);
        const m = moduleById(i.moduleId), v = m ? versionOf(m, i.version) : null; if (!v) throw new PlatformError("CONFLICT", "this version is no longer in the catalogue", ["not_in_catalogue"]);
        if (typeof b.operation !== "string") throw bad("operation is required");
        try { validateOperationInput(b.operation, v.operations, b.input); } catch (e) { if (e instanceof ModuleInputError) throw bad(e.message, [e.code.toLowerCase()]); throw e; }
        if (!this.rate.allow(`x:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many runs, try again shortly", ["rate_limited"]);
        o = { installationId: i.id, kind: "EXECUTE", idempotencyKey: key, operation: b.operation, input: b.input }; break;
      }
      default: throw bad("kind must be UPDATE, ROLLBACK, UNINSTALL, HEALTH or EXECUTE");
    }
    try {
      const r = await enqueueMarketplaceJob(this.d.db, userId, o);
      if (r.created && o.kind !== "EXECUTE" && o.kind !== "HEALTH") await this.audit(userId, `MARKETPLACE_${o.kind}_REQUESTED`, "marketplace_installation", i.id, { moduleId: i.moduleId, targetVersion: o.targetVersion ?? null });
      if (r.job.installationId !== i.id) throw new PlatformError("CONFLICT", "idempotencyKey already used for another request", ["idempotency_conflict"]);
      return { job: this.jobView(r.job), created: r.created };
    } catch (e) { if (code(e) === "23505") throw new PlatformError("CONFLICT", "another lifecycle change is already queued for this module", ["busy"]); throw e; }
  }

  // ---- admin ----
  async adminView(adminId: string) {
    const approvals = await listMarketplaceApprovals(this.d.db, adminId);
    return { modules: MARKETPLACE.map((m) => this.view(m, approvals)), approvals, usage: await marketplaceUsage(this.d.db, adminId), queue: await marketplaceQueueState(this.d.db, adminId), runtime: await this.runtime(adminId), policy: { grantable: GRANTABLE_PERMISSIONS.map((p) => ({ id: p, description: PERMISSION_TEXT[p] })), neverGranted: [...NEVER_GRANTED] } };
  }
  async decide(adminId: string, b: { moduleId: unknown; version: unknown; decision: unknown; note?: unknown }) {
    const m = moduleById(b.moduleId); if (!m) throw new PlatformError("NOT_FOUND", "unknown module");
    const v = versionOf(m, b.version); if (!v) throw bad("version must be one of the catalogue versions");
    const note = b.note === undefined || b.note === null || b.note === "" ? null : typeof b.note === "string" && b.note.length <= 500 && !/[\u0000-\u001f]/.test(b.note) ? b.note : (() => { throw bad("the note must be plain text of at most 500 characters"); })();
    const priv = (e: unknown): never => { if (code(e) === "42501") throw new PlatformError("NOT_FOUND", "not found"); throw e; };
    if (b.decision === "REVOKED") {
      const r = await revokeMarketplaceApproval(this.d.db, adminId, m.id, v.version, note).catch(priv); if (!r) throw new PlatformError("CONFLICT", "there is no active approval to revoke", ["no_active_approval"]);
      await this.audit(adminId, "MARKETPLACE_APPROVAL_REVOKED", "marketplace_approval", r.id, { moduleId: m.id, version: v.version }); return { approval: r };
    }
    if (b.decision !== "APPROVED" && b.decision !== "REJECTED") throw bad("decision must be APPROVED, REJECTED or REVOKED");
    const sha = digestOf(v);
    if (b.decision === "APPROVED") {
      if (m.installability !== "INSTALLABLE") throw new PlatformError("CONFLICT", `cannot approve: ${m.reasons[0] ?? "not installable"}`, ["not_installable"]);
      const violations = validateCatalogueModule(m); if (violations.length) throw new PlatformError("CONFLICT", "cannot approve: the entry fails the marketplace policy", violations.slice(0, 5));
    }
    if (!sha) throw new PlatformError("CONFLICT", "this version has no pinned sha256 digest", ["no_digest"]);
    try {
      const r = await insertMarketplaceApproval(this.d.db, adminId, { moduleId: m.id, version: v.version, artifactSha256: sha, permissions: [...m.permissions], status: b.decision, note });
      await this.audit(adminId, `MARKETPLACE_APPROVAL_${b.decision}`, "marketplace_approval", r.id, { moduleId: m.id, version: v.version, sha256: sha }); return { approval: r };
    } catch (e) { if (code(e) === "23505") throw new PlatformError("CONFLICT", "this version is already approved", ["already_approved"]); return priv(e); }
  }
}
