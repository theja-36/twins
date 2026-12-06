/**
 * Final-audit completion (migration 0108; gaps B-18, I-8, I-9) on REAL PostgreSQL under the REAL roles built from infrastructure/staging: the API role (app-role.sql) and the feed-schedule role
 * (app-role.sql then feed-schedule-role.sql, with its allow-list from the deployment's switches).
 * The two API schedules (owner market feed, RSS collection) run inside the API process OUTSIDE any request. In production (4 Dec 2026) every tick logged owner_feed.schedule.list_failed /
 * news.feed_schedule.owner_failed: with no session token, withUser fell back to twins_bind_system_user, which the API role may not call. This suite proves:
 *  - the production failure: under the API role the schedules' first call is refused with 42501, and the tick now says so with that code;
 *  - the fix: under the feed-schedule role, runWithSchedulePrincipal binds ONLY a user the allow-list names for THAT purpose (an ACTIVE account), via 'SCHEDULE', and nothing else;
 *  - the role holds no other identity door, the API role does not hold this one, and neither can read or change the allow-list; re-applying the script replaces the allow-list exactly;
 *  - the owner feed tick reaches its real decision (and its sign-in reminder) under the role, and a connection write (the Test button's record) works bound as the owner.
 * Synthetic users only; no provider is contacted. The teardown drops the roles.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { createIntegrationInstance, listIntegrationInstances, updateIntegrationInstance } from "../../../packages/database/src/index";
import { runWithSchedulePrincipal, withUser } from "../../../packages/database/src/withUser";
import { runFeedScheduleTick } from "../../../apps/api/src/news/feedSchedule";
import { newScheduleState, runOwnerFeedTick } from "../../../apps/api/src/integrations/ownerFeedSchedule";
import { closeClients, db as ownerDb } from "../support/tradingPipeline";

const sfx = randomBytes(3).toString("hex"), R = { sched: `fs08_sched_${sfx}`, app: `fs08_app_${sfx}` };
const ids = { feedOwner: randomUUID(), newsOwner: randomUUID(), other: randomUUID(), inactive: randomUUID() };
let o: pg.Client, sched: ReturnType<typeof dbAs>, app: ReturnType<typeof dbAs>;
const kite: { id: string } = { id: "" };
const allowList = (owner: string, news: string[]) => ({ owner_feed_users: owner, news_feed_users: news.join(",") });

const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
/** The user and the binding kind the database recorded for one withUser transaction on `h`. */
const bound = (h: { db: typeof ownerDb }, userId: string) => withUser(h.db, userId, async (tx) => rowsOf(await tx.execute(sql`select public.twins_bound_user_id()::text as u, (select via from public.twins_txn_identity where xid = pg_current_xact_id_if_assigned()) as via`))[0]);
async function raw<T>(as: { pool: pg.Pool }, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await as.pool.connect();
  try { await c.query("begin"); return await fn(c); } finally { await c.query("rollback").catch(() => undefined); c.release(); }
}

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const [k, role, active] of [["feedOwner", "ADMIN", true], ["newsOwner", "ADMIN", true], ["other", "TRADER", true], ["inactive", "ADMIN", false]] as const)
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, $4)", [ids[k], `fs08-${k}-${ids[k]}@example.invalid`, role, active]);
  await o.query("commit");
  await roleFromScripts(o, R.app, ["app"]); // the API role
  await roleFromScripts(o, R.sched, ["app", "feedSchedule"], allowList(ids.feedOwner, [ids.newsOwner, ids.inactive]));
  kite.id = (await createIntegrationInstance(ownerDb, ids.feedOwner, { providerId: "kite", name: `fs08 kite ${sfx}`, config: {}, configState: "CONFIGURED" })).instance.id;
  await updateIntegrationInstance(ownerDb, ids.feedOwner, kite.id, { dims: { adminState: "ENABLED" } }); // enabled but never signed in
  await createIntegrationInstance(ownerDb, ids.other, { providerId: "kite", name: `fs08 other ${sfx}`, config: {}, configState: "CONFIGURED" });
  sched = dbAs(R.sched); app = dbAs(R.app);
}, 120_000);
afterAll(async () => {
  await sched?.pool.end(); await app?.pool.end(); await dropRoles(o, Object.values(R));
  await o.query("delete from twins_schedule_principals where user_id = any($1::uuid[])", [Object.values(ids)]).catch(() => undefined);
  await o.end(); await closeClients();
});

