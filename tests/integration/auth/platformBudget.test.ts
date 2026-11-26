/**
 * Stage 10.5 Part A against REAL PostgreSQL (fresh database, every migration through 0053): the PLATFORM-WIDE paid-run budget (migration 0052) and the usage windows. The ledger is reachable only through SECURITY DEFINER functions that take one global
 * advisory lock; these tests prove that concurrent users cannot pass the ceiling, that boundaries are exact, that repeats are idempotent, that reservations reconcile against provider-reported cost only, that an unknown cost stays reserved, and that the
 * month and day windows use the database clock exactly at their boundaries.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIntegrationInstance, newsUsage, platformBudgetUsage, reservePlatformBudget, settlePlatformBudget, startCollectionRun } from "../../../packages/database/src/index";
import { closeClients, db, owner, session } from "../support/tradingPipeline";

const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const mkUser = async (role: "TRADER" | "ADMIN" = "TRADER"): Promise<string> => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); return id; };
/** a user with an Apify-shaped instance and ONE run, ready to reserve */
const mkRun = async (cap = 0.5): Promise<{ userId: string; runId: string; instanceId: string }> => {
  const userId = await mkUser(), inst = await createIntegrationInstance(db, userId, { providerId: "apify", name: `a-${randomUUID().slice(0, 8)}`, config: {}, configState: "CONFIGURED" });
  const run = await startCollectionRun(db, userId, { instanceId: inst.instance.id, sourceId: "apify", idempotencyKey: `idem-${randomUUID()}`, actorId: "u~a", costCapUsd: cap });
  return { userId, runId: run!.run.id, instanceId: inst.instance.id };
};
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const committed = async (uid: string): Promise<number> => { const u = await platformBudgetUsage(db, uid); return r4(u.actualUsd + u.reservedUsd); }; // numeric(12,4) sums: rounded so test arithmetic never differs from the database's exact decimals
let U: string;
beforeAll(async () => { U = await mkUser(); });
afterAll(async () => { await closeClients(); });

describe("platform-wide ceiling under concurrency", () => {
  it("eight users racing for a ceiling that fits exactly three: exactly three reserve, five are refused, and the total never passes the ceiling", async () => {
    const base = await committed(U), ceiling = r4(base + 0.9), runs = await Promise.all(Array.from({ length: 8 }, () => mkRun(0.3)));
    const results = await Promise.all(runs.map((r) => reservePlatformBudget(db, r.userId, { runId: r.runId, capUsd: 0.3, ceilingUsd: ceiling })));
    expect(results.filter((r) => r === "RESERVED")).toHaveLength(3); expect(results.filter((r) => r === "EXCEEDED")).toHaveLength(5);
    expect(Math.round((await committed(U)) * 10000) / 10000).toBe(Math.round((base + 0.9) * 10000) / 10000);
    const rows = await q<{ n: string }>("select count(*)::text n from news_budget_reservations where run_id = any($1::uuid[])", [runs.map((r) => r.runId)]); expect(rows[0]!.n).toBe("3"); // a refused run leaves no reservation
  });
  it("the same user's repeated and concurrent requests for ONE run reserve once (idempotent)", async () => {
    const r = await mkRun(0.4), base = await committed(r.userId), ceiling = r4(base + 10);
    const out = await Promise.all(Array.from({ length: 6 }, () => reservePlatformBudget(db, r.userId, { runId: r.runId, capUsd: 0.4, ceilingUsd: ceiling })));
    expect(out.filter((x) => x === "RESERVED")).toHaveLength(1); expect(out.filter((x) => x === "ALREADY")).toHaveLength(5); expect(Math.round(((await committed(r.userId)) - base) * 10000) / 10000).toBe(0.4);
  });
  it("boundaries are exact: headroom equal to the cap is allowed, one tenth of a cent more is refused, a zero cap always fits, a zero ceiling refuses any cost", async () => {
    const a = await mkRun(0.5), base = await committed(a.userId);
    expect(await reservePlatformBudget(db, a.userId, { runId: a.runId, capUsd: 0.5, ceilingUsd: r4(base + 0.4999) })).toBe("EXCEEDED");
    expect(await reservePlatformBudget(db, a.userId, { runId: a.runId, capUsd: 0.5, ceilingUsd: r4(base + 0.5) })).toBe("RESERVED");
    const b = await mkRun(0.0001), now = r4(await committed(b.userId)); expect(await reservePlatformBudget(db, b.userId, { runId: b.runId, capUsd: 0.0001, ceilingUsd: now })).toBe("EXCEEDED"); expect(await reservePlatformBudget(db, b.userId, { runId: b.runId, capUsd: 0.0001, ceilingUsd: r4(now + 0.0001) })).toBe("RESERVED");
    const z = await mkRun(0), n2 = r4(await committed(z.userId)); expect(await reservePlatformBudget(db, z.userId, { runId: z.runId, capUsd: 0, ceilingUsd: n2 })).toBe("RESERVED");
  });
  it("only the owner can reserve or settle a run; unknown runs, bad numbers and an unbound caller are refused", async () => {
    const a = await mkRun(), o = await mkRun(); expect(await reservePlatformBudget(db, o.userId, { runId: a.runId, capUsd: 0.1, ceilingUsd: 1e6 })).toBe("DENIED"); expect(await reservePlatformBudget(db, a.userId, { runId: randomUUID(), capUsd: 0.1, ceilingUsd: 1e6 })).toBe("DENIED");
    expect(await reservePlatformBudget(db, a.userId, { runId: a.runId, capUsd: -1, ceilingUsd: 1e6 })).toBe("DENIED"); expect(await reservePlatformBudget(db, a.userId, { runId: a.runId, capUsd: 0.1, ceilingUsd: -1 })).toBe("DENIED");
    expect(await reservePlatformBudget(db, a.userId, { runId: a.runId, capUsd: 0.1, ceilingUsd: 1e6 })).toBe("RESERVED"); expect(await settlePlatformBudget(db, o.userId, { runId: a.runId, actualUsd: 0, release: false })).toBe("DENIED"); expect(await settlePlatformBudget(db, a.userId, { runId: a.runId, actualUsd: -3, release: false })).toBe("DENIED");
  });
});

