/**
 * R2-D UPGRADE PATH for migration 0058 (tenant list indexes), on REAL PostgreSQL with the REAL drizzle migrator. Three scratch databases are built from the repository's migrations 0000-0057 (the state before
 * 0058), created and dropped by this test:
 *   1. holding legacy data for two traders -> upgraded to 0058: data byte-identical, the four indexes valid and used for the owner lists, and the runtime role's privileges unchanged (real app-role.sql);
 *   2. where the operator PRE-BUILT one index with CREATE INDEX CONCURRENTLY (the documented low-lock path) -> 0058 keeps that index and records itself;
 *   3. where a failed concurrent build left an INVALID index with one of the names -> 0058 refuses, nothing is recorded, and the error names the index.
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
const NEW = ["news_runs_user_started_idx", "paper_orders_user_created_idx", "paper_positions_user_opened_idx", "user_decisions_user_created_idx"];
const APP = `twins_app_m58_${randomBytes(3).toString("hex")}`;
let admin: pg.Client, before: string;
const scratch: Array<{ name: string; c: pg.Client; db: ReturnType<typeof createDb> }> = [];

async function at0057(): Promise<{ name: string; url: string; c: pg.Client }> {
  const name = `twins_m58_${randomBytes(4).toString("hex")}`, u = new URL(URL_); u.pathname = `/${name}`;
  await admin.query(`create database ${name}`);
  const db = createDb(u.toString()); await migrateWithRetry(db, { migrationsFolder: before });
  const c = new pg.Client({ connectionString: u.toString() }); await c.connect(); scratch.push({ name, c, db });
  return { name, url: u.toString(), c };
}
const upgrade = async (url: string): Promise<void> => { const db = createDb(url); try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); } };
const recorded = async (c: pg.Client) => (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
/** Columns later migrations add to these tables (NULL on existing rows): left out of the byte comparison and asserted NULL separately. 0084: the feed answer of a collection run. */
const LATER: Record<string, string[]> = { news_collection_runs: ["http_status", "response_class", "etag", "last_modified", "retry_after_seconds"], paper_orders: ["intended_price", "stop_price"] /* 0095 (Phase 9 step 29) and 0103 (step 45): never back-filled, so they stay NULL on legacy rows */ };
const digest = async (c: pg.Client, t: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - $1::text[])::text, '|' order by x.id), '')) h from "${t}" x`, [LATER[t] ?? []])).rows[0];

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig58-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0058"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
}, 60_000);
afterAll(async () => {
  for (const s of scratch) { await s.c.end().catch(() => undefined); await (s.db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); }
  for (const s of scratch) await admin.query(`drop database if exists ${s.name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0057 -> 0058 (real migrator, scratch databases)", () => {
  it("1. legacy data for two traders survives byte-for-byte; the indexes are valid and serve the owner lists; the runtime role's privileges are unchanged", async () => {
    const s = await at0057(), c = s.c;
    const want = loadExpectedMigrations(DRIZZLE);
    expect(describeMigrationMismatch(want.slice(0, 58), await recorded(c))).toBeNull();
    expect(describeMigrationMismatch(want, await recorded(c))).toMatch(/behind: 58 of 116 migrations applied; missing 0058_tenant_list_indexes/);
    // legacy rows written before 0058 (bulk-loaded; triggers and FK checks off for the load only, every CHECK constraint still applies)
    const users = [randomUUID(), randomUUID()], accts = [randomUUID(), randomUUID()], inst = [randomUUID(), randomUUID()];
    await c.query("begin"); await c.query("set local session_replication_role = replica");
    for (let i = 0; i < 2; i++) {
      await c.query("insert into users (id, email, password_hash) values ($1, $2, 'x')", [users[i], `${users[i]}@example.invalid`]);
      await c.query("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'paper', 'paper')", [accts[i], users[i]]);
      await c.query("insert into integration_instances (id, user_id, provider_id, name) values ($1, $2, 'apify', 'a')", [inst[i], users[i]]);
      await c.query(`insert into user_decisions (id, user_id, account_id, candidate_id, outcome, workflow_state, explanation, valid_from, valid_until, created_at)
        select gen_random_uuid(), $1, $2, gen_random_uuid(), 'QUALIFIED', 'APPROVED', '{}', t, t + interval '15 minutes', t from (select now() - g * interval '1 hour' t from generate_series(1, 300) g) x`, [users[i], accts[i]]);
      await c.query(`insert into paper_positions (id, user_id, account_id, decision_id, instrument, exchange, side, quantity, initial_quantity, avg_entry_price, initial_stop, stop_loss, targets, rules, status, opened_at)
        select gen_random_uuid(), user_id, account_id, id, 'NIFTY', 'NSE', 'BUY', 50, 50, 100, 98, 98, '[]', '{}', 'OPEN', created_at from user_decisions where user_id = $1`, [users[i]]);
      await c.query(`insert into paper_orders (id, user_id, account_id, decision_id, execution_request_id, purpose, instrument, exchange, side, order_type, quantity, filled_quantity, status, idempotency_key, created_at)
        select gen_random_uuid(), user_id, account_id, id, gen_random_uuid(), 'ENTRY', 'NIFTY', 'NSE', 'BUY', 'MARKET', 50, 50, 'FILLED', 'legacy-' || id, created_at from user_decisions where user_id = $1`, [users[i]]);
      await c.query(`insert into news_collection_runs (id, user_id, instance_id, source_id, idempotency_key, status, started_at) select gen_random_uuid(), $1, $2, 'apify', 'legacy-run-' || g, 'SUCCEEDED', now() - g * interval '1 hour' from generate_series(1, 300) g`, [users[i], inst[i]]);
    }
    await c.query("commit");
    const tables = ["user_decisions", "paper_positions", "paper_orders", "news_collection_runs"], pre: Record<string, unknown> = {};
    for (const t of tables) pre[t] = await digest(c, t);
    await c.query(`create role ${APP} nologin`);
    await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
    const grants = async () => (await c.query("select table_name, privilege_type from information_schema.role_table_grants where grantee = $1 order by 1, 2", [APP])).rows;
    const g0 = await grants();
    await upgrade(s.url);
    expect(describeMigrationMismatch(want, await recorded(c))).toBeNull();
    for (const t of tables) expect(await digest(c, t), t).toEqual(pre[t]);
    for (const [t, cols] of Object.entries(LATER)) expect((await c.query(`select count(*)::int n from "${t}" where ${cols.map((k) => `${k} is not null`).join(" or ")}`)).rows[0].n, t).toBe(0);
    expect(await grants()).toEqual(g0);
    const idx = (await c.query("select c.relname, i.indisvalid, i.indisready from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname = any($1) order by 1", [NEW])).rows;
    expect(idx).toEqual(NEW.map((relname) => ({ relname, indisvalid: true, indisready: true })));
    // the planner can serve each owner list in index order with no sort (seq/bitmap scans disabled only to make the capability observable on a small table)
    await c.query("analyze");
    const plans: Array<[string, string]> = [
      ["paper_positions_user_opened_idx", "select * from paper_positions where user_id = $1 order by opened_at, id limit 200"],
      ["paper_orders_user_created_idx", "select * from paper_orders where user_id = $1 order by created_at, id limit 200"],
      ["user_decisions_user_created_idx", "select * from user_decisions where user_id = $1 order by created_at desc, id limit 200"],
    ];
    await c.query("begin"); await c.query("set local enable_seqscan = off"); await c.query("set local enable_bitmapscan = off");
    for (const [ix, q] of plans) { const p = (await c.query(`explain (format json) ${q}`, [users[0]])).rows[0]["QUERY PLAN"][0].Plan; const txt = JSON.stringify(p); expect(txt, ix).toContain(`"Index Name":"${ix}"`); expect(txt, ix).not.toContain('"Node Type":"Sort"'); }
    await c.query("rollback");
    await c.query(`drop owned by ${APP}`); await c.query(`drop role ${APP}`);
  }, 120_000);

  it("2. an index the operator pre-built CONCURRENTLY (outside the migrator, no write lock) is kept: 0058 records itself and does not rebuild it", async () => {
    const s = await at0057();
    await s.c.query("create index concurrently paper_positions_user_opened_idx on paper_positions (user_id, opened_at, id)");
    const oid = (await s.c.query("select 'paper_positions_user_opened_idx'::regclass::oid o")).rows[0].o;
    await upgrade(s.url);
    expect((await s.c.query("select 'paper_positions_user_opened_idx'::regclass::oid o")).rows[0].o).toBe(oid);
    expect(describeMigrationMismatch(loadExpectedMigrations(DRIZZLE), await recorded(s.c))).toBeNull();
  }, 120_000);

  it("3. an INVALID index left by a failed concurrent build makes 0058 refuse; the migration is not recorded and the message names the index", async () => {
    const s = await at0057();
    await s.c.query("create index orders_tmp on paper_orders (user_id)"); // simulate a failed CREATE INDEX CONCURRENTLY: an index with the 0058 name that the catalogue marks invalid
    await s.c.query("alter index orders_tmp rename to paper_orders_user_created_idx");
    await s.c.query("update pg_index set indisvalid = false where indexrelid = 'paper_orders_user_created_idx'::regclass");
    const err = await upgrade(s.url).then(() => null, (e: unknown) => e as { message: string; cause?: { message?: string } });
    expect(err, "the migration must refuse").not.toBeNull();
    expect(err!.cause?.message ?? err!.message).toMatch(/0058: index paper_orders_user_created_idx exists but is INVALID/); // drizzle wraps the database error as "Failed query"; the cause is PostgreSQL's own message
    expect(await recorded(s.c)).toHaveLength(58);
    expect((await s.c.query("select count(*)::int n from pg_class where relname = any($1)", [NEW.filter((n) => n !== "paper_orders_user_created_idx")])).rows[0].n).toBe(0); // the transaction rolled back: nothing half-applied
  }, 120_000);

  it("4. [R2-F] the documented locking holds: while 0058's CREATE INDEX runs (transaction open), READS of the table proceed and WRITES wait", async () => {
    const s = await at0057(), u = new URL(URL_); u.pathname = `/${s.name}`;
    const other = new pg.Client({ connectionString: u.toString() }); await other.connect();
    try {
      await s.c.query("begin"); await s.c.query("create index paper_positions_user_opened_idx on paper_positions (user_id, opened_at, id)"); // the migration's statement, transaction held open
      await other.query("set lock_timeout = '400ms'");
      expect((await other.query("select count(*)::int n from paper_positions")).rows[0].n).toBe(0); // a read is not blocked
      const w = await other.query("insert into paper_positions (id) values (gen_random_uuid())").then(() => null, (e: { code?: string }) => e.code);
      expect(w).toBe("55P03"); // lock_not_available: the write waited for the index build's SHARE lock
      await s.c.query("rollback");
    } finally { await other.end(); }
  }, 120_000);
});