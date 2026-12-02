/**
 * UPGRADE PATH for migration 0103 (step 45, GR-09 / PX-02: stop-entry orders for the paper simulation), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the
 * repository's migrations BEFORE 0103 and populated with the orders and fills a deployment holds today (market and limit entries, filled and resting; an exit with its intended price). 0103 is then
 * applied on its own and the test proves:
 *   1. every existing order and fill is byte-identical (the new column is NULL on all of them), the two older guard functions are untouched, and the older rules still hold on the old rows;
 *   2. the widened order-type CHECK admits exactly the four shapes (MARKET, LIMIT, STOP, STOP_LIMIT) and refuses every malformed stop order (no trigger, a trigger on an exit, a limit on the
 *      wrong side of the trigger, a stop price on a market or limit order);
 *   3. the stop price is set once: paper_orders_stop_price_fixed refuses any later change, on a stop order and on any other order, while the order's status still moves;
 *   4. paper_fills_stop_entry_guard refuses a fill of a stop entry on the wrong side of its trigger (every fill, also the remainder after a partial fill) and a stop-limit fill worse than its
 *      limit, admits a fill at or through the trigger (a gap included), leaves market and limit orders to their own guard, and holds for the runtime role under row-level security;
 *   5. the chain continues to the repository head on the populated database.
 * Legacy rows and the stop orders under test are bulk-loaded with triggers and foreign-key checks off for the load only (as in migrationUpgrade0058): every CHECK constraint still applies, and
 * every trigger is back on for the assertions. The fill prices are the ones the engine would produce (entry slippage 5 bps): 101 x 1.0005 = 101.0505, 104 x 1.0005 = 104.052, 99 x 0.9995 = 98.9505.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, listPaperOrders } from "../../../packages/database/src/index";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { describeMigrationMismatch, loadExpectedMigrations } from "../migrationState";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const TAG = "0103_stop_entry_orders", APP = `twins_app_m103_${randomBytes(3).toString("hex")}`;
let admin: pg.Client, before: string, through: string, name: string, url: string, c: pg.Client;
const U = randomUUID(), OTHER = randomUUID(), ACC = randomUUID(), DEC = randomUUID(), RQ = randomUUID(), POS = randomUUID();
/** The orders a deployment holds before 0103. */
const OLD = { marketFilled: randomUUID(), marketResting: randomUUID(), limitBuy: randomUUID(), limitSell: randomUUID(), exit: randomUUID() };
/** The stop orders loaded after the upgrade (all ACCEPTED and unfilled). */
const STOP = { buy: randomUUID(), sell: randomUUID(), buyLimit: randomUUID(), sellLimit: randomUUID(), partial: randomUUID() };

