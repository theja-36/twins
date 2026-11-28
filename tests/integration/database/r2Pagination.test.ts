/**
 * R2-E keyset pagination on REAL PostgreSQL, through the API's own identity path: every page query runs in a pool whose connections act as a runtime role created from the ACTUAL app-role.sql
 * (NOBYPASSRLS), and each transaction is bound by twins_bind_session(<the caller's session token>) inside runWithSessionCredential, exactly as an API request is.
 * A SCRATCH database (created and dropped here) holds two traders' rows with deliberate ties: groups of rows sharing one microsecond, and rows one microsecond apart across page boundaries.
 * Proves: complete and disjoint traversal in the documented order; microsecond exactness; ownership on EVERY page (a cursor taken from another trader's list yields only the caller's rows);
 * rows inserted during a traversal never duplicate or reorder what was already read; page 2 is served by the migration-0058 index.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, pageDecisions, pagePaperOrders, pagePaperPositions, runWithSessionCredential, type KeysetCursor, type Page } from "../../../packages/database/src/index";
import { URL_ } from "../support/tradingPipeline";
import { buildUserOps } from "../../../apps/api/src/userOps";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const NAME = `twins_r2page_${randomBytes(4).toString("hex")}`, url = (() => { const u = new URL(URL_); u.pathname = `/${NAME}`; return u.toString(); })();
const APP = `twins_app_r2page_${randomBytes(3).toString("hex")}`;
const A = randomUUID(), B = randomUUID(), ACC = { [A]: randomUUID(), [B]: randomUUID() } as Record<string, string>;
let admin: pg.Client, o: pg.Client, ownerDb: ReturnType<typeof createDb>, pool: pg.Pool, appDb: ReturnType<typeof createDb>;
const tokens: Record<string, string> = {};

/** 60 rows per trader: 4 groups of 5 rows sharing ONE microsecond, then 40 rows 1 microsecond apart (the tightest possible spacing). */
const STAMPS = [...[0, 1, 2, 3].flatMap((g) => Array(5).fill(`2031-01-0${g + 1} 09:15:00.123456+00`)), ...Array.from({ length: 40 }, (_, i) => `2031-01-06 09:15:00.${String(100000 + i).padStart(6, "0")}+00`)];

async function load(u: string): Promise<void> {
  await o.query("begin"); await o.query("set local session_replication_role = replica");
  for (const ts of STAMPS) {
    const d = randomUUID();
    await o.query("insert into user_decisions (id, user_id, account_id, candidate_id, outcome, workflow_state, explanation, valid_from, valid_until, created_at) values ($1, $2, $3, gen_random_uuid(), 'QUALIFIED', 'APPROVED', '{}', $4, $4::timestamptz + interval '15 minutes', $4)", [d, u, ACC[u], ts]);
    await o.query(`insert into paper_positions (id, user_id, account_id, decision_id, instrument, exchange, side, quantity, initial_quantity, avg_entry_price, initial_stop, stop_loss, targets, rules, status, opened_at)
      values (gen_random_uuid(), $1, $2, $3, 'NIFTY', 'NSE', 'BUY', 50, 50, 100, 98, 98, '[]', '{}', 'OPEN', $4)`, [u, ACC[u], d, ts]);
    await o.query(`insert into paper_orders (id, user_id, account_id, decision_id, execution_request_id, purpose, instrument, exchange, side, order_type, quantity, filled_quantity, status, idempotency_key, created_at)
      values (gen_random_uuid(), $1, $2, $3::uuid, gen_random_uuid(), 'ENTRY', 'NIFTY', 'NSE', 'BUY', 'MARKET', 50, 50, 'FILLED', 'page-' || $3::text, $4)`, [u, ACC[u], d, ts]);
  }
  await o.query("commit");
}
type Pager = (db: ReturnType<typeof createDb>, u: string, after: KeysetCursor | null, limit: number) => Promise<Page<{ id: string }>>;
const LISTS: Array<{ name: string; table: string; order: string; page: Pager }> = [
  { name: "positions", table: "paper_positions", order: "opened_at, id", page: (db, u, after, limit) => pagePaperPositions(db, u, { limit, after }) as never },
  { name: "orders", table: "paper_orders", order: "created_at, id", page: (db, u, after, limit) => pagePaperOrders(db, u, { limit, after }) as never },
  { name: "decisions", table: "user_decisions", order: "created_at desc, id", page: (db, u, after, limit) => pageDecisions(db, u, { limit, after }) as never },
  // R2-D03: the trader-facing (API) direction, newest first
  { name: "positions newest-first", table: "paper_positions", order: "opened_at desc, id desc", page: (db, u, after, limit) => pagePaperPositions(db, u, { limit, after, newestFirst: true }) as never },
  { name: "orders newest-first", table: "paper_orders", order: "created_at desc, id desc", page: (db, u, after, limit) => pagePaperOrders(db, u, { limit, after, newestFirst: true }) as never },
];
const asApi = <T>(u: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tokens[u]!, fn);
async function traverse(l: (typeof LISTS)[number], u: string, limit: number, between?: (page: number) => Promise<void>): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = []; let after: KeysetCursor | null = null, pages = 0;
  do { const p = await asApi(u, () => l.page(appDb, u, after, limit)); ids.push(...p.rows.map((r) => r.id)); after = p.next; pages++; await between?.(pages); expect(pages).toBeLessThan(200); } while (after);
  return { ids, pages };
}
const expected = async (l: (typeof LISTS)[number], u: string): Promise<string[]> => (await o.query(`select id from "${l.table}" where user_id = $1 order by ${l.order}`, [u])).rows.map((r) => r.id as string);

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect(); await admin.query(`create database ${NAME}`);
  ownerDb = createDb(url); await migrateWithRetry(ownerDb, { migrationsFolder: DRIZZLE });
  o = new pg.Client({ connectionString: url }); await o.connect();
  await o.query(`create role ${APP} nologin`);
  await o.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const u of [A, B]) {
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [u, `${u}@example.invalid`]);
    await o.query("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'paper', 'paper')", [ACC[u], u]);
    tokens[u] = "tws_" + randomBytes(32).toString("base64url");
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [u, createHash("sha256").update(tokens[u]!).digest("hex")]);
  }
  await o.query("commit");
  await load(A); await load(B);
  pool = new pg.Pool({ connectionString: url, max: 2 }); pool.on("connect", (cl) => { void cl.query(`set role ${APP}`); });
  appDb = createDb(pool as never);
}, 120_000);
afterAll(async () => {
  await pool?.end().catch(() => undefined); await o?.end().catch(() => undefined); await (ownerDb as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined);
  await admin?.query(`drop database if exists ${NAME} with (force)`); await admin?.query(`drop role if exists ${APP}`).catch(() => undefined); await admin?.end();
});

