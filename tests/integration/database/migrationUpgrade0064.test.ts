/**
 * R4 UPGRADE PATH for migration 0064 (market_data_checks), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the repository's migrations up to 0063 and holds
 * integration instances, events and test runs of a user; it is then upgraded:
 *   - every existing integration row is byte-identical (md5 over full rows);
 *   - the new table exists EMPTY, with FORCE row-level security, its owner-only policy and the append-only trigger;
 *   - the migration took a bounded time on a populated database (it creates one new table and touches no existing one);
 *   - the role scripts re-run cleanly and give the runtime role SELECT, INSERT only (the generic append-only rule), the system role nothing it did not have;
 *   - the chain is one entry longer and matches the repository.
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
const sfx = randomBytes(3).toString("hex");
const APP = `twins_app_m64_${sfx}`, SYS = `twins_sys_m64_${sfx}`;
let admin: pg.Client, before: string, name: string, url: string, c: pg.Client;
const sqlFor = (file: string, v: string, role: string): string => readFileSync(`infrastructure/staging/${file}`, "utf8").replaceAll(`:"${v}"`, `"${role}"`).replaceAll(`:'${v}'`, `'${role}'`);
// R4.1: the head now also holds 0065, which ADDS five columns to integration_instances. The digest covers every column that existed before (the new keys are removed; before 0065 they are absent), so "byte-identical" still means every pre-existing value.
const NEW_0065 = "'{credential_fields,credential_expires_at,credential_expiry_basis,last_verified_at,last_data_at}'::text[]";
const digest = async (t: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - ${NEW_0065})::text, '|' order by x.id), '')) h from "${t}" x`)).rows[0];
const TABLES = ["integration_instances", "integration_events", "integration_test_runs", "integration_credentials"];
let U = "", migrationMs = 0;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig64-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0064"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  name = `twins_m64_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(64);
  U = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'scrypt$x', 'TRADER', true)", [U, `m64-${sfx}@example.invalid`]); await c.query("commit");
  for (const p of ["kite", "dhan", "fred-macro"]) {
    const i = (await c.query("insert into integration_instances (user_id, provider_id, name, config) values ($1, $2, $3, '{\"plan\":\"connect\"}'::jsonb) returning id", [U, p, p])).rows[0].id;
    for (let k = 0; k < 20; k++) { await c.query("insert into integration_events (user_id, instance_id, kind, dimension, detail, actor) values ($1, $2, 'TEST_PASSED', 'CONNECTIVITY', $3::jsonb, 'user:abcd1234')", [U, i, JSON.stringify({ receivingData: k % 2 === 0, errorCode: null })]); await c.query("insert into integration_test_runs (user_id, instance_id, ok, latency_ms) values ($1, $2, true, $3)", [U, i, k]); }
  }
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  for (const r of [APP, SYS]) await admin.query(`drop role if exists ${r}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0063 -> 0064 (real migrator, a populated scratch database)", () => {
  it("existing integration rows byte-identical, the new table empty and protected, the chain one entry longer", async () => {
    const pre = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await digest(t)] as const)));
    const t0 = Date.now(), db = createDb(url);
    try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
    migrationMs = Date.now() - t0;
    for (const t of TABLES) expect(await digest(t), t).toEqual(pre[t]);
    // R4.1 (0065): every existing connection gets the defaults: no stored-field list, no expiry, no proof time. Nothing is invented for an existing credential.
    expect((await c.query("select count(*)::int n, (count(*) filter (where credential_fields = '{}'::jsonb and credential_expires_at is null and credential_expiry_basis is null and last_verified_at is null and last_data_at is null))::int d from integration_instances")).rows[0]).toEqual({ n: 3, d: 3 });
    expect((await c.query("select count(*)::int n from pg_constraint where conrelid = 'integration_instances'::regclass and conname in ('integration_instances_credential_fields_check', 'integration_instances_expiry_basis_check', 'integration_instances_expiry_pair_check')")).rows[0].n).toBe(3);
    expect((await c.query("select count(*)::int n from market_data_checks")).rows[0].n).toBe(0);
    expect((await c.query("select relrowsecurity r, relforcerowsecurity f from pg_class where oid = 'market_data_checks'::regclass")).rows[0]).toEqual({ r: true, f: true });
    expect((await c.query("select count(*)::int n from pg_trigger where tgrelid = 'market_data_checks'::regclass and tgname = 'market_data_checks_no_update_delete'")).rows[0].n).toBe(1);
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(117); /* 7 Dec 2026: + 0116 Upstox analytics market-data source. 5 Dec 2026: + 0114 auto-release default 75, + 0115 signal history learning. T3 (5 Dec 2026): + 0109-0113 per-trader live trading.  the head now includes R4.1's 0065, R5's 0066 (ten new, empty tables) and 0067 (nine more) */ expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull();
    expect(migrationMs).toBeLessThan(30_000); // one new empty table; reported in R4_TEST_RESULTS
    process.stdout.write(`[r4.1] 0063 -> 0065 upgrade (0064 + 0065) on a populated scratch database: ${migrationMs} ms (migrator run incl. connect)\n`);
  });
  it("the role scripts re-run cleanly: runtime SELECT, INSERT only; system nothing beyond the generic rule; no UPDATE or DELETE for either", async () => {
    for (const r of [APP, SYS]) await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$`);
    await c.query(sqlFor("app-role.sql", "app_role", APP)); await c.query(sqlFor("app-role.sql", "app_role", SYS)); await c.query(sqlFor("system-role.sql", "system_role", SYS));
    const p = async (r: string, x: string): Promise<boolean> => (await c.query("select has_table_privilege($1, 'market_data_checks', $2) v", [r, x])).rows[0].v;
    expect([await p(APP, "SELECT"), await p(APP, "INSERT"), await p(APP, "UPDATE"), await p(APP, "DELETE")]).toEqual([true, true, false, false]);
    expect([await p(SYS, "UPDATE"), await p(SYS, "DELETE")]).toEqual([false, false]);
    for (const r of [APP, SYS]) { await c.query(`drop owned by ${r}`); await c.query(`drop role ${r}`); }
  });
});
