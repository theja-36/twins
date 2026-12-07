/**
 * Stage 10.9 (migration 0057): the Stage 10 privileged doors and the row-level security of the tables they touch, proven by CROSSING the boundaries with real non-bypass roles:
 *  - the session role twins_rls_test (NOSUPERUSER, NOBYPASSRLS) as an ordinary bound user;
 *  - each door role itself (SET ROLE inside a rolled-back transaction) to show exactly what its policy lets it see;
 *  - the definer doors called while bound as one user, aimed at another user's records (identity spoofing).
 * The migrating role in CI is a superuser: nothing here relies on it except to seed rows and to SET ROLE.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeClients, owner, session } from "../support/tradingPipeline";

const DOORS: Record<string, string> = {
  "twins_news_reserve_budget(uuid,numeric,numeric)": "twins_budget_door", "twins_news_settle_budget(uuid,numeric,boolean)": "twins_budget_door", "twins_news_platform_usage()": "twins_budget_door",
  "twins_ai_reserve(uuid,numeric,numeric,numeric,numeric,numeric)": "twins_budget_door", "twins_ai_settle(uuid,numeric,numeric,numeric,boolean)": "twins_budget_door", "twins_ai_budget_usage()": "twins_budget_door",
  "twins_ai_platform_breakdown()": "twins_usage_reader", "twins_expert_usage()": "twins_usage_reader", "twins_marketplace_usage()": "twins_usage_reader", "twins_marketplace_queue_state()": "twins_usage_reader",
  "twins_telegram_webhook_lookup(text)": "twins_telegram_door", "twins_telegram_webhook_record(text,bigint,text)": "twins_telegram_door",
  "twins_marketplace_claim_job(text,integer)": "twins_marketplace_door", "twins_marketplace_heartbeat(uuid,text,text,integer)": "twins_marketplace_door", "twins_marketplace_record_recovery(uuid,text,text,jsonb)": "twins_marketplace_door", "twins_marketplace_report_runtime(text,text,jsonb)": "twins_marketplace_door",
};
let o: pg.Client;
const U = { a: randomUUID(), b: randomUUID(), adm: randomUUID() };
const seed: Record<string, string> = {};
const ref = () => randomBytes(16).toString("hex");
/** Runs `fn` in a transaction bound to `user` (system bind door) and optionally as `role`, then ROLLS BACK (nothing persists). */
async function as<T>(user: string | null, role: string | null, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  await o.query("begin");
  try { if (user) await o.query("select twins_bind_system_user($1::uuid)", [user]); if (role) await o.query(`set local role ${role}`); return await fn(o); } finally { await o.query("rollback"); }
}

beforeAll(async () => {
  o = await owner();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const [k, id] of Object.entries(U)) await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'scrypt$secret-hash', $3, true)", [id, `${id}@example.invalid`, k === "adm" ? "ADMIN" : "TRADER"]);
  await o.query("commit");
  for (const u of ["a", "b"] as const) {
    const id = U[u];
    const tg = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'telegram-intake', 'tg') returning id", [id])).rows[0].id as string;
    const other = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'kite', 'kite') returning id", [id])).rows[0].id as string;
    seed[`${u}Ref`] = ref(); await o.query("insert into telegram_connections (instance_id, user_id, public_ref, secret_envelope, key_id) values ($1, $2, $3, 'test-envelope-not-a-secret-' || repeat('x', 30), 'k1')", [tg, id, seed[`${u}Ref`]]);
    const run = (await o.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key) values ($1, $2, 'apify', $3) returning id", [id, other, `idem-${randomUUID()}`])).rows[0].id as string;
    await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 2)", [run, id]);
    const ai = (await o.query("insert into ai_task_runs (user_id, task, idempotency_key, input_sha256, input_chars) values ($1, 'SENTIMENT', $2, $3, 3) returning id", [id, `idem-${randomUUID()}`, "a".repeat(64)])).rows[0].id as string;
    await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 1)", [ai, id]);
    Object.assign(seed, { [`${u}Tg`]: tg, [`${u}Kite`]: other, [`${u}Run`]: run, [`${u}Ai`]: ai });
    const inst = (await o.query("insert into marketplace_installations (user_id, module_id, status) values ($1, 'twins-reference-sma', 'FAILED') returning id", [id])).rows[0].id as string;
    await o.query("insert into marketplace_jobs (user_id, installation_id, kind, idempotency_key, status, finished_at) values ($1, $2, 'INSTALL', $3, 'FAILED', now())", [id, inst, `idem-${randomUUID()}`]);
  }
});
afterAll(async () => { await closeClients(); });

