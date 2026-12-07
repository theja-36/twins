/**
 * 0107 against REAL PostgreSQL: the trader's Paper / Live mode selection, as the API registers it. A UI selection can NEVER enable live trading:
 *  - GET /trading-mode: no record = PAPER requested and effective; live LOCKED with every gate NOT_MET; the trader's paper account and the auto-execution rule agree (consistent);
 *  - POST LIVE: 403 LIVE_MODE_LOCKED, an audit_events row 'trading_mode.live_refused' by the trader, and NO selection row; POST PAPER: version N+1 with its audit row; a stale write 409;
 *  - the database: requested_mode admits PAPER, and LIVE only with a broker connection and the typed confirmation (0110, owner decision 5 Dec 2026; tests/integration/trading/brokerLive.test.ts); versions are consecutive; rows are append-only; row-level security keeps each trader's rows their own;
 *  - live_trading_authorisations: appended only by the platform owner bound to the transaction; even an authorised row leaves ten gates unmet, so LIVE stays refused and the mode PAPER.
 * Re-runnable on a used test database: new users each run; the teardown appends an authorised=false version, so the gate is NOT_MET for the files after this one.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { latestLiveTradingAuthorisation, withUser } from "../../../packages/database/src/index";
import { registerTradingModeRoutes, tradingModeStore } from "../../../apps/api/src/tradingModeApi";
import { closeClients, db, newUser, owner, session } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerTradingModeRoutes(app, { auth, store: tradingModeStore(db), env: { TRADING_MODE: "paper" } });
const call = (method: "GET" | "POST", token?: string, payload?: unknown) => app.inject({ method, url: "/trading-mode", headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }
const ownerAdmin = { id: "" }, plainAdmin = { id: "" };
const audit = async (actor: string, type: string) => (await (await owner()).query("select metadata from audit_events where actor_id = $1 and event_type = $2 order by created_at", [actor, type])).rows.map((r) => r.metadata as Record<string, unknown>);
const selections = async (userId: string) => (await (await owner()).query("select version, requested_mode from trader_trading_mode_selections where user_id = $1 order by version", [userId])).rows;
const authorise = (by: string, authorised: boolean) => withUser(db, by, async (tx) => {
  const x = tx as unknown as { execute: (q: unknown) => Promise<{ rows: Array<{ v: number }> }> };
  const v = Number((await x.execute(sql`select coalesce(max(version), 0) as v from live_trading_authorisations`)).rows[0]?.v ?? 0);
  await x.execute(sql`insert into live_trading_authorisations (version, authorised, approved_by, note) values (${v + 1}, ${authorised}, ${by}::uuid, ${authorised ? "test: owner authorisation recorded" : "test teardown: authorisation withdrawn"})`);
});

beforeAll(async () => {
  const c = await owner(), id = randomUUID(), pid = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `tm-${id}@example.invalid`]); await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'tm-0107-test')", [id]);
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [pid, `tm-plain-${pid}@example.invalid`]);
  await c.query("commit"); ownerAdmin.id = id; plainAdmin.id = pid;
});
afterAll(async () => {
  const cur = await latestLiveTradingAuthorisation(db); if (cur?.authorised) await authorise(ownerAdmin.id, false);
  await closeClients();
});

describe("the trading mode selection over HTTP (0107)", () => {
  it("defaults to PAPER, live LOCKED with eleven NOT_MET gates, consistent with the paper account", async () => {
    const { userId } = await newUser(), t = await sessionFor(userId);
    expect((await call("GET")).statusCode).toBe(401);
    const r = await call("GET", t); expect(r.statusCode, r.body).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ version: "trading-mode-v1", requested: "PAPER", effective: "PAPER", selection: { version: 0, selectedAt: null }, live: { status: "LOCKED" }, consistent: true,
      execution: { engine: "PAPER", brokerOrders: false, environmentPaperOnly: true, accounts: [{ name: "paper account", tradingMode: "paper" }], autoExecution: { enabled: false, mode: null } } });
    expect(b.live.gates).toHaveLength(11); expect(b.live.gates.every((g: { status: string }) => g.status === "NOT_MET")).toBe(true);
  });

  it("LIVE is refused (403), audit-logged by the trader, and writes no selection; PAPER is version N+1 with its audit row; a stale write is 409; another trader sees none of it", async () => {
    const { userId: a } = await newUser(), { userId: b } = await newUser(), ta = await sessionFor(a), tb = await sessionFor(b);
    const live = await call("POST", ta, { mode: "LIVE", expectedVersion: 0 });
    expect(live.statusCode).toBe(403); expect(live.json()).toMatchObject({ error: "LIVE_MODE_LOCKED", effective: "PAPER" }); expect(live.json().reasons).toHaveLength(11);
    expect(await selections(a)).toEqual([]);
    expect(await audit(a, "trading_mode.live_refused")).toEqual([expect.objectContaining({ requestedMode: "LIVE", outcome: "REFUSED", effectiveMode: "PAPER", currentVersion: 0 })]);
    const ok = await call("POST", ta, { mode: "PAPER", expectedVersion: 0 }); expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ requested: "PAPER", effective: "PAPER", selection: { version: 1 } });
    expect(await selections(a)).toEqual([{ version: 1, requested_mode: "PAPER" }]);
    expect(await audit(a, "trading_mode.selected")).toEqual([expect.objectContaining({ version: 1, requestedMode: "PAPER", effectiveMode: "PAPER", outcome: "RECORDED" })]);
    expect((await call("POST", ta, { mode: "PAPER", expectedVersion: 0 })).statusCode).toBe(409);
    expect((await call("GET", ta)).json()).toMatchObject({ requested: "PAPER", effective: "PAPER", selection: { version: 1 } });
    expect((await call("GET", tb)).json()).toMatchObject({ selection: { version: 0 } }); // b's own (none)
    for (const p of [{ mode: "LIVE", expectedVersion: 1, userId: b }, { mode: "live", expectedVersion: 1 }, { mode: "PAPER" }]) expect((await call("POST", ta, p)).statusCode, JSON.stringify(p)).toBe(422);
    expect(await audit(a, "trading_mode.live_refused")).toHaveLength(1); // a malformed request is refused before anything is recorded
  });

  it("the platform owner's authorisation alone leaves LIVE refused and the effective mode PAPER (ten gates unmet)", async () => {
    await authorise(ownerAdmin.id, true);
    const { userId } = await newUser(), t = await sessionFor(userId);
    const g = (await call("GET", t)).json();
    expect(g).toMatchObject({ requested: "PAPER", effective: "PAPER", live: { status: "LOCKED" } });
    expect(g.live.gates.find((x: { id: string }) => x.id === "OWNER_AUTHORISATION").status).toBe("MET"); expect(g.live.unmet).toHaveLength(10);
    const r = await call("POST", t, { mode: "LIVE", expectedVersion: 0 }); expect(r.statusCode).toBe(403); expect(r.json().reasons).toHaveLength(10);
    expect(await selections(userId)).toEqual([]);
    await authorise(ownerAdmin.id, false);
  });
});

describe("the database locks (0107)", () => {
  it("requested_mode admits PAPER, and LIVE only with a broker connection and the typed confirmation (0110, owner decision 5 Dec 2026), even for the table owner; versions are consecutive; rows are append-only", async () => {
    const { userId } = await newUser(), c = await owner();
    for (const [mode, version] of [["LIVE", 1], ["SHADOW", 1], ["paper", 1]] as const)
      await expect(c.query("insert into trader_trading_mode_selections (user_id, version, requested_mode) values ($1, $2, $3)", [userId, version, mode])).rejects.toThrow(/check constraint "trader_trading_mode_(requested_check|live_requires_confirmation)"/);
    await expect(c.query("insert into trader_trading_mode_selections (user_id, version) values ($1, 2)", [userId])).rejects.toThrow(/not the next version/);
    await c.query("insert into trader_trading_mode_selections (user_id, version) values ($1, 1)", [userId]);
    await expect(c.query("update trader_trading_mode_selections set requested_mode = 'LIVE' where user_id = $1", [userId])).rejects.toThrow();
    await expect(c.query("delete from trader_trading_mode_selections where user_id = $1", [userId])).rejects.toThrow();
    expect(await selections(userId)).toEqual([{ version: 1, requested_mode: "PAPER" }]);
  });

  it("row-level security: a trader reads and writes only their own selection", async () => {
    const { userId: a } = await newUser(), { userId: b } = await newUser();
    const o = await owner(); await o.query("insert into trader_trading_mode_selections (user_id, version) values ($1, 1)", [a]);
    const sb = await session(b);
    expect((await sb.query("select * from trader_trading_mode_selections where user_id = $1", [a])).rows).toEqual([]);
    await expect(sb.query("insert into trader_trading_mode_selections (user_id, version) values ($1, 2)", [a])).rejects.toThrow();
    const rls = (await o.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.trader_trading_mode_selections'::regclass")).rows[0];
    expect(rls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it("live_trading_authorisations: only the platform owner, bound, under their own id; append-only", async () => {
    const why = (p: Promise<unknown>) => p.then(() => "inserted", (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ""}`); // drizzle wraps the database error as the cause
    expect(await why(authorise(plainAdmin.id, true))).toMatch(/only the platform owner/);
    const { userId: trader } = await newUser(); expect(await why(authorise(trader, true))).toMatch(/only the platform owner/);
    const c = await owner();
    await expect(c.query("insert into live_trading_authorisations (version, authorised, approved_by, note) values (999999, true, $1, 'an unbound insert must fail')", [ownerAdmin.id])).rejects.toThrow(/only the platform owner/);
    await authorise(ownerAdmin.id, false);
    await expect(c.query("update live_trading_authorisations set authorised = true")).rejects.toThrow();
    await expect(c.query("delete from live_trading_authorisations")).rejects.toThrow();
    expect((await latestLiveTradingAuthorisation(db))?.authorised).toBe(false);
  });
});
