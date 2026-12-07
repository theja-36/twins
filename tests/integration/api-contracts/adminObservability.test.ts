/**
 * Stage 09.6 against REAL PostgreSQL and REAL Redis: the read-only administrator observability readers and their routes (`/admin/notifications`, `/admin/observability`, `/admin/audit`, `/admin/data-sources`).
 * Proves: the queue reader reports BullMQ's real counts and the number of workers actually connected (a real worker is started and stopped in the test); an unreachable Redis is reported as unavailable, never as zero;
 * the audit reader returns only the declared columns (no before/after/metadata payload); the data-source reader reports the database's own recorded times; every route is administrator-only (403 for a trader, 401 without a
 * session) and validates `limit`. Synthetic users only; the queue used is a unique throwaway name that is obliterated afterwards.
 */
import { randomUUID } from "node:crypto";
import { Queue, Worker } from "bullmq";
import Fastify from "fastify";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { listUsersForAdmin } from "../../../apps/api/src/adminReads";
import { auditTrail, dataSources, queueHealth } from "../../../apps/api/src/adminObservability";
import { collectNotifications } from "../../../apps/api/src/notificationsApi";
import { buildStatus } from "../../../apps/api/src/statusSurface";
import { closeClients, db, owner } from "../support/tradingPipeline";

const redisUrl = process.env["REDIS_URL"] ?? "redis://127.0.0.1:6379";
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(), QNAME = `obs_test_${randomUUID().slice(0, 8)}`;
const tokenFor = async (userId: string): Promise<string> => { const t = newSessionToken(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return t; };
const get = (url: string, token?: string) => app.inject({ method: "GET", url, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });
let adminToken: string, traderToken: string, ownerAdminId = "";
/** step 45 (finding 3): a plain administrator, their trader, another administrator and that administrator's trader */
const scoped = { admin: randomUUID(), own: randomUUID(), otherAdmin: randomUUID(), others: randomUUID() };
const AUDIT_KEYS = ["actorId", "actorType", "at", "chainIndex", "entityId", "entityType", "eventType", "hashPrefix", "id"];

beforeAll(async () => {
  const o = await owner(), adminId = randomUUID(), traderId = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true), ($3, $4, 'x', 'TRADER', true)", [adminId, `${adminId}@example.invalid`, traderId, `${traderId}@example.invalid`]);
  await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'adminObservability.test')", [adminId]); ownerAdminId = adminId; // the platform owner reads the whole trail
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true), ($3, $4, 'x', 'ADMIN', true)", [scoped.admin, `${scoped.admin}@example.invalid`, scoped.otherAdmin, `${scoped.otherAdmin}@example.invalid`]);
  await o.query("insert into users (id, email, password_hash, role, is_active, owner_admin_id) values ($1, $2, 'x', 'TRADER', true, $3), ($4, $5, 'x', 'TRADER', true, $6)", [scoped.own, `${scoped.own}@example.invalid`, scoped.admin, scoped.others, `${scoped.others}@example.invalid`, scoped.otherAdmin]);
  await o.query("commit");
  registerAuthRoutes(app, { auth, admin: {
    listUsers: (who) => listUsersForAdmin(db, who, 1000), status: () => buildStatus({ now: () => new Date(), startedAt: new Date(), statusDir: undefined, pingDatabase: async () => { await db.execute(sql`select 1`); }, pingRedis: undefined, readSafety: async () => ({ tradingEnabled: false, intakeEnabled: true, killSwitchActive: false }) as never, outboxCounts: async () => ({}) }),
    notifications: (limit) => collectNotifications(db, limit), observability: async () => ({ asOf: new Date().toISOString(), queues: await queueHealth(redis, [QNAME]) }), audit: (limit, who) => auditTrail(db, limit, who), dataSources: () => dataSources(db),
  } });
  await app.ready(); [adminToken, traderToken] = [await tokenFor(adminId), await tokenFor(traderId)];
});
afterAll(async () => { await new Queue(QNAME, { connection: redis }).obliterate({ force: true }).catch(() => undefined); await app.close(); await redis.quit().catch(() => undefined); await closeClients(); });

describe("queueHealth (real BullMQ on real Redis)", () => {
  it("an empty queue reports zero counts, zero workers and no job times", async () => {
    const [q] = await queueHealth(redis, [QNAME]); expect(q).toEqual({ name: QNAME, available: true, counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 }, workers: 0, newestJobAt: null, newestFailedAt: null });
  });
  it("a waiting job shows in the counts and the newest-job time; a connected worker is counted, then not once it stops", async () => {
    const queue = new Queue(QNAME, { connection: redis }); await queue.add("probe", { n: 1 }, { jobId: "probe-1", delay: 60_000 }); // delayed, so nothing consumes it
    const [delayed] = await queueHealth(redis, [QNAME]); expect(delayed).toMatchObject({ available: true, counts: { delayed: 1 } }); expect(delayed?.available && delayed.newestJobAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const wconn = new Redis(redisUrl, { maxRetriesPerRequest: null }), worker = new Worker(QNAME, async () => undefined, { connection: wconn }); await worker.waitUntilReady();
    const [withWorker] = await queueHealth(redis, [QNAME]); expect(withWorker?.available && withWorker.workers).toBeGreaterThanOrEqual(1);
    await worker.close(); await wconn.quit(); await new Promise((r) => setTimeout(r, 300));
    const [after] = await queueHealth(redis, [QNAME]); expect(after?.available && after.workers).toBe(0);
    await queue.close();
  });
  it("no Redis connection is reported as unavailable for every queue, never as zero", async () => {
    expect(await queueHealth(undefined, ["a", "b"])).toEqual([{ name: "a", available: false }, { name: "b", available: false }]);
  });
  it("an unreachable Redis is reported as unavailable within the bound, not hung and not zero", async () => {
    const dead = new Redis("redis://127.0.0.1:1", { maxRetriesPerRequest: 1, retryStrategy: () => null, lazyConnect: true, enableOfflineQueue: false }); dead.on("error", () => undefined);
    const t0 = Date.now(); const [q] = await queueHealth(dead, [QNAME], 800); expect(q).toEqual({ name: QNAME, available: false }); expect(Date.now() - t0).toBeLessThan(4000); dead.disconnect();
  });
});

