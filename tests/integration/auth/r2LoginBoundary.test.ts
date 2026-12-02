/**
 * R2 closure, decision D-R2-4: the login database boundary, on REAL PostgreSQL with the REAL roles of infrastructure/staging (app-role.sql runtime, app-role.sql + system-role.sql system, auth-role.sql
 * authentication, platform-role.sql platform, approval-bot-role.sql bot) and the REAL API (buildApp) running each of its three pools as its own role. Every role is NOSUPERUSER / NOBYPASSRLS.
 * Categories: [CATALOGUE] the doors and the door role; [RUNTIME] no other role can reach the hash; [DOOR] the credential door cannot enumerate; [HTTP] sign-in, failure, inactive, rehash, concurrency
 * and password change through the real routes; [SET-PASSWORD] only the bound user's own change.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/index";
import { DEFAULT_SCRYPT, hashPassword, needsRehash, verifyPassword } from "../../../packages/auth/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { memoryOutbox } from "../../support/memoryOutbox";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";

const sfx = randomBytes(3).toString("hex");
const R = { app: `r2l_app_${sfx}`, sys: `r2l_sys_${sfx}`, auth: `r2l_auth_${sfx}`, plat: `r2l_plat_${sfx}`, bot: `r2l_bot_${sfx}` };
const PW = "Correct-horse-battery-staple-9", PW_NEW = "An-entirely-different-passphrase-7", LEGACY = { N: 2 ** 15, r: 8, p: 1 };
let o: pg.Client, app: FastifyInstance, pools: Array<{ pool: pg.Pool }> = [];
const U: Record<string, { id: string; email: string }> = {};
const allow = { consume: async () => ({ outcome: "allowed" as const, remaining: 1000, source: "local" as const }) };
const call = async (method: "GET" | "POST", url: string, token?: string, body?: unknown) => app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });
const login = async (email: string, password: string) => call("POST", "/auth/login", undefined, { email, password });
const hashOf = async (id: string): Promise<string> => (await o.query("select password_hash from users where id = $1", [id])).rows[0].password_hash as string;
async function mkUser(key: string, role: "TRADER" | "ADMIN", hash: string, active = true): Promise<void> {
  const id = randomUUID(), email = `${key}-${sfx}@r2login.example`;
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, $3, $4, $5)", [id, email, hash, role, active]); await o.query("commit");
  U[key] = { id, email };
}
async function as<T>(role: string, fn: (q: pg.Client) => Promise<T>, bindToken?: string): Promise<T> {
  await o.query("begin");
  try { await o.query(`set local session authorization ${role}`); if (bindToken) await o.query("select twins_bind_session($1)", [bindToken]); return await fn(o); } finally { await o.query("rollback"); }
}
const code = async (q: pg.Client, text: string, args: unknown[] = []): Promise<string | null> => { await q.query("savepoint s"); try { await q.query(text, args); await q.query("release savepoint s"); return null; } catch (e) { await q.query("rollback to savepoint s"); return (e as { code?: string }).code ?? "error"; } };

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.auth, ["auth"]); await roleFromScripts(o, R.plat, ["platform"]); await roleFromScripts(o, R.bot, ["bot"]);
  const current = await hashPassword(PW, DEFAULT_SCRYPT), legacy = await hashPassword(PW, LEGACY);
  // D47 (migration 0075): e-mail and password sign-in exists for ADMINISTRATORS only, so the password mechanics run on administrator accounts; "b" and "trd" are traders, "trd" with a
  // VALID stored password hash (an account from before 0075) to prove that a trader can never use one
  await mkUser("a", "ADMIN", current); await mkUser("b", "TRADER", current); await mkUser("adm", "ADMIN", current); await mkUser("trd", "TRADER", current);
  await mkUser("inactive", "ADMIN", current, false); await mkUser("legacy", "ADMIN", legacy); await mkUser("crowd", "ADMIN", legacy); await mkUser("changer", "ADMIN", current);
  const [appDb, authDb, platDb] = [dbAs(R.app, 4), dbAs(R.auth, 6), dbAs(R.plat, 2)]; pools = [appDb, authDb, platDb];
  app = await buildApp({ apiKey: `k-${randomBytes(16).toString("hex")}`, telegramWebhookSecret: "itest-webhook-secret-0123456789", intakeOutbox: memoryOutbox(), telegramQueue: { add: async () => ({ id: "x" }) } as never,
    db: appDb.db, authDb: authDb.db, platformDb: platDb.db, rateLimiter: allow, logger: false });
}, 120_000);
afterAll(async () => { await app?.close(); for (const p of pools) await p.pool.end().catch(() => undefined); await dropRoles(o, Object.values(R)); await o.end(); });

describe("[CATALOGUE] the credential doors and their door role", () => {
  it("three SECURITY DEFINER doors, owned by twins_auth_door, search_path pg_catalog, pg_temp, not executable by PUBLIC, executable by the authentication role ONLY", async () => {
    const fns = (await o.query(`select p.oid::regprocedure::text fn, pg_get_userbyid(p.proowner) owner, p.prosecdef d, p.proconfig cfg, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') pub
      from pg_proc p where p.proname in ('twins_auth_credential', 'twins_auth_set_password', 'twins_auth_rehash') order by 1`)).rows;
    expect(fns.map((f) => f.fn)).toEqual(["twins_auth_credential(text)", "twins_auth_rehash(uuid,text,text)", "twins_auth_set_password(uuid,text)"]);
    for (const f of fns) { expect(f.owner, f.fn).toBe("twins_auth_door"); expect(f.d, f.fn).toBe(true); expect(f.cfg, f.fn).toEqual(["search_path=pg_catalog, pg_temp"]); expect(f.pub, f.fn).toBe(false);
      for (const [role, can] of [[R.auth, true], [R.app, false], [R.sys, false], [R.plat, false], [R.bot, false]] as const) expect((await o.query("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') x", [role, f.fn])).rows[0].x, `${role} ${f.fn}`).toBe(can); }
    const door = (await o.query("select rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, (select count(*)::int from pg_auth_members m where m.roleid = r.oid and m.member <> (select oid from pg_roles where rolname = current_user)) members from pg_roles r where rolname = 'twins_auth_door'")).rows[0];
    expect(door).toEqual({ rolcanlogin: false, rolsuper: false, rolbypassrls: false, rolcreaterole: false, members: 0 });
    const tables = (await o.query("select distinct table_name, privilege_type from information_schema.role_table_grants where grantee = 'twins_auth_door' order by 1, 2")).rows;
    expect(tables).toEqual([]); // no table-level grant at all
    const cols = (await o.query("select column_name, privilege_type from information_schema.column_privileges where grantee = 'twins_auth_door' and table_name = 'users' order by 1, 2")).rows.map((r) => `${r.privilege_type}:${r.column_name}`);
    expect(cols.sort()).toEqual(["SELECT:email", "SELECT:id", "SELECT:is_active", "SELECT:password_hash", "SELECT:role", "UPDATE:password_hash", "UPDATE:updated_at"].sort()); // SELECT:role: D47 (0075), so the credential door returns administrators only
    expect((await o.query("select count(*)::int n from information_schema.column_privileges where grantee = 'twins_auth_door' and table_name <> 'users'")).rows[0].n).toBe(0);
  });
  it("no other definer function reachable by the runtime, system, platform or bot role mentions password_hash", async () => {
    for (const role of [R.app, R.sys, R.plat, R.bot]) {
      const r = (await o.query("select p.oid::regprocedure::text fn from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ilike '%password_hash%' and has_function_privilege($1, p.oid, 'EXECUTE')", [role])).rows.map((x) => x.fn);
      expect(r.filter((f) => f !== "twins_create_user(text,text,text,text,uuid)" || role !== R.auth), role).toEqual([]); // twins_create_user writes a hash it is given; it is the auth role's only
    }
  });
  it("D43-D45 (migration 0075): the internal helpers that write a hash or the placeholder that disables one are executable by NO role, not even the authentication role", async () => {
    for (const fn of ["twins_account_from_request(uuid,uuid,text,uuid,text)", "twins_close_password_path(uuid)", "twins_request_forget_secret(uuid)"])
      for (const role of [R.app, R.sys, R.auth, R.plat, R.bot]) expect((await o.query("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') x", [role, fn])).rows[0].x, `${role} ${fn}`).toBe(false);
    // the request doors that store an administrator's chosen hash are the authentication role's only (like twins_create_user)
    for (const fn of ["twins_admin_request_create(uuid,text,text,text,text,timestamp with time zone)", "twins_admin_request_verify(uuid,text,uuid)"])
      for (const [role, can] of [[R.auth, true], [R.app, false], [R.sys, false], [R.plat, false], [R.bot, false]] as const) expect((await o.query("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') x", [role, fn])).rows[0].x, `${role} ${fn}`).toBe(can);
  });
});

describe("[RUNTIME] the password hash is unreachable from every role but the doors", () => {
  it("the runtime, system, platform and bot roles cannot read the hash: not the column, not *, not a whole-row reference, not a COPY-style TABLE", async () => {
    for (const role of [R.app, R.sys, R.plat, R.bot]) await as(role, async (q) => {
      for (const s of ["select password_hash from users", "select * from users", "select to_jsonb(u) from users u", "table users", "select count(*) from users where password_hash like 'scrypt%'", "select u.id from users u order by u.password_hash"])
        expect(await code(q, s), `${role}: ${s}`).toBe("42501");
      for (const s of ["update users set password_hash = 'x'", `select * from twins_auth_credential('${U["a"]!.email}')`, "select twins_auth_rehash(gen_random_uuid(), 'a', 'b')"]) expect(await code(q, s), `${role}: ${s}`).toBe("42501");
    });
  });
  it("the runtime role can still read every non-secret column it uses (profiles, admin list, policies), but no session or failure-log row", async () => {
    await as(R.app, async (q) => {
      expect((await q.query("select id, email, display_name, role, is_active, created_at, updated_at from users where id = $1", [U["a"]!.id])).rowCount).toBe(1);
      expect((await q.query("select count(*)::int n from users")).rows[0].n).toBeGreaterThan(0);
      for (const s of ["select 1 from user_sessions limit 1", "select 1 from auth_login_failures limit 1", "insert into user_sessions (id, user_id, token_hash, expires_at) values (gen_random_uuid(), gen_random_uuid(), 'x', now())"]) expect(await code(q, s), s).toBe("42501");
    });
  });
  it("the authentication role itself never reads the column directly either", async () => {
    await as(R.auth, async (q) => {
      for (const s of ["select password_hash from users", "select * from users", "update users set password_hash = 'x'", "update users set role = 'ADMIN'"]) expect(await code(q, s), s).toBe("42501");
      expect((await q.query("select id, email, role, is_active from users where id = $1", [U["a"]!.id])).rowCount).toBe(1);
    });
  });
});

describe("[DOOR] the credential lookup cannot enumerate", () => {
  it("one exact, normalised e-mail -> exactly one row of (user_id, password_hash, is_active); anything else -> nothing", async () => {
    expect((await o.query("select pg_get_function_result('twins_auth_credential(text)'::regprocedure) r")).rows[0].r).toBe("TABLE(user_id uuid, password_hash text, is_active boolean)");
    await as(R.auth, async (q) => {
      const hit = (await q.query("select * from twins_auth_credential($1)", [U["a"]!.email])).rows;
      expect(hit).toHaveLength(1); expect(Object.keys(hit[0]!).sort()).toEqual(["is_active", "password_hash", "user_id"]); expect(hit[0]!.user_id).toBe(U["a"]!.id);
      const e = U["a"]!.email;
      for (const probe of [null, "", "%", "_", "*", "%@%", "%r2login.example", e.toUpperCase(), ` ${e}`, `${e} `, `${e}%`, `${e.slice(0, -1)}_`, `' or '1'='1`, `${e}' or '1'='1`, "x".repeat(400) + "@a.b", "no-at-sign", `nobody-${sfx}@r2login.example`])
        expect((await q.query("select count(*)::int n from twins_auth_credential($1)", [probe])).rows[0].n, JSON.stringify(probe)).toBe(0);
    });
  });
});

describe("[HTTP] the real API with every pool under its own role", () => {
  it("sign-in succeeds with the stored N=2^17 hash; /auth/me works; no response carries a hash", async () => {
    const r = await login(U["a"]!.email, PW); expect(r.statusCode).toBe(200);
    const t = r.json().token as string; const me = await call("GET", "/auth/me", t); expect(me.statusCode).toBe(200); expect(me.json().user.id).toBe(U["a"]!.id);
    for (const body of [r.body, me.body]) { expect(body).not.toMatch(/scrypt\$|password_hash|passwordHash/); }
    expect(needsRehash(await hashOf(U["a"]!.id), DEFAULT_SCRYPT)).toBe(false);
  });
  it("a wrong password, an unknown e-mail, an inactive user and a TRADER with the right stored password fail identically (401, same body)", async () => {
    const bodies = new Set<string>();
    for (const [e, p] of [[U["a"]!.email, "Wrong-password-1234567"], [`ghost-${sfx}@r2login.example`, PW], [U["inactive"]!.email, PW], [U["trd"]!.email, PW], [U["b"]!.email, PW]] as const) { const r = await login(e, p); expect(r.statusCode, e).toBe(401); bodies.add(r.body); }
    expect(bodies.size).toBe(1);
    await as(R.auth, async (q) => { expect((await q.query("select count(*)::int n from twins_auth_credential($1)", [U["trd"]!.email])).rows[0].n, "D47: the credential door returns no trader").toBe(0); });
    expect((await o.query("select count(*)::int n from audit_events where event_type = 'auth.login_failed' and entity_id = $1 and metadata->>'inactive' = 'true'", [U["inactive"]!.id])).rows[0].n).toBe(1);
  });
  it("rehash on login: a legacy N=2^15 hash is upgraded once to the current parameters through twins_auth_rehash, and the password keeps working", async () => {
    const before = await hashOf(U["legacy"]!.id); expect(needsRehash(before, DEFAULT_SCRYPT)).toBe(true);
    expect((await login(U["legacy"]!.email, PW)).statusCode).toBe(200);
    const after = await hashOf(U["legacy"]!.id); expect(after).not.toBe(before); expect(needsRehash(after, DEFAULT_SCRYPT)).toBe(false); expect(await verifyPassword(PW, after)).toBe(true);
    expect((await login(U["legacy"]!.email, PW)).statusCode).toBe(200); expect(await hashOf(U["legacy"]!.id)).toBe(after);
    expect((await o.query("select count(*)::int n from audit_events where event_type = 'auth.password_rehashed' and entity_id = $1", [U["legacy"]!.id])).rows[0].n).toBe(1);
  });
  it("six concurrent logins of one legacy user all succeed and exactly one upgrade is written (compare-and-swap in the database)", async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, () => login(U["crowd"]!.email, PW)));
    expect(rs.map((r) => r.statusCode)).toEqual(Array(6).fill(200));
    expect((await o.query("select count(*)::int n from audit_events where event_type = 'auth.password_rehashed' and entity_id = $1", [U["crowd"]!.id])).rows[0].n).toBe(1);
    expect(await verifyPassword(PW, await hashOf(U["crowd"]!.id))).toBe(true);
  }, 60_000);
  it("password change through the real route works under the authentication role (own bound user), revokes the other sessions, and the old password stops working", async () => {
    const t1 = (await login(U["changer"]!.email, PW)).json().token as string, t2 = (await login(U["changer"]!.email, PW)).json().token as string;
    const ch = await call("POST", "/auth/change-password", t1, { currentPassword: PW, newPassword: PW_NEW }); expect(ch.statusCode).toBeLessThan(300);
    expect((await call("GET", "/auth/me", t2)).statusCode).toBe(401); expect((await call("GET", "/auth/me", t1)).statusCode).toBe(200);
    expect((await login(U["changer"]!.email, PW)).statusCode).toBe(401); expect((await login(U["changer"]!.email, PW_NEW)).statusCode).toBe(200);
    expect(ch.body).not.toMatch(/scrypt\$/);
  }, 60_000);
  it("the admin's user list and every trader route return no hash; a trader cannot reach another user's credential through any route", async () => {
    const adm = (await login(U["adm"]!.email, PW)).json().token as string, a = "tws_" + randomBytes(32).toString("base64url"); // a TRADER's session (they sign in with Admin ID + Trader ID + Access Code)
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, encode(sha256(convert_to($2, 'utf8')), 'hex'), now(), now() + interval '1 hour')", [U["trd"]!.id, a]);
    await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'r2login-test') on conflict do nothing", [U["adm"]!.id]); // step 45 (D42, finding 3): only the platform owner lists every account; a plain administrator lists their own traders
    const list = await call("GET", "/admin/users", adm); expect(list.statusCode).toBe(200); expect(list.body).not.toMatch(/scrypt\$|password/i);
    // the list is the oldest 500 accounts and says so (`truncated`); on a reused CI database the new user can be past the cut, so B is looked for only when the list is complete (27 Nov 2026, N-1)
    const lj = list.json() as { users: Array<{ email: string }>; total: number; truncated: boolean }; expect(lj.users.length).toBeGreaterThan(0);
    if (lj.truncated) expect(lj.total).toBeGreaterThan(lj.users.length); else expect(lj.users.map((x) => x.email)).toContain(U["b"]!.email);
    expect((await call("GET", "/admin/users", a)).statusCode).toBe(403);
    for (const p of ["/auth/me", "/accounts", "/decisions", "/execution/positions"]) { const r = await call("GET", p, a); expect(r.body, p).not.toMatch(/scrypt\$|password_hash/); }
  }, 60_000);
});

describe("[SET-PASSWORD] only the bound user's own change", () => {
  const sessionFor = async (id: string): Promise<string> => { const t = "tws_" + randomBytes(32).toString("base64url"); await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]); return t; };
  it("bound to A, the door refuses B's id (42501) and an unbound call (42501); a malformed hash is refused (23514); A's own valid hash is accepted", async () => {
    const tA = await sessionFor(U["a"]!.id), good = await hashPassword(PW, DEFAULT_SCRYPT);
    await as(R.auth, async (q) => {
      expect(await code(q, "select twins_auth_set_password($1::uuid, $2)", [U["b"]!.id, good])).toBe("42501");
      expect(await code(q, "select twins_auth_set_password($1::uuid, $2)", [U["a"]!.id, "not-a-hash"])).toBe("23514");
      expect((await q.query("select twins_auth_set_password($1::uuid, $2) ok", [U["a"]!.id, good])).rows[0].ok).toBe(true);
    }, tA);
    await as(R.auth, async (q) => { expect(await code(q, "select twins_auth_set_password($1::uuid, $2)", [U["a"]!.id, good])).toBe("42501"); });
    expect(await verifyPassword(PW, await hashOf(U["b"]!.id))).toBe(true); // B untouched (and A's change rolled back)
  }, 60_000);
});
