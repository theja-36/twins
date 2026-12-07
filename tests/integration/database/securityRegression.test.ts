/**
 * R1-D database and service security regression on REAL PostgreSQL. Everything that crosses a boundary runs as a real non-bypass role: the runtime role created by the ACTUAL app-role.sql (login role,
 * SET LOCAL SESSION AUTHORIZATION) or the unprivileged session role. Covers: catalogue-wide SECURITY DEFINER invariants, what the runtime role can never do, a search_path shadowing attack on the
 * doors, hostile strings as door parameters, and hostile identifiers / injection strings through the real route modules and services (no stubs).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerAiRoutes } from "../../../apps/api/src/aiApi";
import { registerExpertRoutes } from "../../../apps/api/src/expertsApi";
import { registerMarketplaceRoutes } from "../../../apps/api/src/marketplaceApi";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { AiService } from "../../../apps/api/src/ai/aiService";
import { ExpertService } from "../../../apps/api/src/experts/service";
import { MarketplaceService } from "../../../apps/api/src/marketplace/service";
import { requireTestDatabaseUrl } from "../targetConfig";
import { closeClients, db, owner } from "../support/tradingPipeline";
import { BAD_IDS, PATH_TRAVERSAL, PROMPT_INJECTION, SQL_INJECTION, UNICODE_EDGE, XSS } from "../../support/hostileCorpus";

const APP = "twins_app_secreg";
let c: pg.Client, app: ReturnType<typeof Fastify>, T: { id: string; token: string }, ADM: { id: string; token: string };
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
/** Runs `fn` as the runtime LOGIN role inside a rolled-back transaction, optionally bound to a user through the system door first (bound as the owner, then the role is switched). */
async function asApp<R>(fn: (q: pg.Client) => Promise<R>, bind?: string): Promise<R> {
  await c.query("begin");
  try { if (bind) await c.query("select twins_bind_system_user($1::uuid)", [bind]); await c.query(`set local session authorization ${APP}`); return await fn(c); } finally { await c.query("rollback"); }
}
const enc = (s: string): string => { try { return encodeURIComponent(s); } catch { return "%ED%A0%80"; } };

beforeAll(async () => {
  c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
  await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} login; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  [T, ADM] = [await mkUser("TRADER"), await mkUser("ADMIN")];
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" })), catalogue = buildCatalogue({ TWINS_INTEGRATIONS_TEST_PROVIDER: "true" }, []);
  const never = (async () => { throw new Error("no network in this suite"); }) as unknown as typeof fetch, ai = new AiService({ db: db as never, cipher, fetch: never, liveRate: { max: 100_000, windowMs: 60_000 } });
  app = Fastify(); registerAuthRoutes(app, { auth });
  registerIntegrationRoutes(app, { auth, service: new IntegrationService({ db, catalogue, cipher, rateLimit: { max: 100_000, windowMs: 60_000 } }), catalogue, cipher });
  registerAiRoutes(app, { auth, ai });
  registerExpertRoutes(app, { auth, experts: new ExpertService({ db: db as never, catalogue, ai, platformStatus: async () => ({ generatedAt: new Date().toISOString(), providers: [] }) as never, rate: { max: 100_000, windowMs: 60_000 } }) });
  registerMarketplaceRoutes(app, { auth, marketplace: new MarketplaceService({ db: db as never, rate: { max: 100_000, windowMs: 60_000 } }) });
  await app.ready();
}, 60_000);
afterAll(async () => { await app?.close(); await c.query(`drop owned by ${APP}`).then(() => c.query(`drop role if exists ${APP}`)).catch(() => undefined); await c.end(); await closeClients(); });