describe("auditTrail and dataSources (real database)", () => {
  it("returns only the declared columns for the newest rows, newest first, and clamps the limit", async () => {
    const r = await auditTrail(db, 5, ownerAdminId); expect(r.limit).toBe(5); expect(r.events.length).toBeGreaterThan(0); expect(r.events.length).toBeLessThanOrEqual(5);
    for (const e of r.events) expect(Object.keys(e).sort()).toEqual(AUDIT_KEYS);
    const times = r.events.map((e) => Date.parse(e.at)); expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect((await auditTrail(db, 9999, ownerAdminId)).limit).toBe(200); expect((await auditTrail(db, 0, ownerAdminId)).limit).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/before_state|after_state|beforeState|afterState|metadata|payload_hash|previous_hash/);
  });
  it("step 45 (D42): another administrator reads only the events they acted in and those by or about their own traders; the platform owner reads them all", async () => {
    const o = await owner(); // written just now, so they are among the newest rows
    for (const [actor, entity] of [[scoped.admin, scoped.own], [scoped.own, scoped.own], [scoped.otherAdmin, scoped.others], [scoped.others, scoped.others], ["scheduler", scoped.others]] as const)
      await o.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values (gen_random_uuid(), 'test.audit_scope', 'user', $1, $2, $3)", [entity, actor === "scheduler" ? "system" : "user", actor]);
    const mine = (await auditTrail(db, 200, scoped.admin)).events.filter((e) => e.eventType === "test.audit_scope");
    expect(mine.map((e) => `${e.actorId}>${e.entityId}`).sort()).toEqual([`${scoped.admin}>${scoped.own}`, `${scoped.own}>${scoped.own}`].sort());
    expect(JSON.stringify((await auditTrail(db, 200, scoped.admin)).events)).not.toContain(scoped.others);
    const all = (await auditTrail(db, 200, ownerAdminId)).events.filter((e) => e.eventType === "test.audit_scope");
    expect(all).toHaveLength(5);
    await expect(auditTrail(db, 5, "x")).rejects.toThrow(/administrator's id/);
  });
  it("reports the database's own recorded times: every section available, ages are whole numbers, a missing source is null (not zero)", async () => {
    const d = await dataSources(db); expect(d.asOf).toMatch(/^\d{4}-/);
    for (const s of [d.telegram, d.intakeOutbox, d.scans]) expect(s.available).toBe(true);
    if (d.telegram.available) { expect(Number.isInteger(d.telegram.messagesLast24h)).toBe(true); expect(d.telegram.lastMessageAt === null).toBe(d.telegram.lastMessageAgeSeconds === null); }
    if (d.intakeOutbox.available) { expect(d.intakeOutbox.pending).toBeGreaterThanOrEqual(0); expect(d.intakeOutbox.oldestPendingAt === null).toBe(d.intakeOutbox.oldestPendingAgeSeconds === null); }
  });
});

describe("the administrator routes", () => {
  const PATHS = ["/admin/notifications", "/admin/observability", "/admin/audit", "/admin/data-sources"];
  it("an administrator gets 200 with the documented shape on each", async () => {
    const n = (await get("/admin/notifications?limit=10", adminToken)).json() as { notifications: Array<{ severity: string }>; unavailableSources: string[] }; expect(Array.isArray(n.notifications)).toBe(true); for (const x of n.notifications) expect(["critical", "warning", "info"]).toContain(x.severity); expect(Array.isArray(n.unavailableSources)).toBe(true);
    const o = (await get("/admin/observability", adminToken)).json() as { queues: Array<{ name: string; available: boolean }> }; expect(o.queues).toEqual([expect.objectContaining({ name: QNAME, available: true })]);
    expect(((await get("/admin/audit?limit=3", adminToken)).json() as { events: unknown[] }).events.length).toBeLessThanOrEqual(3);
    expect(((await get("/admin/data-sources", adminToken)).json() as { telegram: { available: boolean } }).telegram.available).toBe(true);
  });
  it("a trader is refused with 403 and no data; no session or a forged token is 401", async () => {
    for (const p of PATHS) { const t = await get(p, traderToken); expect(t.statusCode, p).toBe(403); expect(t.body, p).not.toMatch(/queues|events|notifications|telegram/); expect((await get(p)).statusCode, p).toBe(401); expect((await get(p, "tws_" + "z".repeat(43))).statusCode, p).toBe(401); }
  });
  it("limit is validated (a whole number from 1 to 200) on the audit and notification routes, and the routes accept GET only", async () => {
    for (const p of ["/admin/audit", "/admin/notifications"]) for (const bad of ["0", "201", "abc", "1.5", "-1"]) expect((await get(`${p}?limit=${bad}`, adminToken)).statusCode, `${p}?limit=${bad}`).toBe(422);
    for (const p of PATHS) expect((await app.inject({ method: "POST", url: p, headers: { authorization: `Bearer ${adminToken}` }, payload: {} })).statusCode, p).toBeGreaterThanOrEqual(400);
  });
});
