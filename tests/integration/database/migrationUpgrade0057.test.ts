/**
 * Stage 10.9 UPGRADE PATH: a database built from the repository's migrations 0000-0056 (the state before 0057), holding legacy data — a marketplace job left RUNNING by a pre-lease runner and budget reservations
 * written while the budget ledgers had no row-level security — is upgraded by the REAL migrator to 0057. Also proves that the 0052/0054 files are byte-identical to what such a database recorded (no in-place
 * edit survives: describeMigrationMismatch would report "different content"). The scratch database is created and dropped by this test.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimMarketplaceJob, createDb } from "../../../packages/database/src/index";
import { describeMigrationMismatch, loadExpectedMigrations } from "../migrationState";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const NAME = `twins_upgrade_${randomBytes(4).toString("hex")}`, url = (() => { const u = new URL(URL_); u.pathname = `/${NAME}`; return u.toString(); })();
let admin: pg.Client, c: pg.Client, before: string, db: ReturnType<typeof createDb>;
const U = randomUUID(), JOB = randomUUID();
const recorded = async () => (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect(); await admin.query(`create database ${NAME}`);
  // the migrations folder as it was before 0057: identical files, journal truncated to 0000-0056
  before = mkdtempSync(join(tmpdir(), "twins-mig-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0057"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before });
  c = new pg.Client({ connectionString: url }); await c.connect();
}, 120_000);
afterAll(async () => { await c?.end(); await (db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); await admin?.query(`drop database if exists ${NAME} with (force)`); await admin?.end(); if (before) rmSync(before, { recursive: true, force: true }); });

describe("upgrade 0056 -> 0057 with legacy data (real migrator, scratch database)", () => {
  it("the pre-0057 history matches the repository byte-for-byte (0052 and 0054 were restored, not edited in place)", async () => {
    const r = await recorded(), want = loadExpectedMigrations(DRIZZLE);
    expect(r).toHaveLength(57); expect(describeMigrationMismatch(want.slice(0, 57), r)).toBeNull();
    expect(describeMigrationMismatch(want, r)).toMatch(/behind: 57 of 108 migrations applied; missing 0057_integration_doors_and_runner_leases/);
    const old = (await c.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('news_budget_reservations', 'telegram_connections') order by 1")).rows;
    expect(old).toEqual([{ relname: "news_budget_reservations", relrowsecurity: false, relforcerowsecurity: false }, { relname: "telegram_connections", relrowsecurity: true, relforcerowsecurity: false }]); // the state 0057 corrects
  });
  it("legacy data survives the upgrade; a job a pre-lease runner left RUNNING becomes reclaimable (as a RECOVERY, never as a fresh run); the doors move to the door roles", async () => {
    await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [U, `${U}@example.invalid`]); await c.query("commit");
    const inst = (await c.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'apify', 'a') returning id", [U])).rows[0].id as string;
    const run = (await c.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key) values ($1, $2, 'apify', $3) returning id", [U, inst, `idem-${randomUUID()}`])).rows[0].id as string;
    await c.query("insert into news_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 3.5)", [run, U]);
    const mi = (await c.query("insert into marketplace_installations (user_id, module_id) values ($1, 'twins-reference-sma') returning id", [U])).rows[0].id as string;
    await c.query("insert into marketplace_jobs (id, user_id, installation_id, kind, idempotency_key, status, started_at, runner_id) values ($1, $2, $3, 'HEALTH', $4, 'RUNNING', now() - interval '1 hour', 'old-runner')", [JOB, U, mi, `idem-${randomUUID()}`]);
    await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); // the real folder: applies 0057 only
    expect(describeMigrationMismatch(loadExpectedMigrations(DRIZZLE), await recorded())).toBeNull();
    expect((await c.query("select relforcerowsecurity from pg_class where relname = 'news_budget_reservations'")).rows[0].relforcerowsecurity).toBe(true);
    expect((await c.query("select count(*)::int as n from news_budget_reservations where run_id = $1", [run])).rows[0].n).toBe(1);
    expect((await c.query("select pg_get_userbyid(proowner) as o from pg_proc where proname = 'twins_news_platform_usage'")).rows[0].o).toBe("twins_budget_door");
    await c.query("begin"); await c.query("select twins_bind_system_user($1::uuid)", [U]);
    expect(Number((await c.query("select reserved_usd from twins_news_platform_usage()")).rows[0].reserved_usd)).toBeGreaterThanOrEqual(3.5); // the legacy row is read through the door role under FORCE
    await c.query("rollback");
    const j = (await c.query("select status, lease_expires_at, attempts from marketplace_jobs where id = $1", [JOB])).rows[0]; expect(j.status).toBe("RUNNING"); expect(j.lease_expires_at).not.toBeNull(); expect(j.attempts).toBe(0);
    const claim = await claimMarketplaceJob(db as never, "upgrade-runner", 30); expect(claim).toMatchObject({ jobId: JOB, ownerId: U, recovered: true, attempt: 1 });
  });
});
