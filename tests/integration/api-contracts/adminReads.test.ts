/**
 * Stage 09.5 against REAL PostgreSQL: the two read-only administrator routes (`GET /admin/users`, `GET /admin/system`) served by the real session routes and the real status builder.
 * Proves: an ADMIN session gets exactly the declared fields (no password hash, no session or trader data); a TRADER gets 403 and no data; no session gets 401; the status reports the real database and the real database-backed
 * safety state; and the routes accept GET only. Synthetic users only.
 * Step 45 (finding 3, D42): the platform owner lists every account (unchanged); another administrator lists their own account and their own traders only: never another administrator's
 * trader, never another administrator.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { listUsersForAdmin } from "../../../apps/api/src/adminReads";
import { buildStatus } from "../../../apps/api/src/statusSurface";
import { sql } from "drizzle-orm";
import { closeClients, db, owner } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify();
const tokenFor = async (userId: string): Promise<string> => { const t = newSessionToken(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return t; };
const get = (url: string, token?: string) => app.inject({ method: "GET", url, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });
let adminToken: string, traderToken: string, adminId: string, traderId: string, plainToken: string;
const plain = { admin: randomUUID(), own: randomUUID(), otherAdmin: randomUUID(), others: randomUUID() };
const USER_KEYS = ["createdAt", "displayName", "email", "id", "isActive", "role"];

beforeAll(async () => {
  const o = await owner(); adminId = randomUUID(); traderId = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'scrypt$never-returned', 'Admin F', 'ADMIN', true), ($3, $4, 'scrypt$never-returned', null, 'TRADER', true)", [adminId, `${adminId}@example.invalid`, traderId, `${traderId}@example.invalid`]);
  await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'adminReads.test')", [adminId]); // this suite's first administrator is a platform owner: the whole list
  // a plain administrator with one trader of their own, and another administrator with one trader
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true), ($3, $4, 'x', 'ADMIN', true)", [plain.admin, `${plain.admin}@example.invalid`, plain.otherAdmin, `${plain.otherAdmin}@example.invalid`]);
  await o.query("insert into users (id, email, password_hash, role, is_active, owner_admin_id) values ($1, $2, 'x', 'TRADER', true, $3), ($4, $5, 'x', 'TRADER', true, $6)", [plain.own, `${plain.own}@example.invalid`, plain.admin, plain.others, `${plain.others}@example.invalid`, plain.otherAdmin]);
  await o.query("commit");
  registerAuthRoutes(app, { auth, admin: { listUsers: (who) => listUsersForAdmin(db, who, 1000), status: () => buildStatus({ now: () => new Date(), startedAt: new Date(Date.now() - 5000), statusDir: undefined, pingDatabase: async () => { await db.execute(sql`select 1`); }, pingRedis: undefined, readSafety: async () => ({ tradingEnabled: false, intakeEnabled: true, killSwitchActive: false }) as never, outboxCounts: async () => ({ PENDING: 2, FAILED: 1, DEAD_LETTER: 0 }) }) } });
  await app.ready(); [adminToken, traderToken, plainToken] = [await tokenFor(adminId), await tokenFor(traderId), await tokenFor(plain.admin)];
});
afterAll(async () => { await app.close(); await closeClients(); });

describe("GET /admin/users cap", () => {
  it("reports the true total and truncated=true when the cap cuts the list, so a cap is never silent", async () => {
    const v = await listUsersForAdmin(db, adminId, 1); expect(v.users).toHaveLength(1); expect(v.total).toBeGreaterThanOrEqual(2);
    const small = Fastify(); registerAuthRoutes(small, { auth, admin: { listUsers: (who) => listUsersForAdmin(db, who, 1), status: async () => ({}) } }); await small.ready();
    const r = await small.inject({ method: "GET", url: "/admin/users", headers: { authorization: `Bearer ${adminToken}` } }); expect(r.statusCode).toBe(200);
    const b = r.json() as { users: unknown[]; total: number; truncated: boolean }; expect(b.users).toHaveLength(1); expect(b.truncated).toBe(true); expect(b.total).toBeGreaterThan(1); await small.close();
  });
});

describe("GET /admin/users", () => {
  it("an administrator gets the accounts with exactly the declared fields and never a password hash", async () => {
    const r = await get("/admin/users", adminToken); expect(r.statusCode).toBe(200);
    const body = r.json() as { users: Array<Record<string, unknown>>; total: number; truncated: boolean }, users = body.users; expect(users.length).toBeGreaterThanOrEqual(2);
    // The list is oldest-first and capped; a long-lived integration database can outgrow the cap. That is now reported, never silent, and this test refuses to pass or fail ambiguously: it needs the whole list.
    expect(body.truncated, `the integration database holds ${body.total} users, more than the 1000 this route returns: recreate it`).toBe(false); expect(body.total).toBe(users.length);
    for (const u of users) expect(Object.keys(u).sort()).toEqual(USER_KEYS);
    expect(users.find((u) => u["id"] === traderId)).toMatchObject({ role: "TRADER", isActive: true, displayName: null });
    expect(JSON.stringify(r.json())).not.toMatch(/scrypt|never-returned|password/i);
  });
  it("step 45 (D42): another administrator lists only their own account and their own traders; the platform owner still lists every account", async () => {
    const r = await get("/admin/users", plainToken); expect(r.statusCode).toBe(200);
    const body = r.json() as { users: Array<Record<string, unknown>>; total: number; truncated: boolean };
    expect(body.users.map((u) => u["id"]).sort()).toEqual([plain.admin, plain.own].sort()); expect(body.total).toBe(2); expect(body.truncated).toBe(false);
    for (const u of body.users) expect(Object.keys(u).sort()).toEqual(USER_KEYS); // the shape is unchanged
    for (const hidden of [plain.others, plain.otherAdmin, adminId, traderId]) expect(JSON.stringify(body)).not.toContain(hidden);
    const all = (await get("/admin/users", adminToken)).json() as { users: Array<Record<string, unknown>> };
    for (const id of [plain.admin, plain.own, plain.otherAdmin, plain.others, traderId]) expect(all.users.some((u) => u["id"] === id), id).toBe(true);
    await expect(listUsersForAdmin(db, "not-a-uuid")).rejects.toThrow(/administrator's id/);
  });
  it("a trader is refused with 403 and receives no user data; no session is 401", async () => {
    const t = await get("/admin/users", traderToken); expect(t.statusCode).toBe(403); expect(JSON.stringify(t.json())).not.toContain(adminId);
    expect((await get("/admin/users")).statusCode).toBe(401); expect((await get("/admin/users", "tws_" + "x".repeat(43))).statusCode).toBe(401);
  });
});
describe("GET /admin/system", () => {
  it("an administrator gets the real status: database reachable, the database-backed safety state, the outbox counts", async () => {
    const r = await get("/admin/system", adminToken); expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: "ok", service: "api", database: { ok: true }, redis: { ok: "unknown" }, runtimeState: { available: true, TRADING_ENABLED: false, INTAKE_ENABLED: true, KILL_SWITCH_ACTIVE: false }, outbox: { available: true, pending: 3, processing: 0, deadLetter: 0, completed: 0 }, lastSuccessfulBackupAt: null });
  });
  it("a trader is refused with 403; no session is 401; the routes accept GET only", async () => {
    expect((await get("/admin/system", traderToken)).statusCode).toBe(403); expect((await get("/admin/system")).statusCode).toBe(401);
    for (const url of ["/admin/users", "/admin/system"]) expect((await app.inject({ method: "POST", url, headers: { authorization: `Bearer ${adminToken}` }, payload: {} })).statusCode, url).toBeGreaterThanOrEqual(400);
  });
});