describe("reconciliation: only provider-reported cost ever replaces a reservation", () => {
  it("release frees the whole cap; a lower reported cost frees the difference; an unreported cost stays reserved at the cap; a higher reported cost is recorded as reported; settling twice is a no-op", async () => {
    const free = (c: number) => r4(1e6 + c);
    const rel = await mkRun(0.5), b0 = await committed(rel.userId); await reservePlatformBudget(db, rel.userId, { runId: rel.runId, capUsd: 0.5, ceilingUsd: free(b0) }); expect(Math.round(((await committed(rel.userId)) - b0) * 1e4) / 1e4).toBe(0.5);
    expect(await settlePlatformBudget(db, rel.userId, { runId: rel.runId, actualUsd: null, release: true })).toBe("RELEASED"); expect(Math.round(((await committed(rel.userId)) - b0) * 1e4) / 1e4).toBe(0);
    expect(await settlePlatformBudget(db, rel.userId, { runId: rel.runId, actualUsd: 0.2, release: false })).toBe("NOOP"); // final
    const low = await mkRun(0.5), b1 = await committed(low.userId); await reservePlatformBudget(db, low.userId, { runId: low.runId, capUsd: 0.5, ceilingUsd: free(b1) });
    expect(await settlePlatformBudget(db, low.userId, { runId: low.runId, actualUsd: 0.1234, release: false })).toBe("SETTLED"); expect(Math.round(((await committed(low.userId)) - b1) * 1e4) / 1e4).toBe(0.1234); expect(await settlePlatformBudget(db, low.userId, { runId: low.runId, actualUsd: 0.4, release: false })).toBe("NOOP");
    const unk = await mkRun(0.5), b2 = await committed(unk.userId); await reservePlatformBudget(db, unk.userId, { runId: unk.runId, capUsd: 0.5, ceilingUsd: free(b2) });
    expect(await settlePlatformBudget(db, unk.userId, { runId: unk.runId, actualUsd: null, release: false })).toBe("SETTLED"); expect(Math.round(((await committed(unk.userId)) - b2) * 1e4) / 1e4).toBe(0.5); // uncertain: still counted at the cap, never treated as free
    expect((await q<{ actual_usd: string | null; state: string }>("select actual_usd, state from news_budget_reservations where run_id = $1", [unk.runId]))[0]).toEqual({ actual_usd: null, state: "SETTLED" });
    const hi = await mkRun(0.5), b3 = await committed(hi.userId); await reservePlatformBudget(db, hi.userId, { runId: hi.runId, capUsd: 0.5, ceilingUsd: free(b3) }); await settlePlatformBudget(db, hi.userId, { runId: hi.runId, actualUsd: 0.75, release: false }); expect(Math.round(((await committed(hi.userId)) - b3) * 1e4) / 1e4).toBe(0.75);
  });
  it("a released run frees headroom for another user", async () => {
    const a = await mkRun(0.6), b = await mkRun(0.6), base = await committed(a.userId), ceiling = r4(base + 0.6);
    expect(await reservePlatformBudget(db, a.userId, { runId: a.runId, capUsd: 0.6, ceilingUsd: ceiling })).toBe("RESERVED"); expect(await reservePlatformBudget(db, b.userId, { runId: b.runId, capUsd: 0.6, ceilingUsd: ceiling })).toBe("EXCEEDED");
    await settlePlatformBudget(db, a.userId, { runId: a.runId, actualUsd: null, release: true }); expect(await reservePlatformBudget(db, b.userId, { runId: b.runId, capUsd: 0.6, ceilingUsd: ceiling })).toBe("RESERVED");
  });
});

