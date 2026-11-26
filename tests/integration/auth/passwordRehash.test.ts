/**
 * R1-B against REAL PostgreSQL: the SQL auth store's compare-and-swap rehash. A legacy hash is upgraded once after a successful login (also under concurrent logins), a hash changed in the meantime is
 * never overwritten, the audit event is recorded. R2 closure D-R2-4: the swap runs only through twins_auth_rehash under the authentication role (ACTUAL auth-role.sql); the runtime role (ACTUAL app-role.sql)
 * can neither read nor write the hash nor call the door.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashPassword, needsRehash, sqlAuditSink, sqlAuthStore, verifyPassword } from "../../../packages/auth/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { closeClients, db } from "../support/tradingPipeline";

const PW = "correct horse battery staple", PW2 = "an entirely different passphrase", LEGACY = { N: 2 ** 10, r: 8, p: 1 }, CURRENT = { N: 2 ** 11, r: 8, p: 1 };
const store = sqlAuthStore(db), svc = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: CURRENT } });
const APP = "twins_app_rehash", AUTH = "twins_auth_rehash";
let c: pg.Client;
const email = (): string => `r${randomUUID().slice(0, 10)}@example.com`;
const hashOf = async (id: string): Promise<string> => (await c.query("select password_hash from users where id = $1", [id])).rows[0].password_hash as string;
/** An ADMINISTRATOR whose stored hash was made with the older parameters (D47: e-mail and password sign-in, and so the rehash, exist for administrators only). */
async function legacy(): Promise<{ id: string; email: string; old: string }> {
  const e = email(), id = randomUUID(), old = await hashPassword(PW, LEGACY);
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, $3, 'ADMIN', true)", [id, e, old]); await c.query("commit");
  return { id, email: e, old };
}
beforeAll(async () => {
  c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
  await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} login; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${AUTH}') then create role ${AUTH} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/auth-role.sql", "utf8").replaceAll(':"auth_role"', `"${AUTH}"`).replaceAll(":'auth_role'", `'${AUTH}'`));
});
afterAll(async () => { for (const r of [APP, AUTH]) await c.query(`drop owned by ${r}`).then(() => c.query(`drop role if exists ${r}`)).catch(() => undefined); await c.end(); await closeClients(); });

describe("R1-B upgrade on login (real PostgreSQL)", () => {
  it("a successful login upgrades the legacy hash once, records the audit event, and the password keeps working; a failed login upgrades nothing", async () => {
    const u = await legacy();
    await expect(svc.login({ email: u.email, password: PW2 })).rejects.toMatchObject({ code: "UNAUTHENTICATED" }); expect(await hashOf(u.id)).toBe(u.old);
    await svc.login({ email: u.email, password: PW }); const now = await hashOf(u.id);
    expect(now).not.toBe(u.old); expect(needsRehash(now, CURRENT)).toBe(false); expect(await verifyPassword(PW, now)).toBe(true);
    await svc.login({ email: u.email, password: PW }); expect(await hashOf(u.id)).toBe(now); // already current: untouched
    expect((await c.query("select count(*)::int as n from audit_events where event_type = 'auth.password_rehashed' and entity_id = $1", [u.id])).rows[0].n).toBe(1);
  });
  it("eight concurrent logins of one legacy user all succeed and exactly one upgrade is written", async () => {
    const u = await legacy();
    const rs = await Promise.allSettled(Array.from({ length: 8 }, () => svc.login({ email: u.email, password: PW }))); expect(rs.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await verifyPassword(PW, await hashOf(u.id))).toBe(true);
    expect((await c.query("select count(*)::int as n from audit_events where event_type = 'auth.password_rehashed' and entity_id = $1", [u.id])).rows[0].n).toBe(1);
  });
  it("the compare-and-swap refuses when the stored hash changed meanwhile (a concurrent password change is never overwritten)", async () => {
    const u = await legacy(), changed = await hashPassword(PW2, CURRENT); await store.setPasswordHash(u.id as never, changed);
    expect(await store.replacePasswordHash(u.id as never, u.old, await hashPassword(PW, CURRENT))).toBe(false); expect(await hashOf(u.id)).toBe(changed);
    expect(await store.replacePasswordHash(u.id as never, changed, u.old)).toBe(true); expect(await store.replacePasswordHash(randomUUID() as never, "x", "y")).toBe(false);
  });
  it("R2 closure D-R2-4: the compare-and-swap runs ONLY under the authentication role, through twins_auth_rehash; neither that role nor the runtime role can read or write the hash column directly", async () => {
    const u = await legacy(), next = await hashPassword(PW, CURRENT);
    for (const r of [APP, AUTH]) expect((await c.query("select rolsuper, rolbypassrls from pg_roles where rolname = $1", [r])).rows[0], r).toEqual({ rolsuper: false, rolbypassrls: false });
    const as = async (role: string, fn: () => Promise<void>): Promise<void> => { await c.query("begin"); await c.query(`set local session authorization ${role}`); try { await fn(); } finally { await c.query("rollback"); } };
    const refused = async (q: string, args: unknown[]): Promise<void> => { await c.query("savepoint s"); await expect(c.query(q, args)).rejects.toMatchObject({ code: "42501" }); await c.query("rollback to savepoint s"); };
    await as(AUTH, async () => {
      expect((await c.query("select twins_auth_rehash($1::uuid, $2, $3) as ok", [u.id, u.old, next])).rows[0].ok).toBe(true); // the verified hash -> swapped
      expect((await c.query("select twins_auth_rehash($1::uuid, $2, $3) as ok", [u.id, u.old, next])).rows[0].ok).toBe(false); // the old hash no longer matches: nothing changes
      await refused("select password_hash from users where id = $1", [u.id]);
      await refused("update users set password_hash = $1 where id = $2", [next, u.id]);
      await refused("update users set role = 'ADMIN' where id = $1", [u.id]);
    });
    await as(APP, async () => {
      await refused("select password_hash from users where id = $1", [u.id]);
      await refused("update users set password_hash = $1, updated_at = now() where id = $2::uuid", [next, u.id]);
      await refused("select twins_auth_rehash($1::uuid, $2, $3)", [u.id, u.old, next]);
      await refused("select * from twins_auth_credential($1)", [u.email]);
      expect((await c.query("select count(*)::int n from users where id = $1", [u.id])).rows[0].n).toBe(1); // the non-hash columns stay readable
    });
    expect(await hashOf(u.id)).toBe(u.old); // rolled back: this test changes nothing
  });
});
