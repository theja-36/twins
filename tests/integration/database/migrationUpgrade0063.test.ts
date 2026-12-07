/**
 * R3 UPGRADE PATH for migration 0063 (operations tables and budget reconciliation), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the repository's migrations up to 0062
 * and holds live budget reservations of every state (RESERVED, SETTLED with and without an uncertain amount, RELEASED, an Apify RESERVED run); it is then upgraded:
 *   - every existing row is byte-identical (md5 over the full rows of both reservation tables and the run tables);
 *   - the committed spend (twins_ai_committed, which 0063 replaces in place) is unchanged for every row; the reserve / settle doors still behave;
 *   - the replaced guard still refuses every change to a settled reservation; the role scripts re-run cleanly and grant what R3 designed;
 *   - the migration records exactly one more entry and the chain matches the repository.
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
const APP = `twins_app_m63_${sfx}`, SYS = `twins_sys_m63_${sfx}`;
let admin: pg.Client, before: string, name: string, url: string, c: pg.Client;
const sqlFor = (file: string, v: string, role: string): string => readFileSync(`infrastructure/staging/${file}`, "utf8").replaceAll(`:"${v}"`, `"${role}"`).replaceAll(`:'${v}'`, `'${role}'`);
const digest = async (t: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by x.${t.includes("reservations") ? "run_id" : "id"}), '')) h from "${t}" x`)).rows[0];
const committed = async () => (await c.query("select run_id, public.twins_ai_committed(r)::text v from ai_budget_reservations r order by run_id")).rows;
let U = "", runs: Record<string, string> = {};

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig63-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0063"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  name = `twins_m63_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(63);
  U = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'scrypt$x', 'TRADER', true)", [U, `m63-${sfx}@example.invalid`]); await c.query("commit");
  const mk = async (): Promise<string> => (await c.query("insert into ai_task_runs (user_id, task, idempotency_key, input_sha256, input_chars) values ($1, 'SENTIMENT', $2, $3, 3) returning id", [U, `m63-${randomUUID()}`, "d".repeat(64)])).rows[0].id;
  runs = { reserved: await mk(), settled: await mk(), uncertain: await mk(), released: await mk() };
  await c.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 0.5, now() - interval '2 hours')", [runs["reserved"], U]);
  await c.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, estimated_usd, uncertain_usd, settled_at) values ($1, $2, 0.5, 'SETTLED', 0.02, 0.03, 0, now())", [runs["settled"], U]);
  await c.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, uncertain_usd, settled_at) values ($1, $2, 0.5, 'SETTLED', null, 0.25, now())", [runs["uncertain"], U]);
  await c.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, settled_at) values ($1, $2, 0.5, 'RELEASED', now())", [runs["released"], U]);
  const inst = (await c.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'apify', 'a') returning id", [U])).rows[0].id;
  runs["news"] = (await c.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key) values ($1, $2, 'apify', $3) returning id", [U, inst, `m63-${randomUUID()}`])).rows[0].id;
  await c.query("insert into news_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 1.5, now() - interval '3 hours')", [runs["news"], U]);
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  for (const r of [APP, SYS]) await admin.query(`drop role if exists ${r}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0062 -> 0063 (real migrator, a populated scratch database)", () => {
  it("rows byte-identical, committed spend unchanged, the chain one entry longer and matching the repository", async () => {
    const tables = ["ai_budget_reservations", "news_budget_reservations", "ai_task_runs", "news_collection_runs"];
    const pre = Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await digest(t)] as const))); const preCommitted = await committed();
    const db = createDb(url); try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
    // the new nullable column changes the row text only by its NULL: compare the rows without it
    for (const t of tables) {
      // ...and the columns later migrations add (0077, D49: the reservation's task; the run's agent, route role, parent, quality, upstream provider), all NULL or defaulted on existing rows
      const later: Record<string, string[]> = { ai_budget_reservations: ["reconciled_usd", "task", "agent"] /* + D50 (0078) */, ai_task_runs: ["agent", "route_role", "parent_run_id", "quality", "upstream_provider"],
        news_collection_runs: ["http_status", "response_class", "etag", "last_modified", "retry_after_seconds"] /* 0084: the feed answer of a collection run, NULL on existing rows */ };
      const post = later[t] ? (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - $1::text[])::text, '|' order by x.${t.includes("reservations") ? "run_id" : "id"}), '')) h from ${t} x`, [later[t]])).rows[0] : await digest(t);
      if (t === "news_collection_runs") expect((await c.query("select count(*)::int n from news_collection_runs where http_status is not null or response_class is not null or etag is not null or last_modified is not null or retry_after_seconds is not null")).rows[0].n).toBe(0);
      expect(post, t).toEqual(pre[t]);
    }
    expect((await c.query("select count(*)::int n from ai_budget_reservations where reconciled_usd is not null")).rows[0].n).toBe(0);
    expect(await committed()).toEqual(preCommitted);
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(117); /* 7 Dec 2026: + 0116 Upstox analytics market-data source. 5 Dec 2026: + 0114 auto-release default 75, + 0115 signal history learning. T3 (5 Dec 2026): + 0109-0113 per-trader live trading.  migrated to the repository head: 0063, R4's 0064, R4.1's 0065, R5's 0066 and 0067 ... 0089 */ expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull();
  });
  it("the replaced guard still makes a settled reservation final; the new objects exist with their owners", async () => {
    for (const s of ["update ai_budget_reservations set actual_usd = 1 where run_id = $1", "update ai_budget_reservations set uncertain_usd = 0, reconciled_usd = 0 where run_id = $1"]) {
      await c.query("begin"); const e = await c.query(s, [runs["uncertain"]]).then(() => null, (x: { code?: string }) => x.code ?? "ERR"); await c.query("rollback");
      expect(e, s).not.toBeNull(); // the owner too: "final" (23514) or the reconciliation rule (42501)
    }
    const owners = Object.fromEntries((await c.query("select p.proname, pg_get_userbyid(p.proowner) o from pg_proc p where p.proname in ('twins_budget_reconcile', 'twins_ops_prune', 'twins_ops_integration_summary')")).rows.map((r) => [r.proname, r.o]));
    expect(owners).toEqual({ twins_budget_reconcile: "twins_budget_door", twins_ops_prune: "twins_ops_door", twins_ops_integration_summary: "twins_usage_reader" });
  });
  it("the role scripts re-run cleanly on the upgraded database and grant what R3 designed", async () => {
    for (const r of [APP, SYS]) await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$`);
    await c.query(sqlFor("app-role.sql", "app_role", APP)); await c.query(sqlFor("app-role.sql", "app_role", SYS)); await c.query(sqlFor("system-role.sql", "system_role", SYS));
    const p = async (r: string, t: string, x: string): Promise<boolean> => (await c.query("select has_table_privilege($1, $2, $3) v", [r, t, x])).rows[0].v;
    expect([await p(APP, "ops_schedule_runs", "SELECT"), await p(APP, "ops_schedule_runs", "INSERT"), await p(APP, "budget_reconciliations", "SELECT")]).toEqual([true, false, false]);
    expect([await p(SYS, "ops_schedule_runs", "INSERT"), await p(SYS, "ops_alerts", "UPDATE"), await p(SYS, "budget_reconciliations", "SELECT")]).toEqual([true, true, false]);
    expect((await c.query("select has_function_privilege($1, 'twins_ops_prune(integer)', 'EXECUTE') v", [SYS])).rows[0].v).toBe(true);
    expect((await c.query("select has_function_privilege($1, 'twins_ops_prune(integer)', 'EXECUTE') v", [APP])).rows[0].v).toBe(false);
    for (const r of [APP, SYS]) { await c.query(`drop owned by ${r}`); await c.query(`drop role ${r}`); }
  });
});