describe("the ledger is closed to everything but its functions", () => {
  it("rows cannot be edited or deleted, a reservation keeps its amount, and a final state cannot reopen", async () => {
    const r = await mkRun(0.5); await reservePlatformBudget(db, r.userId, { runId: r.runId, capUsd: 0.5, ceilingUsd: 1e6 });
    await expect(q("update news_budget_reservations set reserved_usd = 0 where run_id = $1", [r.runId])).rejects.toThrow(/keeps its run/); await expect(q("delete from news_budget_reservations where run_id = $1", [r.runId])).rejects.toThrow(/never deleted/);
    await settlePlatformBudget(db, r.userId, { runId: r.runId, actualUsd: 0.1, release: false }); await expect(q("update news_budget_reservations set state = 'RESERVED', actual_usd = null where run_id = $1", [r.runId])).rejects.toThrow(/final/); await expect(q("update news_budget_reservations set actual_usd = 0 where run_id = $1", [r.runId])).rejects.toThrow(/final/);
  });
  it("the functions are not executable by PUBLIC and the ledger table is outside the runtime role's grants", async () => {
    const f = await q<{ public_exec: boolean }>("select has_function_privilege('public', 'twins_news_reserve_budget(uuid, numeric, numeric)', 'execute') as public_exec"); expect(f[0]!.public_exec).toBe(false);
    const g = await q<{ public_exec: boolean }>("select has_function_privilege('public', 'twins_news_platform_usage()', 'execute') as public_exec"); expect(g[0]!.public_exec).toBe(false);
    expect((await q<{ n: string }>("select count(*)::text n from information_schema.table_privileges where table_name = 'news_budget_reservations' and grantee = 'PUBLIC'"))[0]!.n).toBe("0");
  });
});

