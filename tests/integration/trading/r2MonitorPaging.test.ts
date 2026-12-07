/**
 * R2-E defect R2-D01 / R2-D02 (real PostgreSQL, real execution package): the background position monitor and its look-ups must see EVERY position of a trader, not the oldest 200 / 500.
 * Before the fix, `monitorPositions` read only the first 200 OPEN positions (oldest first) and `reconcilePosition` / the position syncs found a position by scanning the oldest 500 positions of the user,
 * so a trader's newest positions became invisible to stop/target management once those counts were passed.
 * A SCRATCH database is used (created and dropped here): the bulk load skips triggers, and those rows must not reach the shared database whose global invariants other suites check.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { DEFAULT_EXECUTION_CONFIG, monitorPositions, reconcilePosition, type ExecutionDeps } from "../../../packages/execution/src/index";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const NAME = `twins_r2mon_${randomBytes(4).toString("hex")}`, url = (() => { const u = new URL(URL_); u.pathname = `/${NAME}`; return u.toString(); })();
const U = randomUUID(), ACC = randomUUID(), NOW = new Date("2031-01-06T05:00:00Z");
let admin: pg.Client, c: pg.Client, db: ReturnType<typeof createDb>, NEWEST: string;
const deps = (): ExecutionDeps => ({ eval: { db, now: () => NOW } as never, prices: null, config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } });

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect(); await admin.query(`create database ${NAME}`);
  db = createDb(url); await migrateWithRetry(db, { migrationsFolder: DRIZZLE });
  c = new pg.Client({ connectionString: url }); await c.connect();
  await c.query("begin"); await c.query("set local session_replication_role = replica");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [U, `${U}@example.invalid`]);
  await c.query("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'paper', 'paper')", [ACC, U]);
  // 600 positions in time order: 399 CLOSED, then 201 OPEN (the newest). The newest CLOSED one is position #399 - beyond nothing; the OPEN ones are #400..#600, i.e. past the old 500 window for #501..#600.
  await c.query(`insert into user_decisions (id, user_id, account_id, candidate_id, outcome, workflow_state, explanation, valid_from, valid_until, created_at)
    select gen_random_uuid(), $1, $2, gen_random_uuid(), 'QUALIFIED', 'APPROVED', '{}', t, t + interval '15 minutes', t from (select timestamptz '2030-01-01' + g * interval '1 hour' t from generate_series(1, 600) g) x`, [U, ACC]);
  await c.query(`insert into paper_positions (id, user_id, account_id, decision_id, instrument, exchange, side, quantity, initial_quantity, avg_entry_price, initial_stop, stop_loss, targets, rules, status, opened_at, closed_at, exit_reason)
    select gen_random_uuid(), user_id, account_id, id, 'NIFTY', 'NSE', 'BUY', case when rn > 399 then 50 else 0 end, 50, 100, 98, 98, '[]', '{"lotSize": 50}', case when rn > 399 then 'OPEN' else 'CLOSED' end, created_at,
           case when rn > 399 then null else created_at + interval '1 minute' end, case when rn > 399 then null else 'STOP' end
    from (select d.*, row_number() over (order by created_at) rn from user_decisions d where user_id = $1) d`, [U]);
  await c.query("commit");
  NEWEST = (await c.query("select id from paper_positions where user_id = $1 and status = 'OPEN' order by opened_at desc limit 1", [U])).rows[0].id as string;
}, 120_000);
afterAll(async () => {
  await c?.end(); await (db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined);
  await admin?.query(`drop database if exists ${NAME} with (force)`); await admin?.end();
});

describe("background monitor sees every position (R2-D01, R2-D02)", () => {
  it("the fixture is what the test claims: 600 positions, 201 OPEN, the newest one past the 500th", async () => {
    const r = (await c.query("select count(*)::int n, count(*) filter (where status = 'OPEN')::int open from paper_positions where user_id = $1", [U])).rows[0];
    expect(r).toEqual({ n: 600, open: 201 });
    const rank = (await c.query("select rn from (select id, row_number() over (order by opened_at, id) rn from paper_positions where user_id = $1) x where id = $2", [U, NEWEST])).rows[0].rn;
    expect(Number(rank)).toBe(600);
  });
  it("R2-D01: one monitor cycle examines all 201 OPEN positions (not the oldest 200)", async () => {
    const r = await monitorPositions(deps());
    expect(r.positions).toBe(201);
    expect(r.unmonitored).toBe(201); // no price provider in this test: every OPEN position is recorded PRICE_UNAVAILABLE, none is skipped silently
    const ev = (await c.query("select count(distinct position_id)::int n from paper_position_events where user_id = $1 and kind = 'PRICE_UNAVAILABLE'", [U])).rows[0].n;
    expect(ev).toBe(201);
  });
  it("R2-D02: reconcilePosition finds the trader's NEWEST position (the 600th), not only the oldest 500", async () => {
    const out = await reconcilePosition(deps(), U, NEWEST);
    expect(out).not.toBeNull();
  });
});
