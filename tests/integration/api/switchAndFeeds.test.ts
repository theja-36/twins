/**
 * Paper switch, admin route, notifications, agents status and system config against REAL PostgreSQL. Simulation only; no network, no broker.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerAdminRoutes } from "../../../apps/api/src/adminApi";
import { registerAgentsRoutes } from "../../../apps/api/src/agentsApi";
import { registerLiveRoutes } from "../../../apps/api/src/liveApi";
import { collectNotifications, registerNotificationsRoutes } from "../../../apps/api/src/notificationsApi";
import { registerPaperRoutes } from "../../../apps/api/src/paperApi";
import { registerSystemRoutes } from "../../../apps/api/src/systemApi";
import { createBoundedDb, type BoundedDbHandle } from "../../../packages/database/src/index";
import { PRODUCTION_AGENT_IDS } from "../../../packages/agents/src/index";
import { DEFAULT_PAPER_CONFIG, getPaperSwitch, listPaperSwitchEvents, runPaperCycle, setPaperSwitch, type PriceSource } from "../../../packages/paper/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";

const DATABASE_URL = requireTestDatabaseUrl();
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 3 });
let handle: BoundedDbHandle;
const db = () => handle.db;
// R2 closure D-R2-1: every route below is a shared-service-key / admin-key route, so it runs as the REAL platform role (platform-role.sql); seeding and assertions use the owner connection
const PLATFORM = `r2c_plat_sf_${process.pid}`;
let plat: ReturnType<typeof dbAs> | null = null;
const pdb = () => plat!.db;
const READ = { authorization: "Bearer read-token" }, ADMIN = { authorization: "Bearer admin-token-0123456789abcdef0123456789" };
const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows as Array<Record<string, ReturnType<typeof JSON.parse>>>;

function app() {
  const a = Fastify();
  registerPaperRoutes(a, { db: pdb(), authorized: (h) => h === READ.authorization });
  registerAgentsRoutes(a, { db: pdb(), authorized: (h) => h === READ.authorization });
  registerNotificationsRoutes(a, { db: pdb(), authorized: (h) => h === READ.authorization });
  registerSystemRoutes(a, { db: pdb(), authorized: (h) => h === READ.authorization, readSafety: () => ({ tradingEnabled: false, intakeEnabled: true, killSwitchActive: false, versions: { TRADING_ENABLED: 1, INTAKE_ENABLED: 1, KILL_SWITCH_ACTIVE: 1 } }) });
  registerAdminRoutes(a, { db: pdb(), adminAuthorized: (h) => h === ADMIN.authorization });
  return a;
}
beforeAll(async () => { handle = createBoundedDb(DATABASE_URL, { max: 3, idleTimeoutMillis: 10_000 }); configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 }); const c = await pool.connect(); try { await roleFromScripts(c as never, PLATFORM, ["platform"]); } finally { c.release(); } plat = dbAs(PLATFORM, 3); });
afterAll(async () => { await setPaperSwitch(db(), { enabled: false, actor: "service:test", reason: "restore OFF after the switch test" }).catch(() => undefined); await plat?.pool.end(); const c = await pool.connect(); try { await dropRoles(c as never, [PLATFORM]); } finally { c.release(); } await handle?.close(); await pool.end(); });

describe("paper switch", () => {
  it("is seeded OFF with a seed event, and only the audited function can change it", async () => {
    await setPaperSwitch(db(), { enabled: false, actor: "service:test", reason: "normalise before the test" });
    const sw = await getPaperSwitch(db());
    expect(sw.enabled).toBe(false); expect((await listPaperSwitchEvents(db(), 200)).some((e) => e.version === 1 && e.changedBy === "service:migration")).toBe(true);
    await expect(pool.query("update paper_switch set enabled = true where id = 1")).rejects.toThrow(/version must advance/); // even the owner cannot flip it without the version step
    await expect(pool.query("delete from paper_switch")).rejects.toThrow(/never deleted/);
    await expect(pool.query("update paper_switch_events set enabled = true")).rejects.toThrow();
    await expect(pool.query("delete from paper_switch_events")).rejects.toThrow();
    await expect(pool.query("select twins_paper_set_switch(true, 'sara', 'a good reason')")).rejects.toThrow(/actor/);
    await expect(pool.query("select twins_paper_set_switch(true, 'operator:sara', 'no')")).rejects.toThrow(/reason/);
    await expect(pool.query("select twins_paper_set_switch(null, 'operator:sara', 'a good reason')")).rejects.toThrow(/true or false/);
  });
  it("records each real change once (idempotent when unchanged) with actor, reason and a version step", async () => {
    const before = (await listPaperSwitchEvents(db(), 200)).length;
    expect(await setPaperSwitch(db(), { enabled: true, actor: "operator:sara", reason: "start of the paper period" })).toBe("enabled");
    expect(await setPaperSwitch(db(), { enabled: true, actor: "operator:sara", reason: "start of the paper period" })).toBe("unchanged");
    expect(await setPaperSwitch(db(), { enabled: false, actor: "operator:sara", reason: "end of the paper period" })).toBe("disabled");
    const ev = await listPaperSwitchEvents(db(), 200);
    expect(ev.length).toBe(before + 2); expect(ev[0]).toMatchObject({ enabled: false, previousEnabled: true, changedBy: "operator:sara" }); expect(ev[0]!.version).toBe(ev[1]!.version + 1);
  });
  it("gates the paper cycle: armed by the host but switched OFF => nothing runs and nothing is written", async () => {
    const before = Number((await q("select count(*)::int as n from paper_trades"))[0]!["n"]);
    const prices: PriceSource = { last: async () => { throw new Error("must not be asked for a price"); } };
    const r = await runPaperCycle(db(), { config: { ...DEFAULT_PAPER_CONFIG, enabled: true }, prices, env: { LIVE_TRADING: "false", TRADING_MODE: "paper" } });
    expect(r.skipped).toBe("PAPER_SWITCH_OFF");
    expect(Number((await q("select count(*)::int as n from paper_trades"))[0]!["n"])).toBe(before);
  });
});

describe("admin route (real database)", () => {
  it("flips the switch with the admin token only, audits it, and reports armed/effective", async () => {
    const a = app();
    const on = await a.inject({ method: "POST", url: "/admin/paper/switch", headers: ADMIN, payload: { enabled: true, actor: "operator:sara", reason: "admin route test on" } });
    expect(on.statusCode).toBe(201); expect(on.json()).toMatchObject({ outcome: "enabled", switch: { enabled: true }, armedByHost: false, effective: false }); // not armed by the host: still not running
    expect((await a.inject({ method: "POST", url: "/admin/paper/switch", headers: ADMIN, payload: { enabled: true, actor: "operator:sara", reason: "admin route test on" } })).statusCode).toBe(200);
    const st = (await a.inject({ method: "GET", url: "/paper/status", headers: READ })).json();
    expect(st).toMatchObject({ enabled: false, armedByHost: false, switch: { enabled: true } }); expect(st.switchHistory.length).toBeGreaterThan(0);
    const off = await a.inject({ method: "POST", url: "/admin/paper/switch", headers: ADMIN, payload: { enabled: false, actor: "operator:sara", reason: "admin route test off" } });
    expect(off.json()).toMatchObject({ outcome: "disabled", switch: { enabled: false } });
    expect((await a.inject({ method: "POST", url: "/admin/paper/switch", headers: READ, payload: { enabled: true, actor: "operator:sara", reason: "read token must not work" } })).statusCode).toBe(401);
  });
  it("refuses to enable while the live-trading guard fails", async () => {
    const saved = process.env["LIVE_TRADING"]; process.env["LIVE_TRADING"] = "TRUE"; // malformed: the guard fails
    try { expect((await app().inject({ method: "POST", url: "/admin/paper/switch", headers: ADMIN, payload: { enabled: true, actor: "operator:sara", reason: "must be refused" } })).statusCode).toBe(409); expect((await getPaperSwitch(db())).enabled).toBe(false); }
    finally { if (saved === undefined) delete process.env["LIVE_TRADING"]; else process.env["LIVE_TRADING"] = saved; }
  });
});

describe("feeds", () => {
  it("notifications: newest first, bounded, includes the switch changes, masks actors, and never leaks credentials", async () => {
    await setPaperSwitch(db(), { enabled: true, actor: "operator:abcdef12", reason: "notification test on" }); await setPaperSwitch(db(), { enabled: false, actor: "operator:abcdef12", reason: "notification test off" });
    const { notifications: list, unavailableSources } = await collectNotifications(pdb(), 200); // the paper tests use a future fake clock, so their events sort first; look at a wide window
    expect(unavailableSources).toEqual([]); expect(list.length).toBeLessThanOrEqual(200); expect((await collectNotifications(pdb(), 7)).notifications.length).toBeLessThanOrEqual(7); expect(list.map((n) => n.at)).toEqual([...list.map((n) => n.at)].sort().reverse());
    const sw = list.find((n) => n.kind === "paper_switch"); expect(sw).toBeTruthy(); expect(sw!.title).toMatch(/OFF|ON/); expect(sw!.title).not.toContain("abcdef12"); expect(sw!.title).toContain("***ef12");
    expect(JSON.stringify(list)).not.toMatch(/password|secret|bearer|token/i);
    const res = await app().inject({ method: "GET", url: "/notifications?limit=5", headers: READ }); expect(res.statusCode).toBe(200); expect(res.json().notifications.length).toBeLessThanOrEqual(5);
  });
  it("notifications: a source the runtime role cannot read is reported, and the other sources are still returned (no 500)", async () => {
    const real = db();
    const blind = new Proxy(real, { get: (t, k) => (k === "execute" ? async (q: { queryChunks?: unknown[] }) => { if (JSON.stringify(q).includes("circuit_breaker_events")) throw Object.assign(new Error("permission denied"), { code: "42501" }); return (t as typeof real).execute(q as never); } : (t as never)[k]) }) as typeof real;
    const r = await collectNotifications(blind, 50);
    expect(r.unavailableSources).toEqual(["circuit_breaker"]); expect(r.notifications.every((n) => n.kind !== "circuit_breaker")).toBe(true); expect(r.notifications.length).toBeGreaterThan(0);
    const res = await (() => { const a = Fastify(); registerNotificationsRoutes(a, { db: blind, authorized: (h) => h === READ.authorization }); return a.inject({ method: "GET", url: "/notifications?limit=5", headers: READ }); })();
    expect(res.statusCode).toBe(200); expect(res.json().unavailableSources).toEqual(["circuit_breaker"]);
  });
  it("agents status: the twelve agents with contract metadata, engine mode, and persisted runs; shadow results are declared not stored", async () => {
    const r = (await app().inject({ method: "GET", url: "/agents/status", headers: READ })).json();
    expect(r.agents.map((a: { agentId: string }) => a.agentId).sort()).toEqual([...PRODUCTION_AGENT_IDS].sort());
    expect(r).toMatchObject({ shadowResultsStored: false, engine: { enabled: false } }); expect(Array.isArray(r.recentRuns)).toBe(true); expect(typeof r.persistedRuns).toBe("number");
    for (const a of r.agents) expect(Object.keys(a).sort()).toEqual(["advisoryOnly", "agentId", "canBlock", "dependsOn", "disabled", "inputs", "name", "required", "timeoutMs", "version", "weight"]);
  });
  it("system config: safe snapshot with live trading off, paper not effective, risk limits present, and no secrets", async () => {
    const r = (await app().inject({ method: "GET", url: "/system/config", headers: READ })).json();
    expect(r.environment).toMatchObject({ liveTradingEnabled: false, brokerOrders: false }); expect(r.paperTrading).toMatchObject({ effective: false }); expect(r.runtimeControls).toMatchObject({ killSwitchActive: false, intakeEnabled: true, tradingEnabled: false }); // the REAL snapshot shape (camelCase), which the frontend must read
    expect(r.risk.sizing.valid).toBe(true); expect(r.risk.circuitBreakers.valid).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/postgres(ql)?:\/\/|bearer|password|api[_-]?key|secret/i);
  });
});

describe("live data routes (real database)", () => {
  const NOW = new Date("2026-11-05T09:00:00.000Z"); // Thursday 14:30 IST: the market is open
  const snap = (complete: boolean) => { const d = mkdtempSync(join(tmpdir(), "live-int-")); const w = (f: string, o: unknown) => writeFileSync(join(d, f), JSON.stringify(o)); w(".snapshot-generation.json", { status: complete ? "complete" : "building", generation: "g" }); w("last-price.json", { format: "twins-last-price-v1", as_of: "2026-11-05T08:59:30.000Z", prices: { "NSE:NIFTY": { price: 24450, as_of: "2026-11-05T08:59:30.000Z" } } }); w("ohlc.json", { format: "twins-ohlc-v1", as_of: "2026-11-05T06:00:00.000Z", series: { "NSE:NIFTY": { bars: [{ t: "2026-11-04T00:00:00+05:30", o: 24060, h: 24300, l: 24000, c: 24200 }] } } }); return d; };
  const appFor = (o: { dir: string; admin: boolean; safety?: unknown }) => { const a = Fastify(); registerLiveRoutes(a, { db: pdb(), authorized: (h) => h === READ.authorization, snapshotDir: o.dir, providersDir: join(o.dir, "none"), adminConfigured: o.admin, readSafety: () => ("safety" in o ? o.safety : { tradingEnabled: false, intakeEnabled: true, killSwitchActive: false }), now: () => NOW }); return a; };
  it("intake status: counts, bounded recent rows, masked channels, no payload or message text", async () => {
    const r = (await appFor({ dir: snap(true), admin: true }).inject({ method: "GET", url: "/intake/status?limit=5", headers: READ })).json();
    expect(typeof r.total).toBe("number"); expect(r.recent.length).toBeLessThanOrEqual(5);
    for (const x of r.recent) { expect(Object.keys(x).sort()).toEqual(["attempts", "channel", "completedAt", "id", "receivedAt", "status", "type"]); expect(x.channel).toMatch(/^\*\*\*/); expect(x.id).toHaveLength(8); }
    expect(JSON.stringify(r)).not.toMatch(/raw_payload|text|password|token/i);
  });
  it("telegram channels and claims: the SQL runs on real PostgreSQL; identifiers are masked; claims carry only the field allow-list", async () => {
    const a = appFor({ dir: snap(true), admin: true });
    const ch = await a.inject({ method: "GET", url: "/telegram/channels", headers: READ });
    expect(ch.statusCode).toBe(200);
    for (const c of ch.json().channels) { expect(c.channel).toMatch(/^\*\*\*/); expect(Object.keys(c).sort()).toEqual(["captureAllowed", "channel", "claims", "firstMessageAt", "id", "lastMessageAgeSeconds", "lastMessageAt", "messages", "name", "revisions"]); expect(c.messages).toBeGreaterThanOrEqual(0); }
    const cl = await a.inject({ method: "GET", url: "/telegram/claims?limit=20", headers: READ });
    expect(cl.statusCode).toBe(200);
    for (const c of cl.json().claims) { expect(Object.keys(c).sort()).toEqual(["ageSeconds", "assessmentOutcome", "blockers", "channel", "claim", "id", "parserVersion", "receivedAt", "resultKind"]); expect(c.channel).toMatch(/^\*\*\*/); }
    expect(cl.body).not.toMatch(/"raw"|description|rawText|raw_text/);
    const filtered = await a.inject({ method: "GET", url: "/telegram/claims?limit=5&channel=***0000", headers: READ });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json().claims.length).toBeLessThanOrEqual(5);
  });
  it("market snapshot: generation, index price with the day's change, and the (absent) provider files", async () => {
    const r = (await appFor({ dir: snap(true), admin: true }).inject({ method: "GET", url: "/market/snapshot", headers: READ })).json();
    expect(r.generation).toMatchObject({ status: "complete" }); expect(r.indices[0]).toMatchObject({ symbol: "NIFTY", level: 24450, changePct1d: 1.033 }); expect(r.providers).toHaveLength(7); expect(r.providers.every((p: { present: boolean }) => !p.present)).toBe(true);
  });
  it("readiness: ready when nothing blocks, never enabled by itself; each missing prerequisite is named", async () => {
    const good = (await appFor({ dir: snap(true), admin: true }).inject({ method: "GET", url: "/paper/readiness", headers: READ })).json();
    expect(good).toMatchObject({ readyToEnable: true, enabledNow: false, blockers: [] });
    const noAdmin = (await appFor({ dir: snap(true), admin: false }).inject({ method: "GET", url: "/paper/readiness", headers: READ })).json();
    expect(noAdmin.blockers).toEqual(["admin"]);
    const noSnap = (await appFor({ dir: snap(false), admin: true }).inject({ method: "GET", url: "/paper/readiness", headers: READ })).json();
    expect(noSnap.blockers).toEqual(["snapshot"]);
    const kill = (await appFor({ dir: snap(true), admin: true, safety: { killSwitchActive: true, intakeEnabled: true, tradingEnabled: false } }).inject({ method: "GET", url: "/paper/readiness", headers: READ })).json();
    expect(kill.blockers).toEqual(["kill_switch"]);
    const unreadable = (await appFor({ dir: snap(true), admin: true, safety: null }).inject({ method: "GET", url: "/paper/readiness", headers: READ })).json();
    expect(unreadable.blockers).toEqual(["kill_switch"]); // an unreadable kill switch is never "clear"
  });
});
