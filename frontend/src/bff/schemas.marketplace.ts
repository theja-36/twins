/**
 * Stage 10.8: STRICT relay schemas for the open-source marketplace. Undeclared fields are stripped on the way back; request bodies are rebuilt from parsed values on the way in.
 * A browser can only send: a catalogue module id, a pinned version string, the caller's own installation id (UUID, in the path), a lifecycle kind, a DECLARED operation id and typed numeric input.
 * There is no field for a command, package name, path, URL, image, digest or permission grant, so none can be relayed.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40), id = z.string().max(64), KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const MODULE_ID = /^[a-z][a-z0-9-]{1,60}$/, VERSION = /^\d+\.\d+\.\d+(\.\d+)?$/;
const Check = z.object({ id: txt(40), ok: z.boolean(), detail: txt(200) });
const Runtime = z.object({ status: z.enum(["READY", "BLOCKED", "NOT_RUNNING"]), reportedAt: ts.nullable(), checks: z.array(Check).max(12), engine: txt(60).nullable(), rootless: z.boolean().nullable(), limits: z.record(z.string().max(20), z.number()).nullable(), reconcile: z.object({ at: ts, removed: z.number().int(), checked: z.number().int() }).nullable(), runnerId: txt(30).nullable(), detail: txt(200).nullable() });
const Perm = z.object({ id: txt(40), description: txt(200) });
const Policy = z.object({ grantable: z.array(Perm).max(10), neverGranted: z.array(txt(40)).max(20) });
const Version = z.object({ version: txt(20), sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(), sha512Integrity: txt(100).nullable(), bytes: z.number().int().nullable(), artifactUrl: txt(300).nullable(), source: z.enum(["first-party-build", "registry"]), operations: z.array(z.object({ id: txt(30), title: txt(80), description: txt(200) })).max(10), releasedAt: ts.nullable(), approval: z.object({ id, decidedAt: ts, permissions: z.array(txt(40)).max(10) }).nullable() });
export const MarketplaceModule = z.object({
  id: txt(60), name: txt(80), summary: txt(300), category: z.enum(["INDICATORS", "CHARTING", "BACKTESTING", "ML_MODEL"]), publisher: txt(80), firstParty: z.boolean(), sourceUrl: txt(200), registry: txt(20),
  licence: z.object({ spdx: txt(40).nullable(), osiApproved: z.boolean().nullable(), summary: txt(300) }), maintenance: txt(120), runtime: z.object({ id: txt(30), description: txt(120), image: txt(120) }).nullable(), runtimeNeeded: txt(200),
  permissions: z.array(Perm).max(10), requestedPermissions: z.array(txt(40)).max(10), network: z.array(txt(100)).max(5), versions: z.array(Version).max(10),
  installability: z.enum(["INSTALLABLE", "BLOCKED", "REJECTED", "NOT_APPLICABLE"]), reasons: z.array(txt(300)).max(8), evidence: z.array(txt(300)).max(8), dependencies: z.array(z.object({ name: txt(80), version: txt(30) })).max(50), policyViolations: z.array(txt(120)).max(20),
});
const File = z.object({ path: txt(200), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int(), executable: z.boolean() });
const Sbom = z.object({ format: z.literal("twins-sbom/1"), component: z.object({ name: txt(60), version: txt(20) }), dependencies: z.array(z.object({ name: txt(80), version: txt(30) })).max(200), files: z.number().int() });
export const Installation = z.object({ id, moduleId: txt(60), version: txt(20).nullable(), sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(), approvalId: id.nullable(), previousVersion: txt(20).nullable(), status: z.enum(["PENDING", "INSTALLED", "FAILED", "UNINSTALLED"]), enabled: z.boolean(), lastHealth: z.object({ ok: z.boolean(), at: ts, durationMs: z.number(), code: txt(60).nullable(), version: txt(20) }).nullable(), sbom: Sbom.nullable(), files: z.array(File).max(200), createdAt: ts, updatedAt: ts });
const Output = z.array(z.number().nullable()).max(2000);
const Result = z.object({ output: Output.optional(), operation: txt(30).optional(), label: z.literal("MODULE_COMPUTED").optional(), durationMs: z.number().optional(), exitCode: z.number().int().nullable().optional(), timedOut: z.boolean().optional(), oomKilled: z.boolean().optional(), version: txt(20).optional(), ok: z.boolean().optional(), code: txt(60).nullable().optional(), from: txt(20).nullable().optional(), to: txt(20).optional(), files: z.number().int().optional(), cleanup: z.object({ verified: z.boolean(), containersRemoved: z.number().int(), volumesRemoved: z.number().int() }).optional() });
export const Job = z.object({ id, installationId: id, kind: z.enum(["INSTALL", "UPDATE", "ROLLBACK", "UNINSTALL", "HEALTH", "EXECUTE"]), status: z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "BLOCKED", "RECOVERY_REQUIRED", "CANCELLED"]), targetVersion: txt(20).nullable(), operation: txt(30).nullable(), result: Result.nullable(), errorCode: txt(60).nullable(), createdAt: ts, startedAt: ts.nullable(), finishedAt: ts.nullable(),
  attempts: z.number().int(), maxAttempts: z.number().int(), phase: txt(40).nullable(), lease: z.enum(["HELD", "EXPIRED"]).nullable(), heartbeatAt: ts.nullable(), recovery: z.array(z.object({ at: ts, decision: txt(30), code: txt(60).nullable() })).max(5) });
const Event = z.object({ id, event: txt(40), createdAt: ts, detail: z.record(z.string().max(30), z.union([z.string().max(80), z.number(), z.boolean(), z.null()])) });
export const MarketplaceRelay = z.object({ modules: z.array(MarketplaceModule).max(50), installations: z.array(Installation).max(50), runtime: Runtime, policy: Policy });
export const InstallationDetailRelay = z.object({ installation: Installation, jobs: z.array(Job).max(30), events: z.array(Event).max(50) });
export const JobRelay = z.object({ job: Job });
const Approval = z.object({ id, moduleId: txt(60), version: txt(20), artifactSha256: z.string().regex(/^[0-9a-f]{64}$/), permissions: z.array(txt(40)).max(10), status: z.enum(["APPROVED", "REJECTED", "REVOKED"]), note: txt(500).nullable(), decidedBy: txt(8).nullable(), decidedAt: ts, revokedAt: ts.nullable() });
const Queue = z.object({ queued: z.number().int(), running: z.number().int(), expiredLeases: z.number().int(), recoveryRequired: z.number().int(), failed24h: z.number().int(), succeeded24h: z.number().int(), oldestQueuedAt: ts.nullable(), lastHeartbeatAt: ts.nullable() });
export const AdminMarketplaceRelay = z.object({ modules: z.array(MarketplaceModule).max(50), approvals: z.array(Approval).max(200), usage: z.array(z.object({ moduleId: txt(60), kind: txt(20), status: txt(20), count: z.number().int() })).max(200), queue: Queue, runtime: Runtime, policy: Policy });
export const MARKETPLACE_RELAY_SCHEMAS = { "marketplace.modules": MarketplaceRelay, "marketplace.installation": InstallationDetailRelay, "marketplace.job": JobRelay, "admin.marketplace": AdminMarketplaceRelay } as const;

const Key = z.string().regex(KEY);
export const InstallBody = z.object({ moduleId: z.string().regex(MODULE_ID), version: z.string().regex(VERSION), idempotencyKey: Key }).strict();
export const StateBody = z.object({ enabled: z.boolean() }).strict();
const SeriesInput = z.object({ period: z.number().int().min(2).max(200), values: z.array(z.number().finite()).min(1).max(2000) }).strict();
export const JobBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("UPDATE"), version: z.string().regex(VERSION), idempotencyKey: Key }).strict(),
  z.object({ kind: z.literal("ROLLBACK"), idempotencyKey: Key }).strict(),
  z.object({ kind: z.literal("UNINSTALL"), idempotencyKey: Key }).strict(),
  z.object({ kind: z.literal("HEALTH"), idempotencyKey: Key }).strict(),
  z.object({ kind: z.literal("EXECUTE"), operation: z.enum(["sma", "ema"]), input: SeriesInput, idempotencyKey: Key }).strict(),
]);
export const DecideBody = z.object({ moduleId: z.string().regex(MODULE_ID), version: z.string().regex(VERSION), decision: z.enum(["APPROVED", "REJECTED", "REVOKED"]), note: z.string().max(500).regex(/^[^\u0000-\u001f]*$/).optional() }).strict();
export const InstallRelay = z.object({ installation: Installation, job: Job, created: z.boolean() });
export const StateRelay = z.object({ installation: Installation });
export const JobCreatedRelay = z.object({ job: Job, created: z.boolean() });
export const ApprovalRelay = z.object({ approval: Approval });
export const CancelBody = z.object({}).strict();
export const MARKETPLACE_WRITE_BODIES = { "marketplace.install": InstallBody, "marketplace.state": StateBody, "marketplace.jobs": JobBody, "marketplace.cancel": CancelBody, "admin.marketplace.decide": DecideBody } as const;
export const MARKETPLACE_WRITE_RESPONSES = { "marketplace.install": InstallRelay, "marketplace.state": StateRelay, "marketplace.jobs": JobCreatedRelay, "marketplace.cancel": JobRelay, "admin.marketplace.decide": ApprovalRelay } as const;