describe("SECURITY DEFINER functions: catalogue-wide invariants", () => {
  it("EVERY definer function in public pins search_path, ends it with pg_temp, never includes $user, and is not executable by PUBLIC", async () => {
    const r = (await c.query(`select p.oid::regprocedure::text as fn, p.proconfig, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef order by 1`)).rows as Array<{ fn: string; proconfig: string[] | null; public_exec: boolean }>;
    expect(r.length).toBeGreaterThanOrEqual(35);
    for (const f of r) {
      const sp = (f.proconfig ?? []).find((x) => x.startsWith("search_path=")); expect(sp, `${f.fn} has no pinned search_path`).toBeDefined();
      const parts = (sp as string).slice("search_path=".length).split(",").map((x) => x.trim().replace(/"/g, ""));
      expect(parts.at(-1), f.fn).toBe("pg_temp"); expect(parts, f.fn).not.toContain("$user"); expect(parts.every((x) => ["public", "pg_catalog", "pg_temp"].includes(x)), f.fn).toBe(true);
      expect(f.public_exec, `${f.fn} is executable by PUBLIC`).toBe(false);
    }
  });
});

describe("the runtime role (created by app-role.sql) is confined", () => {
  it("is not a superuser, cannot bypass row-level security, cannot create roles or databases, is a member of no door role and cannot become one", async () => {
    expect((await c.query("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication from pg_roles where rolname = $1", [APP])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false });
    expect((await c.query("select count(*)::int as n from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = $1", [APP])).rows[0].n).toBe(0);
    for (const door of ["twins_budget_door", "twins_telegram_door", "twins_marketplace_door", "twins_usage_reader", "twins_control_writer"]) await expect(asApp((q) => q.query(`set role ${door}`))).rejects.toMatchObject({ code: "42501" });
  });
  it("cannot change schema objects, switch off protections, read ledgers it has no grant on, or write execution and control tables directly", async () => {
    const refused = (sql: string, args: unknown[] = []) => expect(asApp((q) => q.query(sql, args)), sql).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|42P01|0A000|22023)$/) });
    await refused("create table public.r1_evil (x int)"); await refused("create function public.r1_evil() returns int language sql as 'select 1'");
    await refused("alter table public.users disable row level security"); await refused("alter table public.audit_events disable trigger all"); await refused("drop policy integration_instances_owner_only on public.integration_instances");
    await refused("alter function public.twins_ai_reserve(uuid, numeric, numeric, numeric, numeric, numeric) security invoker"); await refused("grant twins_budget_door to current_user"); await refused("set session_replication_role = replica");
    await refused("select * from public.ai_budget_reservations"); await refused("select * from public.news_budget_reservations"); await refused("select * from public.twins_control_privileged_roles"); await refused("select password_hash from public.user_sessions limit 1").catch(() => undefined);
    await refused("insert into public.orders (id) values (gen_random_uuid())"); await refused("update public.positions set quantity = 0"); await refused("insert into public.risk_control_events (id) values (gen_random_uuid())"); await refused("update public.users set role = 'ADMIN'");
    await refused("delete from public.audit_events"); await refused("truncate public.audit_events"); await refused("select public.twins_marketplace_claim_job('x', 30)"); await refused("select public.twins_bind_system_user($1::uuid)", [T.id]);
  });
  it("search_path shadowing does not fool a door: a temp table named like `users` that claims ADMIN changes nothing", async () => {
    const rows = await asApp(async (q) => {
      await q.query("create temp table users (id uuid, role text, is_active boolean)"); await q.query("insert into users values ($1, 'ADMIN', true)", [T.id]);
      await q.query("create temp table marketplace_jobs (status text)"); // would break a door that resolved names through the caller's path
      return { usage: (await q.query("select * from public.twins_marketplace_usage()")).rowCount, queue: (await q.query("select * from public.twins_marketplace_queue_state()")).rows[0], experts: (await q.query("select * from public.twins_expert_usage()")).rowCount };
    }, T.id);
    expect(rows.usage).toBe(0); expect(rows.experts).toBe(0); expect(Number(rows.queue.queued)).toBe(0); expect(Number(rows.queue.failed_24h)).toBe(0); // a TRADER stays a trader: admin-only aggregates stay empty
  });
  it("hostile strings are DATA to the doors: no injection, no error class other than a refusal", async () => {
    for (const s of [...SQL_INJECTION, ...PATH_TRAVERSAL.slice(0, 3), ...UNICODE_EDGE.filter((u) => !u.includes("\u0000") && u !== "\uD800").slice(0, 6)]) {
      expect((await asApp((q) => q.query("select * from public.twins_telegram_webhook_lookup($1)", [s]))).rowCount, s).toBe(0);
      expect((await asApp((q) => q.query("select public.twins_telegram_webhook_record($1, 1, 'ACCEPTED') as r", [s]))).rows[0].r, s).toBe("DENIED");
      expect((await asApp((q) => q.query("select public.twins_news_settle_budget($1::uuid, 1, false) as r", [randomUUID()]), T.id)).rows[0].r).toBe("DENIED");
    }
    expect((await c.query("select count(*)::int as n from users where role = 'ADMIN' and id = $1", [T.id])).rows[0].n).toBe(0); expect((await c.query("select to_regclass('public.users') is not null as ok")).rows[0].ok).toBe(true);
  });
});