/** A migrations folder holding every migration whose tag sorts before `upTo` (the SQL files and a journal cut to match; nothing else is needed by the migrator). */
const folder = (upTo: string, prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), prefix)); mkdirSync(join(d, "meta"));
  const j = JSON.parse(readFileSync(join(DRIZZLE, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < upTo);
  for (const e of j.entries) copyFileSync(join(DRIZZLE, `${e.tag}.sql`), join(d, `${e.tag}.sql`));
  writeFileSync(join(d, "meta/_journal.json"), JSON.stringify(j)); return d;
};
const run = async (dir: string): Promise<void> => { const db = createDb(url); try { await migrateWithRetry(db, { migrationsFolder: dir }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end().catch(() => undefined); } };
const recorded = async () => (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
/** The rows of a table without the column 0103 adds, as one count and one hash. */
const digest = async (t: "paper_orders" | "paper_fills") => (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - 'stop_price')::text, '|' order by x.id), '')) h from "${t}" x`)).rows[0] as { n: number; h: string };
const src = async (fn: string) => (await c.query("select md5(prosrc) h from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [fn])).rows.map((r) => r.h as string);

interface OrderRow { id: string; purpose?: "ENTRY" | "EXIT"; side?: "BUY" | "SELL"; type: string; qty?: number; limit?: number | null; stop?: number | null; filled?: number; avg?: number | null; status?: string }
/** One paper_orders row written directly. `withStop` false leaves the stop_price column out of the statement (the only way to write a row before 0103). */
const order = (o: OrderRow, withStop = true) => {
  const exit = o.purpose === "EXIT";
  const cols = ["id", "user_id", "account_id", "decision_id", "execution_request_id", "position_id", "purpose", "exit_reason", "instrument", "exchange", "side", "order_type", "quantity", "limit_price", "intended_price", "filled_quantity", "avg_fill_price", "status", "idempotency_key"];
  const vals: unknown[] = [o.id, U, ACC, DEC, RQ, exit ? POS : null, o.purpose ?? "ENTRY", exit ? "TARGET_HIT" : null, "ACME", "NSE", o.side ?? "BUY", o.type, o.qty ?? 50, o.limit ?? null, exit ? 104 : null, o.filled ?? 0, o.avg ?? null, o.status ?? "ACCEPTED", `m103-${o.id}`];
  if (withStop) { cols.push("stop_price"); vals.push(o.stop ?? null); }
  return c.query(`insert into paper_orders (${cols.join(", ")}) values (${vals.map((_, i) => `$${i + 1}`).join(", ")})`, vals);
};
/** One fill, with every trigger on (the caller decides the transaction). */
const fill = (orderId: string, quantity: number, price: number, user: string = U) =>
  c.query("insert into paper_fills (id, user_id, order_id, quantity, price, costs, price_source, price_as_of) values (gen_random_uuid(), $1, $2, $3, $4, 0, 'FIXTURE', now())", [user, orderId, quantity, price]);
const state = async (id: string) => (await c.query("select status, filled_quantity::float8 as filled, avg_fill_price::float8 as avg, stop_price::float8 as stop from paper_orders where id = $1", [id])).rows[0] as { status: string; filled: number; avg: number | null; stop: number | null };
/** Runs `fn` in a transaction that is always rolled back, so each case starts from the same committed rows. */
const tx = async <T>(fn: () => Promise<T>): Promise<T> => { await c.query("begin"); try { return await fn(); } finally { await c.query("rollback"); } };
/** A bulk load: triggers and foreign-key checks off for this transaction only; CHECK constraints still apply. Rolled back unless `keep`. */
const load = async <T>(fn: () => Promise<T>, keep = false): Promise<T> => {
  await c.query("begin"); await c.query("set local session_replication_role = replica");
  try { const r = await fn(); await c.query(keep ? "commit" : "rollback"); return r; } catch (e) { await c.query("rollback"); throw e; }
};
/** Inside an open transaction: expects `fn` to fail with `re` and keeps the transaction usable. */
const refusedInTx = async (fn: () => Promise<unknown>, re: RegExp): Promise<void> => { await c.query("savepoint s"); await expect(fn()).rejects.toThrow(re); await c.query("rollback to savepoint s"); };
/** As the runtime role, bound to `user` (row-level security applies; rolled back). */
const asApp = async <T>(user: string, fn: () => Promise<T>): Promise<T> => { await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [user]); await c.query(`set local role ${APP}`); try { return await fn(); } finally { await c.query("rollback"); } };

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = folder("0103", "twins-mig103b-"); through = folder("0104", "twins-mig103t-");
  name = `twins_m103_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`); await run(before);
  c = new pg.Client({ connectionString: url }); await c.connect();
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  // what a deployment holds before 0103 (the statements name no stop_price column: it does not exist yet)
  await load(async () => {
    await c.query("insert into users (id, email, password_hash) values ($1, $2, 'x'), ($3, $4, 'x')", [U, `m103-${U}@example.invalid`, OTHER, `m103-${OTHER}@example.invalid`]);
    await c.query("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'paper', 'paper')", [ACC, U]);
    // the decision and execution request the orders reference must exist: PostgreSQL re-checks a row's foreign keys on an UPDATE when the row version was written by the same transaction
    // (a second fill of one order in one transaction, case 4), even though the key did not change
    await c.query("insert into user_decisions (id, user_id, account_id, candidate_id, outcome, explanation, valid_until) values ($1, $2, $3, gen_random_uuid(), 'QUALIFIED', '{}'::jsonb, now() + interval '1 day')", [DEC, U, ACC]);
    await c.query("insert into execution_requests (id, user_id, account_id, decision_id, mode, idempotency_key) values ($1, $2, $3, $4, 'PAPER', $5)", [RQ, U, ACC, DEC, `m103-rq-${RQ}`]);
    await order({ id: OLD.marketFilled, type: "MARKET", filled: 50, avg: 100.05, status: "FILLED" }, false);
    await order({ id: OLD.marketResting, type: "MARKET" }, false);
    await order({ id: OLD.limitBuy, type: "LIMIT", limit: 99.5 }, false);
    await order({ id: OLD.limitSell, type: "LIMIT", side: "SELL", limit: 101 }, false);
    await order({ id: OLD.exit, type: "MARKET", purpose: "EXIT", side: "SELL", qty: 25, filled: 25, avg: 104.1479, status: "FILLED" }, false);
    await fill(OLD.marketFilled, 50, 100.05); await fill(OLD.exit, 25, 104.1479);
  }, true);
}, 300_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); for (const d of [before, through]) if (d) rmSync(d, { recursive: true, force: true });
});

describe("upgrade 0102 -> 0103 (real migrator; existing paper orders and fills)", () => {
  it("1. applies on a populated database: existing orders and fills are byte-identical, the new column is NULL on all of them, and the older guards are untouched and still hold", async () => {
    const want = loadExpectedMigrations(through);
    expect(want[want.length - 1]?.tag).toBe(TAG);
    expect(describeMigrationMismatch(want, await recorded())).toBe(`target is behind: ${want.length - 1} of ${want.length} migrations applied; missing ${TAG}`);
    expect((await c.query("select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'paper_orders' and column_name = 'stop_price'")).rows[0].n).toBe(0);
    const pre = { orders: await digest("paper_orders"), fills: await digest("paper_fills") }, guards = { order: await src("twins_paper_order_guard"), fill: await src("twins_paper_fill_guard"), apply: await src("twins_paper_fill_apply") };
    expect(pre.orders.n).toBe(5); expect(pre.fills.n).toBe(2); expect(guards.order).toHaveLength(1); expect(guards.fill).toHaveLength(1);

    const t0 = Date.now(); await run(through); const ms = Date.now() - t0;
    expect(describeMigrationMismatch(want, await recorded())).toBeNull();
    expect({ orders: await digest("paper_orders"), fills: await digest("paper_fills") }).toEqual(pre);
    expect((await c.query("select count(*)::int n from paper_orders where stop_price is not null")).rows[0].n).toBe(0);
    expect((await c.query("select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'paper_orders' and column_name = 'stop_price'")).rows).toEqual([{ data_type: "numeric", is_nullable: "YES", column_default: null }]);
    // the widened CHECK is validated (it was verified against every existing row), and names all four order types
    const chk = (await c.query("select convalidated, pg_get_constraintdef(oid) as def from pg_constraint where conname = 'paper_orders_type_check' and conrelid = 'public.paper_orders'::regclass")).rows as Array<{ convalidated: boolean; def: string }>;
    expect(chk).toHaveLength(1); expect(chk[0]?.convalidated).toBe(true); for (const t of ["MARKET", "LIMIT", "STOP", "STOP_LIMIT"]) expect(chk[0]?.def, t).toContain(`'${t}'`);
    // the two older guard functions and the fill-apply function are NOT replaced; two functions and two triggers are added, enabled
    expect({ order: await src("twins_paper_order_guard"), fill: await src("twins_paper_fill_guard"), apply: await src("twins_paper_fill_apply") }).toEqual(guards);
    expect(await src("twins_paper_order_stop_fixed")).toHaveLength(1); expect(await src("twins_paper_fill_stop_entry_guard")).toHaveLength(1);
    const trig = async (table: string, bits: number) => (await c.query("select tgname, tgenabled from pg_trigger where tgrelid = $1::regclass and not tgisinternal and (tgtype & $2) = $2 and (tgtype & 2) = 2 order by tgname", [`public.${table}`, bits])).rows;
    // BEFORE ROW INSERT triggers of paper_fills in firing (name) order: the older guard locks the order row first, then the stop-entry guard
    expect(await trig("paper_fills", 1 + 4)).toEqual([{ tgname: "paper_fills_guard", tgenabled: "O" }, { tgname: "paper_fills_stop_entry_guard", tgenabled: "O" }]);
    expect((await trig("paper_orders", 1 + 16)).map((r) => r.tgname)).toEqual(["paper_orders_guard", "paper_orders_intended_price_fixed", "paper_orders_stop_price_fixed"]);
    // paper orders can still only be PAPER, and row-level security on both tables is as it was
    expect((await c.query("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'paper_orders_mode_check'")).rows[0].def).toMatch(/mode = 'PAPER'/);
    expect((await c.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where oid in ('public.paper_orders'::regclass, 'public.paper_fills'::regclass) order by 1")).rows).toEqual([{ relname: "paper_fills", relrowsecurity: true, relforcerowsecurity: true }, { relname: "paper_orders", relrowsecurity: true, relforcerowsecurity: true }]);
    // the old rows keep their old rules: a resting market order fills at any price, a resting limit only at its limit or better (0038's guard), with no stop rule applied to either
    await tx(async () => { await fill(OLD.marketResting, 50, 250); expect(await state(OLD.marketResting)).toMatchObject({ status: "FILLED", filled: 50, avg: 250, stop: null }); });
    await tx(async () => { await fill(OLD.limitBuy, 50, 99.5); expect(await state(OLD.limitBuy)).toMatchObject({ status: "FILLED", avg: 99.5 }); });
    await expect(tx(() => fill(OLD.limitBuy, 50, 99.51))).rejects.toThrow(/a fill cannot be worse than the limit price/);
    await tx(async () => { await fill(OLD.limitSell, 50, 101); expect((await state(OLD.limitSell)).status).toBe("FILLED"); });
    await expect(tx(() => fill(OLD.limitSell, 50, 100.99))).rejects.toThrow(/a fill cannot be worse than the limit price/);
    await expect(tx(() => fill(OLD.marketFilled, 1, 100))).rejects.toThrow(/a fill needs an ACCEPTED or PARTIALLY_FILLED paper order/);
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[paper] 0102 -> 0103 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  }, 180_000);

  it("2. the widened CHECK admits MARKET, LIMIT, STOP and STOP_LIMIT in their exact shapes and refuses every malformed stop order", async () => {
    const good: OrderRow[] = [
      { id: randomUUID(), type: "MARKET" }, { id: randomUUID(), type: "LIMIT", limit: 99.5 },
      { id: randomUUID(), type: "STOP", stop: 101 }, { id: randomUUID(), type: "STOP", side: "SELL", stop: 99 },
      { id: randomUUID(), type: "STOP_LIMIT", stop: 101, limit: 101.5 }, { id: randomUUID(), type: "STOP_LIMIT", stop: 101, limit: 101 }, // a BUY limit at the trigger is the edge
      { id: randomUUID(), type: "STOP_LIMIT", side: "SELL", stop: 99, limit: 98.5 }, { id: randomUUID(), type: "STOP_LIMIT", side: "SELL", stop: 99, limit: 99 },
      { id: randomUUID(), type: "MARKET", purpose: "EXIT", side: "SELL", qty: 25 }, // exits stay MARKET orders
    ];
    for (const g of good) await load(async () => { await order(g); expect((await state(g.id)).stop).toBe(g.stop ?? null); });
    const bad: Array<[string, OrderRow]> = [
      ["a STOP with no trigger", { id: randomUUID(), type: "STOP" }],
      ["a STOP with a zero trigger", { id: randomUUID(), type: "STOP", stop: 0 }],
      ["a STOP with a negative trigger", { id: randomUUID(), type: "STOP", stop: -101 }],
      ["a STOP that also carries a limit (that is a STOP_LIMIT)", { id: randomUUID(), type: "STOP", stop: 101, limit: 101.5 }],
      ["a STOP on an EXIT", { id: randomUUID(), type: "STOP", purpose: "EXIT", side: "SELL", stop: 99, qty: 25 }],
      ["a STOP_LIMIT with no limit", { id: randomUUID(), type: "STOP_LIMIT", stop: 101 }],
      ["a STOP_LIMIT with no trigger", { id: randomUUID(), type: "STOP_LIMIT", limit: 101.5 }],
      ["a STOP_LIMIT with a zero limit", { id: randomUUID(), type: "STOP_LIMIT", side: "SELL", stop: 99, limit: 0 }],
      ["a BUY STOP_LIMIT whose limit is below its trigger", { id: randomUUID(), type: "STOP_LIMIT", stop: 101, limit: 100.99 }],
      ["a SELL STOP_LIMIT whose limit is above its trigger", { id: randomUUID(), type: "STOP_LIMIT", side: "SELL", stop: 99, limit: 99.01 }],
      ["a STOP_LIMIT on an EXIT", { id: randomUUID(), type: "STOP_LIMIT", purpose: "EXIT", side: "SELL", stop: 99, limit: 98.5, qty: 25 }],
      ["a MARKET order with a stop price", { id: randomUUID(), type: "MARKET", stop: 101 }],
      ["a LIMIT order with a stop price", { id: randomUUID(), type: "LIMIT", limit: 99.5, stop: 101 }],
      ["a LIMIT order with no limit (the old rule)", { id: randomUUID(), type: "LIMIT" }],
      ["a MARKET order with a limit (the old rule)", { id: randomUUID(), type: "MARKET", limit: 99.5 }],
      ["an unknown order type", { id: randomUUID(), type: "TRAILING_STOP", stop: 101 }],
    ];
    for (const [what, b] of bad) await expect(load(() => order(b)), what).rejects.toThrow(/paper_orders_type_check/);
    expect((await digest("paper_orders")).n).toBe(5); // nothing above was kept
    // a paper order can still only be PAPER, whatever its type
    await expect(load(() => c.query("insert into paper_orders (id, user_id, account_id, decision_id, execution_request_id, mode, purpose, instrument, exchange, side, order_type, quantity, stop_price, status, idempotency_key) values (gen_random_uuid(), $1, $2, $3, $4, 'ASSISTED_LIVE', 'ENTRY', 'ACME', 'NSE', 'BUY', 'STOP', 50, 101, 'ACCEPTED', 'm103-live')", [U, ACC, DEC, RQ]))).rejects.toThrow(/paper_orders_mode_check/);
  }, 120_000);

  it("3. the stop price is set once: no later change on any order (trigger), while the status of the order still moves; the store reads it back", async () => {
    await load(async () => {
      await order({ id: STOP.buy, type: "STOP", stop: 101 }); await order({ id: STOP.sell, type: "STOP", side: "SELL", stop: 99 });
      await order({ id: STOP.buyLimit, type: "STOP_LIMIT", stop: 101, limit: 101.5 }); await order({ id: STOP.sellLimit, type: "STOP_LIMIT", side: "SELL", stop: 99, limit: 98.5 });
      await order({ id: STOP.partial, type: "STOP", stop: 101, qty: 100 });
    }, true);
    for (const v of [102, 100, null]) await expect(c.query("update paper_orders set stop_price = $2 where id = $1", [STOP.buy, v]), String(v)).rejects.toThrow(/the stop price of a paper order cannot change/);
    await expect(c.query("update paper_orders set stop_price = 100.5, limit_price = 101 where id = $1", [STOP.buyLimit])).rejects.toThrow(/cannot change/); // (the older guard already fixes the limit)
    // an order that has no stop price cannot be given one afterwards (a market or limit entry can never be turned into a stop entry, nor the reverse)
    await expect(c.query("update paper_orders set stop_price = 101 where id = $1", [OLD.marketResting])).rejects.toThrow(/the stop price of a paper order cannot change/);
    await expect(c.query("update paper_orders set stop_price = 101 where id = $1", [OLD.limitBuy])).rejects.toThrow(/the stop price of a paper order cannot change/);
    await expect(c.query("update paper_orders set order_type = 'MARKET' where id = $1", [STOP.buy])).rejects.toThrow(/the definition of a paper order cannot change/);
    expect((await state(STOP.buy)).stop).toBe(101); expect((await state(OLD.marketResting)).stop).toBeNull();
    // its status still moves (expiry and the owner's cancel are status changes), and the trigger keeps the stop price through them
    await tx(async () => { await c.query("update paper_orders set status = 'EXPIRED', state_reason = 'order time-to-live passed' where id = $1", [STOP.buy]); expect(await state(STOP.buy)).toMatchObject({ status: "EXPIRED", stop: 101, filled: 0 }); await refusedInTx(() => fill(STOP.buy, 50, 101.0505), /a fill needs an ACCEPTED or PARTIALLY_FILLED paper order/); });
    await tx(async () => { await c.query("update paper_orders set status = 'CANCELLED', state_reason = 'cancelled by the owner: test' where id = $1", [STOP.sellLimit]); expect(await state(STOP.sellLimit)).toMatchObject({ status: "CANCELLED", stop: 99 }); });
    // the store maps the column: exact decimal text for a stop order, null for every other order
    const db = createDb(url);
    try {
      const rows = await listPaperOrders(db, U, { limit: 50 }), by = (id: string) => rows.find((r) => r.id === id);
      expect(by(STOP.buy)).toMatchObject({ orderType: "STOP", stopPrice: "101", limitPrice: null, status: "ACCEPTED" }); expect(by(STOP.sellLimit)).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "99", limitPrice: "98.5" });
      for (const id of Object.values(OLD)) expect(by(id)?.stopPrice, id).toBeNull();
      expect(rows).toHaveLength(10);
    } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end().catch(() => undefined); }
  }, 120_000);

  it("4. a stop entry cannot fill before its trigger: every fill on the wrong side is refused, a fill at or through it (a gap included) is applied, and a stop-limit never fills worse than its limit", async () => {
    const BEFORE = /a stop entry cannot fill before its trigger price is reached/, WORSE = /a fill cannot be worse than the limit price/;
    // BUY stop, trigger 101: a fill price below the trigger is impossible for an observed price at or above it (a BUY fill is the observed price PLUS slippage)
    for (const p of [100.99, 100.5, 1]) await expect(tx(() => fill(STOP.buy, 50, p)), String(p)).rejects.toThrow(BEFORE);
    await tx(async () => { await fill(STOP.buy, 50, 101); expect(await state(STOP.buy)).toMatchObject({ status: "FILLED", filled: 50, avg: 101 }); }); // exactly the trigger (a touch with no slippage)
    await tx(async () => { await fill(STOP.buy, 50, 101.0505); expect(await state(STOP.buy)).toMatchObject({ status: "FILLED", avg: 101.0505 }); }); // a touch at 101 with 5 bps
    await tx(async () => { await fill(STOP.buy, 50, 104.052); expect(await state(STOP.buy)).toMatchObject({ status: "FILLED", avg: 104.052 }); }); // a gap to 104: filled at the gap price, far from the trigger
    // SELL stop, trigger 99: the mirror
    for (const p of [99.01, 99.5, 500]) await expect(tx(() => fill(STOP.sell, 50, p)), String(p)).rejects.toThrow(BEFORE);
    await tx(async () => { await fill(STOP.sell, 50, 99); expect((await state(STOP.sell)).status).toBe("FILLED"); });
    await tx(async () => { await fill(STOP.sell, 50, 98.9505); expect(await state(STOP.sell)).toMatchObject({ status: "FILLED", avg: 98.9505 }); });
    await tx(async () => { await fill(STOP.sell, 50, 95.952); expect((await state(STOP.sell)).avg).toBe(95.952); }); // a gap down to 96 less 5 bps
    // BUY stop-limit, trigger 101, limit 101.5: both sides are closed
    await expect(tx(() => fill(STOP.buyLimit, 50, 100.9))).rejects.toThrow(BEFORE);
    for (const p of [101.50000001, 101.500725, 104.052]) await expect(tx(() => fill(STOP.buyLimit, 50, p)), String(p)).rejects.toThrow(WORSE); // the gap beyond the limit does not fill
    for (const p of [101, 101.4507, 101.5]) await tx(async () => { await fill(STOP.buyLimit, 50, p); expect(await state(STOP.buyLimit)).toMatchObject({ status: "FILLED", avg: p }); });
    // SELL stop-limit, trigger 99, limit 98.5
    await expect(tx(() => fill(STOP.sellLimit, 50, 99.1))).rejects.toThrow(BEFORE);
    for (const p of [98.49999999, 98.45075, 95.952]) await expect(tx(() => fill(STOP.sellLimit, 50, p)), String(p)).rejects.toThrow(WORSE);
    for (const p of [99, 98.9505, 98.5]) await tx(async () => { await fill(STOP.sellLimit, 50, p); expect((await state(STOP.sellLimit)).status).toBe("FILLED"); });
    // a partial fill does not arm the rest: the remainder is held to the trigger as well, then fills through it; the older rules (remaining quantity) still apply to a stop order
    await tx(async () => {
      await fill(STOP.partial, 50, 101.0505); expect(await state(STOP.partial)).toMatchObject({ status: "PARTIALLY_FILLED", filled: 50, avg: 101.0505 });
      await refusedInTx(() => fill(STOP.partial, 50, 100.95), BEFORE);
      await refusedInTx(() => fill(STOP.partial, 51, 101.2506), /a fill cannot exceed the remaining order quantity/);
      await fill(STOP.partial, 50, 101.2506); expect(await state(STOP.partial)).toMatchObject({ status: "FILLED", filled: 100, avg: 101.15055 }); // (101.0505 + 101.2506) / 2
    });
    // nothing above was kept: no stop order has a fill, and the old rows are as they were
    expect((await c.query("select count(*)::int n from paper_fills f join paper_orders o on o.id = f.order_id where o.stop_price is not null")).rows[0].n).toBe(0); expect((await digest("paper_fills")).n).toBe(2);
  }, 120_000);

  it("5. the guards hold for the runtime role under row-level security, and the chain continues to the repository head", async () => {
    await run(DRIZZLE);
    expect(describeMigrationMismatch(loadExpectedMigrations(DRIZZLE), await recorded())).toBeNull();
    expect((await digest("paper_orders")).n).toBe(10); expect((await c.query("select count(*)::int n from paper_orders where stop_price is not null")).rows[0].n).toBe(5);
    await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
    // the owner, through the runtime role: refused below the trigger, applied at it; the stop price cannot be changed
    await expect(asApp(U, () => fill(STOP.buy, 50, 100.99))).rejects.toThrow(/a stop entry cannot fill before its trigger price is reached/);
    expect(await asApp(U, async () => { await fill(STOP.buy, 50, 101.0505); return (await c.query("select status, stop_price::float8 as stop from paper_orders where id = $1", [STOP.buy])).rows[0]; })).toEqual({ status: "FILLED", stop: 101 });
    await expect(asApp(U, () => fill(STOP.buyLimit, 50, 104.052))).rejects.toThrow(/a fill cannot be worse than the limit price/);
    await expect(asApp(U, () => c.query("update paper_orders set stop_price = 95 where id = $1", [STOP.buy]))).rejects.toThrow(/the stop price of a paper order cannot change/);
    // another trader cannot see the order, so cannot fill it (the older guard finds no order for them; the new guard opens nothing)
    await expect(asApp(OTHER, () => fill(STOP.buy, 50, 101.0505, OTHER))).rejects.toThrow(/a fill needs an ACCEPTED or PARTIALLY_FILLED paper order/);
    expect(await asApp(OTHER, async () => (await c.query("select count(*)::int n from paper_orders")).rows[0].n)).toBe(0);
    expect((await state(STOP.buy)).status).toBe("ACCEPTED"); // every attempt above was rolled back
  }, 240_000);
});
