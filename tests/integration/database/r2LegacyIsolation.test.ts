/**
 * R2 closure, decision D-R2-1: the legacy operator book behind its own database role. REAL PostgreSQL, the REAL role scripts (runtime app-role.sql, system app-role.sql + system-role.sql, authentication
 * auth-role.sql, platform platform-role.sql) and the REAL API (buildApp) with each pool under its own role. Traders A and B are real users with real sessions.
 * Categories: [BOUNDARY] each role's start-up boundary check; [DATABASE] what each role can reach; [HTTP] the two credential classes never cross; [AUDIT] every state-changing platform operation leaves an
 * audit row in the same transaction; [ADMIN] the admin session's legacy feed reads through the platform role.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/index";
import { registerAdminRoutes } from "../../../apps/api/src/adminApi";
import { checkApiRoleBoundary, LEGACY_OPERATOR_BOOK } from "../../../packages/audit-chain/src/index";
import { DEFAULT_SCRYPT, hashPassword } from "../../../packages/auth/src/index";
import { setPaperSwitch } from "../../../packages/paper/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { memoryOutbox } from "../../support/memoryOutbox";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";

const sfx = randomBytes(3).toString("hex");
const R = { app: `r2i_app_${sfx}`, sys: `r2i_sys_${sfx}`, auth: `r2i_auth_${sfx}`, plat: `r2i_plat_${sfx}` };
const KEY = `svc-${randomBytes(16).toString("hex")}`, ADMIN_KEY = `adm-${randomBytes(24).toString("hex")}`, PW = "Correct-horse-battery-staple-9";
let o: pg.Client, app: FastifyInstance, pools: Array<{ pool: pg.Pool }> = [], platDb: ReturnType<typeof dbAs>;
const U: Record<string, { id: string; email: string; token: string }> = {};
const allow = { consume: async () => ({ outcome: "allowed" as const, remaining: 1000, source: "local" as const }) };
const call = async (method: "GET" | "POST", url: string, bearer?: string, body?: unknown) => app.inject({ method, url, headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });
const roleOf: Record<string, string> = {};
async function mkUser(key: string, role: "TRADER" | "ADMIN"): Promise<void> {
  const id = randomUUID(), email = `${key}-${sfx}@r2legacy.example`;
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, $3, $4, true)", [id, email, await hashPassword(PW, DEFAULT_SCRYPT), role]); await o.query("commit");
  const token = "tws_" + randomBytes(32).toString("base64url");
  await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(token).digest("hex")]);
  U[key] = { id, email, token }; roleOf[key] = role;
}
async function as<T>(role: string, fn: (q: pg.Client) => Promise<T>, bindToken?: string): Promise<T> {
  await o.query("begin");
  try { await o.query(`set local session authorization ${role}`); if (bindToken) await o.query("select twins_bind_session($1)", [bindToken]); return await fn(o); } finally { await o.query("rollback"); }
}
const code = async (q: pg.Client, text: string, args: unknown[] = []): Promise<string | null> => { await q.query("savepoint s"); try { await q.query(text, args); await q.query("release savepoint s"); return null; } catch (e) { await q.query("rollback to savepoint s"); return (e as { code?: string }).code ?? "error"; } };
const asPool = (role: string) => ({ query: async (text: string, params?: unknown[]) => as(role, (q) => q.query(text, params)) });
/** Every route registered with the shared service key or the admin key (apps/api/src/index.ts), with a method and a concrete URL. */
const PLATFORM_ROUTES: Array<["GET" | "POST", string]> = [
  ["GET", "/risk/decisions"], ["GET", "/risk/approvals"], ["GET", `/risk/decisions/${randomUUID()}/summary`], ["GET", `/risk/decisions/${randomUUID()}/approval-eligibility`], ["POST", `/risk/decisions/${randomUUID()}/approval-card`],
  ["POST", `/risk/decisions/${randomUUID()}/approval`], ["GET", `/risk/decisions/${randomUUID()}/decision-card`], ["GET", `/risk/decisions/${randomUUID()}/intelligence`], ["GET", "/agents/status"], ["GET", "/notifications"],
  ["GET", "/system/config"], ["GET", "/paper/status"], ["GET", "/paper/summary"], ["GET", "/paper/positions"], ["GET", "/paper/outcomes"], ["GET", "/paper/outcomes/stats"], ["GET", "/paper/readiness"],
  ["GET", "/intake/status"], ["GET", "/telegram/channels"], ["GET", "/telegram/claims"], ["GET", "/news/telegram"], ["GET", "/intelligence/source?label=x"], ["POST", "/intelligence/estimate"],
  ["GET", `/signals/${randomUUID()}/validation`], ["GET", `/options-claims/${randomUUID()}`], ["GET", "/health/status"],
];

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.auth, ["auth"]); await roleFromScripts(o, R.plat, ["platform"]);
  await mkUser("a", "TRADER"); await mkUser("b", "TRADER"); await mkUser("adm", "ADMIN");
  configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 });
  const appDb = dbAs(R.app, 4), authDb = dbAs(R.auth, 3); platDb = dbAs(R.plat, 3); pools = [appDb, authDb, platDb];
  app = await buildApp({ apiKey: KEY, telegramWebhookSecret: "itest-webhook-secret-0123456789", intakeOutbox: memoryOutbox(), telegramQueue: { add: async () => ({ id: "x" }) } as never,
    db: appDb.db, authDb: authDb.db, platformDb: platDb.db, rateLimiter: allow, logger: false });
}, 120_000);
afterAll(async () => { await app?.close(); for (const p of pools) await p.pool.end().catch(() => undefined); await dropRoles(o, Object.values(R)); await o.end(); });