describe("keyset pages under the real API identity path (session-token binding, non-bypass role)", () => {
  it("the page queries really run as the non-bypass runtime role", async () => {
    const r = await asApi(A, async () => (await appDb.execute("select current_user u, (select rolbypassrls from pg_roles where rolname = current_user) b" as never)) as unknown as { rows: Array<{ u: string; b: boolean }> });
    expect(r.rows[0]).toEqual({ u: APP, b: false });
  });
  for (const l of LISTS) {
    it(`${l.name}: every page size traverses all 60 rows exactly once, in the documented order (ties and 1-microsecond neighbours included)`, async () => {
      const want = await expected(l, A);
      expect(want).toHaveLength(60);
      for (const size of [1, 4, 5, 6, 7, 59, 60, 61, 200]) {
        const got = await traverse(l, A, size);
        expect(got.ids, `${l.name} page size ${size}`).toEqual(want);
        expect(got.pages, `${l.name} page size ${size}`).toBe(Math.max(1, Math.ceil(60 / size)));
      }
    });
    it(`${l.name}: ownership on every page - A never sees B's rows, and B's cursor used by A positions A inside A's own rows`, async () => {
      const bIds = new Set(await expected(l, B)), a = await traverse(l, A, 7);
      expect(a.ids.filter((id) => bIds.has(id))).toEqual([]);
      const bFirst = await asApi(B, () => l.page(appDb, B, null, 13));
      const cross = await asApi(A, () => l.page(appDb, A, bFirst.next, 200));
      expect(cross.rows.length).toBeGreaterThan(0);
      for (const r of cross.rows) expect(bIds.has(r.id), r.id).toBe(false);
      const aAll = await expected(l, A); expect(aAll).toEqual(expect.arrayContaining(cross.rows.map((r) => r.id)));
      await expect(asApi(A, () => l.page(appDb, B, null, 5))).rejects.toThrow(/does not match/); // naming B while holding A's token is refused by the bind check
    });
  }
  it("rows inserted DURING a traversal never duplicate or reorder what was already read (stable keyset, unlike OFFSET)", async () => {
    const l = LISTS[0]!, before = await expected(l, A), extra: string[] = [];
    const got = await traverse(l, A, 9, async (page) => {
      if (page !== 2) return;
      await o.query("begin"); await o.query("set local session_replication_role = replica");
      for (const ts of ["2030-12-31 00:00:00+00", "2031-01-07 00:00:00+00"]) { // one OLDER than everything read so far, one NEWER than everything
        const d = randomUUID(), id = randomUUID(); extra.push(id);
        await o.query("insert into user_decisions (id, user_id, account_id, candidate_id, outcome, workflow_state, explanation, valid_from, valid_until, created_at) values ($1, $2, $3, gen_random_uuid(), 'QUALIFIED', 'APPROVED', '{}', $4, $4::timestamptz + interval '15 minutes', $4)", [d, A, ACC[A], ts]);
        await o.query(`insert into paper_positions (id, user_id, account_id, decision_id, instrument, exchange, side, quantity, initial_quantity, avg_entry_price, initial_stop, stop_loss, targets, rules, status, opened_at) values ($1, $2, $3, $4, 'NIFTY', 'NSE', 'BUY', 50, 50, 100, 98, 98, '[]', '{}', 'OPEN', $5)`, [id, A, ACC[A], d, ts]);
      }
      await o.query("commit");
    });
    expect(new Set(got.ids).size).toBe(got.ids.length); // no duplicate
    expect(got.ids.filter((x) => !extra.includes(x))).toEqual(before); // the original rows, in order, all present
    expect(got.ids).toContain(extra[1]); expect(got.ids).not.toContain(extra[0]); // the newer row is reached; the older one sorts before the cursor and is not
  });
  it("page 2 of each list is served by its migration-0058 index (no sort over the user's rows)", async () => {
    const TS = "(to_timestamp(($2::bigint / 1000000)::double precision) + (($2::bigint % 1000000) * interval '1 microsecond'))"; // the exact expression keyset.ts tsOf() emits
    const PAGE2: Array<[(typeof LISTS)[number], string, string]> = [
      [LISTS[0]!, "paper_positions_user_opened_idx", `select * from paper_positions where user_id = $1 and (opened_at, id) > (${TS}, $3::uuid) order by opened_at, id limit 11`],
      [LISTS[1]!, "paper_orders_user_created_idx", `select * from paper_orders where user_id = $1 and (created_at, id) > (${TS}, $3::uuid) order by created_at, id limit 11`],
      [LISTS[2]!, "user_decisions_user_created_idx", `select * from user_decisions where user_id = $1 and (created_at < ${TS} or (created_at = ${TS} and id > $3::uuid)) order by created_at desc, id limit 11`],
      [LISTS[3]!, "paper_positions_user_opened_idx", `select * from paper_positions where user_id = $1 and (opened_at, id) < (${TS}, $3::uuid) order by opened_at desc, id desc limit 11`],
      [LISTS[4]!, "paper_orders_user_created_idx", `select * from paper_orders where user_id = $1 and (created_at, id) < (${TS}, $3::uuid) order by created_at desc, id desc limit 11`],
    ];
    for (const [l, ix, q] of PAGE2) {
      const c = (await asApi(A, () => l.page(appDb, A, null, 10))).next!;
      await o.query("analyze " + l.table); await o.query("begin"); await o.query("set local enable_seqscan = off"); await o.query("set local enable_bitmapscan = off"); // a 120-row table: make the CAPABILITY observable
      const plan = JSON.stringify((await o.query(`explain (format json) ${q}`, [A, c.us, c.id])).rows[0]["QUERY PLAN"]);
      await o.query("rollback");
      expect(plan, l.name).toContain(`"Index Name":"${ix}"`);
      expect(plan, l.name).not.toContain('"Node Type":"Sort"');
    }
  });
  it("R2-D03: the API's own lists (buildUserOps) return the trader's LATEST rows first, and their cursors reach every older row exactly once", async () => {
    const ops = buildUserOps(appDb, {});
    for (const [name, table, col, call] of [
      ["positions", "paper_positions", "opened_at", (after: KeysetCursor | null) => ops.positions(A, { limit: 25, after })],
      ["orders", "paper_orders", "created_at", (after: KeysetCursor | null) => ops.orders(A, { limit: 25, after })],
    ] as const) {
      const want = (await o.query(`select id from "${table}" where user_id = $1 order by ${col} desc, id desc`, [A])).rows.map((r) => r.id as string);
      const got: string[] = []; let after: KeysetCursor | null = null, n = 0;
      do { const p = (await asApi(A, () => call(after))) as unknown as Page<{ id: string }>; got.push(...p.rows.map((r) => r.id)); after = p.next; n++; } while (after && n < 50);
      expect(got, name).toEqual(want);
      expect(got[0], `${name}: the first row is the newest`).toBe(want[0]);
    }
  });
  it("[R2-F] 24 interleaved concurrent traversals by A and B over ONE pooled connection: each returns exactly its own complete list (no identity carried between transactions)", async () => {
    const one = new pg.Pool({ connectionString: url, max: 1 }); one.on("connect", (cl) => { void cl.query(`set role ${APP}`); });
    const oneDb = createDb(one as never);
    try {
      const want = { [A]: await expected(LISTS[3]!, A), [B]: await expected(LISTS[3]!, B) };
      const run = async (u: string, size: number): Promise<string[]> => { const ids: string[] = []; let after: KeysetCursor | null = null; do { const p: Page<{ id: string }> = await runWithSessionCredential(tokens[u]!, () => pagePaperPositions(oneDb, u, { limit: size, after, newestFirst: true }) as never); ids.push(...p.rows.map((r) => r.id)); after = p.next; } while (after); return ids; };
      const jobs = Array.from({ length: 24 }, (_, i) => { const u = i % 2 ? A : B; return run(u, 3 + (i % 7)).then((ids) => ({ u, ids })); });
      for (const r of await Promise.all(jobs)) expect(r.ids, r.u === A ? "A" : "B").toEqual(want[r.u]);
    } finally { await one.end(); }
  });
});