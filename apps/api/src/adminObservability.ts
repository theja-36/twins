import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import type { Db } from "@twins/database";
import { isPlatformOwner } from "./adminReads.js";

/**
 * Read-only administrator observability (Stage 09.6). Four views, each answering only what the platform really records. Nothing here writes, enqueues, retries or removes anything.
 *  - queues: BullMQ's own counts per queue, the number of workers currently CONNECTED to the queue (a live signal that a worker is attached, not proof of progress) and the newest job timestamps. This view keeps
 *    reporting only that. R3 added process heartbeats with job and loop progress and a durable schedule history; health judged from them is served by the Operations Centre (./opsApi.ts).
 *  - audit: the newest rows of the append-only audit_events table WITHOUT their before/after/metadata payloads (only type, entity, actor and a hash prefix).
 *  - dataSources: freshness of the evidence the platform ingests (Telegram messages, the intake outbox, opportunity scans), as timestamps and server-computed ages, never a judgement.
 * Every section is read independently with a bounded wait: one that cannot be read is reported as unavailable and the others are still returned.
 */
export const OBSERVED_QUEUES = ["signal_queue", "market_queue", "opportunity_queue"] as const;
export interface QueueHealth {
  name: string; available: boolean; counts?: { waiting: number; active: number; delayed: number; failed: number; completed: number }; workers?: number; newestJobAt?: string | null; newestFailedAt?: string | null;
}
const within = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
const iso = (ms: number | undefined | null): string | null => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);

export async function queueHealth(redis: Redis | undefined, names: readonly string[] = OBSERVED_QUEUES, timeoutMs = 2500): Promise<QueueHealth[]> {
  if (!redis) return names.map((name) => ({ name, available: false }));
  return Promise.all(names.map(async (name): Promise<QueueHealth> => {
    const q = new Queue(name, { connection: redis });
    q.on("error", () => undefined); // step 45: a Redis error on this short-lived handle is the "not available" answer below (the shared client's own listener logs the outage)
    try {
      return await within((async () => {
        const [c, workers] = await Promise.all([q.getJobCounts("waiting", "active", "delayed", "failed", "completed"), q.getWorkersCount()]);
        const newest = async (types: Array<"waiting" | "active" | "delayed" | "completed" | "failed">): Promise<number | undefined> => {
          const lists = await Promise.all(types.map((t) => q.getJobs([t], 0, 0, false)));
          const stamps = lists.flat().map((j) => j.timestamp).filter((x): x is number => typeof x === "number");
          return stamps.length ? Math.max(...stamps) : undefined;
        };
        const [any, failed] = await Promise.all([newest(["waiting", "active", "delayed", "completed", "failed"]), newest(["failed"])]);
        return { name, available: true, counts: { waiting: c["waiting"] ?? 0, active: c["active"] ?? 0, delayed: c["delayed"] ?? 0, failed: c["failed"] ?? 0, completed: c["completed"] ?? 0 }, workers, newestJobAt: iso(any), newestFailedAt: iso(failed) };
      })(), timeoutMs);
    } catch { return { name, available: false }; } finally { await q.close().catch(() => undefined); }
  }));
}

export interface AuditRow { id: string; at: string; eventType: string; entityType: string; entityId: string | null; actorType: string; actorId: string | null; chainIndex: number | null; hashPrefix: string | null }
/**
 * Step 45 (finding 3, D42): scoped to the calling administrator. The platform owner reads the whole trail (unchanged); any other administrator reads the events they acted in and the events
 * acted in by, or about (entity 'user'), the traders they own, the same rule as the database policy audit_events_read (migration 0105). The response shape is unchanged.
 */