describe("[BOUNDARY] every role passes exactly its own start-up boundary check", () => {
  it("runtime, system, authentication and platform: no problem codes (the same check the API runs before listening)", async () => {
    expect(await checkApiRoleBoundary(asPool(R.app), "api_runtime")).toEqual([]);
    expect(await checkApiRoleBoundary(asPool(R.sys), "system")).toEqual([]);
    expect(await checkApiRoleBoundary(asPool(R.auth), "auth")).toEqual([]);
    expect(await checkApiRoleBoundary(asPool(R.plat), "platform")).toEqual([]);
  });
  it("the check is not vacuous: the runtime role judged as a platform role, and the platform role judged as the runtime role, both fail", async () => {
    expect(await checkApiRoleBoundary(asPool(R.app), "platform")).toContain("cannot_execute:twins_record_risk_approval");
    const p = await checkApiRoleBoundary(asPool(R.plat), "api_runtime");
    expect(p).toEqual(expect.arrayContaining(["can_access:risk_decisions", "can_access:risk_approvals", "can_execute:twins_record_risk_approval"]));
  });
});

describe("[DATABASE] who can reach the operator book", () => {
  it("trader A and trader B, through the real runtime role bound by their own sessions, are refused every operator-book table (42501)", async () => {
    for (const who of ["a", "b"]) await as(R.app, async (q) => {
      for (const t of LEGACY_OPERATOR_BOOK) expect(await code(q, `select 1 from "${t}" limit 1`), `${who} ${t}`).toBe("42501");
      for (const s of ["select twins_record_risk_approval(gen_random_uuid(), null, 'REJECT', 'operator:x', '{}'::jsonb, 'r', null)", "select * from twins_research_assessment(null, null, 1)", "select twins_paper_set_switch(false, 'service:x', 'reason x')"]) expect(await code(q, s), `${who} ${s}`).toBe("42501");
    }, U[who]!.token);
  });
  it("the platform role reads the book but writes only an approval card and audit rows, and reaches NO user-owned or row-level-secured table", async () => {
    await as(R.plat, async (q) => {
      for (const t of ["risk_decisions", "risk_approvals", "risk_approval_cards", "paper_trades", "paper_outcomes", "circuit_breaker_events", "agent_runs"]) expect(await code(q, `select 1 from "${t}" limit 1`), t).toBeNull();
      for (const s of ["update risk_decisions set status = status", "update paper_trades set state = state", "delete from risk_approval_cards", "insert into risk_approvals (id) values (gen_random_uuid())", "insert into paper_trades (id) values (gen_random_uuid())"]) expect(await code(q, s), s).toBe("42501");
      for (const t of ["accounts", "user_decisions", "paper_positions", "paper_orders", "integration_credentials", "user_sessions", "users", "risk_control_events", "ai_task_runs", "claim_reviews", "approval_bot_state"]) expect(await code(q, `select 1 from "${t}" limit 1`), t).toBe("42501");
      for (const s of ["select twins_bind_session('tws_x')", "select twins_bind_system_user(gen_random_uuid())"]) expect(await code(q, s), s).toBe("42501");
    });
    const r = (await o.query("select rolsuper, rolbypassrls, (select count(*)::int from pg_auth_members m where m.member = r.oid) memberships from pg_roles r where rolname = $1", [R.plat])).rows[0];
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false, memberships: 0 });
  });
  it("the worker's system role keeps the legacy cycle's privileges (it writes the book); the authentication role holds none of it", async () => {
    for (const [t, priv, can] of [["risk_decisions", "INSERT", true], ["paper_trades", "UPDATE", true], ["agent_runs", "INSERT", true], ["risk_approvals", "INSERT", false], ["risk_approvals", "SELECT", true], ["claim_reviews", "SELECT", false]] as const)
      expect((await o.query("select has_table_privilege($1, $2, $3) x", [R.sys, t, priv])).rows[0].x, `${t} ${priv}`).toBe(can);
    for (const t of LEGACY_OPERATOR_BOOK) expect((await o.query("select has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE') x", [R.auth, t])).rows[0].x, t).toBe(false);
  });
});

