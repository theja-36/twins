/**
 * D48 UPGRADE PATH for migration 0076 (an unverified account request never locks an e-mail address), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the
 * repository's migrations up to 0075 and populated like the live instance at the time of the defect: a platform owner and a trader (real password hashes, open sessions, audit rows) and account
 * requests made through 0075's own doors (an unverified administrator request whose code has expired, a confirmed one waiting for the owner, a trader request waiting for its administrator).
 * It is then upgraded:
 *   - every pre-existing row of users, user_sessions, account_requests and audit_events is byte-identical (the only rows added are the DDL audit trigger's ddl.* records); no request is closed
 *     by the migration itself;
 *   - both request doors keep their owner and their EXECUTE grants exactly; their new behaviour holds on the upgraded data: the stale unverified request is replaced by a new one, the waiting
 *     requests are still duplicates;
 *   - the chain ends at the repository head.
 * SYNTHETIC people and addresses.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../../../packages/auth/src/index";
import { createDb } from "../../../packages/database/src/index";
import { describeMigrationMismatch, loadExpectedMigrations } from "../migrationState";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const sfx = randomBytes(3).toString("hex"), FAST = { N: 2 ** 10, r: 8, p: 1 }, PW = "an existing passphrase of mine";
const APP = `twins_app_m76_${sfx}`, AUTH = `twins_auth_m76_${sfx}`;
let admin: pg.Client, before: string, name: string, url: string, c: pg.Client;
const P = { owner: randomUUID(), trader: randomUUID() }, R = { stale: randomUUID(), waiting: randomUUID(), trader: randomUUID() };
const mail = (k: string): string => `m76-${k}-${sfx}@example.invalid`;
const h64 = (s: string): string => createHash("sha256").update(s).digest("hex");
const digest = async (t: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by x.id), '')) h from "${t}" x`)).rows[0];
const doors = ["twins_admin_request_create(uuid,text,text,text,text,timestamp with time zone)", "twins_trader_request_create(uuid,text,text,text)"];
const acl = async () => (await c.query("select p.oid::regprocedure::text fn, pg_get_userbyid(p.proowner) owner, p.prosecdef, coalesce(p.proacl::text, '') acl from pg_proc p where p.oid = any($1::regprocedure[]) order by 1", [doors])).rows;
const sqlFor = (file: string, v: string, role: string): string => readFileSync(`infrastructure/staging/${file}`, "utf8").replaceAll(`:"${v}"`, `"${role}"`).replaceAll(`:'${v}'`, `'${role}'`);

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig76-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0076"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  name = `twins_m76_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(76);
  for (const r of [APP, AUTH]) await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$`);
  await c.query(sqlFor("app-role.sql", "app_role", APP)); await c.query(sqlFor("auth-role.sql", "auth_role", AUTH)); // the grants the live instance has
  const hash = await hashPassword(PW, FAST);
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active, admin_code, email_verified_at) values ($1, $2, $3, 'Owner', 'ADMIN', true, 'ADM-AAAA-1111', now())", [P.owner, mail("owner"), hash]);
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active, trader_code, owner_admin_id) values ($1, $2, '!access-code-only', 'Trader', 'TRADER', true, 'TRD-BBBB-2222', $3)", [P.trader, mail("trader"), P.owner]);
  await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'migration-test')", [P.owner]);
  await c.query("commit");
  await c.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values ($1, $2, $3, now(), now() + interval '8 hours')", [randomUUID(), P.owner, randomBytes(32).toString("hex")]);
  // the requests, through 0075's own doors: an unverified one whose code then expired (the live defect), a confirmed one waiting for the owner, and a trader request
  const create = (id: string, who: string) => c.query("select twins_admin_request_create($1, $2, 'Person', $3, $4, now() + interval '10 minutes') r", [id, mail(who), hash, h64(id)]);
  expect((await create(R.stale, "stale")).rows[0].r).toBe("CREATED");
  expect((await create(R.waiting, "waiting")).rows[0].r).toBe("CREATED");
  expect((await c.query("select r_status from twins_admin_request_verify($1, $2, $3)", [R.waiting, h64(R.waiting), randomUUID()])).rows[0].r_status).toBe("PENDING_APPROVAL");
  expect((await c.query("select twins_trader_request_create($1, 'ADM-AAAA-1111', $2, 'Trader Two') r", [R.trader, mail("trader2")])).rows[0].r).toBe("CREATED");
  await c.query("update account_requests set verify_expires_at = now() - interval '1 minute' where id = $1", [R.stale]);
  expect((await create(randomUUID(), "stale")).rows[0].r, "the defect, before 0076: the address is locked").toBe("DUPLICATE");
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  for (const r of [APP, AUTH]) await admin.query(`drop role if exists ${r}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0075 -> 0076 (real migrator, a populated scratch database)", () => {
  it("every existing row unchanged (no request closed by the migration); the doors keep their owner and grants; the stale request is then replaced and the waiting ones are still duplicates", async () => {
    const pre = { users: await digest("users"), sessions: await digest("user_sessions"), requests: await digest("account_requests"), audit: await digest("audit_events"), auditIds: (await c.query("select id from audit_events")).rows.map((r) => r.id as string), acl: await acl(), src: (await c.query("select md5(string_agg(prosrc, '|' order by oid::regprocedure::text)) m from pg_proc where oid = any($1::regprocedure[])", [doors])).rows[0].m };
    const t0 = Date.now(), db = createDb(url);
    try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
    const ms = Date.now() - t0;
    expect(await digest("users")).toEqual(pre.users); expect(await digest("user_sessions")).toEqual(pre.sessions);
    expect(await digest("account_requests"), "no request is closed or changed by the migration itself").toEqual(pre.requests);
    expect((await c.query("select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by x.id), '')) h from audit_events x where x.id = any($1::uuid[])", [pre.auditIds])).rows[0], "every pre-existing audit row unchanged").toEqual(pre.audit);
    const added = (await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [pre.auditIds])).rows.map((r) => r.event_type as string);
    expect(added.filter((e) => !e.startsWith("ddl.") && e !== "security.baseline_updated" /* 0081 (later in the chain): the audited reviewed-baseline row */ && e !== "security.privileged_change" /* 0087 (later in the chain): changing the audit trail's own security is recorded as privileged by the 0081 watch, as designed */), "the only rows added are the DDL audit trigger's records").toEqual([]);
    expect(await acl(), "owner, SECURITY DEFINER and EXECUTE grants kept").toEqual(pre.acl);
    expect(pre.acl.map((r) => r.prosecdef)).toEqual([true, true]);
    expect((await c.query("select md5(string_agg(prosrc, '|' order by oid::regprocedure::text)) m from pg_proc where oid = any($1::regprocedure[])", [doors])).rows[0].m, "the bodies were replaced").not.toBe(pre.src);
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(loadExpectedMigrations().length); expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull();
    // the new behaviour, on the upgraded data
    const again = randomUUID();
    expect((await c.query("select twins_admin_request_create($1, $2, 'Person', 'scrypt$placeholder$for$test', $3, now() + interval '10 minutes') r", [again, mail("stale"), h64(again)])).rows[0].r).toBe("CREATED");
    expect((await c.query("select id, status, password_hash is null pw_gone, verify_hash is null code_gone from account_requests where email = $1 order by created_at", [mail("stale")])).rows).toEqual([{ id: R.stale, status: "EXPIRED", pw_gone: true, code_gone: true }, { id: again, status: "PENDING_VERIFICATION", pw_gone: false, code_gone: false }]);
    expect((await c.query("select twins_admin_request_create($1, $2, 'Person', 'scrypt$placeholder$for$test', $3, now() + interval '10 minutes') r", [randomUUID(), mail("waiting"), h64("w")])).rows[0].r, "waiting for the owner: still a duplicate").toBe("DUPLICATE");
    expect((await c.query("select twins_admin_request_create($1, $2, 'Person', 'scrypt$placeholder$for$test', $3, now() + interval '10 minutes') r", [randomUUID(), mail("trader2"), h64("t")])).rows[0].r, "a trader request waiting: still a duplicate").toBe("DUPLICATE");
    expect((await c.query("select twins_admin_request_create($1, $2, 'Person', 'scrypt$placeholder$for$test', $3, now() + interval '10 minutes') r", [randomUUID(), mail("owner"), h64("o")])).rows[0].r, "an existing account: still a duplicate").toBe("DUPLICATE");
    expect((await c.query("select status from account_requests where id = any($1::uuid[]) order by id", [[R.waiting, R.trader]])).rows.map((r) => r.status)).toEqual(["PENDING_APPROVAL", "PENDING_APPROVAL"]);
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[d48] 0075 -> 0076 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  });
});