export async function auditTrail(db: Pick<Db, "execute">, limit: number, adminId: string): Promise<{ events: AuditRow[]; limit: number }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adminId)) throw new TypeError("auditTrail needs the administrator's id");
  const n = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const scope = (await isPlatformOwner(db, adminId)) ? sql`` : sql`where actor_id = ${adminId} or actor_id in (select t.id::text from users t where t.role = 'TRADER' and t.owner_admin_id = ${adminId}::uuid)
    or (entity_type = 'user' and entity_id in (select t.id from users t where t.role = 'TRADER' and t.owner_admin_id = ${adminId}::uuid))`;
  const r = await db.execute(sql`select id, created_at, event_type, entity_type, entity_id, actor_type, actor_id, chain_index, left(event_hash, 12) as hash_prefix from audit_events ${scope} order by created_at desc, chain_index desc nulls last limit ${n}`);
  return { limit: n, events: (r.rows as Array<Record<string, unknown>>).map((x) => ({ id: String(x["id"]), at: new Date(x["created_at"] as string | Date).toISOString(), eventType: String(x["event_type"]), entityType: String(x["entity_type"]), entityId: x["entity_id"] === null ? null : String(x["entity_id"]), actorType: String(x["actor_type"]), actorId: x["actor_id"] === null ? null : String(x["actor_id"]), chainIndex: x["chain_index"] === null ? null : Number(x["chain_index"]), hashPrefix: x["hash_prefix"] === null ? null : String(x["hash_prefix"]) })) };
}

type Section<T> = ({ available: true } & T) | { available: false };
export interface DataSourcesReport {
  asOf: string;
  telegram: Section<{ lastMessageAt: string | null; lastMessageAgeSeconds: number | null; messagesLast24h: number }>;
  intakeOutbox: Section<{ pending: number; deadLetter: number; oldestPendingAt: string | null; oldestPendingAgeSeconds: number | null }>;
  scans: Section<{ recent: Array<{ id: string; kind: string; status: string; dataSource: string; startedAt: string; completedAt: string | null; candidateCount: number | null; errorKind: string | null; ageSeconds: number }> }>;
}
export async function dataSources(db: Pick<Db, "execute">): Promise<DataSourcesReport> {
  const rows = async (q: ReturnType<typeof sql>): Promise<Array<Record<string, unknown>>> => (await within(db.execute(q), 3000)).rows as Array<Record<string, unknown>>;
  const section = async <T>(f: () => Promise<T>): Promise<Section<T>> => { try { return { available: true, ...(await f()) }; } catch { return { available: false }; } };
  const ts = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string | Date).toISOString());
  const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  const [now, telegram, intakeOutbox, scans] = await Promise.all([
    rows(sql`select now() as now`).then((r) => ts(r[0]?.["now"]) ?? new Date().toISOString()).catch(() => new Date().toISOString()),
    section(async () => { const r = (await rows(sql`select max(received_at) as last_at, extract(epoch from now() - max(received_at)) as age, count(*) filter (where received_at > now() - interval '24 hours') as n24 from telegram_messages`))[0] ?? {}; return { lastMessageAt: ts(r["last_at"]), lastMessageAgeSeconds: num(r["age"]) === null ? null : Math.round(Number(r["age"])), messagesLast24h: Number(r["n24"] ?? 0) }; }),
    section(async () => { const r = (await rows(sql`select count(*) filter (where status in ('PENDING', 'FAILED')) as pending, count(*) filter (where status = 'DEAD_LETTER') as dead, min(received_at) filter (where status in ('PENDING', 'FAILED')) as oldest, extract(epoch from now() - min(received_at) filter (where status in ('PENDING', 'FAILED'))) as age from telegram_intake_outbox`))[0] ?? {}; return { pending: Number(r["pending"] ?? 0), deadLetter: Number(r["dead"] ?? 0), oldestPendingAt: ts(r["oldest"]), oldestPendingAgeSeconds: num(r["age"]) === null ? null : Math.round(Number(r["age"])) }; }),
    section(async () => ({ recent: (await rows(sql`select id, scan_kind, status, data_source, started_at, completed_at, candidate_count, error_kind, extract(epoch from now() - started_at) as age from opportunity_scans order by started_at desc limit 8`)).map((x) => ({ id: String(x["id"]), kind: String(x["scan_kind"]), status: String(x["status"]), dataSource: String(x["data_source"]), startedAt: ts(x["started_at"]) ?? "", completedAt: ts(x["completed_at"]), candidateCount: num(x["candidate_count"]), errorKind: x["error_kind"] === null ? null : String(x["error_kind"]), ageSeconds: Math.round(Number(x["age"] ?? 0)) })) })),
  ]);
  return { asOf: now, telegram, intakeOutbox, scans };
}