describe("[HTTP] the two credential classes never cross (real API, real roles)", () => {
  it("trader A's and trader B's session tokens are refused (401) on EVERY platform route; the service key works on them", async () => {
    for (const [m, url] of PLATFORM_ROUTES) {
      for (const who of ["a", "b"]) { const r = await call(m, url, U[who]!.token, m === "POST" ? {} : undefined); expect(r.statusCode, `${who} ${m} ${url}`).toBe(401); }
      const s = await call(m, url, KEY, m === "POST" ? {} : undefined); expect(s.statusCode, `service key ${m} ${url}`).not.toBe(401); expect(s.statusCode, `service key ${m} ${url}`).toBeLessThan(500);
    }
  }, 60_000);
  it("the service key is not a session: refused (401) on trader and admin session routes", async () => {
    for (const url of ["/auth/me", "/accounts", "/decisions", "/execution/positions", "/approvals", "/admin/users", "/admin/notifications"]) expect((await call("GET", url, KEY)).statusCode, url).toBe(401);
  });
  it("no trader session route returns any operator-book field", async () => {
    for (const url of ["/accounts", "/decisions", "/approvals", "/execution/orders", "/execution/positions", "/portfolio", "/risk/controls"]) {
      const r = await call("GET", url, U["a"]!.token); expect(r.statusCode, url).toBeLessThan(500);
      expect(r.body, url).not.toMatch(/risk_decision|riskDecisionId|paper_trade|operator:|approval_card/i);
    }
  });
});

describe("[AUDIT] every state-changing platform operation is audited in its own transaction, with codes only", () => {
  it("an approve attempt through the service key records its outcome; a refused one is audited too, and nothing secret or free-text reaches the row", async () => {
    const id = randomUUID(), before = Number((await o.query("select count(*) n from audit_events where event_type = 'legacy.risk_approval_requested'")).rows[0].n);
    const r = await call("POST", `/risk/decisions/${id}/approval`, KEY, { action: "REJECT", actor: "operator:itest", reason: "free text that must not be copied" });
    expect(r.statusCode).toBe(409); expect(r.json()).toEqual({ outcome: "refused", reason: "decision_not_found" });
    const rows = (await o.query("select entity_type, entity_id, actor_type::text, actor_id, metadata from audit_events where event_type = 'legacy.risk_approval_requested' and entity_id = $1", [id])).rows;
    expect(rows).toEqual([{ entity_type: "risk_decision", entity_id: id, actor_type: "system", actor_id: "platform:service_key", metadata: { action: "REJECT", outcome: "refused", reason: "decision_not_found" } }]);
    expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${KEY}|free text`));
    expect(Number((await o.query("select count(*) n from audit_events where event_type = 'legacy.risk_approval_requested'")).rows[0].n)).toBe(before + 1);
  });
  it("the paper switch through the admin key is audited with the requested state and the door's outcome (the admin route on the platform role)", async () => {
    const a = Fastify(); registerAdminRoutes(a, { db: platDb.db, adminAuthorized: (h) => h === `Bearer ${ADMIN_KEY}` });
    try {
      const before = Number((await o.query("select count(*) n from audit_events where event_type = 'legacy.paper_switch_requested'")).rows[0].n);
      const r = await a.inject({ method: "POST", url: "/admin/paper/switch", headers: { authorization: `Bearer ${ADMIN_KEY}`, "content-type": "application/json" }, payload: JSON.stringify({ enabled: false, actor: "operator:itest", reason: "R2 closure audit check" }) });
      expect(r.statusCode).toBeLessThan(300);
      const last = (await o.query("select actor_id, metadata from audit_events where event_type = 'legacy.paper_switch_requested' order by chain_index desc limit 1")).rows[0];
      expect(last).toEqual({ actor_id: "platform:admin_key", metadata: { requested: false, outcome: r.json().outcome } });
      expect(Number((await o.query("select count(*) n from audit_events where event_type = 'legacy.paper_switch_requested'")).rows[0].n)).toBe(before + 1);
      expect((await a.inject({ method: "POST", url: "/admin/paper/switch", headers: { authorization: `Bearer ${U["adm"]!.token}`, "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(401); // an admin SESSION is not the admin key
    } finally { await a.close(); await setPaperSwitch(o as never, { enabled: false, actor: "service:test", reason: "restore OFF" }).catch(() => undefined); }
  });
});

describe("[ADMIN] the admin session's legacy feed", () => {
  it("an ADMIN session reads the merged notifications (operator book included) through the platform role; a trader session is refused", async () => {
    const r = await call("GET", "/admin/notifications?limit=10", U["adm"]!.token); expect(r.statusCode).toBe(200);
    expect(r.json().unavailableSources).toEqual([]); // every source, the operator book's approvals and paper trades included, was readable by the platform role
    expect((await call("GET", "/admin/notifications?limit=10", U["a"]!.token)).statusCode).toBe(403);
  });
});