describe("month and day windows use the database clock at their exact boundaries", () => {
  it("a reservation created in the last second of last month does not count; the first second of this month does", async () => {
    const a = await mkRun(7), b = await mkRun(11), base = await committed(a.userId), o = await owner();
    const mstart = (await q<{ t: Date }>("select (date_trunc('month', now() at time zone 'UTC') at time zone 'UTC') as t"))[0]!.t;
    await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 7, $3::timestamptz - interval '1 second')", [a.runId, a.userId, mstart]);
    await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 11, $3::timestamptz)", [b.runId, b.userId, mstart]);
    expect(Math.round(((await committed(a.userId)) - base) * 1e4) / 1e4).toBe(11); // only the second one is in this month
  });
  it("runs started 1 second before midnight UTC and at midnight are split correctly for today's count; the month spend ignores last month", async () => {
    const userId = await mkUser(), inst = await createIntegrationInstance(db, userId, { providerId: "apify", name: `w-${randomUUID().slice(0, 8)}`, config: {}, configState: "CONFIGURED" }), o = await owner();
    const day = (await q<{ t: Date }>("select (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') as t"))[0]!.t, month = (await q<{ t: Date }>("select (date_trunc('month', now() at time zone 'UTC') at time zone 'UTC') as t"))[0]!.t;
    const ins = (key: string, at: string, actual: number | null) => o.query("insert into news_collection_runs (id, user_id, instance_id, source_id, idempotency_key, actor_id, cost_cap_usd, status, started_at, actual_cost_usd, external_run_id, finished_at) values (gen_random_uuid(), $1, $2, 'apify', $3, 'u~a', 1, 'SUCCEEDED', $4::timestamptz, $5, 'RUN12345', now())", [userId, inst.instance.id, key, at, actual]);
    await ins("idem-before-day", new Date(day.getTime() - 1000).toISOString(), 2); await ins("idem-at-day", day.toISOString(), 3);
    const lastMonth = new Date(month.getTime() - 1000).toISOString(); await ins("idem-last-month", lastMonth, 50); await ins("idem-this-month", month.toISOString(), 5);
    const u = await newsUsage(db, userId);
    const expectToday = day.getTime() === month.getTime() ? 2 : 1; // on the 1st the day and month boundaries coincide
    expect(u.runsToday).toBe(expectToday); expect(u.monthActualUsd).toBe(day.getTime() === month.getTime() ? 8 : 10); // this month: 3 + 5, plus yesterday's 2 unless today is the 1st; last month's 50 is always excluded
  });
});