describe("0108: the production failure", () => {
  it("under the API role a schedule's listing outside any request is refused (42501): the reason every tick failed on 4 Dec", async () => {
    await expect(listIntegrationInstances(app.db, ids.feedOwner)).rejects.toMatchObject({ cause: { code: "42501" } });
  });
  it("the news tick now records that code instead of failing silently", async () => {
    const logs: Array<[string, Record<string, unknown>]> = [];
    const s = await runFeedScheduleTick({ owners: [ids.newsOwner], listInstances: (u) => listIntegrationInstances(app.db, u), listRuns: async () => [], collect: async () => { throw new Error("never"); }, log: (e, f) => logs.push([e, f]) });
    expect(s).toMatchObject({ failed: 1, started: 0, lastError: "42501" });
    expect(logs).toContainEqual(["news.feed_schedule.owner_failed", { owner: ids.newsOwner.slice(0, 8), code: "42501" }]);
  });
});

describe("0108: the feed-schedule role binds only an allow-listed owner, for that purpose", () => {
  it("the role is NOSUPERUSER and NOBYPASSRLS, and holds no session, system or Telegram-link door", async () => {
    expect((await o.query("select rolsuper, rolbypassrls from pg_roles where rolname = $1", [R.sched])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    await expect(raw(sched, (c) => c.query("select twins_bind_session('tws_not_a_session')"))).rejects.toThrow(/permission denied/);
    await expect(raw(sched, (c) => c.query("select twins_bind_system_user($1::uuid)", [ids.feedOwner]))).rejects.toThrow(/permission denied/);
    await expect(raw(sched, (c) => c.query("select twins_bind_telegram_link(1, 1)"))).rejects.toThrow(/permission denied/);
    await expect(bound(sched, ids.feedOwner)).rejects.toThrow(); // without the schedule proof the old fallback still fails closed
  });
  it("the feed owner is bound for OWNER_FEED (via SCHEDULE) and sees their own connections only", async () => {
    expect(await runWithSchedulePrincipal("OWNER_FEED", () => bound(sched, ids.feedOwner))).toEqual({ u: ids.feedOwner, via: "SCHEDULE" });
    const list = await runWithSchedulePrincipal("OWNER_FEED", () => listIntegrationInstances(sched.db, ids.feedOwner));
    expect(list.map((i) => i.id)).toEqual([kite.id]);
    const foreign = await runWithSchedulePrincipal("OWNER_FEED", () => withUser(sched.db, ids.feedOwner, async (tx) => Number(rowsOf(await tx.execute(sql`select count(*)::int as n from integration_instances where user_id <> ${ids.feedOwner}::uuid`))[0]?.["n"])));
    expect(foreign).toBe(0); // row-level security still applies to the bound owner
  });
  it("purposes do not mix: the feed owner is not a news owner and the news owner is not the feed owner", async () => {
    expect(await runWithSchedulePrincipal("NEWS_FEED", () => bound(sched, ids.newsOwner))).toEqual({ u: ids.newsOwner, via: "SCHEDULE" });
    await expect(runWithSchedulePrincipal("NEWS_FEED", () => bound(sched, ids.feedOwner))).rejects.toThrow();
    await expect(runWithSchedulePrincipal("OWNER_FEED", () => bound(sched, ids.newsOwner))).rejects.toThrow();
    await expect(raw(sched, (c) => c.query("select twins_bind_schedule_principal($1::uuid, 'NEWS_FEED')", [ids.feedOwner]))).rejects.toThrow(/not a schedule principal/);
  });
  it("a user who is not on the allow-list, or whose account is inactive, binds nobody", async () => {
    await expect(runWithSchedulePrincipal("OWNER_FEED", () => bound(sched, ids.other))).rejects.toThrow();
    await expect(runWithSchedulePrincipal("NEWS_FEED", () => bound(sched, ids.inactive))).rejects.toThrow();
    await expect(raw(sched, (c) => c.query("select twins_bind_schedule_principal($1::uuid, 'NEWS_FEED')", [ids.inactive]))).rejects.toThrow(/not a schedule principal/);
    expect(() => runWithSchedulePrincipal("ANYTHING" as never, () => 1)).toThrow(TypeError);
  });
  it("withUser refuses a different requested user, and a bound transaction cannot switch user", async () => {
    await expect(raw(sched, async (c) => { await c.query("select twins_bind_schedule_principal($1::uuid, 'OWNER_FEED')", [ids.feedOwner]); await c.query("select twins_bind_schedule_principal($1::uuid, 'NEWS_FEED')", [ids.newsOwner]); })).rejects.toThrow(/already bound/);
  });
  it("the API role does not hold the door; neither role can read or change the allow-list", async () => {
    await expect(raw(app, (c) => c.query("select twins_bind_schedule_principal($1::uuid, 'OWNER_FEED')", [ids.feedOwner]))).rejects.toThrow(/permission denied/);
    await expect(runWithSchedulePrincipal("OWNER_FEED", () => bound(app, ids.feedOwner))).rejects.toMatchObject({ cause: { code: "42501" } });
    for (const h of [app, sched]) {
      await expect(raw(h, (c) => c.query("select * from twins_schedule_principals"))).rejects.toThrow(/permission denied/);
      await expect(raw(h, (c) => c.query("insert into twins_schedule_principals (user_id, purpose) values ($1, 'OWNER_FEED')", [ids.other]))).rejects.toThrow(/permission denied/);
    }
  });
  it("re-applying the role script replaces the allow-list exactly and refuses a malformed one (nothing changed)", async () => {
    await roleFromScripts(o, R.sched, ["app", "feedSchedule"], allowList(ids.feedOwner, []));
    await expect(runWithSchedulePrincipal("NEWS_FEED", () => bound(sched, ids.newsOwner))).rejects.toThrow();
    await expect(roleFromScripts(o, R.sched, ["feedSchedule"], allowList(`${ids.feedOwner},${ids.newsOwner}`, []))).rejects.toThrow(/at most one user/);
    await expect(roleFromScripts(o, R.sched, ["feedSchedule"], allowList("12345", []))).rejects.toThrow(/not a user id/);
    expect((await o.query("select user_id::text as u, purpose from twins_schedule_principals where user_id = any($1::uuid[]) order by purpose", [Object.values(ids)])).rows).toEqual([{ u: ids.feedOwner, purpose: "OWNER_FEED" }]);
    await roleFromScripts(o, R.sched, ["app", "feedSchedule"], allowList(ids.feedOwner, [ids.newsOwner, ids.inactive])); // restore for the remaining tests
    expect(await runWithSchedulePrincipal("NEWS_FEED", () => bound(sched, ids.newsOwner))).toEqual({ u: ids.newsOwner, via: "SCHEDULE" });
  });
});

describe("0108: the schedules' own paths under the feed-schedule role", () => {
  it("the owner feed tick reaches its real decision and sends the sign-in reminder (it never could while listing failed)", async () => {
    const reminders: string[] = [], logs: string[] = [];
    const at = new Date("2026-12-07T03:30:00Z"); // Monday 09:00 IST: inside the reminder window, before the refresh window
    const r = await runOwnerFeedTick({ owner: ids.feedOwner, calendar: { holidays: new Set() } as never, publicOrigin: null,
      listInstances: (u) => runWithSchedulePrincipal("OWNER_FEED", () => listIntegrationInstances(sched.db, u)),
      refreshPrices: async () => { throw new Error("no provider in this test"); }, refreshOptions: async () => { throw new Error("no provider in this test"); },
      verify: async () => false, remind: (_s, reason) => reminders.push(reason), now: () => at, log: (e) => logs.push(e) }, { enabled: true, priceMinutes: 5, optionMinutes: 5, tickMs: 60_000 }, newScheduleState());
    expect(r).toBe("SIGN_IN_REQUIRED"); // the connection exists but was never signed in
    expect(reminders).toEqual(["SIGN_IN_REQUIRED"]);
    expect(logs).not.toContain("owner_feed.schedule.list_failed");
  });
  it("a connection write (what the Test button records) works bound as the owner through the schedule proof, and not for another user", async () => {
    const out = await runWithSchedulePrincipal("OWNER_FEED", () => updateIntegrationInstance(sched.db, ids.feedOwner, kite.id, { test: { at: new Date(), ok: false, errorCode: "AUTH_EXPIRED" } }));
    expect(out.ok).toBe(true);
    await expect(runWithSchedulePrincipal("OWNER_FEED", () => updateIntegrationInstance(sched.db, ids.other, kite.id, { test: { at: new Date(), ok: false, errorCode: "AUTH_EXPIRED" } }))).rejects.toThrow();
  });
});
