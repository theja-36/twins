import Fastify from "fastify";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { traderSession } from "../../support/traderSession";

const PW = "correct horse battery staple";
function build(registrationOpen = true) {
  const store = memoryAuthStore(), events: string[] = [];
  const auth = new AuthService({ store, audit: async (e) => { events.push(e.type); }, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 }, registrationOpen } });
  const app = Fastify(); registerAuthRoutes(app, { auth });
  const call = (method: "GET" | "POST", url: string, body?: unknown, token?: string) => app.inject({ method, url, ...(body !== undefined ? { payload: body as object } : {}), headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { app, store, auth, call, events };
}
async function admin(b: ReturnType<typeof build>) {
  const a = await b.auth.bootstrapAdmin({ email: "root@example.com", password: PW });
  const r = (await b.call("POST", "/auth/login", { email: "root@example.com", password: PW })).json();
  return { id: a.id, token: r.token as string };
}

describe("auth routes", () => {
  it("D47: an administrator signs in with e-mail and password -> me -> logout, and the token stops working; registration with a password is refused", async () => {
    const b = build();
    expect((await b.call("POST", "/auth/register", { email: "a@example.com", password: PW })).statusCode).toBe(403); expect(b.store.users.size).toBe(0);
    await b.auth.bootstrapAdmin({ email: "a@example.com", password: PW });
    const login = (await b.call("POST", "/auth/login", { email: "a@example.com", password: PW })).json();
    expect(login.token).toMatch(/^tws_/);
    const me = await b.call("GET", "/auth/me", undefined, login.token);
    expect(me.statusCode).toBe(200); expect(me.json().user).toMatchObject({ email: "a@example.com", role: "ADMIN" });
    expect(me.body).not.toMatch(/hash|scrypt|password/i);
    expect((await b.call("POST", "/auth/logout", undefined, login.token)).statusCode).toBe(204);
    expect((await b.call("GET", "/auth/me", undefined, login.token)).statusCode).toBe(401);
  });
  it("D47: a trader has no e-mail and password sign-in at all, whatever is typed, with the same answer as a wrong password", async () => {
    const b = build(); await b.auth.bootstrapAdmin({ email: "root@example.com", password: PW }); await traderSession(b.store, "t@example.com"); // an approved trader: no usable password (the placeholder '!access-code-only')
    const wrong = await b.call("POST", "/auth/login", { email: "root@example.com", password: "wrong-password-123" });
    for (const password of [PW, "!access-code-only", "wrong-password-123"]) { const r = await b.call("POST", "/auth/login", { email: "t@example.com", password }); expect(r.statusCode).toBe(401); expect(r.body).toBe(wrong.body); }
  });
  it("a role, isAdmin or isActive field is REFUSED on registration, login and password change (G-13)", async () => {
    const b = build();
    for (const extra of [{ role: "ADMIN" }, { isAdmin: true }, { isActive: true }, { roles: ["ADMIN"] }]) {
      const r = await b.call("POST", "/auth/register", { email: "x@example.com", password: PW, ...extra });
      expect(r.statusCode, JSON.stringify(extra)).toBe(422); expect(r.json().error).toBe("VALIDATION");
    }
    expect(b.store.users.size).toBe(0);
    await b.auth.bootstrapAdmin({ email: "a@example.com", password: PW });
    expect((await b.call("POST", "/auth/login", { email: "a@example.com", password: PW, role: "ADMIN" })).statusCode).toBe(422);
    const t = (await b.call("POST", "/auth/login", { email: "a@example.com", password: PW })).json().token;
    expect((await b.call("POST", "/auth/change-password", { currentPassword: PW, newPassword: "another long password 1", role: "ADMIN" }, t)).statusCode).toBe(422);
  });
  it("registration with a password is refused whatever the configuration (D47: traders request an account)", async () => {
    for (const open of [false, true]) { const r = await build(open).call("POST", "/auth/register", { email: "a@example.com", password: PW }); expect(r.statusCode).toBe(403); expect(r.json().reasons).toEqual(["registration_closed"]); }
  });
  it("login failures are one generic answer; a malformed body is a validation error", async () => {
    const b = build(); await b.auth.bootstrapAdmin({ email: "a@example.com", password: PW });
    const a = await b.call("POST", "/auth/login", { email: "a@example.com", password: "wrong-password-123" }), c = await b.call("POST", "/auth/login", { email: "ghost@example.com", password: "wrong-password-123" });
    expect(a.statusCode).toBe(401); expect(a.body).toBe(c.body);
    expect((await b.call("POST", "/auth/login", "nope")).statusCode).toBeGreaterThanOrEqual(400);
  });
  it("the shared service API key and other bearer values are never a user session", async () => {
    const b = build();
    for (const t of ["test-api-key-default", "tws_short", ""]) expect((await b.call("GET", "/auth/me", undefined, t)).statusCode).toBe(401);
    expect((await b.call("GET", "/auth/me")).statusCode).toBe(401);
  });
  it("admin routes: anonymous 401, TRADER 403, ADMIN allowed", async () => {
    const b = build(); const ad = await admin(b);
    const tt = (await traderSession(b.store, "t@example.com")).token;
    expect((await b.call("POST", "/admin/users", { email: "n@example.com", password: PW, role: "ADMIN" })).statusCode).toBe(401);
    expect((await b.call("POST", "/admin/users", { email: "n@example.com", password: PW, role: "ADMIN" }, tt)).statusCode).toBe(403);
    const asTrader = await b.call("POST", "/admin/users", { email: "n@example.com", password: PW }, ad.token); expect(asTrader.statusCode).toBe(403); expect(asTrader.json().reasons).toEqual(["trader_by_request_only"]); // D47: no password trader, even from the owner
    expect((await b.call("POST", "/admin/users", { email: "n@example.com", password: PW, role: "ADMIN" }, ad.token)).statusCode).toBe(201);
    const tid = [...b.store.users.values()].find((u) => u.email === "t@example.com")!.id;
    expect((await b.call("POST", `/admin/users/${tid}/role`, { role: "ADMIN" }, tt)).statusCode).toBe(403);   // a trader cannot promote themselves
    expect((await b.call("POST", `/admin/users/${ad.id}/role`, { role: "TRADER" }, tt)).statusCode).toBe(403);
    expect(b.store.users.get(tid)!.role).toBe("TRADER");
  });
  it("an ADMIN can change another user's role and active state; self-change and bad input are refused", async () => {
    const b = build(); const ad = await admin(b);
    const tid = (await traderSession(b.store, "t@example.com")).id;
    expect((await b.call("POST", `/admin/users/${tid}/role`, { role: "ADMIN" }, ad.token)).statusCode).toBe(204);
    expect(b.store.users.get(tid)!.role).toBe("ADMIN");
    expect((await b.call("POST", `/admin/users/${ad.id}/role`, { role: "TRADER" }, ad.token)).statusCode).toBe(403);
    expect((await b.call("POST", `/admin/users/${tid}/role`, { role: "SUPERUSER" }, ad.token)).statusCode).toBe(422);
    expect((await b.call("POST", `/admin/users/not-a-uuid/role`, { role: "TRADER" }, ad.token)).statusCode).toBe(422);
    expect((await b.call("POST", `/admin/users/${tid}/active`, { active: "no" }, ad.token)).statusCode).toBe(422);
    expect((await b.call("POST", `/admin/users/${tid}/active`, { active: false }, ad.token)).statusCode).toBe(204);
    expect(b.store.users.get(tid)!.isActive).toBe(false);
  });
  it("errors never echo secrets or driver text", async () => {
    const b = build(); const ad = await admin(b), r = await b.call("POST", "/admin/users", { email: "a@example.com", password: "short", role: "ADMIN" }, ad.token);
    expect(r.statusCode).toBe(422); expect(r.body).not.toContain("short"); expect(Object.keys(r.json()).sort()).toEqual(["error", "message", "reasons"]);
  });
});

describe("migration 0040 and the runtime grants (G-13)", () => {
  const sql = readFileSync("packages/database/drizzle/0040_auth_security.sql", "utf8"), role = readFileSync("infrastructure/staging/app-role.sql", "utf8");
  it("refuses role / active changes and privileged inserts outside the doors, and the doors check actor, self and last admin", () => {
    expect(sql).toContain("users_privilege_guard_update"); expect(sql).toContain("users_privilege_guard_insert");
    expect(sql).toMatch(/twins_set_user_role[\s\S]*p_actor = p_target[\s\S]*<= 1/); expect(sql).toMatch(/twins_set_user_active[\s\S]*p_actor = p_target[\s\S]*<= 1/);
    expect(sql).toMatch(/twins_create_user[\s\S]*an administrator already exists/);
  });
  it("R2 closure D-R2-4: the runtime role writes NO column of users and reads every column but password_hash; the doors belong to the authentication role", () => {
    expect(role).toMatch(/column_only text\[\] := ARRAY\['users'\];/);
    expect(role).toContain("GRANT SELECT (id, email, display_name, role, is_active, created_at, updated_at) ON users TO :\"app_role\";");
    expect(role).not.toMatch(/GRANT (UPDATE|INSERT)[^;]* ON users\b/); expect(role).not.toMatch(/GRANT SELECT \([^)]*password_hash[^)]*\) ON users/);
    expect(role).toMatch(/REVOKE EXECUTE ON FUNCTION twins_create_user\(text, text, text, text, uuid\), twins_set_user_role\(uuid, uuid, text\), twins_set_user_active\(uuid, uuid, boolean\), twins_clear_login_failures\(text\) FROM :"app_role";/);
    const auth = readFileSync("infrastructure/staging/auth-role.sql", "utf8");
    expect(auth).toContain("GRANT EXECUTE ON FUNCTION twins_create_user(text, text, text, text, uuid), twins_set_user_role(uuid, uuid, text), twins_set_user_active(uuid, uuid, boolean), twins_clear_login_failures(text) TO :\"auth_role\";");
    expect(auth).toContain("GRANT SELECT (id, email, display_name, role, is_active, created_at, updated_at) ON users TO :\"auth_role\";"); expect(auth).not.toMatch(/GRANT (UPDATE|INSERT)[^;]* ON users\b/); // (users is read-only for the runtime role apart from the column grants below; the list also holds risk_control_events since migration 0047) expect(role).toContain("GRANT UPDATE (password_hash, display_name, updated_at) ON users");
    expect(role).toContain("twins_set_user_role(uuid, uuid, text)"); expect(role).not.toMatch(/GRANT[^;]*\(role[^)]*\) ON users/);
  });
});