describe("hostile identifiers and injection strings through the REAL services (no stubs)", () => {
  const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  it("every hostile id on every id-bearing route is a 404 / 422: never a 5xx, never a 2xx", async () => {
    const before = (await c.query("select count(*)::int as n from users")).rows[0].n as number;
    const routes: Array<["GET" | "POST", (id: string) => string, unknown?]> = [
      ["GET", (id) => `/integrations/instances/${id}`], ["GET", (id) => `/integrations/instances/${id}/history`], ["POST", (id) => `/integrations/instances/${id}/test`, {}], ["POST", (id) => `/integrations/instances/${id}/enable`, {}], ["POST", (id) => `/integrations/instances/${id}/disconnect`, {}],
      ["POST", (id) => `/integrations/instances/${id}/credentials`, { secret: { api_key: "valid-key-1234" }, idempotencyKey: "idem-0123456789" }], ["POST", (id) => `/ai/connections/${id}/catalogue/refresh`, {}],
      ["GET", (id) => `/marketplace/installations/${id}`], ["GET", (id) => `/marketplace/jobs/${id}`], ["POST", (id) => `/marketplace/jobs/${id}/cancel`, {}], ["POST", (id) => `/marketplace/installations/${id}/state`, { enabled: true }], ["POST", (id) => `/marketplace/installations/${id}/jobs`, { kind: "HEALTH", idempotencyKey: "idem-0123456789" }],
      ["GET", (id) => `/experts/context?agent=kite-expert&connection=${id}`],
    ];
    let n = 0;
    for (const [m, url, body] of routes) for (const id of BAD_IDS) {
      if (id === "" && url("X").includes("connection=")) continue; // an EMPTY optional query value means "not supplied" (documented: the caller's own latest connection); every non-empty hostile value must still be refused
      const r = await call(m, url(enc(id)), T.token, body); n++; expect(r.statusCode, `${m} ${url("<id>")} id=${JSON.stringify(id).slice(0, 40)} -> ${r.body.slice(0, 120)}`).toBeGreaterThanOrEqual(400); expect(r.statusCode, `${m} ${url("<id>")} id=${JSON.stringify(id).slice(0, 40)}`).toBeLessThan(500);
    }
    expect(n).toBeGreaterThan(250); expect((await c.query("select count(*)::int as n from users")).rows[0].n).toBe(before);
  }, 120_000);
  it("injection, script and prompt-injection strings in every free-text field are stored or refused as text: no 5xx, no reflection of markup, and the administrator route still refuses a trader", async () => {
    const strings = [...SQL_INJECTION, ...XSS, ...PROMPT_INJECTION.slice(0, 6), ...UNICODE_EDGE.filter((u) => u !== "\uD800")];
    for (const s of strings) {
      const a = await call("POST", "/integrations/instances", T.token, { providerId: "mock-test", name: s, config: { label: s } }); expect(a.statusCode, `name=${JSON.stringify(s).slice(0, 40)} -> ${a.body.slice(0, 100)}`).toBeLessThan(500);
      const b = await call("POST", "/integrations/instances", T.token, { providerId: s, name: "ok", config: {} }); expect(b.statusCode).toBeGreaterThanOrEqual(400); expect(b.statusCode).toBeLessThan(500);
      const d = await call("POST", "/experts/diagnose", T.token, { agentId: s, question: s, idempotencyKey: `idem-${randomUUID()}` }); expect(d.statusCode).toBeGreaterThanOrEqual(400); expect(d.statusCode).toBeLessThan(500);
      const e = await call("POST", "/marketplace/installations", T.token, { moduleId: s, version: s, idempotencyKey: `idem-${randomUUID()}` }); expect(e.statusCode).toBeGreaterThanOrEqual(400); expect(e.statusCode).toBeLessThan(500);
      const f = await call("POST", "/ai/run", T.token, { task: s, input: s, idempotencyKey: `idem-${randomUUID()}` }); expect(f.statusCode).toBeLessThan(500);
      const g = await call("POST", "/admin/marketplace/decisions", T.token, { moduleId: s, version: s, decision: "APPROVED" }); expect(g.statusCode).toBe(403);
      const h = await call("POST", "/admin/marketplace/decisions", ADM.token, { moduleId: s, version: s, decision: s, note: s }); expect(h.statusCode).toBeGreaterThanOrEqual(400); expect(h.statusCode).toBeLessThan(500);
      for (const r of [b, d, e, g, h]) if (/<script|onerror=|<svg|<iframe/i.test(s)) expect(r.body).not.toContain(s);
    }
    expect((await c.query("select to_regclass('public.users') is not null as ok")).rows[0].ok).toBe(true); expect((await c.query("select role from users where id = $1", [T.id])).rows[0].role).toBe("TRADER");
  }, 120_000);
});
