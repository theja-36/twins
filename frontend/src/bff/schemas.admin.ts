/**
 * Stage 09.5 (administrator workspace): STRICT relay schemas for the two read-only administrator views, built from the REAL backend output (the administrator list and the API status builder, proved by the backend integration test adminReads.test.ts). Undeclared fields are STRIPPED. The user list carries no password hash, session or private trader data; the status carries no secret, path or host name.
 */
import { z } from "zod";
import { AdminDataQualityRelay } from "./schemas.feedAnalytics";

const txt = (n = 400) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40);
export const AdminUserRow = z.object({ id, email: txt(254), displayName: txt(120).nullable(), role: z.enum(["ADMIN", "TRADER"]), isActive: z.boolean(), createdAt: ts });
export const AdminUsersRelay = z.object({ users: z.array(AdminUserRow).max(1000), total: z.number().int().nonnegative().default(0), truncated: z.boolean().default(false) });
const Check = z.union([z.object({ ok: z.literal(true), latencyMs: z.number().int().nonnegative() }), z.object({ ok: z.literal(false), code: z.enum(["timeout", "unavailable"]) }), z.object({ ok: z.literal("unknown") })]);
export const AdminSystemRelay = z.object({
  status: z.enum(["ok", "degraded"]), service: txt(40), uptimeSeconds: z.number().int().nonnegative(), database: Check, redis: Check,
  runtimeState: z.object({ available: z.boolean(), TRADING_ENABLED: z.boolean(), INTAKE_ENABLED: z.boolean(), KILL_SWITCH_ACTIVE: z.boolean() }),
  outbox: z.union([z.object({ available: z.literal(true), pending: z.number().int().nonnegative(), processing: z.number().int().nonnegative(), deadLetter: z.number().int().nonnegative(), completed: z.number().int().nonnegative() }), z.object({ available: z.literal(false) })]),
  lastSuccessfulBackupAt: ts.nullable(), lastSuccessfulAuditVerificationAt: ts.nullable(),
});

/** Stage 09.6 read-only observability. Shapes proved by tests/integration/api-contracts/adminObservability.test.ts. Undeclared fields are stripped; an unreadable section is `{ available: false }`. */
const Cnt = z.number().int().nonnegative(), Age = z.number().int().nullable();
export const AdminNotification = z.object({ id: txt(120), at: ts, kind: txt(40), severity: z.enum(["critical", "warning", "info"]), title: txt(300), detail: txt(300).nullable() });
export const AdminNotificationsRelay = z.object({ notifications: z.array(AdminNotification).max(200), unavailableSources: z.array(txt(40)).max(20), note: txt(200) });
export const QueueRow = z.union([
  z.object({ name: txt(60), available: z.literal(true), counts: z.object({ waiting: Cnt, active: Cnt, delayed: Cnt, failed: Cnt, completed: Cnt }), workers: Cnt, newestJobAt: ts.nullable(), newestFailedAt: ts.nullable() }),
  z.object({ name: txt(60), available: z.literal(false) }),
]);
export const AdminObservabilityRelay = z.object({ asOf: ts, queues: z.array(QueueRow).max(20) });
export const AuditRow = z.object({ id, at: ts, eventType: txt(80), entityType: txt(60), entityId: id.nullable(), actorType: txt(30), actorId: txt(80).nullable(), chainIndex: z.number().int().nonnegative().nullable(), hashPrefix: txt(24).nullable() });
const AuditVerification = z.object({ state: z.enum(["NOT_CONFIGURED", "NEVER_RUN", "UNREADABLE", "PASS", "STALE", "FAIL"]), checkedAt: z.string().max(40).nullable(), lastPassAt: z.string().max(40).nullable(), firstFailure: z.string().max(80).nullable(), chains: z.array(z.object({ chain: z.string().max(60), rows: z.number().int().nonnegative(), head: z.number().int().nonnegative() })).max(20) });
export const AdminAuditRelay = z.object({ limit: z.number().int().min(1).max(200), events: z.array(AuditRow).max(200), verification: AuditVerification.nullable().optional() });
const Sec = <T extends z.ZodRawShape>(shape: T) => z.union([z.object({ available: z.literal(true), ...shape }), z.object({ available: z.literal(false) })]);
export const AdminDataSourcesRelay = z.object({
  asOf: ts,
  telegram: Sec({ lastMessageAt: ts.nullable(), lastMessageAgeSeconds: Age, messagesLast24h: Cnt }),
  intakeOutbox: Sec({ pending: Cnt, deadLetter: Cnt, oldestPendingAt: ts.nullable(), oldestPendingAgeSeconds: Age }),
  scans: Sec({ recent: z.array(z.object({ id, kind: txt(40), status: txt(30), dataSource: txt(30), startedAt: ts, completedAt: ts.nullable(), candidateCount: Cnt.nullable(), errorKind: txt(60).nullable(), ageSeconds: z.number().int() })).max(50) }),
});
export const ADMIN_RELAY_SCHEMAS = { "admin.users.list": AdminUsersRelay, "admin.dataQuality": AdminDataQualityRelay, "admin.system.status": AdminSystemRelay, "admin.notifications": AdminNotificationsRelay, "admin.observability": AdminObservabilityRelay, "admin.audit": AdminAuditRelay, "admin.dataSources": AdminDataSourcesRelay } as const;
