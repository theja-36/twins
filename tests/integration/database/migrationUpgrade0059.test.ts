/**
 * R2-D UPGRADE PATH for migration 0059 (accounts and integration test-run indexes), on REAL PostgreSQL with the REAL drizzle migrator. Scratch databases are built from the repository's migrations up to 0058
 * (the state before 0059) and dropped by this test:
 *   1. holding legacy rows -> upgraded: rows byte-identical, both indexes valid and serving their reads in index order, the runtime role's privileges unchanged (real app-role.sql);
 *   2. an operator-pre-built CONCURRENT index is kept;
 *   3. an INVALID leftover of a failed concurrent build makes 0059 refuse, nothing recorded.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { describeMigrationMismatch, loadExpectedMigrations } from "../migrationState";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const NEW = ["accounts_user_created_idx", "integration_test_runs_instance_created_idx"];
const APP = `twins_app_m59_${randomBytes(3).toString("hex")}`;
let admin: pg.Client, before: string;
const scratch: Array<{ name: string; c: pg.Client; db: ReturnType<typeof createDb> }> = [];

async function at0058(): Promise<{ url: string; c: pg.Client }> {
  const name = `twins_m59_${randomBytes(4).toString("hex")}`, u = new URL(URL_); u.pathname = `/${name}`;
  await admin.query(`create database ${name}`);
  const db = createDb(u.toString()); await migrateWithRetry(db, { migrationsFolder: before });
  const c = new pg.Client({ connectionString: u.toString() }); await c.connect(); scratch.push({ name, c, db });
  return { url: u.toString(), c };
}
const upgrade = async (url: string): Promise<void> => { const db = createDb(url); try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); } };
const recorded = async (c: pg.Client) => (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
const digest = async (c: pg.Client, t: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x.id), '')) h from "${t}" x`)).rows[0];

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig59-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0059"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
}, 60_000);
afterAll(async () => {
  for (const s of scratch) { await s.c.end().catch(() => undefined); await (s.db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); }
  for (const s of scratch) await admin.query(`drop database if exists ${s.name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0058 -> 0059 (real migrator, scratch databases)", () => {
  it("1. legacy rows survive byte-for-byte; both indexes are valid and serve their reads in index order; the runtime role's privileges are unchanged", async () => {
    const s = await at0058(), c = s.c, want = loadExpectedMigrations(DRIZZLE);
    expect(describeMigrationMismatch(want.slice(0, 59), await recorded(c))).toBeNull();
    expect(describeMigrationMismatch(want, await recorded(c))).toMatch(/behind: 59 of 101 migrations applied; missing 0059_tenant_scaling_indexes/);
    const users = [randomUUID(), randomUUID()];
    await c.query("begin"); await c.query("set local session_replication_role = replica");
    for (const u of users) {
      await c.query("insert into users (id, email, password_hash) values ($1, $2, 'x')", [u, `${u}@example.invalid`]);
      await c.query("insert into accounts (id, user_id, name, trading_mode, created_at) select gen_random_uuid(), $1, 'paper ' || g, 'paper', now() - g * interval '1 day' from generate_series(1, 3) g", [u]);
      const inst = randomUUID(); await c.query("insert into integration_instances (id, user_id, provider_id, name) values ($1, $2, 'kite', 'k')", [inst, u]);
      await c.query("insert into integration_test_runs (id, user_id, instance_id, ok, created_at) select gen_random_uuid(), $1, $2, g % 2 = 0, now() - g * interval '1 hour' from generate_series(1, 50) g", [u, inst]);
    }
    await c.query("commit");
    const pre = { a: await digest(c, "accounts"), t: await digest(c, "integration_test_runs") };
    await c.query(`create role ${APP} nologin`);
    await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
    const grants = async () => (await c.query("select table_name, privilege_type from information_schema.role_table_grants where grantee = $1 order by 1, 2", [APP])).rows;
    const g0 = await grants();
    await upgrade(s.url);
    expect(describeMigrationMismatch(want, await recorded(c))).toBeNull();
    expect({ a: await digest(c, "accounts"), t: await digest(c, "integration_test_runs") }).toEqual(pre);
    expect(await grants()).toEqual(g0);
    expect((await c.query("select c.relname, i.indisvalid, i.indisready from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = any($1) order by 1", [NEW])).rows).toEqual(NEW.map((relname) => ({ relname, indisvalid: true, indisready: true })));
    await c.query("analyze"); await c.query("begin"); await c.query("set local enable_seqscan = off"); await c.query("set local enable_bitmapscan = off");
    for (const [ix, q, args] of [["accounts_user_created_idx", "select * from accounts where user_id = $1 order by created_at, id", [users[0]]], ["integration_test_runs_instance_created_idx", "select * from integration_test_runs where instance_id = (select id from integration_instances where user_id = $1) and user_id = $1 order by created_at desc limit 20", [users[0]]]] as const) {
      const plan = JSON.stringify((await c.query(`explain (format json) ${q}`, [...args])).rows[0]["QUERY PLAN"]);
      expect(plan, ix).toContain(`"Index Name":"${ix}"`); expect(plan, ix).not.toContain('"Node Type":"Sort"');
    }
    await c.query("rollback"); await c.query(`drop owned by ${APP}`); await c.query(`drop role ${APP}`);
  }, 120_000);

  it("2. an index the operator pre-built CONCURRENTLY is kept: 0059 records itself and does not rebuild it", async () => {
    const s = await at0058();
    await s.c.query("create index concurrently accounts_user_created_idx on accounts (user_id, created_at, id)");
    const oid = (await s.c.query("select 'accounts_user_created_idx'::regclass::oid o")).rows[0].o;
    await upgrade(s.url);
    expect((await s.c.query("select 'accounts_user_created_idx'::regclass::oid o")).rows[0].o).toBe(oid);
    expect(describeMigrationMismatch(loadExpectedMigrations(DRIZZLE), await recorded(s.c))).toBeNull();
  }, 120_000);

  it("3. an INVALID index left by a failed concurrent build makes 0059 refuse; nothing is recorded and nothing half-applied", async () => {
    const s = await at0058();
    await s.c.query("create index tmp_m59 on integration_test_runs (instance_id)"); await s.c.query("alter index tmp_m59 rename to integration_test_runs_instance_created_idx");
    await s.c.query("update pg_index set indisvalid = false where indexrelid = 'integration_test_runs_instance_created_idx'::regclass"); // simulate a failed CREATE INDEX CONCURRENTLY
    const err = await upgrade(s.url).then(() => null, (e: unknown) => e as { message: string; cause?: { message?: string } });
    expect(err, "the migration must refuse").not.toBeNull();
    expect(err!.cause?.message ?? err!.message).toMatch(/0059: index integration_test_runs_instance_created_idx exists but is INVALID/);
    expect(await recorded(s.c)).toHaveLength(59);
    expect((await s.c.query("select count(*)::int n from pg_class where relname = 'accounts_user_created_idx'")).rows[0].n).toBe(0);
  }, 120_000);
});