describe("row-level security of the Stage 10.4/10.5 tables, as a NON-bypass database role", () => {
  it("each owner sees only their own runs, errors and approvals; cannot write for another user; an ADMIN reads every pending approval and a TRADER can never decide one, not even their own", async () => {
    const a = await mkRun(0.5), b = await mkRun(0.5), adm = await mkUser("ADMIN"), o = await owner();
    await o.query("insert into news_source_approvals (id, user_id, instance_id, kind, subject) values (gen_random_uuid(), $1, $2, 'LICENCE', 'rss-generic')", [a.userId, a.instanceId]);
    await o.query("insert into news_source_approvals (id, user_id, instance_id, kind, subject) values (gen_random_uuid(), $1, $2, 'LICENCE', 'rss-generic')", [b.userId, b.instanceId]);
    const as = async <T,>(userId: string, sql: string, args: unknown[] = []): Promise<T[]> => ((await (await session(userId)).query(sql, args)).rows as T[]);
    expect((await as<{ user_id: string }>(a.userId, "select distinct user_id from news_collection_runs")).map((r) => r.user_id)).toEqual([a.userId]); expect((await as<{ n: string }>(a.userId, "select count(*)::text n from news_collection_runs where user_id = $1", [b.userId]))[0]!.n).toBe("0");
    expect((await as<{ user_id: string }>(b.userId, "select distinct user_id from news_source_approvals")).map((r) => r.user_id)).toEqual([b.userId]);
    const seen = (await as<{ user_id: string }>(adm, "select user_id from news_source_approvals where status = 'PENDING' and user_id = any($1::uuid[])", [[a.userId, b.userId]])).map((r) => r.user_id).sort(); expect(seen).toEqual([a.userId, b.userId].sort());
    await expect(as(a.userId, "insert into news_collection_runs (id, user_id, instance_id, source_id, idempotency_key) values (gen_random_uuid(), $1, $2, 'apify', 'idem-cross-user-1')", [b.userId, b.instanceId])).rejects.toThrow(/row-level security|violates/);
    await expect(as(a.userId, "insert into news_source_approvals (id, user_id, instance_id, kind, subject) values (gen_random_uuid(), $1, $2, 'ACTOR', 'x~y')", [b.userId, b.instanceId])).rejects.toThrow();
    await expect(as(a.userId, "update news_source_approvals set status = 'APPROVED' where user_id = $1", [a.userId])).rejects.toThrow(/only an administrator decides/); // the owner cannot approve their own request
    await expect(as(b.userId, "update news_source_approvals set status = 'APPROVED' where user_id = $1", [a.userId])).resolves.toEqual([]); // another user's row is invisible: nothing matches
    expect((await q<{ status: string }>("select status from news_source_approvals where user_id = $1", [a.userId]))[0]!.status).toBe("PENDING");
    await as(adm, "update news_source_approvals set status = 'APPROVED' where user_id = $1", [a.userId]); expect((await q<{ status: string; decided_by: string }>("select status, decided_by from news_source_approvals where user_id = $1", [a.userId]))[0]).toMatchObject({ status: "APPROVED", decided_by: adm });
    await expect(as(adm, "update news_source_approvals set max_cost_usd = 9 where user_id = $1", [a.userId])).rejects.toThrow(/never changes/); await expect(as(a.userId, "update news_source_approvals set status = 'PENDING' where user_id = $1", [a.userId])).rejects.toThrow(/illegal approval status/);
    expect((await as<{ n: string }>(a.userId, "select count(*)::text n from news_source_approvals where status = 'REVOKED'"))[0]!.n).toBe("0"); await expect(as(a.userId, "update news_source_approvals set status = 'REVOKED' where user_id = $1", [a.userId])).rejects.toThrow(/a revocation says why/); /* 0080: a revocation records why */ await as(a.userId, "update news_source_approvals set status = 'REVOKED', revocation_reason = 'withdrawn by the owner' where user_id = $1", [a.userId]); expect((await q<{ status: string; decided_by: string; revoked_by: string }>("select status, decided_by, revoked_by from news_source_approvals where user_id = $1", [a.userId]))[0]).toMatchObject({ status: "REVOKED", decided_by: adm, revoked_by: a.userId }); // the owner may withdraw their own approval; who approved is kept (0080)
  });
  it("Telegram connection rows are owner-scoped for the runtime role; the public lookup returns only what verification needs and nothing for an unknown or malformed reference", async () => {
    const a = await mkRun(), b = await mkRun(), o = await owner(), ref = randomUUID().replace(/-/g, "");
    await o.query("insert into telegram_connections (instance_id, user_id, public_ref, secret_envelope, key_id) values ($1, $2, $3, $4, 'k1')", [a.instanceId, a.userId, ref, "x".repeat(60)]);
    const as = async <T,>(userId: string, sql: string, args: unknown[] = []): Promise<T[]> => ((await (await session(userId)).query(sql, args)).rows as T[]);
    expect((await as(a.userId, "select instance_id from telegram_connections where instance_id = $1", [a.instanceId]))).toHaveLength(1); expect((await as(b.userId, "select instance_id from telegram_connections where instance_id = $1", [a.instanceId]))).toHaveLength(0);
    const lk = async (r: string) => (await q<Record<string, unknown>>("select * from twins_telegram_webhook_lookup($1)", [r])); expect((await lk(ref))[0]).toBeDefined(); expect(Object.keys((await lk(ref))[0]!).sort()).toEqual(["active", "config", "instance_id", "key_id", "secret_envelope", "user_id"]); expect(await lk("0".repeat(32))).toHaveLength(0); expect(await lk("../..")).toHaveLength(0); expect((await lk(ref))[0]!.active).toBe(false); // not REGISTERED: never active
    expect((await q<{ r: string }>("select twins_telegram_webhook_record($1, 5, 'ACCEPTED') as r", [ref]))[0]!.r).toBe("NEW"); expect((await q<{ r: string }>("select twins_telegram_webhook_record($1, 5, 'ACCEPTED') as r", [ref]))[0]!.r).toBe("REPLAY"); expect((await q<{ r: string }>("select twins_telegram_webhook_record($1, 6, 'BOGUS') as r", [ref]))[0]!.r).toBe("DENIED"); expect((await q<{ r: string }>("select twins_telegram_webhook_record($1, 7, 'ACCEPTED') as r", ["f".repeat(32)]))[0]!.r).toBe("DENIED");
    await expect(q("update telegram_webhook_updates set outcome = 'IGNORED' where instance_id = $1", [a.instanceId])).rejects.toThrow(/append-only/); await expect(q("update telegram_connections set public_ref = $2 where instance_id = $1", [a.instanceId, "a".repeat(32)])).rejects.toThrow(/keeps its owner/);
  });
});