describe("Stage 10.9 privileged doors and row-level security (real non-bypass roles)", () => {
  it("every Stage 10 door is SECURITY DEFINER, owned by its least-privilege door role, pinned to search_path pg_catalog, and not executable by PUBLIC", async () => {
    const rows = (await o.query(`select p.oid::regprocedure::text as sig, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proconfig, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text = any($1)`, [Object.keys(DOORS)])).rows as Array<{ sig: string; owner: string; prosecdef: boolean; proconfig: string[]; public_exec: boolean }>;
    expect(rows).toHaveLength(Object.keys(DOORS).length);
    for (const r of rows) { const want = DOORS[r.sig]; expect(r, r.sig).toMatchObject({ owner: want, prosecdef: true, public_exec: false }); expect(r.proconfig, r.sig).toEqual(["search_path=pg_catalog, pg_temp"]); }
  });
  it("the door roles cannot log in, are not superusers, cannot bypass row-level security and have no members", async () => {
    const r = (await o.query("select rolname, rolcanlogin, rolsuper, rolbypassrls, rolinherit, (select count(*) from pg_auth_members m join pg_roles x on x.oid = m.member where m.roleid = r.oid and x.rolname <> current_user)::int as members from pg_roles r where rolname in ('twins_budget_door', 'twins_telegram_door', 'twins_marketplace_door', 'twins_usage_reader') order by 1")).rows;
    expect(r).toHaveLength(4); for (const x of r) expect(x).toMatchObject({ rolcanlogin: false, rolsuper: false, rolbypassrls: false, rolinherit: false, members: 0 });
  });
  it("the three formerly unforced tables now FORCE row-level security", async () => {
    const r = (await o.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname in ('news_budget_reservations', 'ai_budget_reservations', 'telegram_connections', 'telegram_webhook_updates') order by 1")).rows;
    for (const x of r) expect(x, x.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
  });
  it("an ordinary bound user (non-bypass session role) sees only its own budget, AI and Telegram rows, and cannot write a row for another user", async () => {
    const s = await session(U.a);
    for (const t of ["news_budget_reservations", "ai_budget_reservations", "telegram_connections"]) {
      const users = (await s.query(`select distinct user_id from ${t} where user_id = any($1::uuid[])`, [[U.a, U.b]])).rows.map((x: { user_id: string }) => x.user_id); expect(users, t).toEqual([U.a]);
    }
    await expect(s.query("insert into news_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 1)", [seed["bRun"], U.b])).rejects.toThrow(/row-level security|duplicate|violates/);
    await expect(s.query("update ai_budget_reservations set reserved_usd = 0 where user_id = $1 returning 1", [U.b]).then((r) => r.rowCount)).resolves.toBe(0);
    await expect(s.query("select twins_marketplace_claim_job('x', 30)")).rejects.toThrow(/permission denied/); // runner-only door
  });
  it("each door role sees exactly what its policy allows: the webhook door only Telegram instances, never other integrations or password hashes; the budget door no integrations at all", async () => {
    const seen = await as(null, "twins_telegram_door", async (c) => (await c.query("select id from integration_instances where user_id = any($1::uuid[]) order by id", [[U.a, U.b]])).rows.map((x: { id: string }) => x.id));
    expect(seen.sort()).toEqual([seed["aTg"], seed["bTg"]].sort()); // the two Kite instances are invisible
    await expect(as(null, "twins_telegram_door", (c) => c.query("select password_hash from users limit 1"))).rejects.toThrow(/permission denied/);
    await expect(as(null, "twins_budget_door", (c) => c.query("select password_hash from users limit 1"))).rejects.toThrow(/permission denied/);
    expect((await as(null, "twins_budget_door", (c) => c.query("select role from users where id = $1", [U.adm]))).rows[0]?.role).toBe("ADMIN"); // only id, role, is_active
    await expect(as(null, "twins_budget_door", (c) => c.query("select 1 from integration_instances limit 1"))).rejects.toThrow(/permission denied/);
    await expect(as(null, "twins_marketplace_door", (c) => c.query("select 1 from marketplace_installations limit 1"))).rejects.toThrow(/permission denied/);
  });
  it("cross-user access happens only inside the doors and only as designed: platform totals include other users, but a door cannot be aimed at another user's records (identity is the bound user, never a parameter)", async () => {
    const totals = await as(U.a, null, async (c) => (await c.query("select reserved_usd from twins_news_platform_usage()")).rows[0]?.reserved_usd as string);
    expect(Number(totals)).toBeGreaterThanOrEqual(4); // A's and B's reservations (intentional platform-wide total, no per-user detail)
    expect(await as(U.a, null, async (c) => (await c.query("select twins_news_settle_budget($1::uuid, 1, false) as r", [seed["bRun"]])).rows[0]?.r)).toBe("DENIED");
    expect(await as(U.a, null, async (c) => (await c.query("select twins_ai_settle($1::uuid, 1, null, 0, false) as r", [seed["bAi"]])).rows[0]?.r)).toBe("DENIED");
    expect(await as(null, null, async (c) => (await c.query("select twins_news_settle_budget($1::uuid, 1, false) as r", [seed["bRun"]])).rows[0]?.r)).toBe("DENIED"); // nobody bound
    const lookup = await as(null, null, async (c) => (await c.query("select user_id from twins_telegram_webhook_lookup($1)", [seed["bRef"]])).rows); expect(lookup.map((x: { user_id: string }) => x.user_id)).toEqual([U.b]); // by its public reference only
    expect((await as(null, null, async (c) => (await c.query("select * from twins_telegram_webhook_lookup($1)", ["' or 1=1 --"])).rows))).toEqual([]);
  });
  it("administrator-only aggregates answer only an active bound ADMIN", async () => {
    const trader = await as(U.a, null, async (c) => ({ usage: (await c.query("select * from twins_marketplace_usage()")).rows.length, q: (await c.query("select * from twins_marketplace_queue_state()")).rows[0], experts: (await c.query("select * from twins_expert_usage()")).rows.length }));
    expect(trader.usage).toBe(0); expect(trader.experts).toBe(0); expect(Number(trader.q.failed_24h)).toBe(0);
    const admin = await as(U.adm, null, async (c) => ({ usage: (await c.query("select * from twins_marketplace_usage()")).rows.length, q: (await c.query("select * from twins_marketplace_queue_state()")).rows[0] }));
    expect(admin.usage).toBeGreaterThan(0); expect(Number(admin.q.failed_24h)).toBeGreaterThanOrEqual(2);
  });
});
