/**
 * D41-D46 UPGRADE PATH for migration 0075 (account requests, Admin IDs, ownership, Access Codes), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the
 * repository's migrations up to 0074 and populated like a live instance (a platform owner, a second administrator, traders with real password hashes, open and revoked sessions, audit rows); it is
 * then upgraded:
 *   - every pre-existing row of users (every column that existed before), user_sessions and audit_events is byte-identical; nothing is deleted (the only rows added are the existing DDL audit
 *     trigger's ddl.* records of the migration itself);
 *   - every administrator gets a unique Admin ID; every trader is assigned to the platform owner; no Access Code exists; no password hash changes;
 *   - D47: a trader from before 0075 can no longer sign in with e-mail and password (the stored hash is kept, unused); their existing session survives; administrators sign in as before;
 *   - the role scripts re-run cleanly and no runtime role can read account_requests; the chain is one entry longer and matches the repository.
 * SYNTHETIC people and addresses.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashPassword, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { createDb, type Db } from "../../../packages/database/src/index";
import { describeMigrationMismatch, loadExpectedMigrations } from "../migrationState";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const sfx = randomBytes(3).toString("hex");
const APP = `twins_app_m75_${sfx}`, AUTH = `twins_auth_m75_${sfx}`, FAST = { N: 2 ** 10, r: 8, p: 1 }, PW = "an existing trader's passphrase";
let admin: pg.Client, before: string, name: string, url: string, c: pg.Client;
const NEW = "'{admin_code,owner_admin_id,access_code_hash,access_code_issued_at}'::text[]";
const digest = async (t: string, minus = "'{}'::text[]") => (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - ${minus})::text, '|' order by x.id), '')) h from "${t}" x`)).rows[0];
const sqlFor = (file: string, v: string, role: string): string => readFileSync(`infrastructure/staging/${file}`, "utf8").replaceAll(`:"${v}"`, `"${role}"`).replaceAll(`:'${v}'`, `'${role}'`);
const P = { owner: randomUUID(), admin2: randomUUID(), t1: randomUUID(), t2: randomUUID(), t3: randomUUID() };
const mail = (k: string): string => `m75-${k}-${sfx}@example.invalid`;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig75-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0075"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  name = `twins_m75_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(75);
  const hash = await hashPassword(PW, FAST);
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  const ins = "insert into users (id, email, password_hash, display_name, role, is_active, trader_code, email_verified_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)";
  await c.query(ins, [P.owner, mail("owner"), hash, "Owner", "ADMIN", true, null, new Date("2026-11-01T00:00:00Z"), new Date("2026-11-01T00:00:00Z")]);
  await c.query(ins, [P.admin2, mail("admin2"), hash, "Second", "ADMIN", true, null, null, new Date("2026-11-02T00:00:00Z")]);
  await c.query(ins, [P.t1, mail("t1"), hash, "Trader One", "TRADER", true, "TRD-1111-AAAA", new Date("2026-11-03T00:00:00Z"), new Date("2026-11-03T00:00:00Z")]);
  await c.query(ins, [P.t2, mail("t2"), hash, "Trader Two", "TRADER", false, "TRD-2222-BBBB", null, new Date("2026-11-04T00:00:00Z")]);
  await c.query(ins, [P.t3, mail("t3"), "scrypt$legacy$hash", null, "TRADER", true, "TRD-3333-CCCC", null, new Date("2026-11-05T00:00:00Z")]);
  await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'migration-test')", [P.owner]);
  await c.query("commit");
  for (const [uid, revoked] of [[P.t1, false], [P.t1, true], [P.admin2, false]] as const)
    await c.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at, revoked_at) values ($1, $2, $3, now(), now() + interval '8 hours', $4)", [randomUUID(), uid, randomBytes(32).toString("hex"), revoked ? new Date() : null]);
  for (let i = 0; i < 6; i++) await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'auth.login', 'user', $1::uuid, 'user', $2, '{}'::jsonb)", [P.t1, P.t1]);
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  for (const r of [APP, AUTH]) await admin.query(`drop role if exists ${r}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0074 -> 0075 (real migrator, a populated scratch database)", () => {
  it("existing users, sessions and audit rows unchanged; Admin IDs given; traders assigned to the platform owner; no Access Code; no password changed; the chain up to the repository head", async () => {
    const pre = { users: await digest("users"), sessions: await digest("user_sessions"), audit: await digest("audit_events"), auditIds: (await c.query("select id from audit_events")).rows.map((r) => r.id as string), hashes: (await c.query("select id, password_hash from users order by id")).rows };
    const t0 = Date.now(), db = createDb(url);
    try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
    const ms = Date.now() - t0;
    expect(await digest("users", NEW), "every pre-existing column of every user").toEqual(pre.users);
    expect(await digest("user_sessions")).toEqual(pre.sessions);
    const preIds = pre.auditIds as string[];
    expect((await c.query("select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by x.id), '')) h from audit_events x where x.id = any($1::uuid[])", [preIds])).rows[0], "every pre-existing audit row unchanged, none removed").toEqual(pre.audit);
    const added = (await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [preIds])).rows.map((r) => r.event_type as string);
    expect(added.length).toBeGreaterThan(0); expect(added.filter((e) => !e.startsWith("ddl.") && e !== "security.baseline_updated" /* 0081 (later in the chain): the audited reviewed-baseline row */ && e !== "security.privileged_change" /* 0087 (later in the chain): changing the audit trail's own security is recorded as privileged by the 0081 watch, as designed */), "the only rows added are the DDL audit trigger's records of this migration").toEqual([]);
    expect((await c.query("select id, password_hash from users order by id")).rows).toEqual(pre.hashes);
    const rows = (await c.query("select id, role, admin_code, owner_admin_id, access_code_hash, access_code_issued_at from users order by created_at")).rows as Array<Record<string, unknown>>;
    const admins = rows.filter((r) => r["role"] === "ADMIN"), traders = rows.filter((r) => r["role"] === "TRADER");
    for (const a of admins) { expect(a["admin_code"]).toMatch(/^ADM-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/); expect(a["owner_admin_id"]).toBeNull(); }
    expect(new Set(admins.map((a) => a["admin_code"])).size).toBe(2);
    for (const t of traders) { expect(t["admin_code"]).toBeNull(); expect(t["owner_admin_id"], "assigned to the platform owner").toBe(P.owner); }
    for (const r of rows) { expect(r["access_code_hash"]).toBeNull(); expect(r["access_code_issued_at"]).toBeNull(); }
    expect((await c.query("select count(*)::int n from account_requests")).rows[0].n).toBe(0);
    expect((await c.query("select relrowsecurity r, relforcerowsecurity f from pg_class where oid = 'account_requests'::regclass")).rows[0]).toEqual({ r: true, f: true });
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(loadExpectedMigrations().length); expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull(); // up to the repository head (0075, then 0076: tests/integration/database/migrationUpgrade0076.test.ts)
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[d41-d46] 0074 -> 0075 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  });
  it("D47: a trader from before 0075 can no longer sign in with e-mail and password (their stored hash is kept, unused); a session they already had survives; administrators sign in as before", async () => {
    const db: Db = createDb(url, { max: 2 });
    try {
      const auth = new AuthService({ store: sqlAuthStore(db), audit: sqlAuditSink(db), config: { scrypt: FAST } });
      await expect(auth.login({ email: mail("t1"), password: PW })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      await expect(auth.login({ email: mail("t2"), password: PW })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      const ownerCode = (await c.query("select admin_code from users where id = $1", [P.owner])).rows[0].admin_code as string;
      const live = (await c.query("select count(*)::int n from user_sessions where user_id = $1 and revoked_at is null and expires_at > now()", [P.t1])).rows[0].n as number; expect(live).toBe(1); // the pre-existing session is intact
      const tok = "tws_" + randomBytes(32).toString("base64url"); await c.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, encode(sha256(convert_to($2, 'utf8')), 'hex'), now(), now() + interval '1 hour')", [P.t1, tok]);
      expect(await auth.accountProfile(await auth.authenticate(tok))).toEqual({ traderId: "TRD-1111-AAAA", adminId: null, traderAdminId: ownerCode, emailVerified: true, superAdmin: false, signIn: "ACCESS_CODE" });
      const o = await auth.authenticate((await auth.login({ email: mail("owner"), password: PW })).token);
      expect(await auth.accountProfile(o)).toMatchObject({ adminId: ownerCode, superAdmin: true, signIn: "EMAIL" });
      expect((await auth.authenticate((await auth.login({ email: mail("admin2"), password: PW })).token)).principal).toMatchObject({ roles: ["ADMIN"] });
    } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
  });
  it("the role scripts re-run cleanly: no runtime role reads account_requests or the Access Code hash; each role holds exactly its doors", async () => {
    for (const r of [APP, AUTH]) await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$`);
    await c.query(sqlFor("app-role.sql", "app_role", APP)); await c.query(sqlFor("auth-role.sql", "auth_role", AUTH));
    await c.query(sqlFor("app-role.sql", "app_role", APP)); await c.query(sqlFor("auth-role.sql", "auth_role", AUTH)); // idempotent
    for (const r of [APP, AUTH]) {
      for (const x of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect((await c.query("select has_table_privilege($1, 'account_requests', $2) v", [r, x])).rows[0].v, `${r} ${x}`).toBe(false);
      expect((await c.query("select has_column_privilege($1, 'users', 'access_code_hash', 'SELECT') v", [r])).rows[0].v, `${r} reads no Access Code hash`).toBe(false);
      expect((await c.query("select has_column_privilege($1, 'users', 'admin_code', 'SELECT') v", [r])).rows[0].v, `${r} reads Admin IDs`).toBe(true);
    }
    const can = async (r: string, f: string): Promise<boolean> => (await c.query("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') v", [r, f])).rows[0].v;
    for (const f of ["twins_trader_request_create(uuid,text,text,text)", "twins_trader_access_check(text,text,text)", "twins_admin_request_verify(uuid,text,uuid)"]) { expect(await can(AUTH, f), f).toBe(true); expect(await can(APP, f), f).toBe(false); }
    for (const f of ["twins_trader_request_decide(uuid,uuid,boolean,text,uuid,text)", "twins_access_code_rotate(uuid,uuid,text)", "twins_request_list(uuid)"]) { expect(await can(APP, f), f).toBe(true); expect(await can(AUTH, f), f).toBe(false); }
  });
});
