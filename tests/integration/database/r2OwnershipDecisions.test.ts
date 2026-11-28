/**
 * R2 closure, decisions D-R2-2 (counterfactual_reviews is user-owned through its parent decision) and D-R2-3 (backtests: owner-safe, and unavailable until an approved design), on REAL PostgreSQL.
 * Behaviour runs under the REAL runtime role (app-role.sql) bound by real session tokens; for backtests, which no runtime role may use yet, a FUTURE grant is simulated by a separate test role so the
 * row-level security itself is exercised. Upgrades run the REAL migrator on scratch databases holding legacy rows. Traders A and B are seeded through the real trading pipeline.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { closeClients, owner, pipeline, type Pipe } from "../support/tradingPipeline";
import { dropRoles, roleFromScripts } from "../support/rolePools";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const sfx = randomBytes(3).toString("hex");
const R = { app: `r2o_app_${sfx}`, sys: `r2o_sys_${sfx}`, plat: `r2o_plat_${sfx}`, auth: `r2o_auth_${sfx}`, future: `r2o_future_${sfx}` };
let o: pg.Client, A: Pipe, B: Pipe, tA: string, tB: string;
const tokenFor = async (id: string): Promise<string> => { const t = "tws_" + randomBytes(32).toString("base64url"); await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]); return t; };
async function as<T>(role: string, token: string | null, fn: (q: pg.Client) => Promise<T>): Promise<T> {
  await o.query("begin");
  try { await o.query(`set local session authorization ${role}`); if (token) await o.query("select twins_bind_session($1)", [token]); return await fn(o); } finally { await o.query("rollback"); }
}
const code = async (q: pg.Client, text: string, args: unknown[] = []): Promise<string | null> => { await q.query("savepoint s"); try { await q.query(text, args); await q.query("release savepoint s"); return null; } catch (e) { await q.query("rollback to savepoint s"); return (e as { code?: string }).code ?? "error"; } };
const REVIEW = "insert into counterfactual_reviews (id, user_id, candidate_id, decision_id, question, result) values (gen_random_uuid(), $1, $2, $3, 'what if the stop had been wider?', '{}'::jsonb)";

beforeAll(async () => {
  o = await owner();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.plat, ["platform"]); await roleFromScripts(o, R.auth, ["auth"]);
  // a FUTURE grant on the backtest tables (not in any role script: backtesting is unavailable) - only to exercise the row-level security that 0062 enforces
  await o.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${R.future}') then create role ${R.future} nologin; end if; end $$`);
  await o.query(`grant usage on schema public to ${R.future}; grant select, insert, update on backtests, backtest_results to ${R.future}; grant execute on function twins_bind_session(text) to ${R.future}`);
  A = await pipeline(); B = await pipeline(); tA = await tokenFor(A.userId); tB = await tokenFor(B.userId);
}, 240_000);
afterAll(async () => { await dropRoles(o, Object.values(R)); await closeClients(); });

describe("D-R2-2 counterfactual_reviews: [CATALOGUE]", () => {
  it("owner column, owner CHECK, composite FK to the parent decision, the candidate guard (ALWAYS), FORCE RLS with the shared-or-owner policy, append-only triggers intact", async () => {
    expect((await o.query("select format_type(atttypid, atttypmod) t, attnotnull nn from pg_attribute where attrelid = 'counterfactual_reviews'::regclass and attname = 'user_id'")).rows[0]).toEqual({ t: "uuid", nn: false });
    const cons = Object.fromEntries((await o.query("select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'counterfactual_reviews'::regclass")).rows.map((r) => [r.conname, r.d]));
    expect(cons["counterfactual_reviews_owner_check"]).toBe("CHECK (((decision_id IS NULL) = (user_id IS NULL)))");
    expect(cons["counterfactual_reviews_owner_fk"]).toBe("FOREIGN KEY (decision_id, user_id) REFERENCES user_decisions(id, user_id)");
    const trg = Object.fromEntries((await o.query("select tgname, tgenabled from pg_trigger where tgrelid = 'counterfactual_reviews'::regclass and not tgisinternal")).rows.map((r) => [r.tgname, r.tgenabled]));
    expect(trg).toEqual({ counterfactual_reviews_guard: "A", counterfactual_reviews_no_truncate: "O", counterfactual_reviews_no_update_delete: "O" });
    expect((await o.query("select relrowsecurity r, relforcerowsecurity f from pg_class where relname = 'counterfactual_reviews'")).rows[0]).toEqual({ r: true, f: true });
    expect((await o.query("select polname from pg_policy where polrelid = 'counterfactual_reviews'::regclass")).rows.map((r) => r.polname)).toEqual(["counterfactual_reviews_shared_or_owner"]);
    for (const [p, v] of [["SELECT", true], ["INSERT", true], ["UPDATE", false], ["DELETE", false]] as const) expect((await o.query("select has_table_privilege($1, 'counterfactual_reviews', $2) x", [R.app, p])).rows[0].x, p).toBe(v);
    for (const r of [R.plat, R.auth]) expect((await o.query("select has_table_privilege($1, 'counterfactual_reviews', 'SELECT,INSERT,UPDATE,DELETE') x", [r])).rows[0].x, r).toBe(false);
  });
});

describe("D-R2-2 counterfactual_reviews: [BEHAVIOURAL] real runtime role, bound by session token", () => {
  it("A records a review of A's OWN decision (its own candidate); every cross-user or inconsistent insert is refused with its own reason", async () => {
    await as(R.app, tA, async (q) => {
      expect(await code(q, REVIEW, [A.userId, A.candId, A.decisionId])).toBeNull();
      expect(await code(q, REVIEW, [A.userId, null, A.decisionId])).toBeNull(); // decision only
      expect(await code(q, REVIEW, [B.userId, B.candId, B.decisionId]), "claiming B, with B's candidate").toBe("23514"); // the guard runs first (BEFORE ROW) and, under RLS, cannot see B's decision
      expect(await code(q, REVIEW, [B.userId, null, B.decisionId]), "claiming B, decision only").toBe("42501"); // no guard condition: the row-level security WITH CHECK refuses
      expect(await code(q, REVIEW, [A.userId, null, B.decisionId]), "A as owner of B's decision").toBe("23503"); // the composite key: (B's decision, A) does not exist
      expect(await code(q, REVIEW, [A.userId, B.candId, A.decisionId]), "A's decision, another candidate").toBe("23514"); // the guard
      expect(await code(q, REVIEW, [null, null, A.decisionId]), "a decision without an owner").toBe("42501"); // the WITH CHECK refuses first (it runs before CHECK constraints); the owner CHECK is proven for the owner below
      expect(await code(q, REVIEW, [null, A.candId, null]), "a platform row while bound").toBe("42501"); // a NULL row only without a bound user
    });
  });
  it("the owner CHECK holds even for the table owner (no row-level security): a review of a decision always carries that decision's owner", async () => {
    await o.query("begin");
    try { await expect(o.query(REVIEW, [null, null, A.decisionId])).rejects.toMatchObject({ code: "23514" }); } finally { await o.query("rollback"); }
    await o.query("begin");
    try { await expect(o.query(REVIEW, [B.userId, null, A.decisionId])).rejects.toMatchObject({ code: "23503" }); } finally { await o.query("rollback"); } // A's decision cannot be given to B, even by the owner
  });
  it("reads: each trader sees their own reviews and the platform (candidate-only) rows, never the other trader's", async () => {
    await o.query(REVIEW, [A.userId, A.candId, A.decisionId]); await o.query(REVIEW, [B.userId, B.candId, B.decisionId]); await o.query(REVIEW, [null, A.candId, null]);
    for (const [tok, me, other] of [[tA, A, B], [tB, B, A]] as const) await as(R.app, tok, async (q) => {
      const r = (await q.query("select user_id, decision_id from counterfactual_reviews")).rows;
      expect(r.some((x) => x.user_id === me.userId)).toBe(true); expect(r.some((x) => x.user_id === null)).toBe(true);
      expect(r.filter((x) => x.user_id === other.userId || x.decision_id === other.decisionId)).toEqual([]);
    });
    await as(R.app, null, async (q) => { expect((await q.query("select count(*) filter (where user_id is not null)::int n from counterfactual_reviews")).rows[0].n).toBe(0); });
  });
  it("no update, no delete, for anyone: the review can never be moved to another decision or owner", async () => {
    await as(R.app, tA, async (q) => {
      for (const s of ["update counterfactual_reviews set decision_id = decision_id", "update counterfactual_reviews set user_id = user_id", "delete from counterfactual_reviews"]) expect(await code(q, s), s).toBe("42501");
    });
    await o.query("begin");
    try { await expect(o.query("update counterfactual_reviews set user_id = $1 where user_id = $2", [B.userId, A.userId])).rejects.toThrow(/append-only|not allowed|cannot/i); } finally { await o.query("rollback"); }
  });
  it("the worker's system role, unbound, may write a platform (candidate-only) row and nothing owned", async () => {
    await as(R.sys, null, async (q) => {
      expect(await code(q, REVIEW, [null, A.candId, null])).toBeNull();
      expect(await code(q, REVIEW, [A.userId, A.candId, A.decisionId])).toBe("23514"); // unbound, the guard sees no decision at all
      expect(await code(q, REVIEW, [A.userId, null, A.decisionId])).toBe("42501"); // and without it, the WITH CHECK refuses an owned row
    });
  });
});

describe("D-R2-3 backtests: [UNAVAILABLE] and [OWNER-SAFE]", () => {
  it("no runtime role (API, system, platform, authentication) holds any privilege on either backtest table", async () => {
    for (const r of [R.app, R.sys, R.plat, R.auth]) for (const t of ["backtests", "backtest_results"])
      expect((await o.query("select has_table_privilege($1, $2, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') x", [r, t])).rows[0].x, `${r} ${t}`).toBe(false);
    await as(R.app, tA, async (q) => { for (const s of ["select 1 from backtests", "insert into backtests (id, name, strategy_config, start_date, end_date) values (gen_random_uuid(), 'x', '{}', now(), now())"]) expect(await code(q, s), s).toBe("42501"); });
  });
  it("both tables are FORCE row-level secured, owner-only; results inherit their owner through the composite key", async () => {
    for (const t of ["backtests", "backtest_results"]) expect((await o.query("select relrowsecurity r, relforcerowsecurity f from pg_class where relname = $1", [t])).rows[0], t).toEqual({ r: true, f: true });
    expect((await o.query("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'backtest_results_owner_fk'")).rows[0].d).toBe("FOREIGN KEY (backtest_id, user_id) REFERENCES backtests(id, created_by) ON UPDATE CASCADE");
  });
  it("[FUTURE GRANT simulated] A sees and writes only A's backtests and results; cross-user references are refused; owner-less rows are invisible to everyone", async () => {
    const [bA, bB, orphan] = [randomUUID(), randomUUID(), randomUUID()];
    const BT = "insert into backtests (id, name, strategy_config, start_date, end_date, created_by) values ($1, 'r2', '{}', now() - interval '30 days', now(), $2)";
    await o.query(BT, [bA, A.userId]); await o.query(BT, [bB, B.userId]); await o.query(BT, [orphan, null]);
    await o.query("insert into backtest_results (id, backtest_id, metric_set, user_id) values (gen_random_uuid(), $1, '{}', $2)", [bB, B.userId]);
    const RES = "insert into backtest_results (id, backtest_id, metric_set, user_id) values (gen_random_uuid(), $1, '{}'::jsonb, $2)";
    await as(R.future, tA, async (q) => {
      expect((await q.query("select id from backtests")).rows.map((r) => r.id)).toEqual([bA]);
      expect((await q.query("select count(*)::int n from backtest_results")).rows[0].n).toBe(0);
      expect(await code(q, RES, [bA, A.userId])).toBeNull();
      expect(await code(q, RES, [bB, A.userId]), "A's result on B's backtest").toBe("23503");
      expect(await code(q, RES, [bB, B.userId]), "claiming B").toBe("42501");
      expect(await code(q, RES, [orphan, null]), "result of an owner-less backtest").toBe("42501");
      expect(await code(q, BT, [randomUUID(), B.userId]), "a backtest for B").toBe("42501");
      expect(await code(q, BT, [randomUUID(), null]), "an owner-less backtest").toBe("42501");
      expect((await q.query("update backtests set created_by = $1 where id = $2", [B.userId, bA]).catch((e: { code?: string }) => ({ rowCount: e.code })))).toMatchObject({ rowCount: "42501" }); // ownership change refused
    });
    await as(R.future, null, async (q) => { expect((await q.query("select count(*)::int n from backtests")).rows[0].n).toBe(0); }); // unbound: nothing, orphans included
  });
});

describe("upgrades with legacy rows (real migrator, scratch databases)", () => {
  let admin: pg.Client, tmp: string; const made: Array<{ name: string; c: pg.Client; db: ReturnType<typeof createDb> }> = [];
  beforeAll(async () => { admin = new pg.Client({ connectionString: URL_ }); await admin.connect(); tmp = mkdtempSync(join(tmpdir(), "twins-r2o-")); });
  afterAll(async () => {
    for (const m of made) { await m.c.end().catch(() => undefined); await (m.db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); await admin.query(`drop database if exists ${m.name} with (force)`).catch(() => undefined); }
    await admin.end(); rmSync(tmp, { recursive: true, force: true });
  });
  const upTo = async (before: string): Promise<{ url: string; c: pg.Client }> => {
    const dir = join(tmp, before); cpSync(DRIZZLE, dir, { recursive: true });
    const j = JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> }; j.entries = j.entries.filter((e) => e.tag < before); writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify(j));
    const name = `twins_r2o_${randomBytes(4).toString("hex")}`, u = new URL(URL_); u.pathname = `/${name}`; await admin.query(`create database ${name}`);
    const db = createDb(u.toString()); await migrateWithRetry(db, { migrationsFolder: dir }); const c = new pg.Client({ connectionString: u.toString() }); await c.connect(); made.push({ name, c, db });
    return { url: u.toString(), c };
  };
  const finish = async (url: string): Promise<unknown> => { const db = createDb(url); try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); return null; } catch (e) { return e; } finally { await (db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); } };
  const legacy = async (c: pg.Client) => {
    const u = randomUUID(), acct = randomUUID(), cand = randomUUID(), dec = randomUUID();
    await c.query("begin"); await c.query("set local session_replication_role = replica");
    await c.query("insert into users (id, email, password_hash) values ($1, $2, 'x')", [u, `${u}@example.invalid`]);
    await c.query("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'paper', 'paper')", [acct, u]);
    await c.query("insert into user_decisions (id, user_id, account_id, candidate_id, outcome, workflow_state, explanation, valid_from, valid_until) values ($1, $2, $3, $4, 'QUALIFIED', 'PENDING', '{}', now(), now() + interval '15 minutes')", [dec, u, acct, cand]);
    return { u, cand, dec, commit: async () => c.query("commit") };
  };
  it("0061: a legacy review of a decision gets that decision's owner; a candidate-only review stays a platform row", async () => {
    const s = await upTo("0061"), L = await legacy(s.c);
    await s.c.query("insert into counterfactual_reviews (id, candidate_id, decision_id, question, result) values (gen_random_uuid(), $1, $2, 'q', '{}'), (gen_random_uuid(), $1, null, 'q', '{}')", [L.cand, L.dec]); await L.commit();
    expect(await finish(s.url)).toBeNull();
    expect((await s.c.query("select decision_id is not null has_decision, user_id from counterfactual_reviews order by 1")).rows).toEqual([{ has_decision: false, user_id: null }, { has_decision: true, user_id: L.u }]);
    expect((await s.c.query("select tgenabled from pg_trigger where tgname = 'counterfactual_reviews_no_update_delete'")).rows[0].tgenabled).toBe("O"); // restored exactly
  }, 120_000);
  it("0061 REFUSES when a review's decision owner cannot be established (ownership is never guessed), and records nothing", async () => {
    const s = await upTo("0061");
    await s.c.query("begin"); await s.c.query("set local session_replication_role = replica"); // a dangling decision reference (possible only by bypassing the key, as a corrupted copy could)
    await s.c.query("insert into counterfactual_reviews (id, candidate_id, decision_id, question, result) values (gen_random_uuid(), null, gen_random_uuid(), 'q', '{}')"); await s.c.query("commit");
    const e = (await finish(s.url)) as { message: string; cause?: { message?: string } } | null;
    expect(e).not.toBeNull(); expect(e!.cause?.message ?? e!.message).toMatch(/0061: 1 counterfactual review\(s\) name a decision whose owner could not be read; ownership is never guessed/);
    expect((await s.c.query("select count(*)::int n from pg_attribute where attrelid = 'counterfactual_reviews'::regclass and attname = 'user_id'")).rows[0].n).toBe(0); // rolled back
  }, 120_000);
  it("0062: legacy results inherit their backtest's owner; results of an owner-less backtest stay owner-less; nothing becomes visible to a runtime role", async () => {
    const s = await upTo("0062"), u = randomUUID(), owned = randomUUID(), orphan = randomUUID();
    await s.c.query("insert into users (id, email, password_hash) values ($1, $2, 'x')", [u, `${u}@example.invalid`]);
    for (const [id, by] of [[owned, u], [orphan, null]] as const) { await s.c.query("insert into backtests (id, name, strategy_config, start_date, end_date, created_by) values ($1, 'legacy', '{}', now(), now(), $2)", [id, by]); await s.c.query("insert into backtest_results (id, backtest_id, metric_set) values (gen_random_uuid(), $1, '{}')", [id]); }
    expect(await finish(s.url)).toBeNull();
    expect((await s.c.query("select backtest_id, user_id from backtest_results order by user_id nulls last")).rows).toEqual([{ backtest_id: owned, user_id: u }, { backtest_id: orphan, user_id: null }]);
  }, 120_000);
});
